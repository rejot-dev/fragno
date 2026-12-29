import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { z } from "zod";

import type {
  projectConnectorActionSchema,
  projectConnectorGatewayProviderConfigsSchema,
} from "../project-connector-contracts";
import { signProjectConnectorWebhook } from "../webhook-signature";

type GatewayProviderConfig = z.infer<
  typeof projectConnectorGatewayProviderConfigsSchema
>["providerConfigs"][number];

const connectSchema = z.object({
  userId: z.string(),
  // Like the gateway, a request naming only its provider config connects that config's service.
  service: z.string().optional(),
  providerConfigId: z.string().default("gmail-provider"),
  alias: z.string(),
  returnUri: z.string(),
});
const actionSchema = z.object({
  userId: z.string(),
  providerConfigId: z.string(),
  connectedAccountId: z.string(),
  input: z.record(z.string(), z.unknown()),
});

const proxySchema = z.object({
  providerConfigId: z.string(),
  userId: z.string(),
  connectedAccountId: z.string(),
  request: z.strictObject({
    endpoint: z.string(),
    method: z.string(),
    query: z.record(z.string(), z.unknown()).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.unknown().optional(),
  }),
});

/** A request the gateway proxied, as it reached the provider. */
export type ProjectConnectorTestProxyRequest = z.output<typeof proxySchema>["request"] & {
  service: string;
  connectedAccountId: string;
};

/**
 * What the provider answers a proxied request, reported whatever its status, or the gateway's own
 * refusal of the request's input.
 */
export type ProjectConnectorTestProxyResult =
  | { status: number; headers: Record<string, string>; data: unknown }
  | { invalidInput: string };

/** What a provider answers an action: its output, or the HTTP status of its own failure. */
export type ProjectConnectorTestActionResult = { output: unknown } | { providerStatus: number };

/** Stands in for a provider behind one action, such as a fake calendar behind its event actions. */
export type ProjectConnectorTestActionHandler = (
  input: Record<string, unknown>,
  connectedAccountId: string,
) => ProjectConnectorTestActionResult | Promise<ProjectConnectorTestActionResult>;

type ConnectionRequest = {
  id: string;
  projectId: string;
  providerConfigId: string;
  externalUserId: string;
  service: string;
  alias: string;
  authorizationUrl: string;
  expiresAt: string;
  status: "initiated" | "connected" | "failed" | "expired";
  connectedAccountId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
};

/** Stateful local SaaS gateway: real HTTP, OAuth completion, account ownership, and action failures. */

/** What the input misses of a schema's required fields and constants, or null when it has them. */
function problemOfInput(schema: unknown, input: Record<string, unknown>): string | null {
  const node = schema as {
    oneOf?: unknown[];
    anyOf?: unknown[];
    required?: string[];
    properties?: Record<string, { const?: unknown }>;
  };
  const variants = node.oneOf ?? node.anyOf;
  if (variants) {
    const problems = variants.map((variant) => problemOfInput(variant, input));
    return problems.includes(null) ? null : problems.join("; or ");
  }
  const missing = (node.required ?? []).find((field) => !(field in input));
  if (missing !== undefined) {
    return `input: ${missing} is required`;
  }
  const mismatched = Object.entries(node.properties ?? {}).find(
    ([field, property]) => "const" in property && field in input && input[field] !== property.const,
  );
  return mismatched
    ? `input.${mismatched[0]}: must be ${JSON.stringify(mismatched[1].const)}`
    : null;
}

/** The webhook secret the fake gateway signs deliveries with. */
export const PROJECT_CONNECTOR_TEST_WEBHOOK_SECRET = "whsec_test";

type TestTriggerSubscription = {
  id: string;
  userId: string;
  connectedAccountId: string;
  triggerId: string;
  config: Record<string, unknown>;
  status: "active" | "paused";
  pauseReason: string | null;
  intervalSeconds: number;
  idempotencyKey: string;
};

export async function startProjectConnectorTestGateway() {
  const triggerSubscriptions = new Map<string, TestTriggerSubscription>();
  let triggerSubscriptionCount = 0;
  let deliveryCount = 0;
  const requests = new Map<string, ConnectionRequest>();
  // Purged requests leave the map, so IDs come from a counter rather than its size.
  let requestCount = 0;
  const links: (z.infer<typeof connectSchema> & { service: string })[] = [];
  const accounts = new Map<string, ConnectionRequest>();
  const providerConfigs: GatewayProviderConfig[] = [
    {
      id: "gmail-provider",
      service: "gmail",
      displayName: "Work Gmail",
      callbackUrl: "https://connector.example/oauth/callback",
      effectiveScopes: ["https://www.googleapis.com/auth/gmail.readonly"],
      actionIds: ["gmail.search_threads"],
      proxyAvailable: false,
    },
  ];
  const catalogActions = new Map<string, z.output<typeof projectConnectorActionSchema>>([
    [
      "gmail.search_threads",
      {
        id: "gmail.search_threads",
        service: "gmail",
        name: "Search Gmail threads",
        description: "Search the selected Gmail account.",
        inputSchema: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
          additionalProperties: false,
        },
        outputSchema: {
          type: "object",
          properties: {
            query: { type: "string" },
            threads: { type: "array", items: { type: "object" } },
          },
          required: ["query", "threads"],
        },
      },
    ],
    [
      "gmail.send_email",
      {
        id: "gmail.send_email",
        service: "gmail",
        name: "Send Gmail email",
        description: null,
        inputSchema: {
          type: "object",
          properties: {
            to: { type: "string" },
            subject: { type: "string" },
            body: { type: "string" },
          },
          required: ["to", "subject", "body"],
        },
        outputSchema: {
          type: "object",
          properties: { messageId: { type: "string" } },
          required: ["messageId"],
        },
      },
    ],
  ]);
  // Ordered most specific first, as the gateway's catalog orders them.
  const catalogProviders = new Map([
    [
      "gmail",
      {
        service: "gmail",
        displayName: "Gmail",
        description: "Email conversations, labels, drafts, and mailbox management",
        searchAliases: ["google mail"],
        iconUrl: "https://static.example/logo/Gmail.svg",
        homepageUrl: "https://workspace.google.com/gmail/",
        categories: [
          { id: "communication", displayName: "Communication" },
          { id: "productivity", displayName: "Productivity" },
        ],
        authTypes: ["oauth2"],
      },
    ],
  ]);
  // Actions without a handler echo their query, as Gmail's search does.
  const actionHandlers = new Map<string, ProjectConnectorTestActionHandler>();
  const executions: {
    externalUserId: string;
    providerConfigId: string;
    connectedAccountId: string;
    input: Record<string, unknown>;
  }[] = [];
  const proxyRequests: ProjectConnectorTestProxyRequest[] = [];
  // Files downloads put in transit, by the path of their URL.
  const transitFiles = new Map<string, Uint8Array>();
  // Without a handler, the provider echoes the request back as JSON.
  let proxyHandler: (
    request: ProjectConnectorTestProxyRequest,
  ) => ProjectConnectorTestProxyResult = (request) => ({
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
    data: { endpoint: request.endpoint, method: request.method },
  });
  const deletions: {
    connectedAccountId: string;
    externalUserId: string;
    providerConfigId: string;
  }[] = [];
  const control: {
    actionFailure: "flat" | "envelope" | "text" | "malformed" | null;
    deleteFailure: "flat" | null;
    profileUserId: string | null;
    requestReads: number;
    /** Runs once before the next request read answers, to interleave another operation. */
    beforeRequestRead: (() => Promise<void>) | null;
    discoveryFailure:
      | "flat"
      | "envelope"
      | "text"
      | "malformed"
      | "duplicate"
      | "not-found"
      | "invalid-json"
      | "redirect"
      | "network"
      | null;
    discoveryReads: number;
    catalogReads: string[];
    providerCatalogReads: string[][];
    /** How each read of the project's whole catalog was answered. */
    providerListReads: ("full" | "not-modified")[];
    catalogFailure: "wrong-service" | "redirect" | null;
    redirectReads: number;
    /** Like a project without a webhook subscribed to trigger.message. */
    triggerDeliveryUnavailable: boolean;
  } = {
    triggerDeliveryUnavailable: false,
    actionFailure: null,
    deleteFailure: null,
    profileUserId: null,
    requestReads: 0,
    beforeRequestRead: null,
    discoveryFailure: null,
    discoveryReads: 0,
    catalogReads: [],
    providerCatalogReads: [],
    providerListReads: [],
    catalogFailure: null,
    redirectReads: 0,
  };
  let origin = "";
  async function handleRequest(req: IncomingMessage, res: ServerResponse) {
    function json(data: unknown, status = 200) {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
    }
    function failure(code: string, status: number) {
      json({ errorCode: code, errorMessage: code }, status);
    }
    const url = new URL(req.url ?? "/", "http://localhost");
    // Like the gateway's, a transit URL serves its file to anyone holding it.
    const transitFile = req.method === "GET" ? transitFiles.get(url.pathname) : undefined;
    if (transitFile) {
      res
        .writeHead(200, {
          "content-type": "application/octet-stream",
          "content-length": String(transitFile.byteLength),
        })
        .end(transitFile);
      return;
    }
    if (url.pathname === "/v1/saas/redirect-target") {
      control.redirectReads += 1;
      failure("redirect_followed", 500);
      return;
    }
    if (req.method === "GET" && url.pathname === "/v1/actions") {
      if (req.headers.authorization !== "Bearer test-catalog-key") {
        res.writeHead(401).end("Unauthorized test-catalog-key");
        return;
      }
      const service = url.searchParams.get("service");
      if (!service) {
        failure("service_required", 400);
        return;
      }
      control.catalogReads.push(service);
      if (control.catalogFailure === "redirect") {
        res.writeHead(302, { location: `${origin}/v1/saas/redirect-target` }).end();
        return;
      }
      json({
        success: true,
        data: [...catalogActions.values()]
          .filter((action) => action.service === service)
          .map((action) => ({
            ...action,
            service: control.catalogFailure === "wrong-service" ? "slack" : action.service,
            description: action.description ?? undefined,
            clientSecret: "test-catalog-key",
          })),
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/v1/providers") {
      if (req.headers.authorization !== "Bearer test-catalog-key") {
        res.writeHead(401).end("Unauthorized test-catalog-key");
        return;
      }
      const services = url.searchParams.getAll("service");
      control.providerCatalogReads.push(services);
      json({
        success: true,
        data: [...catalogProviders.values()].filter(
          (provider) => services.length === 0 || services.includes(provider.service),
        ),
      });
      return;
    }
    if (req.headers.authorization !== "Bearer test-project-key") {
      res.writeHead(401).end("Unauthorized");
      return;
    }
    const segments = url.pathname.split("/");
    const route = segments[3];
    const id = decodeURIComponent(segments[4] ?? "");
    let payload: unknown = null;
    if (req.method === "POST" || req.method === "PATCH") {
      req.setEncoding("utf8");
      const chunks: string[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as string);
      }
      payload = JSON.parse(chunks.join(""));
    }
    if (req.method === "GET" && url.pathname === "/v1/saas/providers") {
      const body = JSON.stringify({ success: true, data: [...catalogProviders.values()] });
      // Like the gateway, the whole catalog is one response, revalidated by its ETag.
      const etag = `W/"${createHash("sha1").update(body).digest("hex")}"`;
      if (req.headers["if-none-match"] === etag) {
        control.providerListReads.push("not-modified");
        res.writeHead(304, { etag }).end();
        return;
      }
      control.providerListReads.push("full");
      res.writeHead(200, { "content-type": "application/json", etag }).end(body);
      return;
    }
    if (req.method === "GET" && url.pathname === "/v1/saas/oauth/provider-configs") {
      control.discoveryReads += 1;
      if (control.discoveryFailure === "flat") {
        json({ errorCode: "provider_not_configured", errorMessage: "test-project-key" }, 503);
        return;
      }
      if (control.discoveryFailure === "envelope") {
        json({ success: false, errorCode: "rate_limited", message: "test-project-key" }, 429);
        return;
      }
      if (control.discoveryFailure === "text") {
        res.writeHead(502).end("test-project-key upstream HTML error");
        return;
      }
      if (control.discoveryFailure === "malformed") {
        json({ success: true, data: { projectId: "project-1", providerConfigs: [{}] } });
        return;
      }
      if (control.discoveryFailure === "duplicate") {
        json({
          success: true,
          data: {
            projectId: "project-1",
            providerConfigs: providerConfigs.concat(providerConfigs),
          },
        });
        return;
      }
      if (control.discoveryFailure === "not-found") {
        failure("not_found", 404);
        return;
      }
      if (control.discoveryFailure === "invalid-json") {
        res.writeHead(200, { "content-type": "application/json" }).end("not JSON test-project-key");
        return;
      }
      if (control.discoveryFailure === "redirect") {
        res.writeHead(302, { location: `${origin}/v1/saas/redirect-target` }).end();
        return;
      }
      if (control.discoveryFailure === "network") {
        req.socket.destroy();
        return;
      }
      // Extra upstream fields must not become public API or expose credentials.
      json({
        success: true,
        data: {
          projectId: "project-1",
          providerConfigs: providerConfigs.map((config) => ({
            ...config,
            clientSecret: "test-project-key",
          })),
          apiKey: "test-project-key",
        },
      });
      return;
    }
    if (route === "connected-accounts" && id === "link") {
      const parsed = connectSchema.parse(payload);
      const input = {
        ...parsed,
        service:
          parsed.service ??
          providerConfigs.find((config) => config.id === parsed.providerConfigId)?.service ??
          "gmail",
      };
      links.push(input);
      requestCount += 1;
      const requestId = `request-${requestCount}`;
      const connection: ConnectionRequest = {
        id: requestId,
        projectId: "project-1",
        providerConfigId: input.providerConfigId,
        externalUserId: input.userId,
        service: input.service,
        alias: input.alias,
        authorizationUrl: `${origin}/authorize/${requestId}`,
        expiresAt: "2030-01-01T00:00:00.000Z",
        status: "initiated",
        connectedAccountId: null,
        errorCode: null,
        errorMessage: null,
      };
      requests.set(requestId, connection);
      json({ success: true, data: connection });
      return;
    }
    if (route === "connection-requests") {
      control.requestReads += 1;
      const interleave = control.beforeRequestRead;
      control.beforeRequestRead = null;
      await interleave?.();
      const connection = requests.get(id);
      if (!connection) {
        failure("connection_request_not_found", 404);
        return;
      }
      json({ success: true, data: connection });
      return;
    }
    if (route === "trigger-subscriptions") {
      const describe = (subscription: TestTriggerSubscription) => ({
        id: subscription.id,
        userId: subscription.userId,
        connectedAccountId: subscription.connectedAccountId,
        triggerId: subscription.triggerId,
        config: subscription.config,
        status: subscription.status,
        pauseReason: subscription.pauseReason,
        // Like Gmail's trigger, a polled one: the gateway reports its first poll under `poll`.
        poll: { intervalSeconds: subscription.intervalSeconds, initialized: true, nextPollAt: 0 },
        lastError: null,
      });
      if (req.method === "GET" && !id) {
        const userId = url.searchParams.get("userId");
        const connectedAccountId = url.searchParams.get("connectedAccountId");
        json({
          success: true,
          data: [...triggerSubscriptions.values()]
            .filter(
              (subscription) =>
                (userId === null || subscription.userId === userId) &&
                (connectedAccountId === null ||
                  subscription.connectedAccountId === connectedAccountId),
            )
            .map(describe),
        });
        return;
      }
      if (req.method === "POST" && !id) {
        const input = z
          .object({
            userId: z.string(),
            connectedAccountId: z.string(),
            triggerId: z.string(),
            config: z.record(z.string(), z.unknown()),
            // Gmail's default and minimum.
            intervalSeconds: z.number().int().min(120).default(120),
          })
          .parse(payload);
        const key = String(req.headers["idempotency-key"] ?? "");
        const replayed = [...triggerSubscriptions.values()].find(
          (subscription) => subscription.idempotencyKey === key,
        );
        if (replayed) {
          json({ success: true, data: describe(replayed) });
          return;
        }
        if (control.triggerDeliveryUnavailable) {
          failure("trigger_delivery_unavailable", 409);
          return;
        }
        const account = accounts.get(input.connectedAccountId);
        if (!account || account.externalUserId !== input.userId) {
          failure("connected_account_not_found", 404);
          return;
        }
        triggerSubscriptionCount += 1;
        const subscription: TestTriggerSubscription = {
          ...input,
          id: `sub_${triggerSubscriptionCount}`,
          status: "active",
          pauseReason: null,
          idempotencyKey: key,
        };
        triggerSubscriptions.set(subscription.id, subscription);
        json({ success: true, data: describe(subscription) }, 201);
        return;
      }
      const subscription = triggerSubscriptions.get(id);
      if (!subscription) {
        failure("trigger_subscription_not_found", 404);
        return;
      }
      if (req.method === "PATCH") {
        const update = z
          .union([
            z.object({ status: z.enum(["active", "paused"]) }),
            z.object({ intervalSeconds: z.number().int() }),
          ])
          .parse(payload);
        if ("status" in update) {
          subscription.status = update.status;
          subscription.pauseReason = update.status === "paused" ? "manual" : null;
        } else if (update.intervalSeconds < 120) {
          // Gmail's minimum, refused as the gateway refuses it.
          failure("invalid_input", 400);
          return;
        } else {
          subscription.intervalSeconds = update.intervalSeconds;
        }
        json({ success: true, data: describe(subscription) });
        return;
      }
      if (req.method === "DELETE") {
        triggerSubscriptions.delete(id);
        json({ success: true, data: { id, deleted: true } });
        return;
      }
    }
    if (req.method === "DELETE" && route === "connected-accounts") {
      if (control.deleteFailure === "flat") {
        failure("rate_limited", 429);
        return;
      }
      const userId = url.searchParams.get("userId");
      const providerConfigId = url.searchParams.get("providerConfigId");
      const account = accounts.get(id);
      // Like the hosted gateway: only another user's account fails, so deleting again succeeds.
      if (
        account &&
        (userId !== account.externalUserId || providerConfigId !== account.providerConfigId)
      ) {
        failure("connected_account_not_found", 404);
        return;
      }
      if (account) {
        accounts.delete(id);
        deletions.push({
          connectedAccountId: id,
          externalUserId: account.externalUserId,
          providerConfigId: account.providerConfigId,
        });
      }
      json({ success: true, data: { connectedAccountId: id, deleted: true } });
      return;
    }
    if (route === "connected-accounts" && segments[5] === "profile") {
      const account = accounts.get(id);
      if (!account) {
        failure("connected_account_not_found", 404);
        return;
      }
      json({
        success: true,
        data: {
          connectedAccountId: id,
          externalUserId: control.profileUserId ?? account.externalUserId,
          service: account.service,
          profile: {
            id: "google-user",
            kind: "user",
            username: null,
            displayName: "Test Gmail User",
            avatarUrl: null,
            email: "gmail-user@example.test",
            metadata: {},
          },
          fetchedAt: 1234,
        },
      });
      return;
    }
    if (req.method === "POST" && route === "proxy") {
      const input = proxySchema.parse(payload);
      const account = accounts.get(input.connectedAccountId);
      if (
        !account ||
        input.userId !== account.externalUserId ||
        input.providerConfigId !== account.providerConfigId ||
        id !== account.service
      ) {
        failure("connected_account_not_found", 404);
        return;
      }
      if (
        !providerConfigs.find((config) => config.id === account.providerConfigId)?.proxyAvailable
      ) {
        failure("proxy_not_supported", 501);
        return;
      }
      const request = {
        ...input.request,
        service: id,
        connectedAccountId: input.connectedAccountId,
      };
      const answer = proxyHandler(request);
      if ("invalidInput" in answer) {
        json({ errorCode: "invalid_input", errorMessage: answer.invalidInput }, 400);
        return;
      }
      proxyRequests.push(request);
      json({
        success: true,
        data: answer,
        meta: { executionId: `proxy-execution-${proxyRequests.length}`, service: id },
      });
      return;
    }
    if (route === "actions") {
      const input = actionSchema.parse(payload);
      const account = accounts.get(input.connectedAccountId);
      if (
        !account ||
        input.userId !== account.externalUserId ||
        input.providerConfigId !== account.providerConfigId
      ) {
        failure("connected_account_not_found", 404);
        return;
      }
      // The gateway checks the input against the action's published schema before calling the
      // provider; this fake checks the required fields and constants of the actions it lists.
      const action = catalogActions.get(id);
      const inputProblem = action ? problemOfInput(action.inputSchema, input.input) : null;
      if (inputProblem !== null) {
        json({ errorCode: "invalid_input", errorMessage: inputProblem }, 400);
        return;
      }
      executions.push({
        externalUserId: input.userId,
        providerConfigId: input.providerConfigId,
        connectedAccountId: input.connectedAccountId,
        input: input.input,
      });
      if (control.actionFailure === "flat") {
        failure("credential_expired", 403);
        return;
      }
      if (control.actionFailure === "envelope") {
        json({ success: false, errorCode: "rate_limited", message: "Rate limit" }, 429);
        return;
      }
      if (control.actionFailure === "text") {
        res.writeHead(502).end("test-project-key upstream HTML error");
        return;
      }
      if (control.actionFailure === "malformed") {
        json({ success: true, data: { result: "wrong" } });
        return;
      }
      const handler = actionHandlers.get(id);
      const result = handler
        ? await handler(input.input, input.connectedAccountId)
        : { output: { threads: [], query: input.input["query"] } };
      if ("providerStatus" in result) {
        // The gateway reports the provider's own failure under the provider's HTTP status.
        failure("provider_error", result.providerStatus);
        return;
      }
      json({
        success: true,
        data: {
          executionId: `execution-${executions.length}`,
          actionId: id,
          output: result.output,
        },
      });
      return;
    }
    failure("not_found", 404);
  }
  const server = createServer((req, res) => {
    void handleRequest(req, res).catch(() => {
      res.writeHead(500).end("Test connector gateway request failed");
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    baseUrl: `${origin}/v1`,
    links,
    requests,
    accounts,
    providerConfigs,
    catalogActions,
    catalogProviders,
    actionHandlers,
    executions,
    proxyRequests,
    /** Answers the next proxied requests as the provider would. */
    answerProxy(
      handler: (request: ProjectConnectorTestProxyRequest) => ProjectConnectorTestProxyResult,
    ) {
      proxyHandler = handler;
    },
    deletions,
    control,
    triggerSubscriptions,
    /**
     * The `trigger.message` request the gateway would POST to the project's webhook for a
     * subscription, signed with the test secret. Pass an `eventId` again to redeliver.
     */
    async triggerDelivery(
      subscriptionId: string,
      payload: Record<string, unknown>,
      eventId: string | null = null,
    ) {
      const subscription = triggerSubscriptions.get(subscriptionId);
      if (!subscription) {
        throw new Error("Test trigger subscription does not exist");
      }
      deliveryCount += 1;
      const createdAt = Date.now();
      const body = JSON.stringify({
        id: eventId ?? `evt_test_${deliveryCount}`,
        type: "trigger.message",
        version: 1,
        createdAt,
        data: {
          subscriptionId,
          triggerId: subscription.triggerId,
          definitionVersion: 2,
          externalUserId: subscription.userId,
          connectedAccountId: subscription.connectedAccountId,
          providerConfigId: accounts.get(subscription.connectedAccountId)?.providerConfigId ?? "",
          service: subscription.triggerId.split(".")[0],
          payload,
        },
      });
      return {
        body,
        headers: {
          "content-type": "application/json",
          "x-oo-event": "trigger.message",
          "x-oo-signature": await signProjectConnectorWebhook({
            secret: PROJECT_CONNECTOR_TEST_WEBHOOK_SECRET,
            rawBody: body,
            timestampSeconds: Math.floor(createdAt / 1000),
          }),
        },
      };
    },
    /** Puts a downloaded file in transit, as a download action does, and returns its URL. */
    putInTransit(bytes: Uint8Array) {
      const path = `/transit/${transitFiles.size + 1}`;
      transitFiles.set(path, bytes);
      return `${origin}${path}`;
    },
    authorize(requestId: string, accountId: string) {
      const connection = requests.get(requestId);
      if (!connection) {
        throw new Error("Test connector request does not exist");
      }
      connection.status = "connected";
      connection.connectedAccountId = accountId;
      accounts.set(accountId, { ...connection });
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
    },
  };
}
