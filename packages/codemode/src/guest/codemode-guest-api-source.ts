import type { ResolvedProvider } from "../runtime-api";

/**
 * Guest runtime adapted from agents/packages/codemode/src/executor.ts on 2026-06-05.
 * Source repository HEAD: d6827ab03fa703058e755d17e3f5db0cd90c94b6
 * Source file last-changed commit: f739ec9cd74c73da6a2d68403ab05f20940e36af
 * Source generation has no Worker Loader or Cloudflare RPC runtime dependency.
 */

/** Shared workflow definitions and domain error restoration; RPC transports own value serialization. */
export const CODEMODE_GUEST_API_SOURCE = String.raw`
const __FRAGNO_CODEMODE_WORKFLOW_TAG = "__fragno_codemode_workflow_v1__";
// The token of the workflow step whose callback is running, which tool calls pass to run as the
// step's. Only a workflow guest runs steps, and sets it when it does.
let __currentStep = () => null;
function __codemodeCallbackFailure(error) {
  const name = typeof error?.name === "string" ? error.name : "Error";
  const message = typeof error?.message === "string" ? error.message : String(error);
  const details = Number.isInteger(error?.status) && error.status >= 100 && error.status <= 599 && typeof error?.code === "string"
    ? { status: error.status, code: error.code.slice(0, 1024) } : null;
  const metadata = error?.metadata;
  const validMetadata = metadata !== null && typeof metadata === "object" && !Array.isArray(metadata)
    && Object.keys(metadata).length <= 16
    && Object.entries(metadata).every(([key, value]) => key.length > 0 && key.length <= 128 && typeof value === "string" && value.length <= 4096);
  return { status: "error", error: {
    kind: name === "NonRetryableError" ? "non-retryable" : name === "WaitForEventTimeoutError" ? "event-timeout" : name === "CodemodeInterruptedError" ? "interrupted" : "error",
    name: name.slice(0, 1024), message: message.slice(0, 32768), details,
    metadata: validMetadata ? metadata : null,
  } };
}
function __codemodeProviderError(encoded) {
  if (!encoded || typeof encoded !== "object") return new Error(String(encoded));
  const error = new Error(typeof encoded.message === "string" ? encoded.message : "Codemode provider failed.");
  if (typeof encoded.name === "string") error.name = encoded.name;
  if (encoded.details && typeof encoded.details === "object") {
    if (typeof encoded.details.status === "number") error.status = encoded.details.status;
    if (typeof encoded.details.code === "string") error.code = encoded.details.code;
  }
  if (encoded.metadata !== null) error.metadata = encoded.metadata;
  return error;
}
function __throwCodemodeProviderError(encoded) {
  throw __codemodeProviderError(encoded);
}
function defineWorkflow(options, run) {
  if (!options || typeof options !== "object" || typeof options.name !== "string" || options.name.trim() === "") {
    throw new Error("defineWorkflow requires a non-empty workflow name.");
  }
  if (run === undefined) {
    return (workflowRun) => defineWorkflow(options, workflowRun);
  }
  if (typeof run !== "function") {
    throw new Error("defineWorkflow requires a workflow callback.");
  }
  return { [__FRAGNO_CODEMODE_WORKFLOW_TAG]: true, options, run };
}
function __isFragnoCodemodeWorkflowDefinition(value) {
  return Boolean(value) && typeof value === "object" && value[__FRAGNO_CODEMODE_WORKFLOW_TAG] === true;
}
`;

/** Internal providers expose the scoped context API instead of raw dispatcher globals. */
export const CODEMODE_INTERNAL_PROVIDER_NAMES: ReadonlySet<string> = new Set(["__context"]);

function createScopedContextProxySource(): string {
  return String.raw`
    // A handle's own children name the scopes nested in its scope; every other name is a provider.
    const __createScopedContextHandle = (scope, children = {}) => new Proxy({}, {
      get: (_, namespace) => {
        if (typeof namespace !== "string") return undefined;
        if (Object.hasOwn(children, namespace)) return children[namespace];
        return new Proxy({}, {
          get: (_, toolName) => {
            if (typeof toolName !== "string") return undefined;
            return async (...args) => {
              const data = await __dispatchers.__context.call("callScoped", [{ scope, namespace, toolName, args }], __currentStep());
              if (data.status === "error") __throwCodemodeProviderError(data.error);
              return data.value;
            };
          }
        });
      }
    });
    const __createProjectHandle = (owner) => (projectId) =>
      __createScopedContextHandle({ kind: "project", owner, projectId: String(projectId) });
    const __createAppHandle = (owner) => (appId) => {
      const app = { kind: "app", owner, appId: String(appId) };
      return __createScopedContextHandle(app, { project: __createProjectHandle(app) });
    };
    // Organizations own app workspaces and projects; a person's own scope owns app workspaces only.
    const __createOwnerHandle = (owner) =>
      __createScopedContextHandle(owner, {
        app: __createAppHandle(owner),
        ...(owner.kind === "org" ? { project: __createProjectHandle(owner) } : {}),
      });
    const context = {
      getCurrentScope: async () => {
        const data = await __dispatchers.__context.call("getCurrentScope", [], __currentStep());
        if (data.status === "error") __throwCodemodeProviderError(data.error);
        return data.value;
      },
      get current() { return __createScopedContextHandle({ kind: "current" }); },
      org: (orgId) => __createOwnerHandle({ kind: "org", orgId: String(orgId) }),
      user: (userId) => __createOwnerHandle({ kind: "user", userId: String(userId) }),
      project: (projectId) => __createScopedContextHandle({ kind: "project", owner: { kind: "current" }, projectId: String(projectId) }),
      system: () => __createScopedContextHandle({ kind: "system" }),
    };`;
}

/** Imported modules have their own scope, so they reach providers through globals. */
export function createCodemodeProviderGlobalsSource(
  providers: readonly ResolvedProvider[],
): string {
  return [
    ...providers
      .filter((provider) => !CODEMODE_INTERNAL_PROVIDER_NAMES.has(provider.name))
      .map((provider) => provider.name),
    ...(providers.some((provider) => provider.name === "__context") ? ["context"] : []),
  ]
    .map((providerName) => `    globalThis[${JSON.stringify(providerName)}] = ${providerName};`)
    .join("\n");
}

/**
 * Generates provider proxies; host implementations remain behind the injected dispatchers. A
 * provider's own keys are its advertised tools, so a program can list them with `Object.keys`; other
 * names still reach the dispatcher, which reports them as unknown.
 */
export function createCodemodeProviderProxySource(providers: readonly ResolvedProvider[]): string {
  return [
    String.raw`
    const __codemodeProvider = (providerName, toolNames) => {
      const tool = (toolName) => async (...args) => {
        // Read at each call: a workflow guest installs its dispatchers after defining providers.
        const data = await __dispatchers[providerName].call(toolName, args, __currentStep());
        if (data.status === "error") __throwCodemodeProviderError(data.error);
        return data.value;
      };
      return new Proxy(Object.fromEntries(toolNames.map((toolName) => [toolName, tool(toolName)])), {
        get: (tools, toolName) => Object.hasOwn(tools, toolName) ? tools[toolName] : tool(String(toolName)),
      });
    };`,
    ...providers
      .filter((provider) => !CODEMODE_INTERNAL_PROVIDER_NAMES.has(provider.name))
      .map(
        (provider) =>
          `    const ${provider.name} = __codemodeProvider(${JSON.stringify(provider.name)}, ${JSON.stringify(Object.keys(provider.fns))});`,
      ),
    ...(providers.some((provider) => provider.name === "__context")
      ? [createScopedContextProxySource()]
      : []),
  ].join("\n");
}
