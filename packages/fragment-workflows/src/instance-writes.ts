// Writes to workflow instances that both the management services and the runner make.

import type { HookFn, IUnitOfWork, TriggerHookOptions, TypedUnitOfWork } from "@fragno-dev/db";

import { buildScopedInstanceRowId } from "./instance-ref";
import { markQueuedByThisRunner } from "./runner/earlier-runner";
import type {
  WorkflowEventRecord,
  WorkflowInstanceRecord,
  WorkflowStepEmissionRecord,
  WorkflowStepRecord,
} from "./runner/types";
import { workflowsSchema } from "./schema";
import type {
  InstanceStatus,
  WorkflowEnqueuedHookPayload,
  WorkflowTerminalHookPayload,
  WorkflowsHooks,
} from "./workflow";

type WorkflowsHookFns = {
  [K in keyof WorkflowsHooks]: HookFn<Parameters<WorkflowsHooks[K]>[0]>;
};

/** A unit of work's view of the workflows schema, which queues the fragment's hooks. */
export type WorkflowsUow = TypedUnitOfWork<typeof workflowsSchema, [], unknown, WorkflowsHookFns>;

export function workflowsUowOf(uow: IUnitOfWork): WorkflowsUow {
  return uow.forSchema<typeof workflowsSchema, WorkflowsHookFns>(workflowsSchema);
}

/** Queues a tick of the instance, which does what the instance's current run has to do by then. */
export function enqueueTick(
  uow: WorkflowsUow,
  payload: WorkflowEnqueuedHookPayload,
  options?: TriggerHookOptions,
) {
  uow.triggerHook("onWorkflowEnqueued", markQueuedByThisRunner(payload), options);
}

/** The status of a run that has yet to tick. */
export function activeStatus(runGeneration: number): InstanceStatus {
  return { status: "active", runGeneration, error: undefined, output: undefined };
}

/** Creates an instance in its first run and queues the run's first tick. */
export function createRun(
  uow: WorkflowsUow,
  run: {
    workflowName: string;
    instanceId: string;
    params: unknown;
    remoteWorkflowName: string | null;
  },
  createOptions?: Parameters<WorkflowsUow["create"]>[2],
): { id: string; details: InstanceStatus } {
  const { workflowName, instanceId } = run;
  const instanceRef = uow.create(
    "workflow_instance",
    {
      ...run,
      id: buildScopedInstanceRowId(workflowName, instanceId),
      status: "active",
      startedAt: null,
      completedAt: null,
      output: null,
      errorName: null,
      errorMessage: null,
    },
    createOptions,
  );
  enqueueTick(uow, {
    workflowName,
    instanceId,
    instanceRef: String(instanceRef),
    reason: "create",
  });
  return { id: instanceId, details: activeStatus(1) };
}

/** Starts the instance's next run, which forgets every step, event, and emission of the last. */
export function restartRun(
  uow: WorkflowsUow,
  instance: WorkflowInstanceRecord,
  rows: {
    steps: WorkflowStepRecord[];
    events: WorkflowEventRecord[];
    emissions: WorkflowStepEmissionRecord[];
  },
): InstanceStatus {
  for (const step of rows.steps) {
    uow.delete("workflow_step", step.id);
  }
  for (const emission of rows.emissions) {
    uow.delete("workflow_step_emission", emission.id);
  }
  for (const event of rows.events) {
    uow.delete("workflow_event", event.id);
  }

  const runGeneration = instance.runGeneration + 1;
  uow.update("workflow_instance", instance.id, (b) => {
    b.set({
      status: "active",
      runGeneration,
      startedAt: null,
      completedAt: null,
      stepsExpiredAt: null,
      output: null,
      errorName: null,
      errorMessage: null,
      updatedAt: b.now(),
    }).check();
    // Replicas dropped an expired run; publishing it whole has them hold it again. Its steps are
    // deleted above, so nothing replicas hold references it.
    if (instance.stepsExpiredAt !== null) {
      b.publishAsCreate(instance);
    }
  });
  const { workflowName, instanceId } = instance;
  const instanceRef = String(instance.id);
  uow.triggerHook("onWorkflowRestarted", {
    workflowName,
    instanceId,
    instanceRef,
    previousRunGeneration: instance.runGeneration,
    runGeneration,
  });
  enqueueTick(uow, {
    workflowName,
    instanceId,
    instanceRef,
    reason: "create",
  });
  return activeStatus(runGeneration);
}

export function triggerWorkflowTerminalHook(
  uow: WorkflowsUow,
  instance: WorkflowInstanceRecord,
  terminal: Pick<WorkflowTerminalHookPayload, "status" | "output" | "error">,
) {
  uow.triggerHook("onWorkflowTerminal", {
    terminalTransitionId: uow.idempotencyKey,
    workflowName: instance.workflowName,
    instanceId: instance.instanceId,
    instanceRef: String(instance.id),
    runGeneration: instance.runGeneration,
    params: instance.params,
    ...terminal,
  });
}
