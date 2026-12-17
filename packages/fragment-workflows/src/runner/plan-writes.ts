// Helpers for translating runner state into UOW mutations.

import type { HandlerTxContext, HooksMap, IUnitOfWork, TypedUnitOfWork } from "@fragno-dev/db";

import { buildScopedInstanceRowId } from "../instance-ref";
import { workflowsSchema } from "../schema";
import { WORKFLOW_EVENT_ACTOR_USER } from "../system-events";
import type {
  AnyTxResult,
  WorkflowEnqueuedHookPayload,
  WorkflowRegistryEntry,
  WorkflowStepWorkflowOperation,
  WorkflowTerminalHookPayload,
} from "../workflow";
import { validateAndNormalizeWorkflowOperation } from "../workflow-operation";
import type { RunnerMutationBuffer, WorkflowStepTxMutation } from "./state";
import type {
  WorkflowInstanceRecord,
  WorkflowStepCreate,
  WorkflowStepCreateDraft,
  WorkflowStepUpdate,
  WorkflowStepUpdateDraft,
} from "./types";
import { isMutateOnlyTx } from "./utils";

export type RunnerTaskOutcome =
  | { type: "completed"; output: unknown }
  // `checkpoint`: workflow code asked to continue in a new tick right away.
  | { type: "suspended"; checkpoint: boolean }
  | { type: "errored"; error: Error }
  // `jitter` is a uniform draw in [0, 1) that spreads the retries of ticks interrupted together.
  | { type: "interrupted"; error: Error; jitter: number };

// Interrupted ticks retry after up to 30s, doubling up to 10 minutes; the eighth in a row errors
// the instance, at most about 35 minutes after the first. Each delay is drawn from the upper half
// of its backoff, because one lost executor interrupts many ticks at once, and retrying them all
// together would meet it again while it recovers.
const MAX_INTERRUPTED_TICKS = 8;
const INTERRUPTED_TICK_BASE_DELAY_MS = 30_000;
const INTERRUPTED_TICK_MAX_DELAY_MS = 10 * 60_000;

/** An interrupted tick either retries with its count, or has exhausted its budget and errors. */
function resolveInterruptedTick(
  outcome: RunnerTaskOutcome,
  instance: WorkflowInstanceRecord,
):
  | Exclude<RunnerTaskOutcome, { type: "interrupted" }>
  | { type: "retryingTick"; interruptedTicks: number; delayMs: number } {
  if (outcome.type !== "interrupted") {
    return outcome;
  }
  const interruptedTicks = instance.interruptedTicks + 1;
  if (interruptedTicks >= MAX_INTERRUPTED_TICKS) {
    return { type: "errored", error: outcome.error };
  }
  const backoffMs = Math.min(
    INTERRUPTED_TICK_BASE_DELAY_MS * 2 ** (interruptedTicks - 1),
    INTERRUPTED_TICK_MAX_DELAY_MS,
  );
  return {
    type: "retryingTick",
    interruptedTicks,
    delayMs: Math.round(backoffMs / 2 + outcome.jitter * (backoffMs / 2)),
  };
}

/**
 * Remove undefined keys from mutation payloads to avoid clobbering columns.
 * Bigger picture: keeps buffered updates minimal and preserves existing DB values.
 */
function stripUndefined<T extends Record<string, unknown>>(value: T): T {
  const cleaned: Record<string, unknown> = { ...value };
  for (const [key, entry] of Object.entries(cleaned)) {
    if (entry === undefined) {
      delete cleaned[key];
    }
  }
  return cleaned as T;
}

/**
 * Resolve delay-based timestamps using DB time helpers.
 * Bigger picture: runner scheduling must be anchored to database time, not server time.
 */
function resolveStepDraftTimes(
  uow: TypedUnitOfWork<typeof workflowsSchema>,
  draft: WorkflowStepCreateDraft,
): WorkflowStepCreate;
function resolveStepDraftTimes(
  uow: TypedUnitOfWork<typeof workflowsSchema>,
  draft: WorkflowStepUpdateDraft,
): WorkflowStepUpdate;
function resolveStepDraftTimes(
  uow: TypedUnitOfWork<typeof workflowsSchema>,
  draft: WorkflowStepCreateDraft | WorkflowStepUpdateDraft,
): WorkflowStepCreate | WorkflowStepUpdate {
  const nextRetryAt =
    draft.nextRetryDelayMs !== undefined && draft.nextRetryDelayMs !== null
      ? uow.now().plus({ ms: draft.nextRetryDelayMs })
      : draft.nextRetryAt;
  const wakeAt =
    draft.wakeDelayMs !== undefined && draft.wakeDelayMs !== null
      ? uow.now().plus({ ms: draft.wakeDelayMs })
      : draft.wakeAt;

  const { nextRetryDelayMs, wakeDelayMs, ...rest } = draft;

  return stripUndefined({
    ...rest,
    nextRetryAt,
    wakeAt,
  });
}

/**
 * Apply queued workflow step mutations and hook intents in registration order.
 */
function applyTxMutations(uow: IUnitOfWork, mutations: readonly WorkflowStepTxMutation[]) {
  if (mutations.length === 0) {
    return;
  }

  const ctx: HandlerTxContext<HooksMap> = {
    forSchema: uow.forSchema.bind(uow),
    idempotencyKey: uow.idempotencyKey,
    currentAttempt: 0,
  };

  for (const mutation of mutations) {
    if (typeof mutation === "function") {
      mutation(ctx);
    } else {
      uow.triggerHook(mutation.namespace, mutation.hookName, mutation.payload);
    }
  }
}

/**
 * Apply mutate-only TxResult service calls using the current UOW.
 * Bigger picture: allows composed service mutations while preserving single-retrieve semantics.
 */
function applyServiceCalls(uow: IUnitOfWork, calls: readonly AnyTxResult[]) {
  for (const call of calls) {
    if (!isMutateOnlyTx(call)) {
      throw new Error("WORKFLOW_STEP_TX_RETRIEVE_NOT_SUPPORTED");
    }
    const { callbacks, schema, serviceCalls } = call._internal;
    if (serviceCalls && serviceCalls.length > 0) {
      applyServiceCalls(uow, serviceCalls);
    }
    if (!callbacks.mutate) {
      call._internal.restrictedUow.signalReadyForMutation();
      continue;
    }
    if (!schema) {
      throw new Error("WORKFLOW_STEP_TX_SCHEMA_REQUIRED");
    }
    callbacks.mutate({
      uow: uow.forSchema(schema),
      retrieveResult: [],
      serviceIntermediateResult: [],
    });
    call._internal.restrictedUow.signalReadyForMutation();
  }
}

/**
 * Apply workflow-only service calls scheduled by workflow steps.
 * Bigger picture: remote workflow code can compose workflow DB writes without dynamic schemas.
 */
function applyWorkflowServiceCalls(
  uow: IUnitOfWork,
  calls: readonly WorkflowStepWorkflowOperation[],
  workflowsByName: ReadonlyMap<string, WorkflowRegistryEntry>,
) {
  if (calls.length === 0) {
    return;
  }

  const schemaUow = uow.forSchema(workflowsSchema);
  const namespace = schemaUow.namespace ?? workflowsSchema.name;

  for (const queuedCall of calls) {
    const call = validateAndNormalizeWorkflowOperation(workflowsByName, queuedCall);
    const instanceRef = buildScopedInstanceRowId(call.workflowName, call.instanceId);

    if (call.type === "createEvent") {
      schemaUow.create("workflow_event", {
        id: call.eventId,
        instanceRef,
        actor: WORKFLOW_EVENT_ACTOR_USER,
        type: call.eventType,
        payload: call.payload ?? null,
        deliveredAt: null,
        consumedByStepKey: null,
      });

      uow.triggerHook(namespace, "onWorkflowEnqueued", {
        workflowName: call.workflowName,
        instanceId: call.instanceId,
        instanceRef,
        reason: "event",
        runnerVersion: 2,
      });
      continue;
    }

    const createdInstanceRef = schemaUow.create("workflow_instance", {
      id: instanceRef,
      workflowName: call.workflowName,
      remoteWorkflowName: call.remoteWorkflowName ?? null,
      instanceId: call.instanceId,
      status: "active",
      params: call.params ?? {},
      startedAt: null,
      completedAt: null,
      output: null,
      errorName: null,
      errorMessage: null,
    });

    uow.triggerHook(namespace, "onWorkflowEnqueued", {
      workflowName: call.workflowName,
      instanceId: call.instanceId,
      instanceRef: String(createdInstanceRef),
      reason: "create",
      runnerVersion: 2,
    });
  }
}

/**
 * Translate buffered runner mutations into concrete UOW operations.
 * Bigger picture: this is the only place we touch the database for step/event/log changes.
 */
export function applyRunnerMutations(
  uow: IUnitOfWork,
  mutations: RunnerMutationBuffer,
  workflowsByName: ReadonlyMap<string, WorkflowRegistryEntry>,
  executionId: string,
) {
  const schemaUow = uow.forSchema(workflowsSchema);

  for (const [_, draft] of mutations.stepCreates) {
    const data = resolveStepDraftTimes(schemaUow, draft);
    schemaUow.create(
      "workflow_step",
      {
        ...data,
        committedByExecutionId: executionId,
      },
      {
        // The only application-defined unique key is (instanceRef, stepKey). Retrying the whole
        // transaction lets a concurrent tick retrieve and replay the step that committed first.
        retryOnUniqueConflict: () => true,
      },
    );
  }

  for (const [_, entry] of mutations.stepUpdates) {
    const data = resolveStepDraftTimes(schemaUow, entry.data);
    schemaUow.update("workflow_step", entry.id, (b) =>
      b
        .set({
          ...data,
          committedByExecutionId: executionId,
          updatedAt: schemaUow.now(),
        })
        .check(),
    );
  }

  const namespace = schemaUow.namespace ?? workflowsSchema.name;
  for (const payload of mutations.stepEmissionCleanupRequests) {
    uow.triggerHook(namespace, "onWorkflowStepEmissionsCleanup", payload);
  }

  for (const entry of mutations.eventUpdates.values()) {
    const data = { ...entry.data };
    schemaUow.update("workflow_event", entry.id, (b) => {
      const update = stripUndefined(data);
      const withDeliveredAt =
        data.consumedByStepKey && data.deliveredAt === undefined
          ? { ...update, deliveredAt: schemaUow.now() }
          : update;
      return b.set(withDeliveredAt).check();
    });
  }

  const stepTxWrites = Array.from(mutations.stepTxWrites.values());
  applyTxMutations(
    uow,
    stepTxWrites.flatMap((writes) => writes.mutations),
  );
  applyServiceCalls(
    uow,
    stepTxWrites.flatMap((writes) => writes.serviceCalls),
  );
  applyWorkflowServiceCalls(
    uow,
    stepTxWrites.flatMap((writes) => writes.workflowServiceCalls),
    workflowsByName,
  );
}

/**
 * Apply the per-tick outcome: update instance status and schedule follow-up hooks.
 * Bigger picture: drives the workflow state machine forward inside the same tick transaction.
 */
export function applyOutcome(
  uow: IUnitOfWork,
  instance: WorkflowInstanceRecord,
  taskOutcome: RunnerTaskOutcome,
  trigger: WorkflowEnqueuedHookPayload["reason"],
  mutations: RunnerMutationBuffer,
) {
  const schemaUow = uow.forSchema(workflowsSchema);
  const outcome = resolveInterruptedTick(taskOutcome, instance);

  schemaUow.update("workflow_instance", instance.id, (b) => {
    const baseUpdate = {
      updatedAt: schemaUow.now(),
      ...(instance.startedAt ? {} : { startedAt: b.now() }),
      // Only interrupted ticks in a row count toward the budget; any other outcome breaks the run.
      interruptedTicks: outcome.type === "retryingTick" ? outcome.interruptedTicks : 0,
    };

    const outcomeUpdate =
      outcome.type === "completed"
        ? {
            status: "complete",
            output: outcome.output ?? null,
            errorName: null,
            errorMessage: null,
            completedAt: schemaUow.now(),
          }
        : outcome.type === "errored"
          ? {
              status: "errored",
              output: null,
              errorName: outcome.error.name,
              errorMessage: outcome.error.message,
              completedAt: schemaUow.now(),
            }
          : {
              // Waiting means only the steps it waits on move the instance on, which lets a tick
              // that finds none of them can resume skip the code. Code that continues in a new
              // tick, or reruns a tick that did not run, keeps it active.
              status: outcome.type === "suspended" && !outcome.checkpoint ? "waiting" : "active",
            };

    return b.set({ ...baseUpdate, ...outcomeUpdate }).check();
  });

  if (outcome.type === "retryingTick") {
    // The retry repeats the interrupted trigger, so it runs the same kind of task.
    uow.triggerHook(
      schemaUow.namespace ?? workflowsSchema.name,
      "onWorkflowEnqueued",
      {
        workflowName: instance.workflowName,
        instanceId: instance.instanceId,
        instanceRef: String(instance.id),
        reason: trigger,
        runnerVersion: 2,
      },
      { processAt: schemaUow.now().plus({ ms: outcome.delayMs }) },
    );
  } else if (outcome.type !== "suspended") {
    if (outcome.type === "completed") {
      triggerWorkflowTerminalHook(uow, instance, {
        status: "complete",
        ...(outcome.output == null ? {} : { output: outcome.output }),
      });
    } else if (outcome.type === "errored") {
      triggerWorkflowTerminalHook(uow, instance, {
        status: "errored",
        error: {
          name: outcome.error.name,
          message: outcome.error.message,
        },
      });
    }
    return;
  }

  scheduleWaitingStepTicks(uow, instance, mutations, {
    continuation: outcome.type === "suspended" && outcome.checkpoint,
  });
}

/**
 * Every step left waiting in `mutations` schedules the tick that resumes it, since one tick can
 * leave steps waiting for different kinds of tick, such as a retry beside a sleep. A step that
 * waits again on replay already has its tick, so it schedules none, which is why an interrupted
 * tick schedules its steps' ticks too: its rerun finds them already waiting. Each commit takes a
 * step's writes once, so each wait is scheduled once. `continuation` also schedules a tick right
 * away, for workflow code that asked to continue in a new tick.
 */
export function scheduleWaitingStepTicks(
  uow: IUnitOfWork,
  instance: WorkflowInstanceRecord,
  mutations: RunnerMutationBuffer,
  { continuation }: { continuation: boolean },
) {
  const schemaUow = uow.forSchema(workflowsSchema);
  const namespace = schemaUow.namespace ?? workflowsSchema.name;
  const scheduled = new Set<string>();
  function scheduleTick(reason: "wake" | "retry", at: { delayMs: number } | { date: Date }) {
    const key = `${reason}:${"delayMs" in at ? `+${at.delayMs}` : at.date.getTime()}`;
    if (scheduled.has(key)) {
      return;
    }
    scheduled.add(key);
    uow.triggerHook(
      namespace,
      "onWorkflowEnqueued",
      {
        workflowName: instance.workflowName,
        instanceId: instance.instanceId,
        instanceRef: String(instance.id),
        reason,
        runnerVersion: 2,
      },
      { processAt: "delayMs" in at ? schemaUow.now().plus({ ms: at.delayMs }) : at.date },
    );
  }
  if (continuation) {
    scheduleTick("wake", { delayMs: 0 });
  }
  const drafts = [
    ...mutations.stepCreates.values(),
    ...Array.from(mutations.stepUpdates.values(), (update) => update.data),
  ];
  for (const draft of drafts) {
    if (draft.status !== "waiting") {
      continue;
    }
    if (draft.nextRetryDelayMs !== undefined && draft.nextRetryDelayMs !== null) {
      scheduleTick("retry", { delayMs: draft.nextRetryDelayMs });
    } else if (draft.wakeDelayMs !== undefined && draft.wakeDelayMs !== null) {
      scheduleTick("wake", { delayMs: draft.wakeDelayMs });
    } else if (draft.wakeAt instanceof Date) {
      scheduleTick("wake", { date: draft.wakeAt });
    }
  }
}

export function triggerWorkflowTerminalHook(
  uow: IUnitOfWork,
  instance: WorkflowInstanceRecord,
  terminal: Pick<WorkflowTerminalHookPayload, "status" | "output" | "error">,
) {
  const namespace = uow.forSchema(workflowsSchema).namespace ?? workflowsSchema.name;
  uow.triggerHook(namespace, "onWorkflowTerminal", {
    terminalTransitionId: uow.idempotencyKey,
    workflowName: instance.workflowName,
    instanceId: instance.instanceId,
    instanceRef: String(instance.id),
    runGeneration: instance.runGeneration,
    params: instance.params,
    ...terminal,
  } satisfies WorkflowTerminalHookPayload);
}
