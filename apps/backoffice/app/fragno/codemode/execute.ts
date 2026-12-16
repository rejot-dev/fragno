import type { CodemodeWireError } from "@fragno-dev/codemode/execution/codemode-error-contract";
import { codemodeScopedCallSchema } from "@fragno-dev/codemode/host/codemode-host-capabilities";
import { resolveProvider, type ExecuteResult } from "@fragno-dev/codemode/runtime-api";
import { withBackofficeUiBuilder } from "@fragno-private/backoffice-ui/builder";
import {
  type BackofficeContextScope,
  backofficeScopeProjectOwner,
} from "@leyway/api/v0/shared/scope";
import type { z } from "zod";

import type { NpmDependencyMap } from "@/backoffice-runtime/dynamic-workers/npm-dependencies";
import type { BackofficeRootOwnerResolver } from "@/backoffice-runtime/resolved-scope";
import { CODEMODE_SYSTEM_HANDLE_TOOLS } from "@/fragno/runtime-tools/reference";
import { BackofficeToolUnavailableError } from "@/fragno/runtime-tools/runtime-errors";
import {
  createBackofficeCodemodeProviders,
  executeBackofficeRuntimeTool,
} from "@/fragno/runtime-tools/runtime-tools";
import type {
  BackofficeRuntimeToolFamily,
  BackofficeToolContext,
} from "@/fragno/runtime-tools/runtime-tools";
import type { CoreBackofficeToolContext } from "@/fragno/runtime-tools/tool-families";

import { codemodeCallDescriber } from "./codemode-call-subject";
import {
  codemodeProviderManifest,
  executeCodemodeInObject,
  type CodemodeRunner,
  type CodemodeRunTools,
} from "./codemode-object-execute";
import {
  createCodemodeToolCallLog,
  type CodemodeLoggedToolCall,
  type CodemodeToolCallLog,
} from "./codemode-tool-call-observer";
import { readSavedModuleImports } from "./saved-module-imports";

export type RunBackofficeCodemodeInput = {
  code: string;
  dependencies?: NpmDependencyMap;
  codemode: CodemodeRunner;
  timeout?: number;
  families: readonly BackofficeRuntimeToolFamily[];
  toolContext: CoreBackofficeToolContext;
  /** Sees the run's calls as each starts and settles, such as to show them while the run continues. */
  onToolCalls?: (calls: readonly CodemodeLoggedToolCall[]) => void;
};

export type BackofficeCodemodeProvidersInput = {
  families: readonly BackofficeRuntimeToolFamily[];
  toolContext: CoreBackofficeToolContext;
  toolCallLog: CodemodeToolCallLog | null;
};

export type BackofficeCodemodeWorkflowDefinition = {
  name: string;
  options?: unknown;
};

export type BackofficeCodemodeExecuteResult = ExecuteResult & {
  /** Leads to the run's retained record: its logs and tool calls. */
  runId: string;
  errorDetails: CodemodeWireError | null;
  /** Oldest first, as the run's guest made them. */
  toolCalls: readonly CodemodeLoggedToolCall[];
  workflowDefinition?: BackofficeCodemodeWorkflowDefinition;
  /** Saved modules the code imported; a workflow it defines pins these when scheduled. */
  modules: Record<string, string>;
};

type ScopedCodemodeCallInput = z.infer<typeof codemodeScopedCallSchema>;

const callScopedTool = async (
  input: ScopedCodemodeCallInput,
  scopedContext: BackofficeToolContext,
  families: readonly BackofficeRuntimeToolFamily[],
) => {
  const family = families.find((candidate) =>
    candidate.tools.some(
      (tool) => tool.namespace === input.namespace && tool.name === input.toolName,
    ),
  );
  const tool = family?.tools.find(
    (candidate) => candidate.namespace === input.namespace && candidate.name === input.toolName,
  );
  if (!tool) {
    throw new Error(`Unknown scoped tool: ${input.namespace}.${input.toolName}`);
  }
  if (family?.isAvailable && !family.isAvailable(scopedContext)) {
    throw new BackofficeToolUnavailableError(
      `${tool.namespace}.${tool.name}`,
      scopedContext.execution.scope,
      tool.description,
    );
  }
  return await executeBackofficeRuntimeTool(tool, input.args[0], scopedContext);
};

type RequestedCodemodeScope = ScopedCodemodeCallInput["scope"];

async function codemodeCallScope(
  requested: RequestedCodemodeScope,
  current: BackofficeContextScope,
  resolveRootOwner: BackofficeRootOwnerResolver,
): Promise<BackofficeContextScope> {
  switch (requested.kind) {
    case "current":
      return current;
    case "system":
      return { kind: "system" };
    case "org":
    case "user":
      return await requireRootOwner(requested, resolveRootOwner);
    case "app":
      return await appScope(requested, resolveRootOwner);
    // A project is named by the workspace that owns it: an organization, an app workspace, or the
    // current workspace for one of its own.
    case "project": {
      const owner =
        requested.owner.kind === "current"
          ? backofficeScopeProjectOwner(current)
          : requested.owner.kind === "org"
            ? await requireRootOwner(requested.owner, resolveRootOwner)
            : await appScope(requested.owner, resolveRootOwner);
      if (!owner || owner.kind === "user") {
        throw new Error(
          "This workspace owns no projects: name the project's organization or app workspace, as context.org(orgId).project(projectId).",
        );
      }
      return { kind: "project", owner, projectId: requested.projectId };
    }
    default:
      throw new Error("Unsupported codemode scope kind.", { cause: requested satisfies never });
  }
}

/** Guests name organizations and users by ID; Auth knows where their objects are kept. */
async function requireRootOwner(
  requested: Extract<RequestedCodemodeScope, { kind: "org" | "user" }>,
  resolveRootOwner: BackofficeRootOwnerResolver,
) {
  const owner = await resolveRootOwner(requested);
  if (!owner) {
    throw new Error(
      requested.kind === "org"
        ? `Organization '${requested.orgId}' does not exist.`
        : `User '${requested.userId}' does not exist.`,
    );
  }
  return owner;
}

async function appScope(
  requested: Extract<RequestedCodemodeScope, { kind: "app" }>,
  resolveRootOwner: BackofficeRootOwnerResolver,
): Promise<BackofficeContextScope & { kind: "app" }> {
  return {
    kind: "app",
    owner: await requireRootOwner(requested.owner, resolveRootOwner),
    appId: requested.appId,
  };
}

/**
 * A run calls through the same handles again and again, and where an owner's objects are kept never
 * changes, so each owner is resolved once per run.
 */
function resolveRootOwnersOnce(resolve: BackofficeRootOwnerResolver): BackofficeRootOwnerResolver {
  const owners = new Map<string, ReturnType<BackofficeRootOwnerResolver>>();
  return (owner) => {
    const key = owner.kind === "org" ? `org:${owner.orgId}` : `user:${owner.userId}`;
    const known = owners.get(key);
    if (known) {
      return known;
    }
    const resolved = resolve(owner);
    owners.set(key, resolved);
    return resolved;
  };
}

/** Whether a call through `context.system()` is to one of the tools that handle reaches. */
function reachesSystemHandle({ namespace, toolName }: ScopedCodemodeCallInput) {
  return (
    namespace === CODEMODE_SYSTEM_HANDLE_TOOLS.namespace &&
    (CODEMODE_SYSTEM_HANDLE_TOOLS.names as readonly string[]).includes(toolName)
  );
}

const createBackofficeScopedCodemodeProvider = ({
  families,
  context,
}: {
  families: readonly BackofficeRuntimeToolFamily[];
  context: BackofficeToolContext;
}) => {
  const resolveRootOwner = resolveRootOwnersOnce(context.resolveRootOwner);
  return {
    name: "__context",
    fns: {
      getCurrentScope: async () => context.execution.scope,
      callScoped: async (rawInput: unknown) => {
        const input = codemodeScopedCallSchema.parse(rawInput);
        if (input.scope.kind === "system" && !reachesSystemHandle(input)) {
          throw new Error(
            `context.system() reaches only ${CODEMODE_SYSTEM_HANDLE_TOOLS.names.map((name) => `${CODEMODE_SYSTEM_HANDLE_TOOLS.namespace}.${name}`).join(", ")}: ask the system scope's assistant for administrative work.`,
          );
        }
        const scope = await codemodeCallScope(
          input.scope,
          context.execution.scope,
          resolveRootOwner,
        );
        return await callScopedTool(input, context.createScopedContext(scope), families);
      },
    },
  };
};

export function createBackofficeCodemodeRunTools({
  families,
  toolContext,
  toolCallLog,
}: BackofficeCodemodeProvidersInput): CodemodeRunTools {
  return {
    providers: [
      ...createBackofficeCodemodeProviders({ families, context: toolContext }),
      createBackofficeScopedCodemodeProvider({ families, context: toolContext }),
    ].map((provider) => resolveProvider(provider)),
    redactedResults: families.flatMap((family) =>
      family.tools
        .filter((tool) => tool.resultLogging === "redacted")
        .map((tool) => `${tool.namespace}.${tool.name}`),
    ),
    toolCallLog,
  };
}

/**
 * How long code may run when its caller sets no timeout. A minute, as a site's first build installs
 * its npm packages, which takes longer than half of one.
 */
export const CODEMODE_DEFAULT_TIMEOUT_MS = 60_000;

export const runBackofficeCodemode = async ({
  code,
  dependencies,
  codemode,
  timeout,
  families,
  toolContext,
  onToolCalls,
}: RunBackofficeCodemodeInput): Promise<BackofficeCodemodeExecuteResult> => {
  const toolCallLog = createCodemodeToolCallLog(
    codemodeCallDescriber(families),
    onToolCalls ?? null,
  );

  const state = toolContext.runtimes.state;
  // Without a filesystem, saved-module imports stay unresolved and fail when the code runs.
  const { modules } = state
    ? await readSavedModuleImports({
        readFile: (path) => state.readFile(path),
        program: { kind: "inline", code },
      })
    : { modules: {} };
  const tools = createBackofficeCodemodeRunTools({ families, toolContext, toolCallLog });
  const { runId, completion } = await executeCodemodeInObject(
    codemode,
    {
      kind: "immediate",
      code: withBackofficeUiBuilder(code),
      modules,
      dependencies: dependencies ?? {},
      providers: codemodeProviderManifest(tools.providers),
      timeoutMs: timeout ?? CODEMODE_DEFAULT_TIMEOUT_MS,
    },
    { kind: "inline" },
    tools,
    null,
  );
  if (completion.status === "failed") {
    return {
      runId,
      result: undefined,
      error: completion.error.message,
      errorDetails: completion.error,
      logs: completion.logs,
      toolCalls: toolCallLog.calls,
      modules,
    };
  }
  return {
    runId,
    result: completion.value,
    errorDetails: null,
    logs: completion.logs,
    ...(completion.workflowDefinition ? { workflowDefinition: completion.workflowDefinition } : {}),
    toolCalls: toolCallLog.calls,
    modules,
  };
};
