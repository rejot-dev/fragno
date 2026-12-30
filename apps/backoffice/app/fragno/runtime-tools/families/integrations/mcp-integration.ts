import { createRouteCaller } from "@fragno-dev/core/api";
import {
  MCP_OAUTH_REDIRECT_URI_QUERY_PARAMETER,
  authConfigSchema,
  createServerInputSchema,
  mcpServerSlugSchema,
  mcpToolCallResultSchema,
  tokenAuthInputSchema,
  type McpAuthStatus,
  type McpServerInfo,
  type McpTool,
} from "@fragno-dev/mcp-fragment/types";
import type { IntegrationInspection, IntegrationSetupProgress } from "@leyway/api/v0/integrations";
import type { ActionHints } from "@leyway/api/v0/shared/action-hints";
import { jsonValueSchema } from "@leyway/api/v0/shared/json";
import {
  BACKOFFICE_PERMISSION,
  type BackofficePermissionRequirement,
} from "@leyway/api/v0/shared/permissions";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import type { Validator } from "@cfworker/json-schema";

import { authorizedBackofficeObjectHttp } from "@/backoffice-runtime/authorized-object-http";
import {
  BackofficeForbiddenError,
  BackofficeUnavailableError,
  isBackofficeForbiddenError,
} from "@/backoffice-runtime/kernel";
import { isBackofficeObjectAvailableInContext } from "@/backoffice-runtime/object-registry";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import { mcpCapability } from "@/fragno/backoffice-capabilities/capabilities/mcp";
import type { McpFragment } from "@/fragno/mcp";
import {
  mcpOAuthClientMetadataUrl,
  mcpPublicAddress,
} from "@/fragno/scoped-public-fragment-routes";

import {
  isSuccessStatus,
  throwOnBackofficeRouteAuthorizationError,
  throwOnRouteRuntimeError,
} from "../../runtime-errors";
import { resolveRuntimePublicScopePathSegment } from "../../runtime-public-scope";
import {
  compileIntegrationActionSchema,
  describeSchemaViolations,
} from "./integration-action-json-schema";
import { INTEGRATION_CATEGORY } from "./integration-categories";
import {
  connectionStateOfInspection,
  type IntegrationConnectionProfile,
} from "./integration-events";
import {
  authMethodOfFragmentAuthMode,
  type IntegrationActionImplementation,
  type IntegrationContext,
  type IntegrationImplementation,
  executeListedAction,
} from "./integration-implementation";

const mcpIntegrationId = "mcp";
const mcpServerShape = createServerInputSchema.omit({ slug: true, auth: true }).shape;
const [noAuth, bearerAuth, clientCredentialsAuth, oauthAuth] = authConfigSchema.options;
// Flat variants keep secrets top-level, where secretFields can name them for input controls.
const mcpSetupServerInputSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...mcpServerShape, ...noAuth.shape }),
  z.strictObject({ ...mcpServerShape, ...bearerAuth.shape }),
  z.strictObject({ ...mcpServerShape, ...clientCredentialsAuth.shape }),
  z.strictObject({ ...mcpServerShape, ...oauthAuth.shape }),
]);
type McpServerIcon = NonNullable<McpServerInfo["icons"]>[number];
type McpSetupServerInput = z.output<typeof mcpSetupServerInputSchema>;
const mcpSetupSecretFields = ["token", "clientSecret"] as const satisfies readonly (
  | keyof z.input<typeof bearerAuth>
  | keyof z.input<typeof clientCredentialsAuth>
)[];
const mcpOAuthSetupInputSchema = z.strictObject({
  start: z.literal(true).describe("Explicitly start OAuth consent for this server."),
});
const mcpReauthorizeInputSchema = z.strictObject({
  reauthorize: z
    .literal(true)
    .describe("Discard the stored OAuth tokens and start consent again with the stored client."),
});
const mcpToolsCheck = { id: "tools.list", label: "List server tools" };

export function encodeMcpConnectionId(slug: string) {
  return `mcp#${slug}`;
}

/** Checked tools carry their compiled validators; the others publish a reason instead. */
type McpToolContract =
  | { kind: "checked"; input: Validator; output: Validator | null }
  | { kind: "unchecked"; reason: string };

// The fragment pins its own zod version, so convert through Standard JSON Schema.
const { $schema: mcpResultDialect, ...mcpResultEnvelope } = mcpToolCallResultSchema[
  "~standard"
].jsonSchema.output({ target: "draft-2020-12" }) as {
  $schema: string;
  properties: Record<string, unknown>;
} & Record<string, unknown>;

const TOOL_ERROR_NOTE = "Tool errors return isError: true with an explanation in content.";
const STRUCTURED_CONTENT_REF = "#/$defs/structuredContent";

/** Points a schema's local references at the location it is embedded under. */
function rebaseLocalReferences(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map(rebaseLocalReferences);
  }
  if (schema === null || typeof schema !== "object") {
    return schema;
  }
  return Object.fromEntries(
    Object.entries(schema).map(([key, value]) => {
      if (key === "$ref" && typeof value === "string" && value.startsWith("#")) {
        return [key, `${STRUCTURED_CONTENT_REF}${value.slice(1)}`];
      }
      // These keywords hold instance data, not subschemas.
      if (key === "const" || key === "enum" || key === "default" || key === "examples") {
        return [key, value];
      }
      return [key, rebaseLocalReferences(value)];
    }),
  );
}

/**
 * Successful results carry structuredContent matching the tool's output schema, so the published
 * contract says so. The tool's own validator still checks results in its original dialect.
 */
function mcpActionOutputSchema(
  structuredContentSchema: Record<string, unknown> | null,
): Record<string, unknown> {
  if (!structuredContentSchema) {
    return { $schema: mcpResultDialect, description: TOOL_ERROR_NOTE, ...mcpResultEnvelope };
  }
  const { $schema: _toolDialect, ...structuredContent } = structuredContentSchema;
  return {
    $schema: mcpResultDialect,
    description: `${TOOL_ERROR_NOTE} Successful results carry structuredContent matching the tool's output schema.`,
    anyOf: [
      {
        ...mcpResultEnvelope,
        properties: {
          ...mcpResultEnvelope.properties,
          isError: { const: false },
          structuredContent: { $ref: STRUCTURED_CONTENT_REF },
        },
      },
      {
        ...mcpResultEnvelope,
        properties: { ...mcpResultEnvelope.properties, isError: { const: true } },
      },
    ],
    $defs: { structuredContent: rebaseLocalReferences(structuredContent) },
  };
}

/** Contracts that cannot be validated faithfully are published unchecked rather than weakened. */
function mcpToolContract(tool: McpTool): McpToolContract {
  // tools/call sends an arguments object, so a non-object root cannot describe a call's input.
  if (tool.inputSchema.type !== "object") {
    return { kind: "unchecked", reason: "Its input schema does not describe an object." };
  }
  const input = compileIntegrationActionSchema(tool.inputSchema);
  if (!input) {
    return {
      kind: "unchecked",
      reason: "Its input schema uses a dialect, reference, or keyword that cannot be validated.",
    };
  }
  if (!tool.outputSchema) {
    return { kind: "checked", input, output: null };
  }
  const output = compileIntegrationActionSchema(tool.outputSchema);
  return output
    ? { kind: "checked", input, output }
    : {
        kind: "unchecked",
        reason: "Its output schema uses a dialect, reference, or keyword that cannot be validated.",
      };
}

/**
 * Projects sanitized auth state and the source's tool cache. Null tools mean discovery has not
 * completed; stored credentials never prove live access.
 */
function inspectMcpServer(
  status: McpAuthStatus | null,
  tools: readonly McpTool[] | null,
): IntegrationInspection {
  const notChecked = {
    ...mcpToolsCheck,
    status: "not-checked",
    reason: "Run integrations.verify to list the server's tools.",
  } as const;
  if (status === null) {
    return {
      configuration: { status: "missing", missingFields: ["endpointUrl", "type"] },
      authorization: { status: "missing" },
      checks: [notChecked],
      nextSteps: ["Run setup at this address to register the MCP server."],
    };
  }
  const [authorization, authSteps] = ((): [IntegrationInspection["authorization"], string[]] => {
    if (status.mode === "none") {
      return [{ status: "not-required" }, []];
    }
    if (status.mode !== "oauth") {
      if (status.credentials === "present") {
        return [{ status: "available" }, []];
      }
      return [
        { status: "missing" },
        status.mode === "bearer"
          ? ["Run setup to provide a bearer token."]
          : ["Run integrations.reconfigure with the full configuration and new credentials."],
      ];
    }
    switch (status.state) {
      case "authorized":
        return [{ status: "available" }, []];
      case "expired":
        return [{ status: "expired" }, ["Run setup to start OAuth consent again."]];
      case "consent-pending":
        return [
          { status: "missing" },
          ["Complete the pending OAuth consent; setup returns its link."],
        ];
      case "consent-required":
        return [{ status: "missing" }, ["Run setup to start OAuth consent."]];
      default:
        throw new Error("MCP integration OAuth state is unsupported.", {
          cause: status.state satisfies never,
        });
    }
  })();
  const unchecked = (tools ?? [])
    .filter((tool) => mcpToolContract(tool).kind === "unchecked")
    .map((tool) => tool.name);
  return {
    configuration: { status: "configured" },
    authorization,
    checks: [notChecked],
    nextSteps: [
      ...authSteps,
      ...(tools === null && authSteps.length === 0
        ? ["The server's tools have not been discovered yet; run integrations.verify."]
        : []),
      ...(unchecked.length > 0
        ? [
            `Tools ${unchecked.join(", ")} publish schemas that cannot be validated, so they are unchecked actions; run them with integrations.execute and unchecked: true.`,
          ]
        : []),
    ],
  };
}

function describeCallback(callbackUrl: string | null) {
  return callbackUrl === null
    ? "OAuth is unavailable: this deployment has no public origin for OAuth callbacks."
    : `For OAuth with a pre-registered client, register this exact callback URL in the provider's OAuth app: ${callbackUrl}. ${describeClientlessServers(callbackUrl)}`;
}

/** Which servers need no pre-registered client: documents identify one only over HTTPS. */
function describeClientlessServers(callbackUrl: string) {
  return mcpOAuthClientMetadataUrl(new URL(callbackUrl)) === null
    ? "Servers that register clients dynamically need no OAuth app; servers that only accept client metadata documents do, because this deployment's origin is not HTTPS and serves none."
    : "Servers that register clients dynamically or accept client metadata documents need no OAuth app.";
}

function describeAuthorization(
  connectionId: string,
  authorizationUrl: string,
): IntegrationSetupProgress {
  // The link carries the callback the provider checks, which can predate a configuration change.
  const callbackUrl = new URL(authorizationUrl).searchParams.get("redirect_uri");
  return {
    connectionId,
    status: "needs-authorization",
    instructions: `Open the authorization link and complete consent, then check setup again. Any pending link for this server completes it. If the provider rejects the redirect URI, its OAuth app must register this exact callback URL: ${callbackUrl}`,
    authorizationUrl,
  };
}

function describeOAuthStartFailure(
  connectionId: string,
  callbackUrl: string,
): IntegrationSetupProgress {
  // The source's discovery error can echo provider responses, so only the remedy is reported.
  return {
    connectionId,
    status: "blocked",
    reason: `The MCP server's OAuth discovery or client registration failed. If the server needs a pre-registered client, run integrations.reconfigure with a clientId and clientSecret. ${describeClientlessServers(callbackUrl)}`,
  };
}

function serverBody(slug: string, { name, endpointUrl, ...auth }: McpSetupServerInput) {
  return { slug, ...(name === undefined ? {} : { name }), endpointUrl, auth };
}

type McpRuntime = Pick<BackofficeRuntimeServices, "objects" | "config">;

function isMcpAvailable(runtime: McpRuntime, scope: BackofficeContextScope) {
  return runtime.config.bindings.mcp && isBackofficeObjectAvailableInContext("MCP", scope);
}

function createMcpAccess(runtime: McpRuntime, context: IntegrationContext) {
  if (!isMcpAvailable(runtime, context.execution.scope)) {
    throw new BackofficeUnavailableError(
      "MCP integration requires an available organization, user, or project MCP store.",
    );
  }
  const object = context.kernel.scoped("MCP", context.execution.scope, runtime.objects.mcp);
  const transport = authorizedBackofficeObjectHttp(object.http, context.execution);
  const callRoute = createRouteCaller<McpFragment>({
    baseUrl: "https://mcp.do",
    mountRoute: "/api/mcp",
    fetch: transport.fetch.bind(transport),
  });
  type McpRouteResponse = Awaited<ReturnType<typeof callRoute>>;
  function invoke<TResult>(
    operation: BackofficePermissionRequirement,
    resource: Record<string, string>,
    execute: () => Promise<TResult>,
  ) {
    return context.kernel.invoke({
      execution: context.execution,
      operation,
      resource: { capabilityId: "mcp", ...resource },
      execute,
    });
  }
  function fail(response: McpRouteResponse): never {
    return throwOnRouteRuntimeError(response, {
      runtimeLabel: "MCP integration",
      label: "MCP source operation",
    });
  }
  function isServerNotFound(response: McpRouteResponse) {
    return (
      response.type === "error" &&
      response.status === 404 &&
      response.error.code === "SERVER_NOT_FOUND"
    );
  }
  async function authStatus(slug: string): Promise<McpAuthStatus | null> {
    const response = await invoke(BACKOFFICE_PERMISSION.connections.read, { slug }, () =>
      callRoute("GET", "/servers/:slug/auth/status", { pathParams: { slug } }),
    );
    if (response.type === "json" && isSuccessStatus(response.status)) {
      return response.data;
    }
    return isServerNotFound(response) ? null : fail(response);
  }
  async function server(slug: string) {
    const response = await invoke(BACKOFFICE_PERMISSION.connections.read, { slug }, () =>
      callRoute("GET", "/servers/:slug", { pathParams: { slug } }),
    );
    if (response.type === "json" && isSuccessStatus(response.status)) {
      return response.data;
    }
    return isServerNotFound(response) ? null : fail(response);
  }
  async function servers() {
    const response = await invoke(BACKOFFICE_PERMISSION.connections.read, {}, () =>
      callRoute("GET", "/servers"),
    );
    return response.type === "json" && isSuccessStatus(response.status)
      ? response.data.servers
      : fail(response);
  }
  async function pendingAuthorizationUrl(slug: string): Promise<string | null> {
    const response = await invoke(BACKOFFICE_PERMISSION.connections.manage, { slug }, () =>
      callRoute("GET", "/servers/:slug/auth/pending", { pathParams: { slug } }),
    );
    if (response.type === "json" && isSuccessStatus(response.status)) {
      return response.data.pending?.authorizationUrl ?? null;
    }
    return fail(response);
  }
  /** Fixed per scope, so callers can register it before the OAuth app exists. */
  async function oauthCallbackUrl(): Promise<string | null> {
    if (runtime.config.docsPublicBaseUrl === undefined) {
      return null;
    }
    return mcpPublicAddress(
      runtime.config.docsPublicBaseUrl,
      await resolveRuntimePublicScopePathSegment(runtime, context.execution.scope, "MCP"),
    ).oauthRedirectUri;
  }
  /** Fails when the server's OAuth discovery or registration rejects the start. */
  async function startOAuth(
    slug: string,
    discardTokens: boolean,
  ): Promise<
    { status: "started"; authorizationUrl: string } | { status: "failed"; callbackUrl: string }
  > {
    const redirectUri = await oauthCallbackUrl();
    if (redirectUri === null) {
      throw new BackofficeUnavailableError(describeCallback(null));
    }
    const response = await invoke(BACKOFFICE_PERMISSION.connections.manage, { slug }, () =>
      callRoute("POST", "/servers/:slug/auth/start", {
        pathParams: { slug },
        query: { [MCP_OAUTH_REDIRECT_URI_QUERY_PARAMETER]: redirectUri },
        body: { discardTokens },
      }),
    );
    if (response.type === "json" && isSuccessStatus(response.status)) {
      return { status: "started", authorizationUrl: response.data.authorizationUrl };
    }
    if (response.type === "error" && response.error.code === "OAUTH_ERROR") {
      return { status: "failed", callbackUrl: redirectUri };
    }
    return fail(response);
  }
  async function createServer(slug: string, values: McpSetupServerInput) {
    return await invoke(BACKOFFICE_PERMISSION.connections.manage, { slug }, () =>
      callRoute("POST", "/servers", { body: serverBody(slug, values) }),
    );
  }
  async function replaceConfiguration(slug: string, values: McpSetupServerInput) {
    const { slug: _slug, ...body } = serverBody(slug, values);
    const response = await invoke(BACKOFFICE_PERMISSION.connections.manage, { slug }, () =>
      callRoute("PUT", "/servers/:slug/configuration", { pathParams: { slug }, body }),
    );
    if (response.type === "json" && isSuccessStatus(response.status)) {
      return true;
    }
    return isServerNotFound(response) ? false : fail(response);
  }
  async function deleteServer(slug: string) {
    const response = await invoke(BACKOFFICE_PERMISSION.connections.manage, { slug }, () =>
      callRoute("DELETE", "/servers/:slug", { pathParams: { slug } }),
    );
    if (isSuccessStatus(response.status)) {
      return true;
    }
    return isServerNotFound(response) ? false : fail(response);
  }
  async function setToken(slug: string, token: string) {
    const response = await invoke(BACKOFFICE_PERMISSION.connections.manage, { slug }, () =>
      callRoute("POST", "/servers/:slug/auth/token", { pathParams: { slug }, body: { token } }),
    );
    if (!(response.type === "json" && isSuccessStatus(response.status))) {
      fail(response);
    }
  }
  async function refresh(slug: string) {
    const response = await invoke(BACKOFFICE_PERMISSION.connections.read, { slug }, () =>
      callRoute("POST", "/servers/:slug/refresh", { pathParams: { slug } }),
    );
    // A receiving-object denial is an execution failure, not evidence about server health.
    throwOnBackofficeRouteAuthorizationError(response);
    if (response.type === "json" && isSuccessStatus(response.status)) {
      return response.data;
    }
    return isServerNotFound(response) ? null : fail(response);
  }
  async function callTool(
    slug: string,
    name: string,
    args: Record<string, z.output<typeof jsonValueSchema>>,
  ) {
    const response = await invoke(
      BACKOFFICE_PERMISSION.integrations.execute,
      { slug, tool: name },
      () =>
        callRoute("POST", "/servers/:slug/tools/execute", {
          pathParams: { slug },
          body: { name, arguments: args },
        }),
    );
    if (response.type === "json" && isSuccessStatus(response.status)) {
      return response.data;
    }
    return fail(response);
  }
  return {
    callRoute,
    invoke,
    fail,
    authStatus,
    server,
    servers,
    pendingAuthorizationUrl,
    oauthCallbackUrl,
    startOAuth,
    createServer,
    replaceConfiguration,
    deleteServer,
    setToken,
    refresh,
    callTool,
  };
}
type McpAccess = ReturnType<typeof createMcpAccess>;

/** Icons are drawn at 24 CSS pixels, which high-density screens draw with twice as many. */
const ICON_PIXELS = 48;

/**
 * How much of what a server says about itself is kept. It can say anything, at any length, and
 * browsers download what is kept with every connection event.
 */
const PROFILE_LIMITS = { title: 100, description: 500, url: 2048, icons: 32, sizes: 16 };

/** How far an icon is from the size it is drawn at; one too small is worse than any too large. */
function iconSizeMismatch({ sizes }: McpServerIcon): number {
  // The spec has clients assume an icon without sizes fits any.
  const widths = sizes?.length ? sizes.slice(0, PROFILE_LIMITS.sizes) : ["any"];
  return Math.min(
    ...widths.map((size) => {
      const width = size === "any" ? ICON_PIXELS : Number.parseInt(size, 10) || 0;
      return width >= ICON_PIXELS ? width - ICON_PIXELS : Number.MAX_SAFE_INTEGER - width;
    }),
  );
}

/** The address when it is an `https:` one of reasonable length, or null. */
function httpsUrl(value: string | undefined): URL | null {
  if (value === undefined || value.length > PROFILE_LIMITS.url || !URL.canParse(value)) {
    return null;
  }
  const url = new URL(value);
  return url.protocol === "https:" && url.username === "" && url.password === "" ? url : null;
}

/**
 * Whether an icon is on the server's host, or one above or below it, so pages do not send viewers'
 * requests to someone the server merely names. The spec asks for the same origin, but servers at
 * `mcp.` commonly keep their icon on their main host. It is no defense against the server itself,
 * which can redirect from its own host.
 */
function isOnServersHost(icon: URL, endpoint: URL): boolean {
  return (
    icon.hostname === endpoint.hostname ||
    endpoint.hostname.endsWith(`.${icon.hostname}`) ||
    icon.hostname.endsWith(`.${endpoint.hostname}`)
  );
}

/** The icon a server publishes for itself that fits each theme, or null for none that may load. */
function publishedIcon(
  icons: McpServerIcon[],
  endpoint: URL,
): IntegrationConnectionProfile["icon"] {
  const usable = icons.slice(0, PROFILE_LIMITS.icons).flatMap((icon) => {
    const url = httpsUrl(icon.src);
    // The address as parsed: a page would resolve one like `https:icon.svg` against its own.
    return url !== null && isOnServersHost(url, endpoint) ? [{ ...icon, src: url.href }] : [];
  });
  function forTheme(theme: "light" | "dark") {
    const themeMismatch = (icon: McpServerIcon) =>
      icon.theme === theme ? 0 : icon.theme === undefined ? 1 : 2;
    return [...usable].sort(
      (left, right) =>
        themeMismatch(left) - themeMismatch(right) ||
        iconSizeMismatch(left) - iconSizeMismatch(right),
    )[0];
  }
  return usable.length === 0
    ? null
    : { lightUrl: forTheme("light").src, darkUrl: forTheme("dark").src };
}

/** How an MCP server presents itself, of what it says about itself and pages may show. */
export function mcpConnectionProfile(
  endpointUrl: string,
  info: McpServerInfo | null,
): IntegrationConnectionProfile {
  return {
    title: info?.title?.slice(0, PROFILE_LIMITS.title) || null,
    description: info?.description?.slice(0, PROFILE_LIMITS.description) || null,
    websiteUrl: httpsUrl(info?.websiteUrl)?.href ?? null,
    icon: publishedIcon(info?.icons ?? [], new URL(endpointUrl)),
  };
}

/** The title people read, from either place the spec lets a server put it; the name is for calls. */
function mcpToolTitle(tool: McpTool): string | null {
  return tool.title || tool.annotations?.title || null;
}

/** The hints a server gives on a tool. Under MCP a tool that writes is one not marked read-only. */
function mcpToolHints({ annotations }: McpTool): ActionHints {
  const { readOnlyHint, destructiveHint, idempotentHint, openWorldHint } = annotations ?? {};
  const statesEffect = [readOnlyHint, destructiveHint, idempotentHint].some(
    (hint) => hint !== undefined,
  );
  return {
    effect: readOnlyHint
      ? { kind: "reads" }
      : statesEffect
        ? {
            kind: "writes",
            destructive: destructiveHint ?? null,
            idempotent: idempotentHint ?? null,
          }
        : { kind: "unstated" },
    external: openWorldHint ?? null,
  };
}

/** Projects scoped MCP Fragment servers; configuration, credentials, OAuth, and tools stay in the source. */
export function createMcpIntegration({
  runtime,
  nowEpochMs,
}: {
  runtime: McpRuntime;
  nowEpochMs: () => number;
}): IntegrationImplementation {
  /**
   * Null when structured content conforms to the tool's output schema. Providers change schemas
   * without notice and the tool has already run, so a result failing the cached schema is checked
   * again against the one the server lists now, which also updates the cache.
   */
  async function findOutputViolation(
    access: McpAccess,
    slug: string,
    toolName: string,
    cached: Validator,
    structuredContent: unknown,
  ): Promise<{ violations: string; rechecked: boolean } | null> {
    const stale = cached.validate(structuredContent);
    if (stale.valid) {
      return null;
    }
    const unchecked = { violations: describeSchemaViolations(stale.errors), rechecked: false };
    let refreshed: Awaited<ReturnType<McpAccess["refresh"]>>;
    try {
      refreshed = await access.refresh(slug);
    } catch (error) {
      // The listing's failure is the error, but the caller must still learn the tool already ran.
      const ran = `MCP tool ${toolName} has already run and must not be automatically retried; its structuredContent fails its output schema as last listed: ${unchecked.violations}`;
      if (isBackofficeForbiddenError(error)) {
        throw new BackofficeForbiddenError(`${error.message} ${ran}`, error.reason);
      }
      throw new Error(`Listing the server's tools again failed. ${ran}`, { cause: error });
    }
    const tool = refreshed?.ok
      ? refreshed.tools.find((candidate) => candidate.name === toolName)
      : undefined;
    const contract = tool && mcpToolContract(tool);
    if (contract?.kind !== "checked") {
      return unchecked;
    }
    if (!contract.output) {
      return null;
    }
    const current = contract.output.validate(structuredContent);
    return current.valid
      ? null
      : { violations: describeSchemaViolations(current.errors), rechecked: true };
  }

  async function describeStartedOAuth(
    access: McpAccess,
    slug: string,
    discardTokens: boolean,
  ): Promise<IntegrationSetupProgress> {
    const connectionId = encodeMcpConnectionId(slug);
    const started = await access.startOAuth(slug, discardTokens);
    return started.status === "started"
      ? describeAuthorization(connectionId, started.authorizationUrl)
      : describeOAuthStartFailure(connectionId, started.callbackUrl);
  }

  async function setupExistingServer(
    access: McpAccess,
    slug: string,
    status: McpAuthStatus,
    input: { submitted: false } | { submitted: true; value: unknown },
  ): Promise<IntegrationSetupProgress> {
    const connectionId = encodeMcpConnectionId(slug);
    // Ready means auth is usable; tool discovery is the source's background refresh, not setup.
    const ready = { connectionId, status: "ready" } as const;
    // Ready servers ignore submissions: setup never replaces stored credentials.
    switch (status.mode) {
      case "none":
        return ready;
      case "bearer":
        if (status.credentials === "present") {
          return ready;
        }
        if (!input.submitted) {
          return {
            connectionId,
            status: "needs-input",
            instructions:
              "Submit a bearer token for this server. The token stays in the MCP server store.",
            inputSchema: z.toJSONSchema(z.strictObject(tokenAuthInputSchema.shape), {
              io: "input",
            }),
            secretFields: ["token"],
          };
        }
        await access.setToken(
          slug,
          z.strictObject(tokenAuthInputSchema.shape).parse(input.value).token,
        );
        return ready;
      case "client_credentials":
        return status.credentials === "present"
          ? ready
          : {
              connectionId,
              status: "blocked",
              reason:
                "Stored credentials were cleared. Run integrations.reconfigure with the full configuration and new credentials.",
            };
      case "oauth":
        break;
    }
    switch (status.state) {
      case "authorized":
        return ready;
      case "consent-pending": {
        // Resuming never starts a new flow; any pending link completes this server.
        const authorizationUrl = await access.pendingAuthorizationUrl(slug);
        if (authorizationUrl !== null) {
          return describeAuthorization(connectionId, authorizationUrl);
        }
        // The link expired between reads; fresh consent needs explicit input.
        break;
      }
      case "consent-required":
      case "expired":
        break;
    }
    if (!input.submitted) {
      return {
        connectionId,
        status: "needs-input",
        instructions: `${
          status.state === "consent-required"
            ? "OAuth consent has not been completed."
            : "The previous OAuth consent or authorization link expired."
        } Submit { start: true } to start OAuth and receive a new authorization link. ${describeCallback(
          await access.oauthCallbackUrl(),
        )}`,
        inputSchema: z.toJSONSchema(mcpOAuthSetupInputSchema, { io: "input" }),
        secretFields: [],
      };
    }
    mcpOAuthSetupInputSchema.parse(input.value);
    return await describeStartedOAuth(access, slug, false);
  }

  function unavailable(connectionId: string): IntegrationSetupProgress {
    return {
      connectionId,
      status: "blocked",
      reason: "MCP servers require an available organization-, user-, or project-owned MCP store.",
    };
  }

  return {
    connectionIds: [{ kind: "namespace", namespace: "mcp" }],
    setup: {
      kind: "supported",
      async run(context, { localId, operation }) {
        const connectionId = encodeMcpConnectionId(localId);
        if (!isMcpAvailable(runtime, context.execution.scope)) {
          return unavailable(connectionId);
        }
        const access = createMcpAccess(runtime, context);
        const input =
          operation.kind === "check"
            ? ({ submitted: false } as const)
            : ({ submitted: true, value: operation.input } as const);
        const status = await access.authStatus(localId);
        if (status !== null) {
          return await setupExistingServer(access, localId, status, input);
        }
        const slug = mcpServerSlugSchema.safeParse(localId);
        if (!slug.success) {
          return {
            connectionId,
            status: "blocked",
            reason:
              "MCP server slugs start with a lowercase letter or digit and contain only lowercase letters, digits, or '-'.",
          };
        }
        if (!input.submitted) {
          return {
            connectionId,
            status: "needs-input",
            instructions: `Submit the streamable HTTP endpoint URL, an optional display name, and the auth settings beside them; \`type\` selects none, bearer, client_credentials, or oauth. This address supplies the slug. OAuth submissions start consent immediately; include clientId and clientSecret when the server needs a pre-registered client. ${describeCallback(
              await access.oauthCallbackUrl(),
            )}`,
            inputSchema: z.toJSONSchema(mcpSetupServerInputSchema, { io: "input" }),
            secretFields: [...mcpSetupSecretFields],
          };
        }
        const values = mcpSetupServerInputSchema.parse(input.value);
        const created = await access.createServer(localId, values);
        if (created.type === "json" && isSuccessStatus(created.status)) {
          return values.type === "oauth"
            ? await describeStartedOAuth(access, localId, false)
            : { connectionId, status: "ready" };
        }
        if (created.type === "error" && created.error.code === "SERVER_EXISTS") {
          // A concurrent creation won; report its state instead of overwriting it.
          const current = await access.authStatus(localId);
          if (current !== null) {
            return await setupExistingServer(access, localId, current, { submitted: false });
          }
        }
        return access.fail(created);
      },
    },
    reconfigure: {
      kind: "supported",
      async run(context, { localId, operation }) {
        const connectionId = encodeMcpConnectionId(localId);
        if (!isMcpAvailable(runtime, context.execution.scope)) {
          return unavailable(connectionId);
        }
        const access = createMcpAccess(runtime, context);
        const status = await access.authStatus(localId);
        if (status === null) {
          return {
            connectionId,
            status: "blocked",
            reason: "No MCP server exists at this address. Run setup to register it.",
          };
        }
        const canReauthorize = status.mode === "oauth";
        const inputSchema = canReauthorize
          ? z.union([mcpSetupServerInputSchema, mcpReauthorizeInputSchema])
          : mcpSetupServerInputSchema;
        if (operation.kind === "check") {
          return {
            connectionId,
            status: "needs-input",
            instructions: `Submit a complete replacement with the endpoint URL, an optional display name, and auth settings, as in setup. It replaces the stored configuration, credentials, and registered OAuth client; OAuth replacements start consent immediately.${
              canReauthorize
                ? " Submit { reauthorize: true } to discard the stored tokens and consent again with the stored OAuth client, for example after the server revoked access."
                : ""
            } ${describeCallback(await access.oauthCallbackUrl())}`,
            inputSchema: z.toJSONSchema(inputSchema, { io: "input" }),
            secretFields: [...mcpSetupSecretFields],
          };
        }
        const values = inputSchema.parse(operation.input);
        if ("reauthorize" in values) {
          return await describeStartedOAuth(access, localId, true);
        }
        if (!(await access.replaceConfiguration(localId, values))) {
          return {
            connectionId,
            status: "blocked",
            reason: "The MCP server was removed meanwhile. Run setup to register it.",
          };
        }
        return values.type === "oauth"
          ? await describeStartedOAuth(access, localId, false)
          : { connectionId, status: "ready" };
      },
    },
    disconnect: {
      kind: "supported",
      async run(context, { localId }) {
        const removed = await createMcpAccess(runtime, context).deleteServer(localId);
        return {
          connectionId: encodeMcpConnectionId(localId),
          status: removed ? "disconnected" : "not-configured",
        };
      },
    },
    async discover(context) {
      return [
        {
          id: mcpIntegrationId,
          label: "MCP server",
          description:
            "Remote Model Context Protocol servers over streamable HTTP; each server tool is an action. Choose an address mcp#<slug>; the slug becomes the server's identity.",
          iconUrl: null,
          categories: [INTEGRATION_CATEGORY.ai, INTEGRATION_CATEGORY.developerTools],
          connectionCardinality: "multiple",
          availability: !runtime.config.bindings.mcp
            ? { status: "unavailable", reason: "The MCP object binding is unavailable." }
            : isMcpAvailable(runtime, context.execution.scope)
              ? { status: "available" }
              : {
                  status: "unavailable",
                  reason: "MCP servers are owned by an organization, user, or project.",
                },
          // Slugs are caller-chosen, so there is no fixed slot to advertise.
          setupTargets: [],
          automationEvents: mcpCapability.contributions.automationEvents.map(
            ({ source, eventType }) => ({ source, eventType }),
          ),
        },
      ];
    },
    async list(context, cursor) {
      // The source lists every server in one read; there is never a next page.
      if (cursor !== null) {
        throw new Error("MCP integration listing cursor is invalid.");
      }
      if (!isMcpAvailable(runtime, context.execution.scope)) {
        return { connections: [], cursor: null };
      }
      const access = createMcpAccess(runtime, context);
      return {
        connections: (await access.servers()).map((server) => ({
          connectionId: encodeMcpConnectionId(server.slug),
          integrationId: mcpIntegrationId,
          name: server.name ?? server.slug,
          authMethod: authMethodOfFragmentAuthMode(server.authMode),
          configuration: { status: "configured" },
          // Listing reads no auth state; only auth-free servers are known without checking.
          authorization: {
            status: server.authMode === "none" ? "not-required" : "not-checked",
          },
          checks: [],
          nextSteps: [],
        })),
        cursor: null,
      };
    },
    async resolve(context, localId) {
      const access = createMcpAccess(runtime, context);
      const resolved = await access.server(localId);
      const cachedTools = resolved?.cache?.tools ?? null;
      return {
        identity: {
          connectionId: encodeMcpConnectionId(localId),
          integrationId: mcpIntegrationId,
          name: resolved?.name ?? localId,
          authMethod: resolved && authMethodOfFragmentAuthMode(resolved.authMode),
        },
        async inspect() {
          return inspectMcpServer(await access.authStatus(localId), cachedTools);
        },
        async state() {
          return connectionStateOfInspection(
            inspectMcpServer(await access.authStatus(localId), cachedTools),
          );
        },
        async details() {
          return {
            kind: "mcp",
            server: resolved && {
              endpointUrl: resolved.endpointUrl,
              tools:
                cachedTools?.map((tool) => ({
                  name: tool.name,
                  title: mcpToolTitle(tool),
                  description: tool.description ?? "",
                })) ?? null,
              profile: mcpConnectionProfile(
                resolved.endpointUrl,
                resolved.cache?.serverInfo ?? null,
              ),
            },
            authStatus: await access.authStatus(localId),
          };
        },
        async settings() {
          // Stored auth modes are the input's type names; client details are never read back.
          return (
            resolved && {
              ...(resolved.name ? { name: resolved.name } : {}),
              endpointUrl: resolved.endpointUrl,
              type: resolved.authMode,
            }
          );
        },
        instructions: resolved?.cache?.instructions ?? null,
        profile: resolved?.cache
          ? mcpConnectionProfile(resolved.endpointUrl, resolved.cache.serverInfo ?? null)
          : null,
        execute: executeListedAction,
        async actions() {
          return (cachedTools ?? []).map((tool): IntegrationActionImplementation => {
            const contract = mcpToolContract(tool);
            return {
              definition: {
                id: tool.name,
                label: mcpToolTitle(tool) ?? tool.name,
                hints: mcpToolHints(tool),
                description: tool.description ?? "",
                validation:
                  contract.kind === "checked"
                    ? { kind: "checked" }
                    : { kind: "unchecked", reason: contract.reason },
                inputSchema: tool.inputSchema,
                outputSchema: mcpActionOutputSchema(
                  contract.kind === "checked" ? (tool.outputSchema ?? null) : null,
                ),
              },
              async invoke(value) {
                const args = z.record(z.string(), jsonValueSchema).parse(value);
                if (contract.kind === "checked") {
                  const validation = contract.input.validate(args);
                  if (!validation.valid) {
                    throw new Error(
                      `MCP integration tool input failed its published JSON Schema: ${describeSchemaViolations(validation.errors)}`,
                    );
                  }
                }
                const result = mcpToolCallResultSchema.safeParse(
                  await access.callTool(localId, tool.name, args),
                );
                const json = result.success ? jsonValueSchema.safeParse(result.data) : null;
                if (!result.success || !json?.success) {
                  const issues = (result.success ? json?.error : result.error)?.issues ?? [];
                  const reasons = issues
                    .map(({ path, message }) => `#/${path.map(String).join("/")}: ${message}`)
                    .join(" ");
                  throw new Error(
                    `MCP tool ${tool.name} returned an invalid MCP tool result: ${reasons} The tool has already run and must not be automatically retried.`,
                  );
                }
                if (contract.kind === "checked" && contract.output && !result.data.isError) {
                  const violation = await findOutputViolation(
                    access,
                    localId,
                    tool.name,
                    contract.output,
                    result.data.structuredContent,
                  );
                  if (violation) {
                    throw new Error(
                      `MCP tool ${tool.name} returned structuredContent that fails its output schema${
                        violation.rechecked
                          ? ", also as the server lists it now"
                          : " as last listed; run integrations.verify to list the server's tools again"
                      }: ${violation.violations} The tool has already run and must not be automatically retried.`,
                    );
                  }
                }
                return json.data;
              },
            };
          });
        },
        async verify() {
          const checked = await access.refresh(localId);
          const status = await access.authStatus(localId);
          if (checked === null || status === null) {
            return inspectMcpServer(null, null);
          }
          const inspection = inspectMcpServer(status, checked.ok ? checked.tools : cachedTools);
          return {
            ...inspection,
            checks: [
              {
                ...mcpToolsCheck,
                status: checked.ok ? "passed" : "failed",
                checkedAt: new Date(nowEpochMs()).toISOString(),
                // Refresh errors can echo server responses, so only the failing stage is reported.
                message: checked.ok
                  ? `The server listed ${checked.tools.length} tools. Calling them has not been tested.`
                  : `Listing tools failed at the ${checked.stage === "auth" ? "authentication" : "tools/list"} stage.`,
              },
            ],
            nextSteps: checked.ok
              ? inspection.nextSteps
              : [
                  ...inspection.nextSteps,
                  "Check the server's endpoint and authorization, then verify again.",
                ],
          };
        },
      };
    },
  };
}
