// Workflow tick runner (no task claiming, OCC-only coordination).

import type { StandardSchemaV1 } from "@fragno-dev/core/api";
import { FragnoId } from "@fragno-dev/db/schema";

import {
  ConcurrencyConflictError,
  type DatabaseRequestContext,
  type HooksMap,
  type IUnitOfWork,
  type TypedUnitOfWork,
} from "@fragno-dev/db";

import {
  applyOutcome,
  applyRunnerMutations,
  scheduleWaitingStepTicks,
  triggerWorkflowTerminalHook,
  type RunnerTaskOutcome,
} from "./runner/plan-writes";
import {
  createRunnerState,
  elapseWaits,
  type RunnerMutationBuffer,
  type RunnerState,
} from "./runner/state";
import { RunnerStep, type RunnerCheckpointOutcome, type RunnerTickEnd } from "./runner/step";
import type { WorkflowStepLivePumpRegistry } from "./runner/step-live-pump";
import type {
  RunnerTask,
  WorkflowEventRecord,
  WorkflowInstanceRecord,
  WorkflowStepEmissionRecord,
  WorkflowStepRecord,
} from "./runner/types";
import { resumesWait, toError } from "./runner/utils";
import { workflowsSchema } from "./schema";
import {
  createWorkflowStepCommittedControlPayload,
  selectCanonicalWorkflowStepEmissions,
} from "./step-emission-control";
import {
  isSystemEventActor,
  WORKFLOW_SYSTEM_PAUSE_CONSUMER_KEY,
  WORKFLOW_SYSTEM_PAUSE_EVENT_TYPE,
} from "./system-events";
import type { WorkflowEnqueuedHookPayload, WorkflowsRegistry } from "./workflow";

/**
 * How long a checkpointed tick keeps running workflow code past its checkpoints. Past it, the next
 * checkpoint yields to a new tick, which keeps a remote workflow well inside its activation
 * deadline and bounds how long one delivery holds its durable hook.
 */
const CHECKPOINTED_TICK_BUDGET_MS = 30_000;

/**
 * How long a tick that found its instance's run already ticking in this process waits in the
 * database before it reads the instance again, at least; the wait is drawn from up to twice it, so
 * the ticks that arrived together do not return together.
 */
const BUSY_INSTANCE_DEFER_MS = 2_000;

const isTerminalRunnerStatus = (status: string) =>
  status === "complete" || status === "terminated" || status === "errored";

type RunnerTickPlan = {
  processed: number;
  operations: Array<(uow: IUnitOfWork) => void>;
  /**
   * The events the tick read, when its commit leaves the workflow's code to the steps it waits on;
   * see `runWorkflowsTick`. Null for any other commit.
   */
  parkedKnowing: ReadonlySet<string> | null;
};

type RunnerTickContext = {
  workflowsByName: Map<string, WorkflowsRegistry[keyof WorkflowsRegistry]>;
  handlerTx: DatabaseRequestContext["handlerTx"];
  busHandlerTx: DatabaseRequestContext["handlerTx"];
  executionId: string;
  createEpoch: () => string;
  random: () => number;
  stepEmissions?: WorkflowStepLivePumpRegistry;
  now: () => Date;
  /** When this tick started; see CHECKPOINTED_TICK_BUDGET_MS. */
  startedAt: Date;
};

type RunnerTickSelectionResult = {
  instance: WorkflowInstanceRecord;
  steps: WorkflowStepRecord[];
  events: WorkflowEventRecord[];
  stepEmissions: WorkflowStepEmissionRecord[];
};

class WorkflowRunnerConcurrencyConflict extends Error {
  constructor(cause: unknown) {
    super("WORKFLOW_RUNNER_CONCURRENCY_CONFLICT");
    this.name = "WorkflowRunnerConcurrencyConflict";
    this.cause = cause;
  }
}

/**
 * A checkpoint whose writes failed. The tick's final commit would apply the same writes, so the
 * tick marks the instance errored instead, as a failed final commit does.
 */
class WorkflowCheckpointWriteError extends Error {
  constructor(cause: unknown) {
    super("WORKFLOW_CHECKPOINT_WRITE_FAILED");
    this.name = "WorkflowCheckpointWriteError";
    this.cause = cause;
  }
}

/**
 * A commit that succeeded, after which notifying the hook dispatcher of the hooks it queued failed.
 * It fails the tick's durable hook, so the hook retries, rather than its workflow.
 */
class WorkflowTickNotificationError extends Error {
  constructor(cause: unknown) {
    super("WORKFLOW_TICK_NOTIFICATION_FAILED");
    this.name = "WorkflowTickNotificationError";
    this.cause = cause;
  }
}

class WorkflowOutputValidationError extends Error {
  readonly workflowName: string;
  readonly issues: readonly StandardSchemaV1.Issue[];

  constructor(workflowName: string, issues: readonly StandardSchemaV1.Issue[]) {
    super("WORKFLOW_OUTPUT_INVALID");
    this.name = "WorkflowOutputValidationError";
    this.workflowName = workflowName;
    this.issues = issues;
  }
}

async function validateWorkflowOutput(
  workflowName: string,
  outputSchema: StandardSchemaV1 | undefined,
  output: unknown,
) {
  if (!outputSchema) {
    return output;
  }

  const result = await outputSchema["~standard"].validate(output);
  if (result.issues) {
    throw new WorkflowOutputValidationError(workflowName, result.issues);
  }

  return result.value;
}

/**
 * The time a tick runs at, which every wait due by then resumes at. The hook's own time is on the
 * database's clock and no later than its claim; the runner's clock may run behind it, and a wait
 * due by the hook's time must resume, or nothing would wake it again.
 */
function taskOf(payload: RunWorkflowsTickPayload, now: Date): RunnerTask {
  return { at: payload.timestamp > now ? payload.timestamp : now };
}

/**
 * Sort event history deterministically by createdAt, then id for tie-breaking.
 * Note: the DB already orders by createdAt; we keep a stable in-memory sort to
 * guard against equal timestamps or unordered retrieval paths.
 * Bigger picture: keeps event consumption stable across retries and OCC conflicts.
 */
function sortEventsForRunner(events: WorkflowEventRecord[]): WorkflowEventRecord[] {
  return events.toSorted((a, b) => {
    const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();

    if (timeDiff !== 0) {
      return timeDiff;
    }

    if (!a.id.internalId || !b.id.internalId) {
      throw new Error("WorkflowEventRecord missing internalId for tie-breaking");
    }

    if (a.id.internalId === b.id.internalId) {
      throw new Error("WorkflowEventRecord has duplicate internalId for tie-breaking");
    }

    // TODO: In some databases, like Postgres, ids are not strictly monotonic, so this tiebreaker is NOT guaranteed to be reliable.
    return a.id.internalId < b.id.internalId ? -1 : 1;
  });
}

/**
 * Locate pending system pause events for this run.
 * Bigger picture: pause requests are stored as system events to avoid conflicting instance writes.
 */
function findPendingPauseEvents(events: WorkflowEventRecord[]): WorkflowEventRecord[] {
  return events.filter(
    (event) =>
      isSystemEventActor(event.actor) &&
      event.type === WORKFLOW_SYSTEM_PAUSE_EVENT_TYPE &&
      !event.consumedByStepKey,
  );
}

function planConsumePauseEvents(pauseEvents: WorkflowEventRecord[]): RunnerTickPlan {
  if (pauseEvents.length === 0) {
    return { processed: 0, operations: [], parkedKnowing: null };
  }

  return {
    processed: 1,
    parkedKnowing: null,
    operations: [
      (uow) => {
        const schemaUow = uow.forSchema(workflowsSchema);
        for (const event of pauseEvents) {
          schemaUow.update("workflow_event", event.id, (b) =>
            b
              .set({
                consumedByStepKey: WORKFLOW_SYSTEM_PAUSE_CONSUMER_KEY,
                deliveredAt: b.now(),
              })
              .check(),
          );
        }
      },
    ],
  };
}

function planPauseInstance(
  instance: WorkflowInstanceRecord,
  pauseEvents: WorkflowEventRecord[],
): RunnerTickPlan {
  return {
    processed: 1,
    parkedKnowing: null,
    operations: [
      (uow) => {
        const schemaUow = uow.forSchema(workflowsSchema);
        schemaUow.update("workflow_instance", instance.id, (b) =>
          b.set({ status: "paused", updatedAt: b.now() }).check(),
        );
        for (const event of pauseEvents) {
          schemaUow.update("workflow_event", event.id, (b) =>
            b
              .set({
                consumedByStepKey: WORKFLOW_SYSTEM_PAUSE_CONSUMER_KEY,
                deliveredAt: b.now(),
              })
              .check(),
          );
        }
      },
    ],
  };
}

function planPauseOrTerminal(
  instance: WorkflowInstanceRecord,
  pauseEvents: WorkflowEventRecord[],
): RunnerTickPlan | null {
  if (isTerminalRunnerStatus(instance.status) || instance.status === "paused") {
    return planConsumePauseEvents(pauseEvents);
  }

  if (pauseEvents.length > 0) {
    return planPauseInstance(instance, pauseEvents);
  }

  return null;
}

function addStepCommittedEmissions(
  uow: IUnitOfWork,
  mutations: RunnerMutationBuffer,
  executionId: string,
) {
  const mutatedStepKeys = new Set<string>([
    ...mutations.stepCreates.keys(),
    ...mutations.stepUpdates.keys(),
  ]);
  const schemaUow = uow.forSchema(workflowsSchema);

  for (const request of mutations.stepEmissionCleanupRequests) {
    if (!mutatedStepKeys.has(request.stepKey)) {
      continue;
    }
    const payload = createWorkflowStepCommittedControlPayload(request.epoch);
    schemaUow.create("workflow_step_emission", {
      instanceRef: request.instanceRef,
      stepKey: request.stepKey,
      executionId,
      epoch: request.epoch,
      sequence: 0,
      actor: "system",
      payload,
      createdAt: schemaUow.now(),
    });
  }
}

/**
 * Whether an event arrived for the instance that the tick does not know. A step waiting for it
 * would not see it in this tick, so the tick ends and a fresh one reads it.
 */
function hasUnknownEvents(events: WorkflowEventRecord[], knownEventIds: ReadonlySet<string>) {
  return events.some(
    (event) =>
      !isSystemEventActor(event.actor) &&
      !event.consumedByStepKey &&
      !knownEventIds.has(event.id.toString()),
  );
}

/** When a waiting step falls due by its own clock; null for one only an event resumes. */
function dueAtOf(step: WorkflowStepRecord): Date | null {
  return step.nextRetryAt ?? step.wakeAt;
}

/**
 * The instance as a checkpoint that updated its row left it, for the tick's later commits to check.
 * A run's first checkpoint records when it started, which `now` stands in for, so the tick's own
 * commit keeps it.
 */
function asCheckpointed(instance: WorkflowInstanceRecord, now: Date): WorkflowInstanceRecord {
  const { id } = instance;
  return {
    ...instance,
    status: "active",
    startedAt: instance.startedAt ?? now,
    id: new FragnoId({
      externalId: id.externalId,
      internalId: id.internalId,
      version: id.version + 1,
    }),
  };
}

/** Reads what a tick of the instance works from. */
function findInstanceState<THooks extends HooksMap>(
  uow: TypedUnitOfWork<typeof workflowsSchema, [], unknown, THooks>,
  instanceRef: string,
) {
  return uow
    .find("workflow_instance", (b) => b.whereIndex("primary", (eb) => eb("id", "=", instanceRef)))
    .find("workflow_step", (b) =>
      b
        .whereIndex("idx_workflow_step_instanceRef_createdAt", (eb) =>
          eb("instanceRef", "=", instanceRef),
        )
        .orderByIndex("idx_workflow_step_instanceRef_createdAt", "asc"),
    )
    .find("workflow_event", (b) =>
      b
        .whereIndex("idx_workflow_event_instanceRef_createdAt", (eb) =>
          eb("instanceRef", "=", instanceRef),
        )
        .orderByIndex("idx_workflow_event_instanceRef_createdAt", "asc"),
    );
}

/**
 * Commits a checkpointed workflow's finished steps without ending its tick, so the workflow keeps
 * running instead of replaying in a new tick. It writes what a tick's commit writes for them: the
 * step rows, their application writes, the ticks their waits need, and the instance row, whose
 * version every later commit of the tick checks. The instance is active, since the tick continues
 * past what it commits: a redelivered tick after the runner stops runs the code.
 *
 * Then it reads the instance again, and the tick continues only if a fresh tick would see what the
 * tick sees: no other commit since, no pause pending, no event the tick does not know, which
 * includes events these steps inserted, and no wait that fell due while the tick ran. Reading
 * after the commit, rather than before, also sees what arrived while the commit ran. Otherwise, or
 * once the tick ran past its budget, the tick ends, and a new tick continues from what it
 * committed.
 *
 * A conflict, from another tick or from an application row a step's mutation checks, leaves the
 * writes to the tick's own commit, whose retries tell the two apart.
 */
async function commitCheckpoint(
  mutations: RunnerMutationBuffer,
  state: RunnerState,
  task: RunnerTask,
  knownEventIds: ReadonlySet<string>,
  ctx: RunnerTickContext,
): Promise<RunnerCheckpointOutcome> {
  const { instance } = state;
  let writing = false;
  let committed = false;
  try {
    await ctx
      .handlerTx({
        // Without a read it tries once; the tick's final commit retries from fresh state.
        onAfterRetrieve: (uow) => {
          uow.forSchema(workflowsSchema).update("workflow_instance", instance.id, (b) =>
            b
              .set({
                status: "active",
                updatedAt: b.now(),
                ...(instance.startedAt ? {} : { startedAt: b.now() }),
              })
              .check(),
          );
          applyRunnerMutations(uow, mutations, ctx.workflowsByName, ctx.executionId);
          addStepCommittedEmissions(uow, mutations, ctx.executionId);
          scheduleWaitingStepTicks(uow, instance, mutations, { continuation: false });
        },
        onBeforeMutate: () => {
          writing = true;
        },
      })
      .transform(() => {
        committed = true;
        state.instance = asCheckpointed(instance, ctx.now());
      })
      .execute();
  } catch (error) {
    if (committed) {
      // The writes are durable; only telling the hook dispatcher about the hooks they queued
      // failed. The tick stops here and fails its own hook, whose retry replays from these writes.
      throw new WorkflowTickNotificationError(error);
    }
    if (error instanceof ConcurrencyConflictError) {
      return "rejected";
    }
    throw writing ? new WorkflowCheckpointWriteError(error) : error;
  }

  // A failed read fails the tick, and its durable hook retries it.
  const [observed, steps, events] = await ctx
    .handlerTx()
    .retrieve(({ forSchema }) => findInstanceState(forSchema(workflowsSchema), String(instance.id)))
    .transformRetrieve(
      ([instances, steps, events]) => [instances[0] ?? null, steps, events] as const,
    )
    .execute();
  const now = ctx.now();
  // Waits the tick left waiting because they were not due by its time.
  const fellDueMeanwhile = steps.some((step) => {
    const dueAt = step.status === "waiting" ? dueAtOf(step) : null;
    return dueAt !== null && dueAt > task.at && dueAt <= now;
  });
  const fresh =
    observed !== null &&
    observed.id.version === state.instance.id.version &&
    findPendingPauseEvents(events).length === 0 &&
    !hasUnknownEvents(events, knownEventIds) &&
    !fellDueMeanwhile &&
    now.getTime() - ctx.startedAt.getTime() < CHECKPOINTED_TICK_BUDGET_MS;
  return fresh ? "continue" : "yield";
}

async function planRunTask(
  selection: RunnerTickSelectionResult,
  task: RunnerTask,
  ctx: RunnerTickContext,
  payload: RunWorkflowsTickPayload,
): Promise<RunnerTickPlan> {
  const events = sortEventsForRunner(selection.events);
  const canonicalStepEmissions = selectCanonicalWorkflowStepEmissions({
    steps: selection.steps,
    emissions: selection.stepEmissions,
  });
  const state = createRunnerState(
    selection.instance,
    selection.steps,
    events,
    canonicalStepEmissions,
  );
  const knownEventIds = new Set(events.map((event) => event.id.toString()));
  const outcome = await runTask(selection.instance, task, state, knownEventIds, ctx);
  elapseWaits(state, state.mutations, ctx.now().getTime());

  return {
    processed: 1,
    parkedKnowing: outcome.type === "suspended" && !outcome.checkpoint ? knownEventIds : null,
    operations: [
      (uow) => {
        applyRunnerMutations(uow, state.mutations, ctx.workflowsByName, ctx.executionId);
        addStepCommittedEmissions(uow, state.mutations, ctx.executionId);
        // The instance as the tick's checkpoints left it.
        applyOutcome(uow, state.instance, outcome, payload.reason, state.mutations);
      },
    ],
  };
}

/**
 * Build the workflow event delivered to user code.
 * Bigger picture: runner invokes workflows with a stable event payload derived from instance state.
 */
function buildWorkflowEvent(instance: WorkflowInstanceRecord) {
  return {
    payload: instance.params ?? {},
    timestamp: instance.createdAt,
    instanceId: instance.instanceId,
    runGeneration: instance.runGeneration,
  };
}

class WorkflowStalledError extends Error {
  constructor() {
    super(
      "WORKFLOW_STALLED: the workflow stopped without settling or waiting on a step. Workflow code may await only steps; do other asynchronous work inside a step.do callback.",
    );
    this.name = "WorkflowStalledError";
  }
}

async function outcomeOf(
  workflowName: string,
  outputSchema: StandardSchemaV1 | undefined,
  end: RunnerTickEnd,
): Promise<RunnerTaskOutcome> {
  if (end.type === "returned") {
    try {
      return {
        type: "completed",
        output: await validateWorkflowOutput(workflowName, outputSchema, end.value),
      };
    } catch (error) {
      return { type: "errored", error: toError(error) };
    }
  }
  if (end.type === "threw") {
    return { type: "errored", error: toError(end.error) };
  }
  if (end.type === "parked") {
    return { type: "suspended", checkpoint: end.checkpoint };
  }
  return { type: "errored", error: new WorkflowStalledError() };
}

/**
 * Execute workflow code for a single tick using RunnerStep and return an outcome.
 * Bigger picture: converts user code into buffered mutations plus a scheduling decision.
 */
async function runTask(
  instance: WorkflowInstanceRecord,
  task: RunnerTask,
  state: ReturnType<typeof createRunnerState>,
  knownEventIds: ReadonlySet<string>,
  ctx: RunnerTickContext,
): Promise<RunnerTaskOutcome> {
  const workflow = ctx.workflowsByName.get(instance.workflowName);
  if (!workflow) {
    return { type: "errored", error: new Error("WORKFLOW_NOT_FOUND") };
  }

  // WorkflowRegistryEntry erases schema generics, but registered definitions retain this contract.
  const outputSchema = workflow.outputSchema as StandardSchemaV1 | undefined;

  const step = new RunnerStep({
    state,
    task,
    workflowName: instance.workflowName,
    instanceId: instance.instanceId,
    handlerTx: ctx.busHandlerTx,
    executionId: ctx.executionId,
    createEpoch: ctx.createEpoch,
    stepEmissions: ctx.stepEmissions,
    workflowsByName: ctx.workflowsByName,
    checkpoint:
      workflow.checkpoint === "step"
        ? async (mutations) => await commitCheckpoint(mutations, state, task, knownEventIds, ctx)
        : null,
    execution: workflow.remote ? "remote" : "local",
    now: ctx.now,
  });
  const initialEvent = buildWorkflowEvent(instance);

  const end = await step.runTick(
    async (): Promise<unknown> => await workflow.run(initialEvent, step),
  );
  let outcome = await outcomeOf(instance.workflowName, outputSchema, end);
  // Fails the tick as its own commit would have: a checkpoint commits writes the tick buffered.
  const { checkpointFailure } = step;
  if (checkpointFailure) {
    throw checkpointFailure.error;
  }
  // Outranks whatever the workflow returned or threw: the host saw that the tick did not run.
  if (workflow.remote && step.tickInterruption) {
    outcome = { type: "interrupted", error: step.tickInterruption, jitter: ctx.random() };
  }
  // The other tick owns the instance, so this one commits nothing, whatever the workflow made of
  // the conflict.
  if (step.concurrencyConflict) {
    throw new WorkflowRunnerConcurrencyConflict(step.concurrencyConflict);
  }
  return outcome;
}

/**
 * Whether the instance has nothing to do at `at`: it is waiting, so only the steps it waits on move
 * it on, and none of them can resume. Workflow code advances only through those steps, so running
 * it would park them again; skipping it saves the replay, which for a remote workflow is a worker
 * load. An instance with no waiting step runs: a parked tick leaves one, so the code has more to
 * do, as for an instance an earlier runner left waiting to continue.
 */
function isBlocked(
  selection: Pick<RunnerTickSelectionResult, "instance" | "steps" | "events">,
  at: Date,
): boolean {
  if (selection.instance.status !== "waiting") {
    return false;
  }
  const waitingSteps = selection.steps.filter((step) => step.status === "waiting");
  if (waitingSteps.length === 0) {
    return false;
  }
  // `waitForEvent` matches events by type alone.
  const canResume = (step: WorkflowStepRecord) => {
    if (step.nextRetryAt) {
      return step.nextRetryAt <= at;
    }
    if (step.wakeAt && step.wakeAt <= at) {
      return true;
    }
    if (step.type === "waitForEvent") {
      return selection.events.some((event) => resumesEventWait(event, step));
    }
    return step.wakeAt === null;
  };
  return !waitingSteps.some(canResume);
}

/** Whether `event` resumes `step` if it waits for an event, by the rule its tick applies. */
function resumesEventWait(event: WorkflowEventRecord, step: WorkflowStepRecord): boolean {
  return (
    step.status === "waiting" &&
    step.type === "waitForEvent" &&
    step.waitEventType !== null &&
    resumesWait(event, { type: step.waitEventType, deadline: step.wakeAt })
  );
}

/** Ticks that run no workflow code, counted against those that do. */
function logSkippedTick(payload: RunWorkflowsTickPayload, reason: "nothing-due" | "instance-busy") {
  console.info("fragno.workflow_tick.skipped", {
    workflowName: payload.workflowName,
    instanceId: payload.instanceId,
    trigger: payload.reason,
    reason,
  });
}

/**
 * Produce the execution plan for this tick: which mutations to run and how much
 * work was processed, without executing any writes yet.
 *
 * This is async because workflow execution will call user code and await step
 * helpers; the plan must be built before mutations are scheduled.
 *
 * Bigger picture: creates the write plan for a single-transaction tick.
 */
async function buildTickPlan(
  selectionResult: RunnerTickSelectionResult,
  task: RunnerTask,
  ctx: RunnerTickContext,
  payload: RunWorkflowsTickPayload,
  takeTurn: () => boolean,
): Promise<RunnerTickPlan | "busy"> {
  // Phase 1: pause/terminal handling (consumes pause events or pauses the instance).
  const pendingPauseEvents = findPendingPauseEvents(selectionResult.events);
  const pausePlan = planPauseOrTerminal(selectionResult.instance, pendingPauseEvents);
  if (pausePlan) {
    return pausePlan;
  }

  // Skipping needs no turn: a tick that is running covers whatever it goes on to do.
  if (!payload.queuedByEarlierRunner && isBlocked(selectionResult, task.at)) {
    logSkippedTick(payload, "nothing-due");
    return { processed: 0, operations: [], parkedKnowing: null };
  }

  if (!takeTurn()) {
    return "busy";
  }
  // Phase 2: execute user workflow code and apply buffered mutations/outcome.
  return await planRunTask(selectionResult, task, ctx, payload);
}

/**
 * Mark the instance errored after a failed mutation phase.
 * Bigger picture: prevents durable hook retries from looping on non-retryable mutation failures.
 */
async function markInstanceErrored(
  handlerTx: DatabaseRequestContext["handlerTx"],
  payload: RunWorkflowsTickPayload,
  runGeneration: number,
  error: Error,
): Promise<boolean> {
  let updated = false;
  await handlerTx({
    onAfterRetrieve: (uow, results) => {
      const [instances] = results as [WorkflowInstanceRecord[]];
      const instance = instances[0];
      if (!instance) {
        return;
      }
      // A restart since the failed write started another run, which the failure does not end.
      if (isTerminalRunnerStatus(instance.status) || instance.runGeneration !== runGeneration) {
        return;
      }

      const schemaUow = uow.forSchema(workflowsSchema);
      schemaUow.update("workflow_instance", instance.id, (b) => {
        const now = b.now();
        return b
          .set({
            status: "errored",
            output: null,
            errorName: error.name,
            errorMessage: error.message,
            updatedAt: now,
            completedAt: now,
            ...(instance.startedAt ? {} : { startedAt: now }),
          })
          .check();
      });
      triggerWorkflowTerminalHook(uow, instance, {
        status: "errored",
        error: { name: error.name, message: error.message },
      });
      updated = true;
    },
  })
    .retrieve(({ forSchema }) =>
      forSchema(workflowsSchema).find("workflow_instance", (b) =>
        b.whereIndex("primary", (eb) => eb("id", "=", payload.instanceRef)),
      ),
    )
    .execute();

  return updated;
}

/** The durable hook that delivered a tick. */
export type WorkflowTickHook = {
  /** See `HookContext.defer`. */
  defer: (delayMs: number) => void;
};

type RunWorkflowsTickOptions = {
  handlerTx: DatabaseRequestContext["handlerTx"];
  busHandlerTx?: DatabaseRequestContext["handlerTx"];
  workflows: WorkflowsRegistry;
  payload: RunWorkflowsTickPayload;
  workflowsByName?: Map<string, WorkflowsRegistry[keyof WorkflowsRegistry]>;
  createExecutionId: () => string;
  createEpoch: () => string;
  /** Uniform draws in [0, 1); seeded runtimes keep retry delays reproducible. */
  random: () => number;
  now: () => Date;
  /** The runs with a tick running in this process; see `runWorkflowsTick`. */
  runningTicks: Set<string>;
  /** Null for a tick that no durable hook delivered, such as one a test runs. */
  hook: WorkflowTickHook | null;
  stepEmissions?: WorkflowStepLivePumpRegistry;
};

export type RunWorkflowsTickPayload = Omit<WorkflowEnqueuedHookPayload, "runnerVersion"> & {
  timestamp: Date;
  /** See `WorkflowEnqueuedHookPayload.runnerVersion`. */
  queuedByEarlierRunner: boolean;
};

/**
 * Execute one tick, reading once and committing its outcome once; checkpointed workflows also
 * commit finished steps at each checkpoint.
 *
 * A tick works on whichever run its instance is in when it reads it, so any hook of an instance
 * serves as well as another. Ticks of one run take turns in this process: a tick that started
 * while another was running would replay from steps the other had not committed yet, and could
 * repeat a step whose effects the other had already caused. A tick that finds its run's tick
 * running defers its own hook, which reads the instance again later; no hook completes on behalf
 * of another. A run that a restart started does not wait for a tick of the run it replaced, whose
 * commit the restart fences out.
 *
 * A tick whose commit leaves the code to the steps it waits on reads the instance again after it.
 * A tick that skipped the instance in the meantime read it before the commit, so it skipped an
 * event that a step of this commit now waits for; so would a step's own insert of an event, which
 * queues no hook. Either way this tick's hook runs again for it.
 */
export async function runWorkflowsTick(options: RunWorkflowsTickOptions): Promise<number> {
  const result = await runTick(options);
  if (result.type === "busy") {
    options.hook?.defer(BUSY_INSTANCE_DEFER_MS * (1 + options.random()));
    logSkippedTick(options.payload, "instance-busy");
    return 0;
  }
  if (result.type === "parked" && (await hasUnseenEvents(options, result.knownEventIds))) {
    options.hook?.defer(0);
  }
  return result.processed;
}

/** Identifies a run, which one tick at a time works on in this process. */
function runKeyOf(instance: WorkflowInstanceRecord): string {
  return `${String(instance.id)}\u0000${instance.runGeneration}`;
}

/**
 * Whether an event that a step the commit left waiting would take arrived without the tick seeing
 * it, read afresh. Only an event the tick has not seen counts: each run again sees it, so this
 * never repeats for the same state, whatever else the instance's rows say.
 */
async function hasUnseenEvents(
  options: RunWorkflowsTickOptions,
  knownEventIds: ReadonlySet<string>,
): Promise<boolean> {
  const { instanceRef } = options.payload;
  const [instance, steps, events] = await options
    .handlerTx()
    .retrieve(({ forSchema }) => findInstanceState(forSchema(workflowsSchema), instanceRef))
    .transformRetrieve(
      ([instances, steps, events]) => [instances[0] ?? null, steps, events] as const,
    )
    .execute();
  return (
    instance !== null &&
    !isTerminalRunnerStatus(instance.status) &&
    instance.status !== "paused" &&
    events.some(
      (event) =>
        !knownEventIds.has(event.id.toString()) &&
        steps.some((step) => resumesEventWait(event, step)),
    )
  );
}

type RunnerTickResult =
  | { type: "busy" }
  | { type: "ran"; processed: number }
  /** Committed, leaving the code to the steps it waits on, having read `knownEventIds`. */
  | { type: "parked"; processed: number; knownEventIds: ReadonlySet<string> };

async function runTick(options: RunWorkflowsTickOptions): Promise<RunnerTickResult> {
  const workflowsByName =
    options.workflowsByName ??
    new Map<string, WorkflowsRegistry[keyof WorkflowsRegistry]>(
      Object.values(options.workflows).map((entry) => [entry.name, entry]),
    );

  if (workflowsByName.size === 0) {
    return { type: "ran", processed: 0 };
  }
  const { createExecutionId, createEpoch, runningTicks, payload } = options;
  const startedAt = options.now();

  // Instance-scoped tick: we only fetch data for the payload's instance/run.
  let plan: RunnerTickPlan = { processed: 0, operations: [], parkedKnowing: null };
  let busy = false;
  let mutatePhase = false;
  let committed = false;
  // The run this tick's code ran for, once read.
  let ranGeneration: number | null = null;
  // The run this tick holds its turn for; a retry of the transaction may read another.
  let heldRun: string | null = null;
  const release = () => {
    if (heldRun !== null) {
      runningTicks.delete(heldRun);
      heldRun = null;
    }
  };

  try {
    await options
      .handlerTx({
        // We must plan mutations after retrieve and before executeMutations. The
        // transform hooks are synchronous and run too late, so we use onAfterRetrieve.
        onAfterRetrieve: async (uow, results) => {
          const executionId = createExecutionId();
          plan = { processed: 0, operations: [], parkedKnowing: null };
          busy = false;
          mutatePhase = false;

          const [instances, steps, events, stepEmissions] = results as [
            WorkflowInstanceRecord[],
            WorkflowStepRecord[],
            WorkflowEventRecord[],
            WorkflowStepEmissionRecord[],
          ];
          const instance = instances[0];
          if (!instance) {
            return;
          }
          const takeTurn = () => {
            const run = runKeyOf(instance);
            if (run === heldRun) {
              return true;
            }
            release();
            if (runningTicks.has(run)) {
              return false;
            }
            runningTicks.add(run);
            heldRun = run;
            return true;
          };
          ranGeneration = instance.runGeneration;
          const task = taskOf(payload, options.now());
          const built = await buildTickPlan(
            { instance, steps, events, stepEmissions },
            task,
            {
              workflowsByName,
              handlerTx: options.handlerTx,
              busHandlerTx: options.busHandlerTx ?? options.handlerTx,
              executionId,
              createEpoch,
              random: options.random,
              stepEmissions: options.stepEmissions,
              now: options.now,
              startedAt,
            },
            payload,
            takeTurn,
          );
          if (built === "busy") {
            busy = true;
            return;
          }
          plan = built;
          for (const operation of plan.operations) {
            operation(uow);
          }
        },
        onBeforeMutate: () => {
          mutatePhase = true;
        },
      })
      .retrieve(({ forSchema }) =>
        findInstanceState(forSchema(workflowsSchema), payload.instanceRef).find(
          "workflow_step_emission",
          (b) =>
            b
              .whereIndex("idx_workflow_step_emission_instance_createdAt_sequence_id", (eb) =>
                eb("instanceRef", "=", payload.instanceRef),
              )
              .orderByIndex("idx_workflow_step_emission_instance_createdAt_sequence_id", "asc"),
        ),
      )
      .transform(() => {
        committed = true;
      })
      .execute();
  } catch (err) {
    if (committed) {
      // As for a checkpoint: the outcome is durable and stands, and the hook's retry finds it.
      throw new WorkflowTickNotificationError(err);
    }
    if (err instanceof WorkflowRunnerConcurrencyConflict) {
      // Another tick of the run is in one of its steps, and its commit will conflict with this
      // one; this tick runs again once it is out.
      return { type: "busy" };
    }
    if (err instanceof ConcurrencyConflictError) {
      return { type: "ran", processed: 0 };
    }
    if ((mutatePhase || err instanceof WorkflowCheckpointWriteError) && ranGeneration !== null) {
      const error = toError(err instanceof WorkflowCheckpointWriteError ? err.cause : err);
      await markInstanceErrored(options.handlerTx, payload, ranGeneration, error);
      return { type: "ran", processed: 0 };
    }
    throw err;
  } finally {
    release();
  }

  if (busy) {
    return { type: "busy" };
  }
  return plan.parkedKnowing
    ? { type: "parked", processed: plan.processed, knownEventIds: plan.parkedKnowing }
    : { type: "ran", processed: plan.processed };
}
