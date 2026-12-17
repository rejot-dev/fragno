// In-memory runner state derived from a single tick's retrieved data.

import type { HandlerTxContext, HooksMap } from "@fragno-dev/db";

import type {
  AnyTxResult,
  WorkflowStepEmissionsCleanupHookPayload,
  WorkflowStepHookOperation,
  WorkflowStepWorkflowOperation,
} from "../workflow";
import type {
  WorkflowEventRecord,
  WorkflowEventUpdate,
  WorkflowInstanceRecord,
  WorkflowStepCreateDraft,
  WorkflowStepEmissionRecord,
  WorkflowStepRecord,
  WorkflowStepUpdateDraft,
} from "./types";

export type WorkflowStepSnapshot = Partial<Omit<WorkflowStepRecord, "id">> & {
  id?: WorkflowStepRecord["id"];
};

export type WorkflowStepTxMutation =
  | ((ctx: HandlerTxContext<HooksMap>) => void)
  | WorkflowStepHookOperation;

/** What one step's `tx` queued, applied only if the step settled the way the writes were for. */
export type StepTxWrites = {
  mutations: WorkflowStepTxMutation[];
  serviceCalls: AnyTxResult[];
  workflowServiceCalls: WorkflowStepWorkflowOperation[];
};

export type RunnerMutationBuffer = {
  stepCreates: Map<string, WorkflowStepCreateDraft>;
  stepUpdates: Map<
    string,
    {
      id: WorkflowStepRecord["id"];
      data: WorkflowStepUpdateDraft;
    }
  >;
  eventUpdates: Map<
    string,
    {
      id: WorkflowEventRecord["id"];
      data: WorkflowEventUpdate;
    }
  >;
  /** By step key, so a checkpoint commits a step's writes together with the step. */
  stepTxWrites: Map<string, StepTxWrites>;
  stepEmissionCleanupRequests: WorkflowStepEmissionsCleanupHookPayload[];
};

export type RunnerState = {
  instance: WorkflowInstanceRecord;
  stepsByKey: Map<string, WorkflowStepSnapshot>;
  events: WorkflowEventRecord[];
  stepEmissions: WorkflowStepEmissionRecord[];
  mutations: RunnerMutationBuffer;
  /**
   * When each step's relative wait (a sleep, a wait's timeout, a retry's backoff) last started
   * counting, on the runner's clock, so a commit later in the tick does not postpone it.
   */
  waitStartedAt: Map<string, number>;
};

/**
 * Build a fresh mutation buffer for a single runner tick.
 * Bigger picture: captures all intended writes so the runner can apply them after retrieval.
 */
function createMutationBuffer(): RunnerMutationBuffer {
  return {
    stepCreates: new Map(),
    stepUpdates: new Map(),
    eventUpdates: new Map(),
    stepTxWrites: new Map(),
    stepEmissionCleanupRequests: [],
  };
}

/**
 * Detaches the writes of the steps `includes` accepts, so a checkpoint can commit them apart from
 * the rest of the tick. Returns null when those steps wrote nothing.
 */
export function takeStepMutations(
  state: RunnerState,
  includes: (stepKey: string) => boolean,
): RunnerMutationBuffer | null {
  const { mutations } = state;
  const taken = createMutationBuffer();
  for (const map of ["stepCreates", "stepUpdates", "stepTxWrites"] as const) {
    for (const [stepKey, entry] of mutations[map]) {
      if (includes(stepKey)) {
        (taken[map] as Map<string, typeof entry>).set(stepKey, entry);
        mutations[map].delete(stepKey);
      }
    }
  }
  for (const [eventKey, entry] of mutations.eventUpdates) {
    const { consumedByStepKey } = entry.data;
    if (consumedByStepKey && includes(consumedByStepKey)) {
      taken.eventUpdates.set(eventKey, entry);
      mutations.eventUpdates.delete(eventKey);
    }
  }
  taken.stepEmissionCleanupRequests = mutations.stepEmissionCleanupRequests.filter((request) =>
    includes(request.stepKey),
  );
  mutations.stepEmissionCleanupRequests = mutations.stepEmissionCleanupRequests.filter(
    (request) => !includes(request.stepKey),
  );

  const empty =
    taken.stepCreates.size === 0 &&
    taken.stepUpdates.size === 0 &&
    taken.stepTxWrites.size === 0 &&
    taken.eventUpdates.size === 0 &&
    taken.stepEmissionCleanupRequests.length === 0;
  return empty ? null : taken;
}

/**
 * Puts back writes a checkpoint took but did not commit, ahead of the writes queued since, so the
 * tick's final commit applies them in the order they were made. The steps that took them settled
 * before the others, so their keys are not in the buffer again.
 */
export function restoreStepMutations(state: RunnerState, taken: RunnerMutationBuffer): void {
  const { mutations } = state;
  state.mutations = {
    stepCreates: new Map([...taken.stepCreates, ...mutations.stepCreates]),
    stepUpdates: new Map([...taken.stepUpdates, ...mutations.stepUpdates]),
    eventUpdates: new Map([...taken.eventUpdates, ...mutations.eventUpdates]),
    stepTxWrites: new Map([...taken.stepTxWrites, ...mutations.stepTxWrites]),
    stepEmissionCleanupRequests: [
      ...taken.stepEmissionCleanupRequests,
      ...mutations.stepEmissionCleanupRequests,
    ],
  };
}

/**
 * Create runner state from retrieved instance/steps/events.
 * Bigger picture: this snapshot is the in-memory source of truth during workflow execution.
 */
export function createRunnerState(
  instance: WorkflowInstanceRecord,
  steps: WorkflowStepRecord[],
  events: WorkflowEventRecord[],
  stepEmissions: WorkflowStepEmissionRecord[],
): RunnerState {
  const stepsByKey = new Map<string, WorkflowStepSnapshot>();
  for (const step of steps) {
    stepsByKey.set(step.stepKey, step);
  }

  return {
    instance,
    stepsByKey,
    events,
    stepEmissions,
    mutations: createMutationBuffer(),
    waitStartedAt: new Map(),
  };
}

/**
 * Shortens the relative waits in `mutations` by the time they already waited. A commit resolves a
 * relative wait against the database's clock when it runs, so without this a sleep parked beside
 * a slow step would fall due late by however long the tick ran on.
 */
export function elapseWaits(state: RunnerState, mutations: RunnerMutationBuffer, nowMs: number) {
  const drafts = [
    ...mutations.stepCreates,
    ...Array.from(mutations.stepUpdates, ([stepKey, update]) => [stepKey, update.data] as const),
  ];
  for (const [stepKey, draft] of drafts) {
    const startedAt = state.waitStartedAt.get(stepKey);
    if (startedAt === undefined) {
      continue;
    }
    // Not clamped: a wait that expired before the commit keeps the moment it expired, in the past,
    // so waits that expired at different moments still fall due in order, and its tick runs at once.
    const elapsedMs = Math.max(0, nowMs - startedAt);
    if (typeof draft.wakeDelayMs === "number") {
      draft.wakeDelayMs -= elapsedMs;
    }
    if (typeof draft.nextRetryDelayMs === "number") {
      draft.nextRetryDelayMs -= elapsedMs;
    }
    // Writes a checkpoint gives back are elapsed again at the next commit, from here.
    state.waitStartedAt.set(stepKey, nowMs);
  }
}
