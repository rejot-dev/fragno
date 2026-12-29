import { apiRequestInputSchema, apiRequestOutputSchema } from "@fragno-dev/api-fragment/types";
import { createRouteCaller } from "@fragno-dev/core/api";
import {
  projectConnectorNamedConnectionSchema,
  projectConnectorProxyRequestSchema,
  type ProjectConnectorConnectionState,
  type projectConnectorAccountSchema,
  type projectConnectorConnectionSchema,
} from "@fragno-dev/project-connector-fragment/contracts";
import { backofficeApiV0 } from "@leyway/api/v0";
import { blobKeySchema } from "@leyway/api/v0/blobs";
import type { IntegrationInspection, IntegrationSetupProgress } from "@leyway/api/v0/integrations";
import { jsonValueSchema, type JsonValue } from "@leyway/api/v0/shared/json";
import {
  BACKOFFICE_PERMISSION,
  type BackofficePermissionRequirement,
} from "@leyway/api/v0/shared/permissions";
import { z } from "zod";

import { authorizedBackofficeObjectHttp } from "@/backoffice-runtime/authorized-object-http";
import {
  BackofficeUnavailableError,
  isBackofficeForbiddenError,
} from "@/backoffice-runtime/kernel";
import { BackofficeOperationError } from "@/backoffice-runtime/operation-error";
import { backofficePublicScopePathSegment } from "@/backoffice-runtime/route-scope";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import type { ProjectConnectorFragment } from "@/fragno/project-connector";
import {
  projectConnectorPublicAddress,
  projectConnectorReturnUri,
} from "@/fragno/scoped-public-fragment-routes";

import {
  isSuccessStatus,
  NotConfiguredError,
  throwOnBackofficeRouteAuthorizationError,
  throwOnRouteRuntimeError,
} from "../../runtime-errors";
import { createBlobsRuntime } from "../blobs-runtime";
import {
  connectorOAuthReturnSegment,
  decodeConnectorConnectionLocalId,
  encodeConnectorConnectionId,
} from "./connector-connection-id";
import { connectorTriggerActions } from "./connector-trigger-actions";
import type { IntegrationSetupOperation } from "./integration-contracts";
import { connectionStateOfInspection } from "./integration-events";
import {
  checkedIntegrationActionDefinition,
  type IntegrationActionImplementation,
  type IntegrationContext,
  type IntegrationImplementation,
} from "./integration-implementation";

type ConnectorRuntime = Pick<BackofficeRuntimeServices, "objects" | "config">;
type ConnectorAccount = z.output<typeof projectConnectorAccountSchema>;
type ConnectorRequest = z.output<typeof projectConnectorConnectionSchema>;
type ConnectorAddress = ReturnType<typeof decodeConnectorConnectionLocalId>;
const connectorSetupInputSchema = z.strictObject({
  start: z.literal(true).describe("Explicitly start OAuth for this named connection."),
  connectionName: projectConnectorNamedConnectionSchema.shape.connectionName
    .optional()
    .describe(
      "Start under this name instead, such as for another account of the same service; the progress names that connection.",
    ),
  returnTo: z
    .enum(["integrations", "connect"])
    .default("integrations")
    .describe(
      "Where the browser lands after consent: the Integrations page, or the Connect wizard that started it.",
    ),
  returnOrigin: z
    .string()
    .nullable()
    .default(null)
    .describe(
      "The app origin the browser started on, which consent returns to; null for Leyway's public origin.",
    ),
});
const connectorProfileCheck = { id: "account.profile", label: "Read provider profile" };
// The API source's request, so agents write every custom HTTP call the same way. The gateway sets
// the time a request may take, and forwards only JSON values.
const connectorRequestInputSchema = z.strictObject({
  ...apiRequestInputSchema.omit({ timeoutMs: true }).shape,
  body: projectConnectorProxyRequestSchema.shape.body,
});
const connectorRequestActionId = "request";
const CONNECTOR_TRIGGER_ACTION_PREFIX = "triggers.";
const connectorRequestActionDefinition = checkedIntegrationActionDefinition({
  id: connectorRequestActionId,
  label: "Send HTTP request",
  description:
    "Send one HTTP request to the provider's own API as the connected account, for what its other actions do not cover. The path is relative to the provider's API base URL, such as /me/messages for Outlook on Microsoft Graph; the gateway adds the account's credentials, so send no Authorization header. Upstream errors are returned in the result envelope. JSON and text answers only.",
  input: connectorRequestInputSchema,
  output: apiRequestOutputSchema,
});

// The gateway answers a file download, such as an email attachment, with a transit file: a URL
// anyone holding it can GET the bytes from, described by its MIME type and size.
const transitFileOutputSchema = z.looseObject({
  transitUrl: z.url(),
  mimeType: z.string().min(1),
  sizeBytes: z.int().nonnegative(),
});
const transitFileFields = Object.keys(transitFileOutputSchema.shape);
// A download names the blob it stores the file as, in place of handing out the transit URL.
const blobKeyField = "blobKey";
type JsonSchemaObject = {
  type?: unknown;
  properties?: Record<string, unknown>;
  required?: string[];
  [keyword: string]: unknown;
};

function answersWithTransitFile(outputSchema: JsonSchemaObject): boolean {
  return transitFileFields.every((field) => outputSchema.required?.includes(field));
}

/**
 * A catalog download as agents see it: it takes the blob key to store the file as, and returns that
 * blob where the gateway returns the transit URL.
 */
function downloadActionDefinition(action: {
  id: string;
  name: string;
  description: string | null;
  inputSchema: JsonSchemaObject;
  outputSchema: JsonSchemaObject;
}) {
  const { inputSchema, outputSchema } = action;
  if (inputSchema.type !== "object" || inputSchema.properties?.[blobKeyField] !== undefined) {
    throw new Error(`Connector integration cannot add a blob key to ${action.id}'s input.`);
  }
  const { transitUrl: _transitUrl, ...outputProperties } = outputSchema.properties ?? {};
  return {
    id: action.id,
    label: action.name,
    description: [
      action.description,
      `Leyway stores the file as the blob at ${blobKeyField}, replacing the blob there, and returns it as blob; read it with blobs.*.`,
    ]
      .filter(Boolean)
      .join(" "),
    validation: { kind: "input-checked" } as const,
    inputSchema: {
      ...inputSchema,
      properties: {
        ...inputSchema.properties,
        [blobKeyField]: z.toJSONSchema(
          blobKeySchema.describe(
            "The key of this scope's blob to store the file as, such as mail/invoice.pdf.",
          ),
          { io: "input" },
        ),
      },
      required: [...(inputSchema.required ?? []), blobKeyField],
    },
    outputSchema: {
      ...outputSchema,
      properties: {
        ...outputProperties,
        blob: z.toJSONSchema(backofficeApiV0.operations["blobs.write"].output),
      },
      required: [
        ...(outputSchema.required ?? []).filter((field) => field !== "transitUrl"),
        "blob",
      ],
    },
  };
}

function inspectConnectorAccount(account: ConnectorAccount | null): IntegrationInspection {
  return {
    configuration: account
      ? { status: "configured" }
      : { status: "missing", missingFields: ["connectedAccount"] },
    authorization: { status: account ? "available" : "missing" },
    checks: [
      {
        ...connectorProfileCheck,
        status: "not-checked",
        reason: account
          ? "No retained live provider profile check is available."
          : "Complete OAuth consent before checking the provider profile.",
      },
    ],
    nextSteps: account ? [] : ["Start OAuth setup and complete browser consent."],
  };
}

/** Why the name's latest attempt left it without an account; null when it was never started. */
function describeEndedAttempt(request: ConnectorRequest | null): string | null {
  if (!request) {
    return null;
  }
  switch (request.state.status) {
    case "initiated":
      return null;
    case "failed": {
      const { errorCode, errorMessage } = request.state;
      const code = errorCode ? ` (${errorCode})` : "";
      return `The last OAuth attempt failed${code}${errorMessage ? `: ${errorMessage.replace(/\.$/, "")}` : ""}.`;
    }
    case "expired":
      return "The last OAuth attempt expired before consent completed.";
    case "connected":
      return "Earlier consent no longer has an account under this name.";
    default:
      throw new Error("Connector integration OAuth state is unsupported.", {
        cause: request.state satisfies never,
      });
  }
}

function startInstructions(reason: string | null) {
  return [
    reason,
    reason
      ? "Submit { start: true } to start a new OAuth attempt; it replaces the earlier ones."
      : "Submit { start: true } to start OAuth.",
    "Provider credentials and browser consent remain with the source.",
  ]
    .filter((part) => part !== null)
    .join(" ");
}

/** True when every value the schema accepts is an object, including unions of object variants. */
function describesOnlyObjects(schema: unknown): boolean {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    return false;
  }
  const { type, oneOf, anyOf } = schema as Record<string, unknown>;
  if (type === "object" || (Array.isArray(type) && type.length === 1 && type[0] === "object")) {
    return true;
  }
  if (type !== undefined) {
    return false;
  }
  // Catalogs publish discriminated inputs, such as Notion's update_page_markdown, as a root union.
  const variants = oneOf ?? anyOf;
  return Array.isArray(variants) && variants.length > 0 && variants.every(describesOnlyObjects);
}

/** The scope's Connector object, which in an organization serves only the catalog. */
function createConnectorObjectAccess(runtime: ConnectorRuntime, context: IntegrationContext) {
  if (!runtime.config.bindings.projectConnector) {
    throw new BackofficeUnavailableError("Connector integration object binding is unavailable.");
  }
  const object = context.kernel.scoped(
    "PROJECT_CONNECTOR",
    context.execution.scope,
    runtime.objects.projectConnector,
  );
  const transport = authorizedBackofficeObjectHttp(object.http, context.execution);
  const callRoute = createRouteCaller<ProjectConnectorFragment>({
    baseUrl: "https://project-connector.do",
    mountRoute: "/api/project-connector",
    fetch: transport.fetch.bind(transport),
  });
  function invoke<TResult>(
    operation: BackofficePermissionRequirement,
    resource: Record<string, string>,
    execute: () => Promise<TResult>,
  ) {
    return context.kernel.invoke({
      execution: context.execution,
      operation,
      resource: { capabilityId: "connector", ...resource },
      execute,
    });
  }
  function isNotConfigured(response: Awaited<ReturnType<typeof callRoute>>): boolean {
    return (
      response.type === "error" &&
      response.status === 400 &&
      z.object({ code: z.literal("NOT_CONFIGURED") }).safeParse(response.error).success
    );
  }
  function isAmbiguous(response: Awaited<ReturnType<typeof callRoute>>): boolean {
    return (
      response.type === "error" &&
      response.status === 409 &&
      z.object({ code: z.literal("CONNECTION_AMBIGUOUS") }).safeParse(response.error).success
    );
  }
  function fail(response: Awaited<ReturnType<typeof callRoute>>): never {
    return throwOnRouteRuntimeError(response, {
      runtimeLabel: "Connector integration",
      label: "Connector source operation",
      notConfiguredMessage: "Connector is not configured.",
    });
  }
  async function catalog() {
    const response = await invoke(BACKOFFICE_PERMISSION.connections.read, {}, () =>
      callRoute("GET", "/providers"),
    );
    if (response.type === "json" && isSuccessStatus(response.status)) {
      return response.data.providers;
    }
    return fail(response);
  }
  return { callRoute, invoke, fail, isNotConfigured, isAmbiguous, catalog };
}

export type ConnectorObjectAccess = ReturnType<typeof createConnectorObjectAccess>;

/** Provider accounts are user-owned, so everything but the catalog needs a user scope. */
function createConnectorAccess(runtime: ConnectorRuntime, context: IntegrationContext) {
  if (context.execution.scope.kind !== "user") {
    throw new BackofficeUnavailableError("Connector integration requires a user scope.");
  }
  const objectAccess = createConnectorObjectAccess(runtime, context);
  const { callRoute, invoke, fail, isNotConfigured } = objectAccess;
  async function providers() {
    const response = await invoke(BACKOFFICE_PERMISSION.connections.read, {}, () =>
      callRoute("GET", "/provider-configs"),
    );
    if (response.type === "json" && isSuccessStatus(response.status)) {
      return response.data;
    }
    return fail(response);
  }
  function namedAccount(selector: z.output<typeof projectConnectorNamedConnectionSchema>) {
    return invoke(BACKOFFICE_PERMISSION.connections.read, selector, () =>
      callRoute("GET", "/accounts/by-name", { query: selector }),
    );
  }
  function namedRequest(selector: z.output<typeof projectConnectorNamedConnectionSchema>) {
    return invoke(BACKOFFICE_PERMISSION.connections.manage, selector, () =>
      callRoute("GET", "/connection-requests/by-name", { query: selector }),
    );
  }
  function currentRequestsPage(cursor: string | null) {
    return invoke(BACKOFFICE_PERMISSION.connections.manage, {}, () =>
      callRoute("GET", "/connection-requests/current", {
        query: cursor === null ? {} : { cursor },
      }),
    );
  }
  /** Every saved request across names, pending, ended, and confirmed alike. */
  async function currentRequests(): Promise<ConnectorRequest[]> {
    const requests: ConnectorRequest[] = [];
    let cursor: string | null = null;
    do {
      const response = await currentRequestsPage(cursor);
      if (cursor === null && isNotConfigured(response)) {
        return [];
      }
      if (response.type !== "json" || !isSuccessStatus(response.status)) {
        return fail(response);
      }
      requests.push(...response.data.requests);
      cursor = response.data.cursor;
    } while (cursor !== null);
    return requests;
  }
  /** Checking never creates consent; the native refresh confirms and persists only gateway evidence. */
  function refresh(requestId: string) {
    return invoke(BACKOFFICE_PERMISSION.connections.manage, { requestId }, () =>
      callRoute("POST", "/connection-requests/:requestId/refresh", {
        pathParams: { requestId },
      }),
    );
  }
  return {
    ...objectAccess,
    providers,
    namedAccount,
    namedRequest,
    currentRequests,
    refresh,
  };
}

/**
 * Confirms a name's pending consent with the gateway, as a setup check would, so that returning
 * from the provider binds the account without another check. Returns the name's attempt state, or
 * null when the name has no single attempt.
 */
export async function confirmConnectorConsent({
  runtime,
  context,
  address,
}: {
  runtime: ConnectorRuntime;
  context: IntegrationContext;
  address: ConnectorAddress;
}): Promise<ProjectConnectorConnectionState | null> {
  if (context.execution.scope.kind !== "user" || !runtime.config.bindings.projectConnector) {
    return null;
  }
  const access = createConnectorAccess(runtime, context);
  const [, projectId, providerConfigId, connectionName] = address;
  const saved = await access.namedRequest({ projectId, providerConfigId, connectionName });
  if (access.isNotConfigured(saved) || access.isAmbiguous(saved)) {
    return null;
  }
  if (saved.type !== "json" || !isSuccessStatus(saved.status)) {
    return access.fail(saved);
  }
  const { request } = saved.data;
  if (request?.state.status !== "initiated") {
    return request?.state ?? null;
  }
  const refreshed = await access.refresh(request.id);
  if (refreshed.type !== "json" || !isSuccessStatus(refreshed.status)) {
    return access.fail(refreshed);
  }
  return refreshed.data.state;
}

/**
 * Every provider the Connector's catalog lists, configured for this project or not; empty when the
 * Connector is unavailable. Discovery offers only the configured ones, so agents never read the
 * whole catalog. Organizations read it too, though only a user scope can sign in to a provider.
 */
export async function listConnectorCatalog({
  runtime,
  context,
}: {
  runtime: ConnectorRuntime;
  context: IntegrationContext;
}) {
  const { kind } = context.execution.scope;
  if ((kind !== "user" && kind !== "org") || !runtime.config.bindings.projectConnector) {
    return [];
  }
  try {
    return await createConnectorObjectAccess(runtime, context).catalog();
  } catch (cause) {
    if (cause instanceof NotConfiguredError) {
      return [];
    }
    throw cause;
  }
}

/** Projects user-owned OAuth requests and accounts without owning credentials or current-selection state. */
export function createConnectorIntegration({
  runtime,
  nowEpochMs,
}: {
  runtime: ConnectorRuntime;
  nowEpochMs: () => number;
}): IntegrationImplementation {
  /**
   * Brings a name to a confirmed account. A start replaces the name's earlier attempts, and once
   * it confirms, its account replaces the name's others. Reconfigure consents again for a name that
   * has an account; setup reports such a name ready.
   */
  async function runNamedSetup(
    context: IntegrationContext,
    address: ConnectorAddress,
    operation: IntegrationSetupOperation,
    mode: "setup" | "reconfigure",
  ): Promise<IntegrationSetupProgress> {
    const connectionId = encodeConnectorConnectionId(address);
    // Invalid input never selects a connection, not even this one.
    const input =
      operation.kind === "input" ? connectorSetupInputSchema.parse(operation.input) : null;
    if (context.execution.scope.kind !== "user" || !runtime.config.bindings.projectConnector) {
      return {
        connectionId,
        status: "blocked",
        reason: "Connector requires an available user-owned configuration store.",
      };
    }
    const [, projectId, providerConfigId, connectionName] = address;
    // Setup input can name another connection of the same provider, which setup continues at.
    if (input?.connectionName !== undefined && input.connectionName !== connectionName) {
      if (mode === "reconfigure") {
        throw new Error(
          "Connector reconfigure keeps the connection name; set up the other name instead.",
        );
      }
      return await runNamedSetup(
        context,
        ["named", projectId, providerConfigId, input.connectionName],
        {
          kind: "input",
          input: { start: true, returnTo: input.returnTo, returnOrigin: input.returnOrigin },
        },
        mode,
      );
    }
    const access = createConnectorAccess(runtime, context);
    const selector = { projectId, providerConfigId, connectionName };
    const accountResponse = await access.namedAccount(selector);
    if (access.isNotConfigured(accountResponse)) {
      return {
        connectionId,
        status: "blocked",
        reason:
          "Connector must be configured through its existing server configuration before OAuth setup.",
      };
    }
    let account: ConnectorAccount | null = null;
    let ambiguity: string | null = null;
    if (accountResponse.type === "json" && isSuccessStatus(accountResponse.status)) {
      account = accountResponse.data.account;
    } else if (access.isAmbiguous(accountResponse)) {
      ambiguity = "This name matches several accounts.";
    } else {
      return access.fail(accountResponse);
    }
    const saved = await access.namedRequest(selector);
    let request: ConnectorRequest | null = null;
    if (saved.type === "json" && isSuccessStatus(saved.status)) {
      request = saved.data.request;
    } else if (access.isAmbiguous(saved)) {
      ambiguity ??= "This name matches several OAuth attempts.";
    } else {
      return access.fail(saved);
    }
    if (request?.state.status === "initiated") {
      const refreshed = await access.refresh(request.id);
      if (refreshed.type !== "json" || !isSuccessStatus(refreshed.status)) {
        throwOnBackofficeRouteAuthorizationError(refreshed);
        return {
          connectionId,
          status: "blocked",
          reason: `Connector OAuth confirmation failed (HTTP ${refreshed.status}). The saved request has not been replaced.`,
        };
      }
      request = refreshed.data;
      if (request.state.status === "initiated") {
        // Serial starts reuse the pending link instead of abandoning it.
        return {
          connectionId,
          status: "needs-authorization",
          instructions:
            "Complete browser consent, then check setup again to confirm it with the gateway.",
          authorizationUrl: request.authorizationUrl,
        };
      }
      if (request.state.status === "connected") {
        // The refresh bound the account under this name, replacing any other.
        return { connectionId, status: "ready" };
      }
    }
    if (account && mode === "setup") {
      return { connectionId, status: "ready" };
    }
    const reason = account
      ? [
          request?.state.status === "connected" ? null : describeEndedAttempt(request),
          "The current account stays usable until new consent confirms and replaces it.",
        ]
          .filter((part) => part !== null)
          .join(" ")
      : (ambiguity ?? describeEndedAttempt(request));

    const discovery = await access.providers();
    const provider = discovery.providerConfigs.find(
      (provider) => provider.id === selector.providerConfigId,
    );
    if (discovery.projectId !== selector.projectId || !provider) {
      return {
        connectionId,
        status: "blocked",
        reason: "Connector named setup target does not match the configured project and provider.",
      };
    }
    if (input === null) {
      return {
        connectionId,
        status: "needs-input",
        instructions: startInstructions(reason),
        inputSchema: z.toJSONSchema(connectorSetupInputSchema, { io: "input" }),
        secretFields: [],
      };
    }
    // Consent returns to the origin the browser started on, so it keeps that origin's session; only
    // the app's own origins qualify.
    if (input.returnOrigin !== null && !runtime.config.appOrigins.includes(input.returnOrigin)) {
      return {
        connectionId,
        status: "blocked",
        reason: `${input.returnOrigin} is not an origin Leyway serves its app on.`,
      };
    }
    // The return names this connection, so it confirms this attempt alone.
    const returnUri = projectConnectorReturnUri({
      oauthRedirectUri: projectConnectorPublicAddress(
        input.returnOrigin ?? runtime.config.appBaseUrl ?? undefined,
        backofficePublicScopePathSegment(context.execution.scope),
      ).oauthRedirectUri,
      returnSegment: connectorOAuthReturnSegment(address),
      returnTo: input.returnTo,
    });
    const started = await access.invoke(BACKOFFICE_PERMISSION.connections.manage, selector, () =>
      access.callRoute("POST", "/connection-requests", {
        body: {
          providerConfigId: selector.providerConfigId,
          connectionName: selector.connectionName,
          returnUri,
          replace: true,
        },
      }),
    );
    if (started.type !== "json" || !isSuccessStatus(started.status)) {
      return access.fail(started);
    }
    if (
      started.data.projectId !== selector.projectId ||
      started.data.providerConfigId !== selector.providerConfigId ||
      started.data.connectionName !== selector.connectionName ||
      started.data.service !== provider.service
    ) {
      throw new Error(
        "Connector integration OAuth response does not match the named setup target.",
      );
    }
    return {
      connectionId,
      status: "needs-authorization",
      instructions:
        "Complete browser consent, then check setup again to confirm it with the gateway.",
      authorizationUrl: started.data.authorizationUrl,
    };
  }

  return {
    connectionIds: [{ kind: "namespace", namespace: "connector" }],
    setup: {
      kind: "supported",
      run: (context, { localId, operation }) =>
        runNamedSetup(context, decodeConnectorConnectionLocalId(localId), operation, "setup"),
    },
    reconfigure: {
      kind: "supported",
      run: (context, { localId, operation }) =>
        runNamedSetup(context, decodeConnectorConnectionLocalId(localId), operation, "reconfigure"),
    },
    disconnect: {
      kind: "supported",
      async run(context, { localId }) {
        const address = decodeConnectorConnectionLocalId(localId);
        const [, projectId, providerConfigId, connectionName] = address;
        const selector = { projectId, providerConfigId, connectionName };
        const access = createConnectorAccess(runtime, context);
        const response = await access.invoke(
          BACKOFFICE_PERMISSION.connections.manage,
          selector,
          () => access.callRoute("DELETE", "/connections/by-name", { query: selector }),
        );
        if (response.type !== "json" || !isSuccessStatus(response.status)) {
          return access.fail(response);
        }
        return {
          connectionId: encodeConnectorConnectionId(address),
          status: response.data.deleted ? "disconnected" : "not-configured",
        };
      },
    },
    async discover(context) {
      if (context.execution.scope.kind !== "user" || !runtime.config.bindings.projectConnector) {
        return [];
      }
      const access = createConnectorAccess(runtime, context);
      let discovery;
      try {
        discovery = await access.providers();
      } catch (cause) {
        // An unconfigured source has no authoritative service identities to publish.
        if (cause instanceof NotConfiguredError) {
          return [];
        }
        throw cause;
      }
      // Names already started, pending or ended, are setup targets too. Reading requests needs
      // connections.manage; without it, discovery offers only the preassigned names.
      let started: ConnectorRequest[] = [];
      try {
        started = await access.currentRequests();
      } catch (cause) {
        if (!isBackofficeForbiddenError(cause)) {
          throw cause;
        }
      }
      // Every configuration of a service carries the same catalog entry.
      const catalogByService = new Map(
        discovery.providerConfigs.map((provider) => [provider.service, provider.catalog]),
      );
      return [...catalogByService].map(([service, catalog]) => {
        // The catalog's own description leads, so short previews show what the service is. Its
        // descriptions are phrases without a closing period.
        const summary = catalog?.description
          ? catalog.description.replace(/\.?$/, ".")
          : `OAuth connections for ${service} using this user's configured project providers.`;
        return {
          id: service,
          label: catalog?.displayName ?? service,
          description: `${summary} Targets name the default connection and every name already started; to connect another account, submit { start: true, connectionName } to a target's setup.`,
          iconUrl: catalog?.iconUrl ?? null,
          categories:
            catalog?.categories.map(({ id, displayName }) => ({ id, label: displayName })) ?? [],
          connectionCardinality: "multiple",
          availability: { status: "available" },
          // This preassigned source name makes a concrete setup target available before OAuth assigns an account ID.
          setupTargets: discovery.providerConfigs
            .filter((provider) => provider.service === service)
            .flatMap((provider) => {
              const names = new Set([service]);
              for (const request of started) {
                if (
                  request.projectId === discovery.projectId &&
                  request.providerConfigId === provider.id
                ) {
                  names.add(request.connectionName);
                }
              }
              return [...names].map((name) => ({
                kind: "connection" as const,
                connectionId: encodeConnectorConnectionId([
                  "named",
                  discovery.projectId,
                  provider.id,
                  name,
                ]),
              }));
            }),
          automationEvents: [],
        };
      });
    },
    async list(context, cursor) {
      if (context.execution.scope.kind !== "user" || !runtime.config.bindings.projectConnector) {
        return { connections: [], cursor: null };
      }
      const access = createConnectorAccess(runtime, context);
      const response = await access.invoke(BACKOFFICE_PERMISSION.connections.read, {}, () =>
        access.callRoute("GET", "/accounts", { query: cursor === null ? {} : { cursor } }),
      );
      if (cursor === null && access.isNotConfigured(response)) {
        return { connections: [], cursor: null };
      }
      if (response.type !== "json" || !isSuccessStatus(response.status)) {
        return access.fail(response);
      }
      return {
        connections: response.data.accounts.map((account) => ({
          // The named setup address also keys connection events.
          connectionId: encodeConnectorConnectionId([
            "named",
            account.projectId,
            account.providerConfigId,
            account.connectionName,
          ]),
          integrationId: account.service,
          name: account.connectionName,
          authMethod: "oauth",
          ...inspectConnectorAccount(account),
          configuration: { status: "configured" },
        })),
        cursor: response.data.cursor,
      };
    },
    async resolve(context, localId) {
      const address = decodeConnectorConnectionLocalId(localId);
      const access = createConnectorAccess(runtime, context);
      const [, projectId, providerConfigId, name] = address;
      const response = await access.namedAccount({
        projectId,
        providerConfigId,
        connectionName: name,
      });
      if (response.type !== "json" || !isSuccessStatus(response.status)) {
        return access.fail(response);
      }
      const account = response.data.account;
      let service: string;
      if (account) {
        service = account.service;
      } else {
        const discovery = await access.providers();
        const provider = discovery.providerConfigs.find(
          (provider) => provider.id === providerConfigId,
        );
        if (discovery.projectId !== projectId || !provider) {
          throw new Error("Connector integration named connection not found.");
        }
        service = provider.service;
      }
      // Connector checks the input against the action's published schema itself, so running an
      // action skips fetching the catalog, which takes as long as the action.
      async function runAction(actionId: string, input: JsonValue): Promise<JsonValue> {
        if (!account) {
          throw new Error(
            "Connector integration requires a confirmed account before action execution.",
          );
        }
        // The route refuses another service's action as a bad request; to the caller it's
        // simply not one of this connection's actions.
        if (!actionId.startsWith(`${service}.`)) {
          throw new BackofficeOperationError("not_found", "Integrations action not found.");
        }
        const values = z.record(z.string(), jsonValueSchema).parse(input);
        const result = await access.invoke(
          BACKOFFICE_PERMISSION.integrations.execute,
          { accountId: account.id, actionId },
          () =>
            access.callRoute("POST", "/accounts/:accountId/actions/:actionId", {
              pathParams: { accountId: account.id, actionId },
              body: { input: values },
            }),
        );
        if (result.type !== "json" || !isSuccessStatus(result.status)) {
          return access.fail(result);
        }
        if (result.data.actionId !== actionId) {
          throw new Error("Connector integration action response has a different action identity.");
        }
        return jsonValueSchema.parse(result.data.output);
      }
      /**
       * Runs a download and streams its transit file into the blob it names, so the file passes
       * through neither the run nor memory, and its unauthenticated URL never reaches the caller.
       */
      async function runDownload(actionId: string, input: JsonValue): Promise<JsonValue> {
        if (!runtime.config.bindings.blobs) {
          throw new BackofficeUnavailableError(
            "Connector integration cannot store downloads: blobs are unavailable.",
          );
        }
        const { [blobKeyField]: blobKey, ...values } = z
          .looseObject({ [blobKeyField]: blobKeySchema })
          .parse(input);
        const blobs = createBlobsRuntime({
          object: () =>
            context.kernel.scoped("BLOBS", context.execution.scope, runtime.objects.blobs).http,
          // A download only writes this scope's own blobs.
          shares: null,
          sharingObject: (scope) =>
            context.kernel.scoped("BLOBS", scope, runtime.objects.blobs).http,
        });
        return await access.invoke(BACKOFFICE_PERMISSION.upload.modify, { blobKey }, async () => {
          const { transitUrl, ...file } = transitFileOutputSchema.parse(
            await runAction(actionId, jsonValueSchema.parse(values)),
          );
          const download = await fetch(transitUrl);
          if (!download.ok || download.body === null) {
            await download.body?.cancel();
            throw new BackofficeOperationError(
              "operation_failed",
              `Connector could not download ${actionId}'s file (HTTP ${download.status}).`,
            );
          }
          const blob = await blobs.write({
            key: blobKey,
            contentType: file.mimeType,
            body: download.body,
            sizeBytes: file.sizeBytes,
          });
          return jsonValueSchema.parse({ ...file, blob });
        });
      }
      /** Runs an action that is no download, refusing one whose answer would hand out a transit URL. */
      async function runOtherAction(actionId: string, input: JsonValue): Promise<JsonValue> {
        const output = await runAction(actionId, input);
        if (transitFileOutputSchema.safeParse(output).success) {
          throw new BackofficeOperationError(
            "invalid_request",
            `${actionId} downloads a file: give ${blobKeyField}, the key of the blob to store it as.`,
          );
        }
        return output;
      }
      /** The actions the connection's provider configuration allows, as the catalog defines them. */
      async function catalogActions() {
        const response = await access.invoke(
          BACKOFFICE_PERMISSION.connections.read,
          { providerConfigId },
          () =>
            access.callRoute("GET", "/provider-configs/:providerConfigId/actions", {
              pathParams: { providerConfigId },
            }),
        );
        if (response.type !== "json" || !isSuccessStatus(response.status)) {
          return access.fail(response);
        }
        if (
          response.data.projectId !== projectId ||
          response.data.providerConfigId !== providerConfigId ||
          response.data.actions.some((action) => action.service !== service)
        ) {
          throw new Error(
            "Connector integration action discovery does not match the selected source connection.",
          );
        }
        return response.data;
      }
      /** Subscriptions and sharing of the account's provider events, while the flag is on. */
      async function triggerActions() {
        if (!account) {
          return [];
        }
        return await connectorTriggerActions({
          runtime,
          context,
          access,
          account: {
            id: account.id,
            service,
            connectionId: encodeConnectorConnectionId(address),
            connectionName: name,
          },
        });
      }
      async function sendRequest(input: JsonValue): Promise<JsonValue> {
        if (!account) {
          throw new Error(
            "Connector integration requires a confirmed account before action execution.",
          );
        }
        const { query, headers, ...request } = connectorRequestInputSchema.parse(input);
        const result = await access.invoke(
          BACKOFFICE_PERMISSION.integrations.execute,
          { accountId: account.id, actionId: connectorRequestActionId },
          () =>
            access.callRoute("POST", "/accounts/:accountId/proxy", {
              pathParams: { accountId: account.id },
              body: { ...request, query: query ?? {}, headers: headers ?? {} },
            }),
        );
        if (result.type !== "json" || !isSuccessStatus(result.status)) {
          return access.fail(result);
        }
        const { status, headers: responseHeaders, body } = result.data;
        // The gateway reports no status text.
        const response = { status, statusText: "", headers: responseHeaders, body };
        const ok = status >= 200 && status < 300;
        return jsonValueSchema.parse(
          apiRequestOutputSchema.parse(
            ok
              ? { ok, response, error: null }
              : { ok, response, error: { code: "HTTP_ERROR", message: `HTTP ${status}` } },
          ),
        );
      }
      return {
        identity: {
          connectionId: encodeConnectorConnectionId(address),
          integrationId: service,
          name,
          authMethod: "oauth",
        },
        async inspect() {
          return inspectConnectorAccount(account);
        },
        async state() {
          return connectionStateOfInspection(inspectConnectorAccount(account));
        },
        async details() {
          return {
            kind: "connector",
            projectId,
            providerConfigId,
            connectionName: name,
            accountId: account?.id ?? null,
          };
        },
        // Reconfigure takes only { start: true }; no stored value carries over to new consent.
        async settings() {
          return null;
        },
        async execute({ actionId, input }) {
          if (actionId === connectorRequestActionId) {
            return await sendRequest(input);
          }
          // Source-owned, like request; the gateway has no action by these names.
          if (actionId.startsWith(CONNECTOR_TRIGGER_ACTION_PREFIX)) {
            const action = (await triggerActions()).find(
              ({ definition }) => definition.id === actionId,
            );
            if (!action) {
              throw new BackofficeOperationError("not_found", "Integrations action not found.");
            }
            return await action.invoke(input);
          }
          // Only the catalog tells a download apart, and reading it takes as long as the action,
          // so only input naming a blob key reads it.
          if (typeof input !== "object" || input === null || !(blobKeyField in input)) {
            return await runOtherAction(actionId, input);
          }
          const action = (await catalogActions()).actions.find(({ id }) => id === actionId);
          if (!action) {
            throw new BackofficeOperationError("not_found", "Integrations action not found.");
          }
          if (!answersWithTransitFile(action.outputSchema)) {
            throw new BackofficeOperationError(
              "invalid_request",
              `Only actions that download a file take ${blobKeyField}.`,
            );
          }
          return await runDownload(actionId, input);
        },
        async actions() {
          const catalog = await catalogActions();
          const actions = catalog.actions.map((action): IntegrationActionImplementation => {
            // The native execution route accepts objects; publishing a scalar contract would promise an unusable action.
            if (!describesOnlyObjects(action.inputSchema)) {
              throw new Error("Connector integration requires an object action input schema.");
            }
            if (answersWithTransitFile(action.outputSchema)) {
              return {
                definition: downloadActionDefinition(action),
                invoke: (input) => runDownload(action.id, input),
              };
            }
            return {
              definition: {
                id: action.id,
                label: action.name,
                description: action.description ?? "",
                // The gateway checks input; the answer passes as the provider gave it.
                validation: { kind: "input-checked" },
                inputSchema: action.inputSchema,
                outputSchema: action.outputSchema,
              },
              invoke: (input) => runOtherAction(action.id, input),
            };
          });
          // Only configurations that allow the gateway's proxy can send their own requests.
          return [
            ...actions,
            ...(catalog.proxyAvailable
              ? [{ definition: connectorRequestActionDefinition(), invoke: sendRequest }]
              : []),
            ...(await triggerActions()),
          ];
        },
        async verify() {
          const inspection = inspectConnectorAccount(account);
          if (!account) {
            return inspection;
          }
          const response = await access.invoke(
            BACKOFFICE_PERMISSION.connections.read,
            { accountId: account.id },
            () =>
              access.callRoute("GET", "/accounts/:accountId/profile", {
                pathParams: { accountId: account.id },
              }),
          );
          throwOnBackofficeRouteAuthorizationError(response);
          const passed = response.type === "json" && isSuccessStatus(response.status);
          return {
            ...inspection,
            checks: [
              {
                ...connectorProfileCheck,
                status: passed ? "passed" : "failed",
                checkedAt: new Date(nowEpochMs()).toISOString(),
                message: passed
                  ? "Connector read the provider profile. Provider actions and their scopes have not been tested."
                  : `Connector provider profile check failed (HTTP ${response.status}).`,
              },
            ],
            nextSteps: passed
              ? []
              : [
                  "Check provider authorization through the source controls and retry verification.",
                ],
          };
        },
      };
    },
  };
}
