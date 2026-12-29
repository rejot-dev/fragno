import { z } from "zod";

import {
  Connector,
  ConnectorError,
  ProjectConnector,
  type ProjectApi,
  type ProjectCallOptions,
  type ProjectConnectorConfig,
} from "@oomol-lab/connector";

import {
  projectConnectorActionSchema,
  projectConnectorConnectionStateSchema,
  type projectConnectorConnectInputSchema,
  projectConnectorExecutionSchema,
  projectConnectorGatewayProviderConfigsSchema,
  projectConnectorHttpUrlSchema,
  projectConnectorProfileSchema,
  projectConnectorProviderCatalogSchema,
  type projectConnectorProxyRequestSchema,
  projectConnectorProxyResultSchema,
  projectConnectorTriggerSubscriptionStateSchema,
  type projectConnectorTriggerSubscriptionUpdateSchema,
  type ProjectConnectorConnectionState,
} from "./project-connector-contracts";

const projectConnectorConnectionRequestSchema = z
  .object({
    id: z.string().min(1),
    projectId: z.string().min(1),
    providerConfigId: z.string().min(1),
    externalUserId: z.string().min(1),
    service: z.string().min(1),
    connectionName: z.string().nullable(),
    authorizationUrl: projectConnectorHttpUrlSchema,
    expiresAt: z.string(),
  })
  .and(projectConnectorConnectionStateSchema);

/** The gateway's subscription; `lastError` may be a message or an object holding one. */
const projectConnectorGatewayTriggerSubscriptionSchema = z
  .object({
    id: z.string().min(1),
    status: z.string().min(1),
    pauseReason: z.string().nullish(),
    // Null for a push trigger, which the gateway does not poll.
    poll: z.object({ initialized: z.boolean(), intervalSeconds: z.number().int() }).nullable(),
    lastError: z.unknown(),
  })
  .transform(({ id, status, pauseReason, poll, lastError }) => ({
    id,
    state: projectConnectorTriggerSubscriptionStateSchema.parse({
      status,
      pauseReason: pauseReason ?? null,
      initialized: poll?.initialized ?? null,
      intervalSeconds: poll?.intervalSeconds ?? null,
      lastError: gatewayErrorMessage(lastError),
    }),
  }));

function gatewayErrorMessage(value: unknown): string | null {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "object" && value !== null && "message" in value) {
    return typeof value.message === "string" ? value.message : null;
  }
  return null;
}

const projectConnectorTriggerSubscriptionEnvelopeSchema = z.object({
  data: projectConnectorGatewayTriggerSubscriptionSchema,
});
const projectConnectorTriggerSubscriptionsEnvelopeSchema = z.object({
  data: z.array(projectConnectorGatewayTriggerSubscriptionSchema),
});
const PROJECT_CONNECTOR_TRIGGER_SUBSCRIPTION_PAGE_SIZE = 100;

const projectConnectorCallOptions = { retries: 0 } satisfies ProjectCallOptions;
// The gateway answers in a few seconds even with its whole catalog; a hung gateway should not hold
// a page for the SDK's default 30 seconds.
const PROJECT_CONNECTOR_TIMEOUT_MS = 10_000;
// A proxied answer can carry a file: Microsoft Graph returns a 25 MB attachment as about 34 MB of
// base64 in JSON, which takes longer than the gateway's own answers to come through two hops. The
// bound fails a larger answer before parsing it can exhaust a Worker's 128 MB.
const PROJECT_CONNECTOR_PROXY_TIMEOUT_MS = 120_000;
const PROJECT_CONNECTOR_PROXY_MAX_RESPONSE_BYTES = 48 * 1024 * 1024;
const projectConnectorDiscoveryEnvelopeSchema = z.object({
  success: z.literal(true),
  data: projectConnectorGatewayProviderConfigsSchema,
});

const projectConnectorAccountDeletionEnvelopeSchema = z.object({
  success: z.literal(true),
  data: z.object({ connectedAccountId: z.string().min(1), deleted: z.literal(true) }),
});

const projectConnectorProxyEnvelopeSchema = z.object({
  success: z.literal(true),
  data: z.object({
    status: z.number().int(),
    headers: z.record(z.string(), z.string()),
    data: z.unknown(),
    bodyEncoding: z.string().optional(),
  }),
  meta: z.object({ executionId: z.string().min(1), service: z.string().min(1) }),
});

const projectConnectorCatalogActionSchema = projectConnectorActionSchema.extend({
  description: z
    .string()
    .nullish()
    .transform((description) => description ?? null),
});

// The gateway also returns a description the SDK's ProviderMetadata type omits.
const projectConnectorCatalogProviderSchema = projectConnectorProviderCatalogSchema.extend({
  service: z.string().min(1),
  description: z
    .string()
    .nullish()
    .transform((description) => description || null),
});

const projectConnectorProvidersEnvelopeSchema = z.object({
  success: z.literal(true),
  data: z.array(
    projectConnectorCatalogProviderSchema.extend({ authTypes: z.array(z.string().min(1)) }),
  ),
});

type ProjectConnectorSdk = Pick<
  ProjectApi,
  "getConnectionRequest" | "getUserProfile" | "executeRaw"
> & {
  readonly connect: Pick<ProjectApi["connect"], "oauth">;
};

type CreateProjectConnectorSdk = (config: ProjectConnectorConfig) => ProjectConnectorSdk;

function createOomolProjectConnectorSdk(config: ProjectConnectorConfig): ProjectConnectorSdk {
  return new ProjectConnector({
    ...config,
    // The wrapper also avoids the SDK calling native Workers fetch with a transport receiver.
    fetch: fetchProjectConnectorWithoutRedirects,
  });
}

/** A safe SDK failure exposes its code, never its raw response data or project API key. */
export class ProjectConnectorClientError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(`Project Connector request failed: ${code} (HTTP ${status})`);
    this.name = "ProjectConnectorClientError";
  }
}

/**
 * The gateway refused an action's input, or an action it doesn't have, before calling the provider.
 * Its message names the problem, such as the field it rejected, so the caller can fix the input.
 */
export class ProjectConnectorInputError extends ProjectConnectorClientError {
  constructor(
    status: number,
    readonly problem: string,
  ) {
    super("invalid_input", status);
    this.message = `${this.message}: ${problem}`;
    this.name = "ProjectConnectorInputError";
  }
}

/** Server-only gateway credentials; null catalogApiKey disables action discovery, not account operations. */
export type ProjectConnectorClientConfig = {
  baseUrl: string;
  apiKey: string;
  catalogApiKey: string | null;
};

function parseProjectConnectorApiBaseUrl(value: string): string {
  const baseUrl = new URL(projectConnectorHttpUrlSchema.parse(value));
  const pathname = baseUrl.pathname.replace(/\/+$/, "");
  if (baseUrl.search || baseUrl.hash || pathname !== "/v1") {
    throw new Error("Project Connector baseUrl must be an origin followed by /v1");
  }
  baseUrl.pathname = pathname;
  return baseUrl.toString().replace(/\/$/, "");
}

function parseProjectConnectorApiKey(value: string): string {
  return z
    .string()
    .min(1)
    .regex(/^[^\s]+$/)
    .parse(value);
}

function projectConnectorClientErrorFromKnownFailure(
  error: unknown,
): ProjectConnectorClientError | null {
  if (error instanceof ProjectConnectorClientError) {
    return error;
  }
  if (error instanceof ConnectorError) {
    // The SDK wraps transport rejections as network errors; retain our safe redirect diagnosis.
    if (error.cause instanceof ProjectConnectorClientError) {
      return error.cause;
    }
    // Gateway messages never contain the project API key. Callers see a refused input's message,
    // which names what to fix; other messages stay in server logs.
    if (error.code === "invalid_input") {
      return new ProjectConnectorInputError(error.status, error.message);
    }
    console.warn("Project Connector gateway request failed", {
      code: error.code,
      status: error.status,
      message: error.message,
      requestId: error.requestId,
    });
    return new ProjectConnectorClientError(error.code, error.status);
  }
  return null;
}

async function callProjectConnector<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const knownFailure = projectConnectorClientErrorFromKnownFailure(error);
    if (knownFailure) {
      throw knownFailure;
    }
    throw error;
  }
}

function parseProjectConnectorResponse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ProjectConnectorClientError("invalid_response", 502);
  }
  return parsed.data;
}

async function fetchProjectConnectorWithoutRedirects(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): Promise<Response> {
  // Workers rejects redirect: "error" before sending the request. Manual mode keeps credentials
  // on the original host; reject redirects before interpreting the response body.
  const response = await globalThis.fetch(input, { ...init, redirect: "manual" });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    await response.body?.cancel();
    throw new ProjectConnectorClientError("unexpected_redirect", response.status);
  }
  return response;
}

type ProjectConnectorSaasRequest = {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  headers: Record<string, string>;
  /** A JSON document, sent with its content type; null sends no body. */
  body: string | null;
  timeoutMs: number;
};

/** Calls a SaaS route the SDK does not wrap; redirects must not forward the project key elsewhere. */
async function sendProjectConnectorSaas(
  config: Pick<ProjectConnectorClientConfig, "baseUrl" | "apiKey">,
  request: ProjectConnectorSaasRequest,
) {
  const signal = AbortSignal.timeout(request.timeoutMs);
  try {
    const response = await fetchProjectConnectorWithoutRedirects(
      `${config.baseUrl}/saas${request.path}`,
      {
        method: request.method,
        headers: {
          ...request.headers,
          ...(request.body === null ? {} : { "content-type": "application/json" }),
          authorization: `Bearer ${config.apiKey}`,
        },
        ...(request.body === null ? {} : { body: request.body }),
        signal,
      },
    );
    return { response, signal };
  } catch (cause) {
    if (signal.aborted) {
      throw new ProjectConnectorClientError("client_timeout", 0);
    }
    if (cause instanceof TypeError) {
      throw new ProjectConnectorClientError("client_network_error", 0);
    }
    throw cause;
  }
}

async function fetchProjectConnectorSaas<T>(
  config: Pick<ProjectConnectorClientConfig, "baseUrl" | "apiKey">,
  request: ProjectConnectorSaasRequest,
  envelopeSchema: z.ZodType<T>,
  maxResponseBytes: number | null,
): Promise<T> {
  const { response, signal } = await sendProjectConnectorSaas(config, request);
  return readProjectConnectorSaas(response, signal, envelopeSchema, maxResponseBytes);
}

/** Reads a body whole, refusing one larger than `maxBytes` before holding all of it. */
async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const tooLarge = () => new ProjectConnectorClientError("proxy_response_too_large", 502);
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) {
    return "";
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** Null `maxResponseBytes` reads the gateway's own answers, which it bounds, without a limit. */
async function readProjectConnectorSaas<T>(
  response: Response,
  signal: AbortSignal,
  envelopeSchema: z.ZodType<T>,
  maxResponseBytes: number | null,
): Promise<T> {
  let payload: unknown;
  try {
    payload =
      maxResponseBytes === null
        ? await response.json()
        : JSON.parse(await readBoundedText(response, maxResponseBytes));
  } catch (cause) {
    if (cause instanceof ProjectConnectorClientError) {
      throw cause;
    }
    if (signal.aborted) {
      throw new ProjectConnectorClientError("client_timeout", 0);
    }
    if (cause instanceof TypeError) {
      throw new ProjectConnectorClientError("client_network_error", 0);
    }
    if (!(cause instanceof SyntaxError)) {
      throw cause;
    }
    payload = null;
  }
  const failure = z
    .object({ errorCode: z.string().min(1), errorMessage: z.string().optional() })
    .safeParse(payload);
  // As for actions, callers see a refused input's message, which names what to fix.
  if (failure.success && failure.data.errorCode === "invalid_input" && failure.data.errorMessage) {
    throw new ProjectConnectorInputError(response.status, failure.data.errorMessage);
  }
  if (!response.ok || failure.success) {
    throw new ProjectConnectorClientError(
      failure.success
        ? failure.data.errorCode
        : response.status === 429
          ? "rate_limited"
          : "provider_error",
      response.status,
    );
  }
  return parseProjectConnectorResponse(envelopeSchema, payload);
}

async function fetchProjectConnectorProviderConfigs(
  config: Pick<ProjectConnectorClientConfig, "baseUrl" | "apiKey">,
) {
  // The SDK has no discovery method.
  const envelope = await fetchProjectConnectorSaas(
    config,
    {
      headers: {},
      method: "GET",
      path: "/oauth/provider-configs",
      body: null,
      timeoutMs: PROJECT_CONNECTOR_TIMEOUT_MS,
    },
    projectConnectorDiscoveryEnvelopeSchema,
    null,
  );
  return envelope.data;
}

/** Project Connector adapter with retries disabled and project keys confined to server requests. */
export function createProjectConnectorClient(
  config: ProjectConnectorClientConfig,
  createSdk: CreateProjectConnectorSdk = createOomolProjectConnectorSdk,
) {
  const apiKey = parseProjectConnectorApiKey(config.apiKey);
  const baseUrl = parseProjectConnectorApiBaseUrl(config.baseUrl);
  const client = createSdk({
    apiKey,
    baseUrl,
    maxRetries: 0,
    timeoutMs: PROJECT_CONNECTOR_TIMEOUT_MS,
  });
  // Project credentials and catalog credentials have different authority; never substitute one for the other.
  const catalog =
    config.catalogApiKey === null
      ? null
      : new Connector({
          apiKey: parseProjectConnectorApiKey(config.catalogApiKey),
          baseUrl,
          maxRetries: 0,
          timeoutMs: PROJECT_CONNECTOR_TIMEOUT_MS,
          fetch: fetchProjectConnectorWithoutRedirects,
        }).catalog;
  // The gateway serves its whole catalog unpaginated, well over a thousand providers, so the last
  // copy is kept and only revalidated by its ETag.
  let providerCatalog: {
    etag: string;
    providers: z.output<typeof projectConnectorProvidersEnvelopeSchema>["data"];
  } | null = null;

  return {
    /** Every provider in the gateway's catalog, read with the project key. */
    async listProviders() {
      const cached = providerCatalog;
      const { response, signal } = await sendProjectConnectorSaas(
        { apiKey, baseUrl },
        {
          method: "GET",
          path: "/providers",
          headers: cached ? { "if-none-match": cached.etag } : {},
          body: null,
          timeoutMs: PROJECT_CONNECTOR_TIMEOUT_MS,
        },
      );
      if (cached && response.status === 304) {
        await response.body?.cancel();
        return { providers: cached.providers };
      }
      const envelope = await readProjectConnectorSaas(
        response,
        signal,
        projectConnectorProvidersEnvelopeSchema,
        null,
      );
      const etag = response.headers.get("etag");
      providerCatalog = etag === null ? null : { etag, providers: envelope.data };
      return { providers: envelope.data };
    },
    async listProviderConfigs() {
      const discovery = await fetchProjectConnectorProviderConfigs({ apiKey, baseUrl });
      const services = [...new Set(discovery.providerConfigs.map((config) => config.service))];
      const catalogByService = new Map(
        catalog && services.length > 0
          ? parseProjectConnectorResponse(
              z.array(projectConnectorCatalogProviderSchema),
              await callProjectConnector(() =>
                catalog.providers({ service: services }, projectConnectorCallOptions),
              ),
            ).map(({ service, ...entry }) => [service, entry])
          : [],
      );
      return {
        projectId: discovery.projectId,
        providerConfigs: discovery.providerConfigs.map((config) => ({
          id: config.id,
          service: config.service,
          displayName: config.displayName,
          callbackUrl: config.callbackUrl,
          effectiveScopes: config.effectiveScopes,
          proxyAvailable: config.proxyAvailable,
          catalog: catalogByService.get(config.service) ?? null,
        })),
      };
    },
    async listProviderActions(providerConfigId: string) {
      const discovery = await fetchProjectConnectorProviderConfigs({ apiKey, baseUrl });
      const config = discovery.providerConfigs.find((config) => config.id === providerConfigId);
      if (!config) {
        return null;
      }
      const actions: z.output<typeof projectConnectorActionSchema>[] = [];
      if (config.actionIds.length > 0) {
        if (!catalog) {
          throw new ProjectConnectorClientError("catalog_not_configured", 503);
        }
        const serviceActions = parseProjectConnectorResponse(
          z
            .array(projectConnectorCatalogActionSchema)
            .refine(
              (actions) => new Set(actions.map((action) => action.id)).size === actions.length,
              "Catalog action IDs must be unique",
            ),
          await callProjectConnector(() =>
            catalog.actions(config.service, projectConnectorCallOptions),
          ),
        );
        const actionsById = new Map(serviceActions.map((action) => [action.id, action]));
        // Fetching the service catalog never expands this configuration's allowlist.
        for (const actionId of new Set(config.actionIds)) {
          const action = actionsById.get(actionId);
          if (!action) {
            throw new ProjectConnectorClientError("action_not_found", 502);
          }
          if (action.service !== config.service) {
            throw new ProjectConnectorClientError("action_identity_mismatch", 502);
          }
          actions.push(action);
        }
      }
      return {
        projectId: discovery.projectId,
        providerConfigId: config.id,
        proxyAvailable: config.proxyAvailable,
        actions,
      };
    },
    async check() {
      // The project API has no health endpoint. An authenticated lookup of a fresh,
      // nonexistent request must return connection_request_not_found, not Unauthorized.
      try {
        await client.getConnectionRequest(
          `fragno-check-${crypto.randomUUID()}`,
          projectConnectorCallOptions,
        );
      } catch (error) {
        const knownFailure = projectConnectorClientErrorFromKnownFailure(error);
        if (knownFailure?.status === 404 && knownFailure.code === "connection_request_not_found") {
          return { authenticated: true as const };
        }
        if (knownFailure) {
          throw knownFailure;
        }
        throw error;
      }
      throw new ProjectConnectorClientError("unexpected_health_response", 502);
    },
    async connect(
      externalUserId: string,
      input: z.infer<typeof projectConnectorConnectInputSchema>,
    ) {
      const request = await callProjectConnector(() =>
        client.connect.oauth(
          externalUserId,
          {
            ...("providerConfigId" in input
              ? { providerConfigId: input.providerConfigId }
              : { service: input.service }),
            connectionName: input.connectionName,
            returnUri: input.returnUri,
          },
          projectConnectorCallOptions,
        ),
      );
      return parseProjectConnectorResponse(projectConnectorConnectionRequestSchema, request);
    },
    /** Null when the gateway no longer knows the request, e.g. after it purged an abandoned one. */
    async getConnectionRequest(requestId: string) {
      let request: unknown;
      try {
        request = await callProjectConnector(() =>
          client.getConnectionRequest(requestId, projectConnectorCallOptions),
        );
      } catch (error) {
        if (
          error instanceof ProjectConnectorClientError &&
          error.status === 404 &&
          error.code === "connection_request_not_found"
        ) {
          return null;
        }
        throw error;
      }
      return parseProjectConnectorResponse(projectConnectorConnectionRequestSchema, request);
    },
    /**
     * Deletes the account's credential at the gateway; actions and profile reads then fail with
     * connected_account_not_found. The SDK has no deletion method. Deleting an account again, or one
     * the gateway never knew, also succeeds; another user's account fails.
     */
    async deleteAccount(account: { externalUserId: string; providerConfigId: string; id: string }) {
      const query = new URLSearchParams({
        providerConfigId: account.providerConfigId,
        userId: account.externalUserId,
      });
      const envelope = await fetchProjectConnectorSaas(
        { apiKey, baseUrl },
        {
          headers: {},
          method: "DELETE",
          path: `/connected-accounts/${encodeURIComponent(account.id)}?${query}`,
          body: null,
          timeoutMs: PROJECT_CONNECTOR_TIMEOUT_MS,
        },
        projectConnectorAccountDeletionEnvelopeSchema,
        null,
      );
      if (envelope.data.connectedAccountId !== account.id) {
        throw new ProjectConnectorClientError("account_identity_mismatch", 502);
      }
    },
    async getProfile(accountId: string) {
      const profile = await callProjectConnector(() =>
        client.getUserProfile(accountId, projectConnectorCallOptions),
      );
      return parseProjectConnectorResponse(projectConnectorProfileSchema, profile);
    },
    async execute(
      account: { externalUserId: string; providerConfigId: string; id: string },
      actionId: string,
      input: Record<string, unknown>,
    ) {
      const result = await callProjectConnector(() =>
        client.executeRaw(account.externalUserId, actionId, input, {
          providerConfigId: account.providerConfigId,
          connectedAccountId: account.id,
          retries: 0,
        }),
      );
      return parseProjectConnectorResponse(projectConnectorExecutionSchema, {
        executionId: result.executionId,
        actionId: result.actionId,
        output: result.data,
      });
    },
    /**
     * The account's trigger subscriptions at the gateway. One account holds a subscription per
     * trigger, so a page of 100 holds them all.
     */
    async listTriggerSubscriptions(account: { externalUserId: string; id: string }) {
      const query = new URLSearchParams({
        userId: account.externalUserId,
        connectedAccountId: account.id,
        limit: String(PROJECT_CONNECTOR_TRIGGER_SUBSCRIPTION_PAGE_SIZE),
      });
      const envelope = await fetchProjectConnectorSaas(
        { apiKey, baseUrl },
        {
          headers: {},
          method: "GET",
          path: `/trigger-subscriptions?${query}`,
          body: null,
          timeoutMs: PROJECT_CONNECTOR_TIMEOUT_MS,
        },
        projectConnectorTriggerSubscriptionsEnvelopeSchema,
        null,
      );
      return envelope.data;
    },
    /**
     * Subscribes the account to a trigger. The gateway replays the subscription a retry with the
     * same key created, so a lost answer never leaves a second, billed subscription.
     */
    async createTriggerSubscription(
      account: { externalUserId: string; id: string },
      subscription: {
        triggerId: string;
        config: Record<string, unknown>;
        idempotencyKey: string;
        intervalSeconds: number | null;
      },
    ) {
      const envelope = await fetchProjectConnectorSaas(
        { apiKey, baseUrl },
        {
          headers: { "idempotency-key": subscription.idempotencyKey },
          method: "POST",
          path: "/trigger-subscriptions",
          body: JSON.stringify({
            userId: account.externalUserId,
            connectedAccountId: account.id,
            triggerId: subscription.triggerId,
            config: subscription.config,
            ...(subscription.intervalSeconds === null
              ? {}
              : { intervalSeconds: subscription.intervalSeconds }),
          }),
          timeoutMs: PROJECT_CONNECTOR_TIMEOUT_MS,
        },
        projectConnectorTriggerSubscriptionEnvelopeSchema,
        null,
      );
      return envelope.data;
    },
    /**
     * Pauses or resumes a subscription, a paused one neither polling nor billing, or changes how
     * often a polled one polls, from its next poll.
     */
    async updateTriggerSubscription(
      subscriptionId: string,
      update: z.output<typeof projectConnectorTriggerSubscriptionUpdateSchema>,
    ) {
      const envelope = await fetchProjectConnectorSaas(
        { apiKey, baseUrl },
        {
          headers: {},
          method: "PATCH",
          path: `/trigger-subscriptions/${encodeURIComponent(subscriptionId)}`,
          body: JSON.stringify(update),
          timeoutMs: PROJECT_CONNECTOR_TIMEOUT_MS,
        },
        projectConnectorTriggerSubscriptionEnvelopeSchema,
        null,
      );
      if (envelope.data.id !== subscriptionId) {
        throw new ProjectConnectorClientError("subscription_identity_mismatch", 502);
      }
      return envelope.data;
    },
    /** Deletes a subscription; one the gateway no longer has counts as deleted, so retries are safe. */
    async deleteTriggerSubscription(subscriptionId: string) {
      try {
        await fetchProjectConnectorSaas(
          { apiKey, baseUrl },
          {
            headers: {},
            method: "DELETE",
            path: `/trigger-subscriptions/${encodeURIComponent(subscriptionId)}`,
            body: null,
            timeoutMs: PROJECT_CONNECTOR_TIMEOUT_MS,
          },
          z.unknown(),
          null,
        );
      } catch (cause) {
        if (cause instanceof ProjectConnectorClientError && cause.status === 404) {
          return;
        }
        throw cause;
      }
    },
    /**
     * Sends one request to the provider's own API as the account. The SDK's project API has no
     * proxy. An upstream error status is the provider's answer, not a failure of this call.
     */
    async proxy(
      account: { externalUserId: string; providerConfigId: string; id: string; service: string },
      request: z.output<typeof projectConnectorProxyRequestSchema>,
    ) {
      const { body } = request;
      const headers =
        body.type === "text" &&
        !Object.keys(request.headers).some((name) => name.toLowerCase() === "content-type")
          ? { ...request.headers, "content-type": "text/plain; charset=utf-8" }
          : request.headers;
      const envelope = await fetchProjectConnectorSaas(
        { apiKey, baseUrl },
        {
          headers: {},
          method: "POST",
          path: `/proxy/${encodeURIComponent(account.service)}`,
          body: JSON.stringify({
            providerConfigId: account.providerConfigId,
            userId: account.externalUserId,
            connectedAccountId: account.id,
            request: {
              endpoint: request.path,
              method: request.method,
              query: request.query,
              headers,
              ...(body.type === "empty" ? {} : { body: body.value }),
            },
          }),
          timeoutMs: PROJECT_CONNECTOR_PROXY_TIMEOUT_MS,
        },
        projectConnectorProxyEnvelopeSchema,
        PROJECT_CONNECTOR_PROXY_MAX_RESPONSE_BYTES,
      );
      if (envelope.meta.service !== account.service) {
        throw new ProjectConnectorClientError("proxy_identity_mismatch", 502);
      }
      if (envelope.data.bodyEncoding !== undefined) {
        throw new ProjectConnectorClientError("proxy_binary_response_unsupported", 502);
      }
      return parseProjectConnectorResponse(projectConnectorProxyResultSchema, {
        executionId: envelope.meta.executionId,
        status: envelope.data.status,
        headers: envelope.data.headers,
        body: projectConnectorProxyBody(envelope.data.headers, envelope.data.data),
      });
    },
  };
}

/** The gateway parses JSON answers and passes text as a string; its headers say which it read. */
function projectConnectorProxyBody(headers: Record<string, string>, data: unknown) {
  const contentType = Object.entries(headers).find(
    ([name]) => name.toLowerCase() === "content-type",
  )?.[1];
  const mediaType = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mediaType === "application/json" || mediaType.endsWith("+json")) {
    return { type: "json" as const, value: data ?? null };
  }
  if (data === undefined || data === null || data === "") {
    return { type: "empty" as const, value: null };
  }
  return typeof data === "string"
    ? { type: "text" as const, value: data }
    : { type: "json" as const, value: data };
}

/**
 * Pins the SDK response to the saved project, provider, user, and request identity. A request the
 * gateway no longer knows can never complete, so it confirms as expired.
 */
export function confirmProjectConnectorRequest(
  expected: {
    id: string;
    projectId: string;
    providerConfigId: string;
    externalUserId: string;
    service: string;
    connectionName: string;
  },
  actual: Awaited<
    ReturnType<ReturnType<typeof createProjectConnectorClient>["getConnectionRequest"]>
  >,
): ProjectConnectorConnectionState {
  if (actual === null) {
    return { status: "expired" };
  }
  if (
    actual.id !== expected.id ||
    actual.projectId !== expected.projectId ||
    actual.providerConfigId !== expected.providerConfigId ||
    actual.externalUserId !== expected.externalUserId ||
    actual.service !== expected.service ||
    actual.connectionName !== expected.connectionName
  ) {
    throw new ProjectConnectorClientError("connection_identity_mismatch", 502);
  }
  if (actual.status === "initiated" || actual.status === "expired") {
    return { status: actual.status };
  }
  if (actual.status === "connected") {
    return { status: "connected", connectedAccountId: actual.connectedAccountId };
  }
  return { status: "failed", errorCode: actual.errorCode, errorMessage: actual.errorMessage };
}
