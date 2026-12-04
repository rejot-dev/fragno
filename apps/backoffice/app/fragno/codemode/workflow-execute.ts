import { CODEMODE_LIMITS } from "@fragno-dev/codemode/codemode-limits";
import { decodeCodemodeError } from "@fragno-dev/codemode/execution/codemode-errors";
import type {
  RemoteWorkflowAllowedHook,
  RemoteWorkflowStepHost,
} from "@fragno-dev/workflows/remote-workflow";
import type { RemoteWorkflowRunFn, WorkflowEvent } from "@fragno-dev/workflows/workflow";
import { withBackofficeUiBuilderModule } from "@fragno-private/backoffice-ui/builder";

import type { NpmDependencyMap } from "@/backoffice-runtime/dynamic-workers/npm-dependencies";
import type {
  BackofficeRuntimeToolFamily,
  BackofficeToolContext,
} from "@/fragno/runtime-tools/runtime-tools";

import type {
  CodemodeRunActivation,
  CodemodeRunCompletion,
  CodemodeRunOrigin,
} from "./codemode-fragment";
import {
  codemodeProviderManifest,
  createCodemodeRunHost,
  type CodemodeRunner,
} from "./codemode-object-execute";
import { createBackofficeCodemodeRunTools } from "./execute";
import { BackofficeWorkflowStepHost } from "./workflow-host";
import type { CodemodeWorkflowProgram } from "./workflow-program";

type CodemodeWorkflowEvent<TParams> = WorkflowEvent<TParams> & { id?: string };

export type BackofficeCodemodeWorkflowOptions = {
  families: readonly BackofficeRuntimeToolFamily[];
  toolContext: BackofficeToolContext;
  /** The tool context the callback of the step `stepKey` calls tools with. */
  stepToolContext: (stepKey: string) => BackofficeToolContext;
  /** Hook identities the trusted host permits this sandbox to trigger. */
  allowedHooks: readonly RemoteWorkflowAllowedHook[];
  dependencies?: NpmDependencyMap;
  /** Names the program in each tick's run history. */
  origin: CodemodeRunOrigin;
};

type WorkflowTickCompletion = CodemodeRunCompletion<
  Extract<CodemodeRunActivation, { kind: "workflow" }>
>;

type WorkflowExecutionInput<TParams> = {
  program: Pick<CodemodeWorkflowProgram, "filename" | "modules">;
  event: CodemodeWorkflowEvent<TParams>;
  remote: RemoteWorkflowStepHost;
  codemode: CodemodeRunner;
} & BackofficeCodemodeWorkflowOptions;

/** Runs one runner tick as a Codemode run; the step host stays here and only its capabilities travel. */
async function runCodemodeWorkflowTick<TParams>(
  input: WorkflowExecutionInput<TParams>,
): Promise<WorkflowTickCompletion> {
  const { program, event, remote, codemode, origin, families, toolContext, dependencies } = input;
  const tools = createBackofficeCodemodeRunTools({ families, toolContext, toolCallLog: null });
  const runHost = createCodemodeRunHost(
    tools,
    (asRunTools) =>
      new BackofficeWorkflowStepHost(remote, input.allowedHooks, (stepKey) =>
        asRunTools(
          createBackofficeCodemodeRunTools({
            families,
            toolContext: input.stepToolContext(stepKey),
            toolCallLog: null,
          }).providers,
        ),
      ),
  );
  let completion;
  try {
    ({ completion } = await codemode.run(
      {
        kind: "workflow",
        ...withBackofficeUiBuilderModule({ entry: program.filename, modules: program.modules }),
        dependencies: dependencies ?? {},
        providers: codemodeProviderManifest(tools.providers),
        timeoutMs: CODEMODE_LIMITS.activationTimeoutMs,
        event: { ...event, id: event.id ?? event.instanceId },
        settledOrders: [...remote.settledOrders],
      },
      origin,
      runHost,
    ));
  } finally {
    await runHost.host.close();
  }
  return completion;
}

/** Hands a tick's completion to the runner: its output, an idle report, an interruption, or a guest error. */
function workflowTickOutput(
  completion: WorkflowTickCompletion,
  remote: RemoteWorkflowStepHost,
): unknown {
  if (completion.status === "suspended") {
    // The workflow code stopped without settling; the runner knows which steps it parked.
    return remote.reportIdle();
  }
  if (completion.status === "interrupted") {
    // Without an outcome from the bridge the tick may not have run, so the runner tries it again.
    return remote.interruptTick(completion.cause);
  }
  if (completion.status === "failed") {
    throw decodeCodemodeError(completion.error);
  }
  return completion.value;
}

/**
 * Runs one activation for the runner. A guest error is thrown as the guest threw it, its class name
 * included, which the run keeps as the one its last failed step kept.
 */
export async function runBackofficeCodemodeWorkflow<TParams = unknown, TOutput = unknown>(
  input: WorkflowExecutionInput<TParams>,
): Promise<TOutput> {
  // Workflow output remains opaque until the runner's registered output schema validates it.
  return workflowTickOutput(await runCodemodeWorkflowTick(input), input.remote) as TOutput;
}

/** Re-evaluates the workflow program on each runner tick using Node-owned checkpoints. */
export function defineCodemodeWorkflowRun<TParams = unknown, TOutput = unknown>(
  program: Pick<CodemodeWorkflowProgram, "filename" | "modules">,
  codemode: CodemodeRunner,
  options: BackofficeCodemodeWorkflowOptions,
): RemoteWorkflowRunFn<TParams, TOutput> {
  return async (event, remote) =>
    await runBackofficeCodemodeWorkflow<TParams, TOutput>({
      program,
      event,
      remote,
      codemode,
      ...options,
    });
}
