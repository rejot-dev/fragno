import { AsyncLocalStorage } from "node:async_hooks";

import type {
  CodemodeHost,
  CodemodeWorkflowHost,
} from "@fragno-dev/codemode/execution/codemode-activation-contract";
import {
  createCodemodeHost,
  observeCodemodeToolCalls,
} from "@fragno-dev/codemode/host/codemode-host-capabilities";
import { sanitizeToolName, type ResolvedProvider } from "@fragno-dev/codemode/runtime-api";

import {
  backofficeExecutionScopeRestriction,
  type BackofficeExecutionContext,
} from "@/backoffice-runtime/context";
import type { CodemodeCommands } from "@/backoffice-runtime/object-registry";

import type {
  CodemodeExecution,
  CodemodeRunActivation,
  CodemodeRunOrigin,
} from "./codemode-fragment";
import { codemodeToolCallObserver, type CodemodeToolCallLog } from "./codemode-tool-call-observer";

/**
 * Names a run to its Codemode object, with the run whose tool call started it. A child runs on its
 * parent's slot, which the parent does not use while it waits, so nested runs cannot exhaust their
 * scope's slots.
 */
export type CodemodeRunLease = { key: string; parentKey: string | null };

/**
 * The tools a run's guest can call, and the `provider.tool` names whose results its history must not
 * keep, such as a credential a tool returns once. A caller that reports the run's calls itself, such
 * as in its own result, keeps them in `toolCallLog`; the run's durable history keeps them either way.
 */
export type CodemodeRunTools = {
  providers: readonly ResolvedProvider[];
  redactedResults: readonly string[];
  toolCallLog: CodemodeToolCallLog | null;
};

/** A run's host, the lease that relates the runs its tools start to it, and its redactions. */
export type CodemodeRunHost = {
  host: CodemodeHost;
  lease: CodemodeRunLease;
  redactedResults: readonly string[];
};

// Tool calls run on the caller's side, so the caller, not the guest, knows which run started one.
const runningTool = new AsyncLocalStorage<string>();

/**
 * The lease key of the run whose tool call is running here, if any, so that work the call hands to
 * the Codemode object runs as that run's child.
 */
export function runningCodemodeRunKey(): string | null {
  return runningTool.getStore() ?? null;
}

/**
 * A run's workflow steps, given how its tools are made the run's, which tools of its steps' own must
 * be too.
 */
export type CodemodeRunSteps = (
  asRunTools: (providers: readonly ResolvedProvider[]) => ResolvedProvider[],
) => CodemodeWorkflowHost;

/** Creates a run's host; a run that its tools start, such as through js.run, is its child. */
export function createCodemodeRunHost(
  { providers, redactedResults, toolCallLog }: CodemodeRunTools,
  steps: CodemodeRunSteps | null,
): CodemodeRunHost {
  const lease = { key: crypto.randomUUID(), parentKey: runningTool.getStore() ?? null };
  const asRunTools = (tools: readonly ResolvedProvider[]) =>
    tools.map((provider) => ({
      ...provider,
      fns: Object.fromEntries(
        Object.entries(provider.fns).map(([name, fn]) => [
          name,
          (...args: unknown[]) => runningTool.run(lease.key, () => fn(...args)),
        ]),
      ),
    }));
  const host = createCodemodeHost(asRunTools(providers), steps?.(asRunTools) ?? null);
  return {
    host:
      toolCallLog === null
        ? host
        : observeCodemodeToolCalls(
            host,
            codemodeToolCallObserver(redactedResults, toolCallLog.recorder),
          ),
    lease,
    redactedResults,
  };
}

/** Runs code on behalf of one execution; callers name only what they run. */
export type CodemodeRunner = {
  run<TActivation extends CodemodeRunActivation>(
    activation: TActivation,
    origin: CodemodeRunOrigin,
    runHost: CodemodeRunHost,
  ): Promise<CodemodeExecution<TActivation>>;
};

/**
 * Binds a scope's Codemode object to the provenance of the execution that obtained it. The object
 * records usage against its scope's root owner; callers cannot choose another payer.
 */
export function codemodeRunnerFor(
  codemode: CodemodeCommands,
  execution: BackofficeExecutionContext,
): CodemodeRunner {
  const context = {
    actors: execution.actors,
    scopeRestriction: backofficeExecutionScopeRestriction(execution),
    allocation: execution.allocation,
  };
  return {
    run: (activation, origin, { host, lease, redactedResults }) =>
      codemode.execute(activation, { ...context, origin }, host, lease, redactedResults),
  };
}

/** Advertises the caller's tool names to the guest; the tools themselves stay in the caller's host. */
export function codemodeProviderManifest(providers: readonly ResolvedProvider[]) {
  return providers.map((provider) => ({
    name: provider.name,
    tools: Object.keys(provider.fns).map(sanitizeToolName),
  }));
}

/** The Codemode object owns the guest and host lifecycle; a cancelled caller only revokes its host. */
export async function executeCodemodeInObject<
  // Its host has no step capability; workflow ticks run through their own runner instead.
  TActivation extends Exclude<CodemodeRunActivation, { kind: "workflow" }>,
>(
  codemode: CodemodeRunner,
  activation: TActivation,
  origin: CodemodeRunOrigin,
  tools: CodemodeRunTools,
  signal: AbortSignal | null,
): Promise<CodemodeExecution<TActivation>> {
  signal?.throwIfAborted();
  const runHost = createCodemodeRunHost(tools, null);
  const { host } = runHost;
  const execution = codemode.run(activation, origin, runHost);
  if (signal === null) {
    return await execution;
  }
  let rejectCancelled: (reason: unknown) => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    rejectCancelled = reject;
  });
  const cancel = () => {
    void host.close();
    rejectCancelled(signal.reason);
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    // The abandoned run keeps executing with revoked capabilities until the object records its outcome.
    return await Promise.race([execution, cancelled]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
