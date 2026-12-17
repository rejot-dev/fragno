// Runner implementation of the WorkflowStep interface.

import { AsyncLocalStorage } from "node:async_hooks";

import { BufferedPumpScopeAlreadyOpenError } from "@fragno-dev/db/buffered-pump";

import type { DatabaseRequestContext } from "@fragno-dev/db";

import type { RemoteWorkflowStepHost, RemoteWorkflowWaitForEventOptions } from "../remote-workflow";
import {
  isWorkflowEventConsumedControlPayload,
  selectWorkflowStepReplayEpochs,
} from "../step-emission-control";
import {
  buildNestedStepKey,
  buildStepKey,
  ROOT_STEP_SCOPE,
  type WorkflowStepIdentity,
} from "../step-identity";
import { isSystemEventActor } from "../system-events";
import { parseDurationMs } from "../utils";
import type {
  AnyTxResult,
  WorkflowDuration,
  WorkflowStepConsumedEvent,
  WorkflowStepEmission,
  WorkflowStep,
  WorkflowRegistryEntry,
  WorkflowStepConfig,
  WorkflowStepConsumeTx,
  WorkflowStepEvent,
  WorkflowStepTx,
  WorkflowStepWorkflowOperation,
} from "../workflow";
import { NonRetryableError, WaitForEventTimeoutError } from "../workflow";
import { validateAndNormalizeWorkflowOperation } from "../workflow-operation";
import {
  createWorkflowTick,
  type WorkflowDueWait,
  type WorkflowStepCallOutcome,
  type WorkflowTick,
} from "../workflow-tick";
import {
  elapseWaits,
  restoreStepMutations,
  takeStepMutations,
  type RunnerMutationBuffer,
  type RunnerState,
  type WorkflowStepSnapshot,
  type WorkflowStepTxMutation,
} from "./state";
import {
  createWorkflowStepLivePump,
  workflowStepLivePumpKey,
  workflowStepScopeKey,
} from "./step-live-pump";
import type { WorkflowStepLivePumpRegistry } from "./step-live-pump";
import type {
  RunnerTask,
  WorkflowEventRecord,
  WorkflowEventUpdate,
  WorkflowStepCreateDraft,
  WorkflowStepUpdateDraft,
} from "./types";
import { isMutateOnlyTx, isNonRetryableError, resumesWait, toError } from "./utils";

/** Why a step waits for a later tick. */
export type RunnerStepSuspendReason =
  | { type: "sleep"; stepKey: string; delayMs?: number | null; runAt?: Date }
  | {
      type: "waitForEvent";
      stepKey: string;
      eventType: string;
      delayMs?: number | null;
      runAt?: Date;
    }
  | { type: "retry"; stepKey: string; delayMs?: number | null }
  | { type: "checkpoint"; stepKey: string; delayMs: 0 };

export class RunnerStepSuspended extends Error {
  readonly reason: RunnerStepSuspendReason;

  constructor(reason: RunnerStepSuspendReason) {
    super("WORKFLOW_STEP_SUSPENDED");
    this.name = "RunnerStepSuspended";
    this.reason = reason;
  }
}

/**
 * How a checkpoint ended: committed and the tick continues; committed, but the tick must end so a
 * fresh one reads what changed; or not committed, its writes left to the tick's own commit.
 */
export type RunnerCheckpointOutcome = "continue" | "yield" | "rejected";

/** How a tick of workflow code ended. */
export type RunnerTickEnd =
  | { type: "returned"; value: unknown }
  | { type: "threw"; error: unknown }
  | { type: "parked"; checkpoint: boolean }
  // Nothing settled the run and no step waits: the code awaited something other than a step.
  | { type: "stalled" };

/**
 * Where workflow code runs. Local code runs here, under this tick's driver. Remote code runs in
 * another realm under its own driver, which ends the tick and reports how through the remote host.
 */
type RunnerStepExecution = "local" | "remote";

type RunnerStepOptions = {
  state: RunnerState;
  task: RunnerTask;
  execution: RunnerStepExecution;
  workflowName: string;
  instanceId: string;
  handlerTx: DatabaseRequestContext["handlerTx"];
  executionId: string;
  createEpoch: () => string;
  stepEmissions: WorkflowStepLivePumpRegistry;
  workflowsByName: ReadonlyMap<string, WorkflowRegistryEntry>;
  /**
   * Commits the writes of the steps that are not running before a step runs workflow code; null
   * leaves every write to the tick's own commit.
   */
  checkpoint: ((mutations: RunnerMutationBuffer) => Promise<RunnerCheckpointOutcome>) | null;
  /** The runner's clock, which times how long relative waits have waited within the tick. */
  now: () => Date;
};

type StepTxQueue = {
  tx: WorkflowStepTx;
  /** Throws once the attempt ended. */
  assertLive: () => void;
  /** Ends the attempt. */
  end: () => void;
  commitSuccess: () => void;
  commitTerminalError: () => void;
};

type StepExecutionContext = {
  identity: WorkflowStepIdentity;
};

function isSettledStatus(status: string | null | undefined): boolean {
  return status === "completed" || status === "errored";
}

/**
 * Strip delay-only fields from persisted snapshots.
 * Bigger picture: runner state stores the durable fields, not scheduling hints.
 */
function stripDelayFields<T extends Record<string, unknown>>(data: T): T {
  const { nextRetryDelayMs, wakeDelayMs, ...rest } = data as T & {
    nextRetryDelayMs?: unknown;
    wakeDelayMs?: unknown;
  };
  return rest as T;
}

function isCompletedStatus(status?: string | null): boolean {
  return status === "completed";
}

/**
 * Compute retry delay based on the configured backoff strategy.
 * Bigger picture: centralizes retry timing so scheduling is deterministic.
 */
function computeBackoffDelayMs(
  retries: NonNullable<WorkflowStepConfig["retries"]>,
  attempt: number,
): number {
  const baseDelay = parseDurationMs(retries.delay);
  switch (retries.backoff) {
    case "linear":
      return baseDelay * Math.max(attempt, 1);
    case "exponential":
      return baseDelay * Math.pow(2, Math.max(attempt - 1, 0));
    case "constant":
    case undefined:
      return baseDelay;
  }

  throw new Error("Unsupported workflow retry backoff strategy.");
}

export function isRunnerStepSuspended(error: unknown): error is RunnerStepSuspended {
  if (error instanceof RunnerStepSuspended) {
    return true;
  }
  if (!error || typeof error !== "object") {
    return false;
  }
  return (
    "name" in error &&
    ((error as { name?: unknown }).name === "RunnerStepSuspended" ||
      (error as { name?: unknown }).name === "RemoteWorkflowSuspendedError") &&
    "reason" in error
  );
}

function buildErrorFromSnapshot(snapshot: WorkflowStepSnapshot): Error {
  if (
    snapshot.errorName === "WaitForEventTimeoutError" &&
    snapshot.errorMessage === "WAIT_FOR_EVENT_TIMEOUT"
  ) {
    return new WaitForEventTimeoutError();
  }

  const error = new Error(snapshot.errorMessage ?? "STEP_FAILED");
  error.name = snapshot.errorName ?? "Error";
  return error;
}

/** One step's buffered writes, so an attempt that must leave no trace can be undone. */
function captureStepWrites(state: RunnerState, stepKey: string) {
  return {
    snapshot: state.stepsByKey.get(stepKey),
    create: state.mutations.stepCreates.get(stepKey),
    update: state.mutations.stepUpdates.get(stepKey),
  };
}

function restoreStepWrites(
  state: RunnerState,
  stepKey: string,
  writes: ReturnType<typeof captureStepWrites>,
) {
  restoreEntry(state.stepsByKey, stepKey, writes.snapshot);
  restoreEntry(state.mutations.stepCreates, stepKey, writes.create);
  restoreEntry(state.mutations.stepUpdates, stepKey, writes.update);
}

function restoreEntry<T>(map: Map<string, T>, key: string, value: T | undefined) {
  if (value === undefined) {
    map.delete(key);
  } else {
    map.set(key, value);
  }
}

/** The row of a step that settled, which waits for nothing more. */
function settledDraft(
  identity: WorkflowStepIdentity,
  step: Pick<
    WorkflowStepUpdateDraft,
    "name" | "type" | "attempts" | "maxAttempts" | "timeoutMs" | "waitEventType"
  >,
  outcome: { ok: true; result: unknown } | { ok: false; error: Error },
): WorkflowStepUpdateDraft {
  return {
    ...step,
    status: outcome.ok ? "completed" : "errored",
    parentStepKey: identity.parentStepKey,
    depth: identity.depth,
    ...(outcome.ok
      ? { result: outcome.result, errorName: null, errorMessage: null }
      : { errorName: outcome.error.name, errorMessage: outcome.error.message }),
    nextRetryAt: null,
    wakeAt: null,
  };
}

/** The attempt counts of a wait, which it keeps as it settles. */
function waitCounts(snapshot: WorkflowStepSnapshot | undefined) {
  return {
    attempts: snapshot?.attempts ?? 0,
    maxAttempts: snapshot?.maxAttempts ?? 1,
    timeoutMs: snapshot?.timeoutMs ?? null,
  };
}

export class RunnerStep implements WorkflowStep {
  readonly #state: RunnerState;
  readonly #task: RunnerTask;
  readonly #stepOccurrences = new Map<string, number>();
  readonly #scopeStorage = new AsyncLocalStorage<StepExecutionContext>();
  readonly #workflowName: string;
  readonly #instanceId: string;
  readonly #handlerTx: DatabaseRequestContext["handlerTx"];
  readonly #executionId: string;
  readonly #createEpoch: () => string;
  readonly #stepEmissions: WorkflowStepLivePumpRegistry;
  readonly #workflowsByName: ReadonlyMap<string, WorkflowRegistryEntry>;
  readonly #checkpoint:
    | ((mutations: RunnerMutationBuffer) => Promise<RunnerCheckpointOutcome>)
    | null;
  /** The latest checkpoint commit; each waits for the one before it. */
  #checkpointCommit: Promise<void> = Promise.resolve();
  /**
   * Set once a checkpoint yields the tick or fails. No step runs after it, since its effects would
   * have no durable result.
   */
  #checkpointStop: { type: "yield" } | { type: "failed"; error: unknown } | null = null;
  /** Steps that started but have not settled or parked, whose writes are incomplete. */
  readonly #settling = new Set<string>();
  readonly #now: () => Date;
  /** Step calls started this tick, numbering them in call order. */
  #calls = 0;
  /** Each step call's place in call order, by step key. */
  readonly #sequences = new Map<string, number>();
  /** The waits that fell due this tick and have not settled, by step key. */
  readonly #dueWaits = new Map<string, WorkflowDueWait>();
  #concurrencyConflict: BufferedPumpScopeAlreadyOpenError | null = null;
  #tickInterruption: Error | null = null;
  /** Remote step calls not yet settled or parked. */
  readonly #running = new Set<Promise<unknown>>();
  readonly #execution: RunnerStepExecution;
  readonly #replayedOrders: readonly number[];
  readonly #tick: WorkflowTick;
  readonly #parked: RunnerStepSuspendReason[] = [];
  /** Whether remote code reported that it stopped without settling. */
  #idleReported = false;

  constructor(options: RunnerStepOptions) {
    this.#state = options.state;
    this.#task = options.task;
    this.#execution = options.execution;
    this.#replayedOrders = Array.from(options.state.stepsByKey.values()).flatMap((step) =>
      typeof step.settledOrder === "number" ? [step.settledOrder] : [],
    );
    this.#tick = createWorkflowTick(this.#replayedOrders);
    this.#workflowName = options.workflowName;
    this.#instanceId = options.instanceId;
    this.#handlerTx = options.handlerTx;
    this.#executionId = options.executionId;
    this.#createEpoch = options.createEpoch;
    this.#stepEmissions = options.stepEmissions;
    this.#workflowsByName = options.workflowsByName;
    this.#checkpoint = options.checkpoint;
    this.#now = options.now;
  }

  #runInStepContext<T>(identity: WorkflowStepIdentity, execute: () => Promise<T> | T): Promise<T> {
    return this.#scopeStorage.run({ identity }, async () => await execute());
  }

  #createStepIdentity(type: string, name: string): WorkflowStepIdentity {
    // Every step helper starts here; once the host reports the tick interrupted, workflow code that
    // swallowed the report cannot record more progress.
    if (this.#tickInterruption) {
      throw this.#tickInterruption;
    }
    const parent = this.#scopeStorage.getStore()?.identity ?? null;
    const baseKey = buildStepKey(type, name);
    const scopeKey = parent?.stepKey ?? ROOT_STEP_SCOPE;
    const occurrenceKey = `${scopeKey}\u0000${baseKey}`;
    const occurrence = this.#stepOccurrences.get(occurrenceKey) ?? 0;
    this.#stepOccurrences.set(occurrenceKey, occurrence + 1);

    const localStepKey = buildStepKey(type, name, occurrence);
    const identity: WorkflowStepIdentity = parent
      ? {
          stepKey: buildNestedStepKey(parent.stepKey, localStepKey),
          parentStepKey: parent.stepKey,
          depth: parent.depth + 1,
        }
      : {
          stepKey: localStepKey,
          parentStepKey: null,
          depth: 0,
        };

    return identity;
  }

  /**
   * Holds the settle-order place of a wait that fell due, from now on, before any work it does to
   * settle; a wake without a time fell due by now.
   */
  #fellDue(stepKey: string, dueAt: Date | null) {
    const sequence = this.#sequences.get(stepKey);
    if (sequence === undefined) {
      throw new Error(`WORKFLOW_STEP_NOT_SETTLING: ${stepKey}`);
    }
    this.#dueWaits.set(stepKey, this.#tick.beginDue(dueAt ?? this.#now(), sequence));
  }

  /** Whether a wait due at `dueAt` is due by this tick's time; a wait without a time is. */
  #isDue(dueAt: Date | null): boolean {
    return dueAt === null || dueAt <= this.#task.at;
  }

  #previousEmissionsFor(stepKey: string): WorkflowStepEmission[] {
    const stepEmissions = this.#state.stepEmissions.filter(
      (emission) => emission.stepKey === stepKey,
    );
    const selectedEpoch = selectWorkflowStepReplayEpochs(stepEmissions).get(stepKey);

    return stepEmissions.flatMap((emission) =>
      !selectedEpoch || emission.epoch === selectedEpoch
        ? [
            {
              id: emission.id.toString(),
              actor: emission.actor,
              stepKey: emission.stepKey,
              executionId: emission.executionId,
              epoch: emission.epoch,
              sequence: emission.sequence,
              payload: emission.payload,
              createdAt: emission.createdAt,
            },
          ]
        : [],
    );
  }

  #previousConsumedEventsFor<TPayload>(stepKey: string): WorkflowStepConsumedEvent<TPayload>[] {
    const consumedEventIds = new Set(
      this.#state.stepEmissions.flatMap((emission) =>
        emission.stepKey === stepKey &&
        isSystemEventActor(emission.actor) &&
        isWorkflowEventConsumedControlPayload(emission.payload)
          ? [emission.payload.eventId]
          : [],
      ),
    );
    const consumedEvents = this.#state.events
      .filter((event) => consumedEventIds.has(event.id.toString()))
      .sort((left, right) => {
        const timestampDifference = left.createdAt.getTime() - right.createdAt.getTime();
        return timestampDifference !== 0
          ? timestampDifference
          : left.id.toString().localeCompare(right.id.toString());
      });

    if (consumedEvents.length !== consumedEventIds.size) {
      throw new Error("WORKFLOW_CONSUMED_EVENT_NOT_FOUND");
    }

    return consumedEvents.map((event) => ({
      id: event.id.toString(),
      type: event.type,
      payload: (event.payload ?? null) as Readonly<TPayload>,
      timestamp: event.createdAt,
    }));
  }

  #prepareWaitingDraft(
    identity: WorkflowStepIdentity,
    base: {
      name: string;
      attempts: number;
      maxAttempts: number;
      timeoutMs: number | null;
      errorName?: string | null;
      errorMessage?: string | null;
    },
    reason?: RunnerStepSuspendReason,
  ): WorkflowStepUpdateDraft {
    const draft: WorkflowStepUpdateDraft = {
      name: base.name,
      type: "do",
      status: "waiting",
      attempts: base.attempts,
      maxAttempts: base.maxAttempts,
      timeoutMs: base.timeoutMs,
      parentStepKey: identity.parentStepKey,
      depth: identity.depth,
      result: null,
      errorName: base.errorName ?? null,
      errorMessage: base.errorMessage ?? null,
      nextRetryAt: null,
      wakeAt: null,
      waitEventType: null,
    };

    if (!reason) {
      return draft;
    }

    if (reason.type === "retry") {
      return {
        ...draft,
        nextRetryDelayMs: reason.delayMs,
      };
    }

    if (reason.type === "sleep") {
      return {
        ...draft,
        ...(reason.runAt ? { wakeAt: reason.runAt } : { wakeDelayMs: reason.delayMs }),
      };
    }

    if (reason.type === "waitForEvent") {
      return {
        ...draft,
        waitEventType: reason.eventType,
        ...(reason.runAt ? { wakeAt: reason.runAt } : { wakeDelayMs: reason.delayMs }),
      };
    }

    return draft;
  }

  /**
   * The conflict this tick met when another tick of its instance was already running one of its
   * steps. Workflow code can catch the error, and remote code receives it as a failed call, so
   * the runner reads it here instead.
   */
  get concurrencyConflict(): BufferedPumpScopeAlreadyOpenError | null {
    return this.#concurrencyConflict;
  }

  /**
   * Why the remote host reported this tick as unable to run. Like a concurrency conflict, the
   * runner reads it here, so workflow code cannot forge or swallow it through thrown errors.
   */
  get tickInterruption(): Error | null {
    return this.#tickInterruption;
  }

  /**
   * Why a checkpoint could not commit, read by the runner after the tick like an interruption: the
   * steps it stopped parked, so workflow code never saw it.
   */
  get checkpointFailure(): { error: unknown } | null {
    return this.#checkpointStop?.type === "failed" ? { error: this.#checkpointStop.error } : null;
  }

  /**
   * Before a step runs workflow code, commits every step that is not running: those that settled,
   * so the step's effects never precede their results, and those that parked, so their waits are
   * scheduled from when they started. Steps still running keep their writes for a later commit, so
   * steps running side by side need not end the tick.
   *
   * Each step queues its own commit behind the previous one, so a step that settled while an
   * earlier commit ran is in the next one, which the step depending on it waits for. A checkpoint
   * that yields, is rejected or fails parks this step and every later one; the steps still running
   * finish, and the tick's own commit takes their writes.
   */
  async #checkpointBefore(stepKey: string): Promise<void> {
    const checkpoint = this.#checkpoint;
    if (!checkpoint) {
      return;
    }
    const commit = this.#checkpointCommit.then(async () => {
      if (this.#checkpointStop) {
        return;
      }
      const finished = takeStepMutations(this.#state, (key) => this.#committable(key));
      if (!finished) {
        return;
      }
      elapseWaits(this.#state, finished, this.#now().getTime());
      try {
        const outcome = await checkpoint(finished);
        if (outcome === "rejected") {
          restoreStepMutations(this.#state, finished);
        }
        if (outcome !== "continue") {
          this.#checkpointStop = { type: "yield" };
        }
      } catch (error) {
        this.#checkpointStop = { type: "failed", error };
      }
    });
    this.#checkpointCommit = commit;
    await commit;
    if (this.#checkpointStop) {
      throw new RunnerStepSuspended({ type: "checkpoint", stepKey, delayMs: 0 });
    }
  }

  /**
   * Whether a checkpoint may commit a step's writes now: the step is not running, and no step that
   * is still settling holds an earlier settle order, so committed orders never skip one that a
   * crash would then lose.
   */
  #committable(stepKey: string): boolean {
    if (this.#settling.has(stepKey)) {
      return false;
    }
    const order = this.#state.stepsByKey.get(stepKey)?.settledOrder;
    if (typeof order !== "number") {
      return true;
    }
    for (const settling of this.#settling) {
      const settlingOrder = this.#state.stepsByKey.get(settling)?.settledOrder;
      if (typeof settlingOrder === "number" && settlingOrder < order) {
        return false;
      }
    }
    return true;
  }

  /**
   * Runs workflow code for one tick. Local code runs under this tick's driver. Remote code reports
   * how its own driver ended the tick: by returning, throwing, or reporting itself idle.
   */
  async runTick(run: () => Promise<unknown>): Promise<RunnerTickEnd> {
    if (this.#execution === "remote") {
      return await this.#runRemoteTick(run);
    }
    const end = await this.#tick.run(run);
    return end.type === "idle" ? this.#parkedOrStalled() : end;
  }

  async #runRemoteTick(run: () => Promise<unknown>): Promise<RunnerTickEnd> {
    let end: RunnerTickEnd;
    try {
      end = { type: "returned", value: await run() };
    } catch (error) {
      end = { type: "threw", error };
    }
    // Remote code ends its tick only once its step calls are done, but a host that lost the remote
    // realm still must not commit while one of them runs.
    while (this.#running.size > 0) {
      await Promise.allSettled(this.#running);
    }
    return this.#idleReported ? this.#parkedOrStalled() : end;
  }

  /** How a tick ended whose code stopped without settling: waiting, or awaiting something else. */
  #parkedOrStalled(): RunnerTickEnd {
    return this.#parked.length > 0
      ? { type: "parked", checkpoint: this.#parked.some((reason) => reason.type === "checkpoint") }
      : { type: "stalled" };
  }

  /** Runs one step call of local workflow code. */
  async #call<T>(
    type: string,
    name: string,
    run: (identity: WorkflowStepIdentity) => Promise<T>,
  ): Promise<T> {
    const ended = this.#tick.ended();
    if (ended !== null) {
      if (ended === "unsettled") {
        // The tick already decided its outcome, so this call can neither run nor be recorded.
        console.error("fragno.workflow_step_called_after_tick", {
          workflowName: this.#workflowName,
          instanceId: this.#instanceId,
          type,
          name,
          reason: "Workflow code awaited something other than a step before calling this step.",
        });
      }
      return await new Promise<never>(() => {});
    }
    const parent = this.#scopeStorage.getStore();
    if (parent) {
      throw new NonRetryableError(
        `WORKFLOW_STEP_NESTED_IN_DO: step "${name}" was called inside step "${parent.identity.stepKey}". A step.do callback does the step's work and cannot call other steps.`,
      );
    }
    const identity = this.#createStepIdentity(type, name);
    // The tick hands back only the value this step settled with.
    return (await this.#tick.call(async () => await this.#settle(identity, run))) as T;
  }

  /** Runs one step call of remote workflow code, whose own tick hands the outcome back. */
  #remoteCall<T>(
    type: string,
    name: string,
    run: (identity: WorkflowStepIdentity) => Promise<T>,
  ): Promise<WorkflowStepCallOutcome<T>> {
    const call = (async () => await this.#settle(this.#createStepIdentity(type, name), run))();
    this.#running.add(call);
    const untrack = () => {
      this.#running.delete(call);
    };
    call.then(untrack, untrack);
    return call;
  }

  /**
   * Runs one step and reports how it ended: parked, or settled with its place in the settle order.
   * A step that settles now records its order before the tick can see it done, so the tick cannot
   * commit the step without it.
   */
  async #settle<T>(
    identity: WorkflowStepIdentity,
    run: (identity: WorkflowStepIdentity) => Promise<T>,
  ): Promise<WorkflowStepCallOutcome<T>> {
    // Once a checkpoint stops the tick, a step neither runs nor records anything: the next tick
    // runs it, as it would a step this tick never reached.
    if (this.#checkpointStop) {
      return { type: "parked" };
    }
    this.#sequences.set(identity.stepKey, this.#calls++);
    this.#settling.add(identity.stepKey);
    try {
      const earlier = this.#state.stepsByKey.get(identity.stepKey);
      let result: { ok: true; value: T } | { ok: false; error: unknown };
      try {
        result = { ok: true, value: await run(identity) };
      } catch (error) {
        if (isRunnerStepSuspended(error)) {
          this.#parked.push(error.reason);
          return { type: "parked" };
        }
        result = { ok: false, error };
      }
      if (isSettledStatus(earlier?.status)) {
        // Steps settled before settle orders were recorded have no turn to wait for.
        const order = typeof earlier?.settledOrder === "number" ? earlier.settledOrder : null;
        return { type: "settled", ...result, order };
      }
      // Only an outcome the step recorded is a settlement. An error raised before the step recorded
      // anything, such as an invalid duration, repeats identically on replay and needs no turn.
      if (!isSettledStatus(this.#state.stepsByKey.get(identity.stepKey)?.status)) {
        return { type: "settled", ...result, order: null };
      }
      // Recorded the moment the step has its order, which `#committable` relies on.
      const assign = (order: number) => {
        this.#upsertStep(identity.stepKey, { settledOrder: order });
      };
      const dueWait = this.#dueWaits.get(identity.stepKey);
      this.#dueWaits.delete(identity.stepKey);
      const order = dueWait ? await dueWait.record(assign) : await this.#tick.record(assign);
      return { type: "settled", ...result, order };
    } finally {
      // A wait that fell due but did not settle, such as one a checkpoint stopped, gives up its
      // place, so the steps after it are ordered.
      this.#dueWaits.get(identity.stepKey)?.abandon();
      this.#dueWaits.delete(identity.stepKey);
      this.#settling.delete(identity.stepKey);
    }
  }

  #openEmissionScope<TScope>(open: () => TScope): TScope {
    try {
      return open();
    } catch (error) {
      if (error instanceof BufferedPumpScopeAlreadyOpenError) {
        this.#concurrencyConflict = error;
      }
      throw error;
    }
  }

  get remote(): RemoteWorkflowStepHost {
    return {
      settledOrders: this.#replayedOrders,
      do: <T>(
        name: string,
        config: WorkflowStepConfig | undefined,
        callback: (tx: WorkflowStepTx) => Promise<T> | T,
      ) =>
        this.#remoteCall("do", name, (identity) =>
          this.#runDo(identity, name, config, async (tx) => await callback(tx)),
        ),
      sleep: (name: string, duration: WorkflowDuration) =>
        this.#remoteCall("sleep", name, (identity) =>
          this.#sleep(identity, name, { delayMs: parseDurationMs(duration) }),
        ),
      sleepUntil: (name: string, timestamp: Date | number) =>
        this.#remoteCall("sleep", name, (identity) =>
          this.#sleep(identity, name, { at: new Date(timestamp) }),
        ),
      waitForEvent: <T = unknown>(name: string, options: RemoteWorkflowWaitForEventOptions<T>) =>
        this.#remoteCall("waitForEvent", name, (identity) =>
          this.#waitForEvent(identity, name, options),
        ),
      reportIdle: (): never => {
        this.#idleReported = true;
        throw new Error("WORKFLOW_TICK_IDLE");
      },
      interruptTick: (cause: string): never => {
        const interruption = new Error(cause);
        interruption.name = "WorkflowTickInterrupted";
        this.#tickInterruption ??= interruption;
        throw interruption;
      },
    };
  }

  async do<T>(name: string, callback: (tx: WorkflowStepTx) => Promise<T> | T): Promise<T>;
  async do<T>(
    name: string,
    config: WorkflowStepConfig,
    callback: (tx: WorkflowStepTx) => Promise<T> | T,
  ): Promise<T>;
  async do<T>(
    name: string,
    configOrCallback: WorkflowStepConfig | ((tx: WorkflowStepTx) => Promise<T> | T),
    maybeCallback?: (tx: WorkflowStepTx) => Promise<T> | T,
  ): Promise<T> {
    const config = typeof configOrCallback === "function" ? undefined : configOrCallback;
    const callback = typeof configOrCallback === "function" ? configOrCallback : maybeCallback;

    if (!callback) {
      throw new Error("WORKFLOW_STEP_CALLBACK_REQUIRED");
    }

    return await this.#call("do", name, (identity) =>
      this.#runDo(identity, name, config, async (tx) => await callback(tx)),
    );
  }

  async #runDo<T>(
    identity: WorkflowStepIdentity,
    name: string,
    config: WorkflowStepConfig | undefined,
    callback: (tx: WorkflowStepTx) => Promise<T> | T,
  ): Promise<T> {
    const { stepKey } = identity;
    const snapshot = this.#state.stepsByKey.get(stepKey);

    if (snapshot && isCompletedStatus(snapshot.status)) {
      return snapshot.result as T;
    }

    if (snapshot?.status === "errored") {
      throw buildErrorFromSnapshot(snapshot);
    }

    if (
      snapshot?.status === "waiting" &&
      snapshot.nextRetryAt &&
      !this.#isDue(snapshot.nextRetryAt)
    ) {
      throw new RunnerStepSuspended({ type: "retry", stepKey, delayMs: null });
    }

    await this.#checkpointBefore(stepKey);

    const maxAttempts = snapshot?.maxAttempts ?? (config?.retries ? config.retries.limit + 1 : 1);
    const previousAttempts = snapshot?.attempts ?? 0;
    const timeoutMs = snapshot?.timeoutMs ?? null;
    const errored = (error: Error, attempts: number) => {
      this.#upsertStep(
        stepKey,
        settledDraft(
          identity,
          { name, type: "do", attempts, maxAttempts, timeoutMs, waitEventType: null },
          { ok: false, error },
        ),
      );
      return error;
    };

    if (snapshot?.status === "waiting" && snapshot.nextRetryAt && previousAttempts >= maxAttempts) {
      throw errored(
        buildErrorFromSnapshot({
          ...snapshot,
          errorName: snapshot.errorName ?? "Error",
          errorMessage: snapshot.errorMessage ?? "WORKFLOW_STEP_RETRY_EXHAUSTED",
        }),
        previousAttempts,
      );
    }

    const attempt = previousAttempts + 1;
    const txQueue = this.#createStepTxQueue(identity);
    const live = this.#openLiveScope(identity);
    const stepStartedAt = performance.now();
    let emissionsEnqueued = 0;
    const tx = {
      ...txQueue.tx,
      emit: (payload: unknown) => {
        txQueue.assertLive();
        emissionsEnqueued += 1;
        live.scope.enqueueOutgoing(payload);
      },
      onEvent: (type: string, handler: (event: WorkflowStepEvent) => void | Promise<void>) => {
        txQueue.assertLive();
        const { eventTypeCounts } = live.scope.meta;
        eventTypeCounts.set(type, (eventTypeCounts.get(type) ?? 0) + 1);
        const unsubscribeDelivery = live.scope.onDelivery((event) => {
          // Delivery arrives outside the step's own calls; the handler still belongs to the step,
          // so it cannot call other steps either.
          return event.type === type
            ? this.#runInStepContext(identity, async () => {
                await handler(event);
              })
            : undefined;
        });
        return () => {
          unsubscribeDelivery();
          const count = eventTypeCounts.get(type) ?? 0;
          if (count <= 1) {
            eventTypeCounts.delete(type);
          } else {
            eventTypeCounts.set(type, count - 1);
          }
        };
      },
    };

    const writesBeforeAttempt = captureStepWrites(this.#state, stepKey);
    this.#upsertStep(
      stepKey,
      this.#prepareWaitingDraft(identity, { name, attempts: attempt, maxAttempts, timeoutMs }),
    );

    let callbackResult: T | undefined;
    let callbackError: unknown;
    let callbackThrew = false;

    try {
      callbackResult = await this.#runInStepContext(
        identity,
        async () => await callback(tx as WorkflowStepTx),
      );
    } catch (error) {
      callbackThrew = true;
      callbackError = error;
    } finally {
      const callbackFinishedAt = performance.now();
      let finalizationOutcome: "returned" | "threw" = "threw";
      try {
        await live.close(() => {
          txQueue.end();
        });
        finalizationOutcome = "returned";
      } finally {
        const finalizedAt = performance.now();
        const { meta } = live.scope;
        // A callback returning is not a committed step; the runner persists its outcome later.
        console.info("fragno.workflow_step_attempt.finished", {
          workflowName: this.#workflowName,
          instanceId: this.#instanceId,
          stepKey,
          attempt,
          callbackOutcome: callbackThrew ? "threw" : "returned",
          finalizationOutcome,
          callbackDurationMs: callbackFinishedAt - stepStartedAt,
          finalizationDurationMs: finalizedAt - callbackFinishedAt,
          durationMs: finalizedAt - stepStartedAt,
          emissionsEnqueued,
          flushCount: meta.flushCount,
          eventPollCount: meta.eventPollCount,
          applicationEmissionsFlushed: meta.applicationEmissionsFlushed,
        });
      }
    }

    // The host reported that this tick did not run, so the attempt never happened: it keeps neither
    // its outcome nor its attempt count, and the rerun starts the step afresh.
    if (this.#tickInterruption) {
      restoreStepWrites(this.#state, stepKey, writesBeforeAttempt);
      throw this.#tickInterruption;
    }

    if (!callbackThrew) {
      txQueue.commitSuccess();
      for (const event of live.consumptions.values()) {
        this.#queueEventUpdate(event, { consumedByStepKey: stepKey });
        event.consumedByStepKey = stepKey;
        this.#markEventConsumedInCurrentPassage(event.id.toString(), stepKey);
      }
      this.#upsertStep(
        stepKey,
        settledDraft(
          identity,
          { name, type: "do", attempts: attempt, maxAttempts, timeoutMs, waitEventType: null },
          { ok: true, result: callbackResult },
        ),
      );
      return callbackResult as T;
    }

    if (isRunnerStepSuspended(callbackError)) {
      this.#upsertStep(
        stepKey,
        this.#prepareWaitingDraft(
          identity,
          { name, attempts: attempt, maxAttempts, timeoutMs },
          callbackError.reason,
        ),
      );
      throw callbackError;
    }

    const error = toError(callbackError);
    const retries = config?.retries;
    if (!isNonRetryableError(error) && retries && attempt <= retries.limit) {
      const delayMs = computeBackoffDelayMs(retries, attempt);
      this.#upsertStep(
        stepKey,
        this.#prepareWaitingDraft(
          identity,
          {
            name,
            attempts: attempt,
            maxAttempts: retries.limit + 1,
            timeoutMs,
            errorName: error.name,
            errorMessage: error.message,
          },
          { type: "retry", stepKey, delayMs },
        ),
      );
      throw new RunnerStepSuspended({ type: "retry", stepKey, delayMs });
    }

    txQueue.commitTerminalError();
    throw errored(error, attempt);
  }

  sleep(name: string, duration: WorkflowDuration): Promise<void> {
    return this.#call("sleep", name, (identity) =>
      this.#sleep(identity, name, { delayMs: parseDurationMs(duration) }),
    );
  }

  sleepUntil(name: string, timestamp: Date | number): Promise<void> {
    return this.#call("sleep", name, (identity) =>
      this.#sleep(identity, name, { at: new Date(timestamp) }),
    );
  }

  /** Sleeps for a while from when the step first runs, or until a time. */
  async #sleep(
    identity: WorkflowStepIdentity,
    name: string,
    wake: { delayMs: number } | { at: Date },
  ) {
    const { stepKey } = identity;
    const snapshot = this.#state.stepsByKey.get(stepKey);

    if (isCompletedStatus(snapshot?.status)) {
      return;
    }

    if (snapshot?.status === "waiting" && this.#isDue(snapshot.wakeAt ?? null)) {
      this.#fellDue(stepKey, snapshot.wakeAt ?? null);
      this.#upsertStep(
        stepKey,
        settledDraft(
          identity,
          { name, type: "sleep", ...waitCounts(snapshot), waitEventType: null },
          { ok: true, result: null },
        ),
      );
      return;
    }

    if (snapshot?.status === "waiting") {
      throw new RunnerStepSuspended({ type: "sleep", stepKey, delayMs: null });
    }

    if (!snapshot) {
      this.#upsertStep(stepKey, {
        name,
        type: "sleep",
        status: "waiting",
        attempts: 0,
        maxAttempts: 1,
        timeoutMs: null,
        parentStepKey: identity.parentStepKey,
        depth: identity.depth,
        ...("at" in wake ? { wakeAt: wake.at } : { wakeDelayMs: wake.delayMs, wakeAt: null }),
        waitEventType: null,
        nextRetryAt: null,
      });
    }

    throw new RunnerStepSuspended(
      "at" in wake
        ? { type: "sleep", stepKey, runAt: wake.at }
        : { type: "sleep", stepKey, delayMs: wake.delayMs },
    );
  }

  waitForEvent<T = unknown>(
    name: string,
    options: RemoteWorkflowWaitForEventOptions<T>,
  ): Promise<{ type: string; payload: Readonly<T>; timestamp: Date }> {
    return this.#call("waitForEvent", name, (identity) =>
      this.#waitForEvent(identity, name, options),
    );
  }

  async #waitForEvent<T>(
    identity: WorkflowStepIdentity,
    name: string,
    options: RemoteWorkflowWaitForEventOptions<T>,
  ): Promise<{ type: string; payload: Readonly<T>; timestamp: Date }> {
    const { stepKey } = identity;
    const snapshot = this.#state.stepsByKey.get(stepKey);

    if (snapshot && isCompletedStatus(snapshot.status)) {
      const result = snapshot.result as {
        type: string;
        payload: Readonly<T>;
        timestamp: string | Date;
      };
      // Checkpoints are JSON-backed, unlike a freshly delivered event's database Date column.
      return { ...result, timestamp: new Date(result.timestamp) };
    }

    if (snapshot?.status === "errored") {
      throw buildErrorFromSnapshot(snapshot);
    }

    const settle = (outcome: Parameters<typeof settledDraft>[2]) => {
      this.#upsertStep(
        stepKey,
        settledDraft(
          identity,
          { name, type: "waitForEvent", ...waitCounts(snapshot), waitEventType: options.type },
          outcome,
        ),
      );
    };

    const event = this.#findPendingEvent(options.type, snapshot?.wakeAt ?? null);
    if (event) {
      // Before the checkpoint and the consumption, which a wait that fell due later must not
      // overtake.
      this.#fellDue(stepKey, event.createdAt);
      await this.#checkpointBefore(stepKey);
      const result = {
        type: event.type,
        payload: (event.payload ?? null) as Readonly<T>,
        timestamp: event.createdAt,
      };
      const txQueue = this.#createStepTxQueue(identity);
      const live = this.#openLiveScope(identity);
      const consumeTx: WorkflowStepConsumeTx = {
        stepKey,
        serviceCalls: txQueue.tx.serviceCalls,
        mutate: txQueue.tx.mutate,
        emit: (payload: unknown) => {
          txQueue.assertLive();
          live.scope.enqueueOutgoing(payload);
        },
        previousEmissions: txQueue.tx.previousEmissions,
      };

      try {
        // In step context, so a step called from it is rejected like one nested in a `do`.
        await this.#runInStepContext(
          identity,
          async () => await options.onConsume?.(consumeTx, result),
        );
      } catch (error) {
        // As with a `do` attempt, an interrupted consumption never happened: the step keeps
        // waiting and the event stays unconsumed for the rerun.
        if (this.#tickInterruption) {
          throw this.#tickInterruption;
        }
        const err = toError(error);
        settle({ ok: false, error: err });
        throw err;
      } finally {
        await live.close(() => {
          txQueue.end();
        });
      }

      this.#queueEventUpdate(event, { consumedByStepKey: stepKey });
      event.consumedByStepKey = stepKey;
      txQueue.commitSuccess();
      settle({ ok: true, result });
      return result;
    }

    const timeoutMs = options.timeout ? parseDurationMs(options.timeout) : null;

    if (snapshot?.status === "waiting") {
      if (!snapshot.wakeAt || !this.#isDue(snapshot.wakeAt)) {
        throw new RunnerStepSuspended({
          type: "waitForEvent",
          stepKey,
          eventType: options.type,
          delayMs: null,
        });
      }

      this.#fellDue(stepKey, snapshot.wakeAt);
      const error = new WaitForEventTimeoutError();
      settle({ ok: false, error });
      throw error;
    }

    if (!snapshot) {
      this.#upsertStep(stepKey, {
        name,
        type: "waitForEvent",
        status: "waiting",
        attempts: 0,
        maxAttempts: 1,
        timeoutMs,
        parentStepKey: identity.parentStepKey,
        depth: identity.depth,
        wakeDelayMs: timeoutMs ?? undefined,
        waitEventType: options.type,
        nextRetryAt: null,
        wakeAt: null,
      });
    }

    throw new RunnerStepSuspended({
      type: "waitForEvent",
      stepKey,
      eventType: options.type,
      delayMs: timeoutMs ?? null,
    });
  }

  /**
   * Opens the live emission scope of a step's attempt, which writes what the attempt emits as it
   * runs, delivers it the events it listens for, and collects the events its handlers consume.
   */
  #openLiveScope(identity: WorkflowStepIdentity) {
    const { stepKey } = identity;
    const { runGeneration } = this.#state.instance;
    const handle = this.#stepEmissions.getOrCreate(
      workflowStepLivePumpKey(this.#workflowName, this.#instanceId),
      () =>
        createWorkflowStepLivePump({
          workflowName: this.#workflowName,
          instanceId: this.#instanceId,
        }),
    );
    const consumptions = new Map<string, WorkflowEventRecord>();
    const scope = this.#openEmissionScope(() =>
      handle.pump.openScope(workflowStepScopeKey(runGeneration, stepKey), {
        stepKey,
        runGeneration,
        executionId: this.#executionId,
        epoch: this.#createEpoch(),
        eventConsumptions: consumptions,
        queueEventConsumption: (event, consumedByStepKey) => {
          if (consumedByStepKey !== stepKey) {
            return;
          }
          consumptions.set(event.id.toString(), event);
          // Consumption can outlive its listener; persist the marker even after polling stops.
          handle.pump.requestSchedulerRefresh();
        },
        isEventConsumptionQueued: (event) =>
          consumptions.has(event.id.toString()) ||
          Boolean(
            this.#state.mutations.eventUpdates.get(event.id.toString())?.data.consumedByStepKey,
          ),
      }),
    );
    const schedulerAbortController = new AbortController();
    const schedulerLease = handle.runWhile({
      kind: "writer",
      signal: schedulerAbortController.signal,
      handlerTx: this.#handlerTx,
    });

    return {
      scope,
      consumptions,
      /**
       * Delivers the events still queued for the step's handlers, which may still use the
       * attempt's `tx`, then ends the attempt and closes the scope.
       */
      close: async (endAttempt: () => void) => {
        try {
          schedulerAbortController.abort();
          await schedulerLease;
          await scope.flushAndClose(this.#handlerTx);
        } finally {
          // The attempt's outcome is decided from here on: whatever its callback goes on to do,
          // such as from work it left running, cannot reach the step.
          endAttempt();
          await handle.close();
        }
        this.#state.mutations.stepEmissionCleanupRequests.push({
          workflowName: this.#workflowName,
          instanceId: this.#instanceId,
          instanceRef: this.#state.instance.id.toString(),
          stepKey,
          epoch: scope.meta.epoch,
          progress: null,
        });
      },
    };
  }

  #validateWorkflowOperation(
    operation: WorkflowStepWorkflowOperation,
  ): WorkflowStepWorkflowOperation {
    return validateAndNormalizeWorkflowOperation(this.#workflowsByName, operation);
  }

  /**
   * The `tx` of one attempt, which refuses work once the attempt ends: the attempt's outcome is
   * decided by then, so the work could never commit with it.
   */
  #createStepTxQueue(identity: WorkflowStepIdentity): StepTxQueue {
    const pendingMutations: WorkflowStepTxMutation[] = [];
    const pendingServiceCalls: AnyTxResult[] = [];
    const pendingWorkflowServiceCalls: WorkflowStepWorkflowOperation[] = [];
    const pendingTerminalErrorMutations: WorkflowStepTxMutation[] = [];
    let ended = false;
    const assertLive = () => {
      if (ended) {
        throw new Error(
          `WORKFLOW_STEP_ATTEMPT_ENDED: step ${identity.stepKey} already settled this attempt`,
        );
      }
    };

    const tx: WorkflowStepTx = {
      stepKey: identity.stepKey,
      mutate: (fn) => {
        assertLive();
        pendingMutations.push(fn);
      },
      triggerHook: (operation) => {
        assertLive();
        if (
          !operation ||
          typeof operation !== "object" ||
          typeof operation.namespace !== "string" ||
          operation.namespace.length === 0 ||
          typeof operation.hookName !== "string" ||
          operation.hookName.length === 0 ||
          (operation.when !== "success" &&
            operation.when !== "terminal-error" &&
            operation.when !== "both")
        ) {
          throw new Error("WORKFLOW_STEP_HOOK_OPERATION_INVALID");
        }
        if (operation.when !== "terminal-error") {
          pendingMutations.push(operation);
        }
        if (operation.when !== "success") {
          pendingTerminalErrorMutations.push(operation);
        }
      },
      onTerminalError: {
        mutate: (fn) => {
          assertLive();
          pendingTerminalErrorMutations.push(fn);
        },
      },
      emit: () => {},
      previousEmissions: async () => this.#previousEmissionsFor(identity.stepKey),
      previousConsumedEvents: async <TPayload>() =>
        this.#previousConsumedEventsFor<TPayload>(identity.stepKey),
      onEvent: () => () => {},
      workflowServiceCalls: (factory) => {
        assertLive();
        const operations = factory();
        for (const operation of operations) {
          pendingWorkflowServiceCalls.push(this.#validateWorkflowOperation(operation));
        }
      },
      serviceCalls: (factory) => {
        assertLive();
        let calls: readonly AnyTxResult[];
        try {
          calls = factory();
        } catch (error) {
          const err = toError(error);
          if (err.message.startsWith("Cannot add retrieval operation in state")) {
            throw new Error("WORKFLOW_STEP_TX_RETRIEVE_NOT_SUPPORTED");
          }
          throw err;
        }
        for (const call of calls) {
          if (!isMutateOnlyTx(call)) {
            throw new Error("WORKFLOW_STEP_TX_RETRIEVE_NOT_SUPPORTED");
          }
          pendingServiceCalls.push(call);
        }
      },
    };

    return {
      tx,
      assertLive,
      end: () => {
        ended = true;
      },
      commitSuccess: () => {
        this.#state.mutations.stepTxWrites.set(identity.stepKey, {
          mutations: pendingMutations,
          serviceCalls: pendingServiceCalls,
          workflowServiceCalls: pendingWorkflowServiceCalls,
        });
      },
      commitTerminalError: () => {
        this.#state.mutations.stepTxWrites.set(identity.stepKey, {
          mutations: pendingTerminalErrorMutations,
          serviceCalls: [],
          workflowServiceCalls: [],
        });
      },
    };
  }

  #findPendingEvent(type: string, wakeAt: Date | null): WorkflowEventRecord | undefined {
    return this.#state.events.find((event) => resumesWait(event, { type, deadline: wakeAt }));
  }

  #markEventConsumedInCurrentPassage(eventId: string, consumedByStepKey: string): void {
    const event = this.#state.events.find((candidate) => candidate.id.toString() === eventId);
    if (event) {
      event.consumedByStepKey = consumedByStepKey;
    }
  }

  #queueEventUpdate(event: WorkflowEventRecord, data: WorkflowEventUpdate) {
    const key = event.id.toString();
    const existing = this.#state.mutations.eventUpdates.get(key);
    if (existing) {
      this.#state.mutations.eventUpdates.set(key, {
        id: existing.id,
        data: { ...existing.data, ...data },
      });
      return;
    }

    this.#state.mutations.eventUpdates.set(key, { id: event.id, data });
  }

  #upsertStep(stepKey: string, data: WorkflowStepUpdateDraft) {
    if (typeof data.wakeDelayMs === "number" || typeof data.nextRetryDelayMs === "number") {
      this.#state.waitStartedAt.set(stepKey, this.#now().getTime());
    }
    const snapshot = this.#state.stepsByKey.get(stepKey);
    const existingCreate = this.#state.mutations.stepCreates.get(stepKey);

    if (existingCreate) {
      this.#state.mutations.stepCreates.set(stepKey, {
        ...existingCreate,
        ...data,
      });
    } else if (snapshot?.id) {
      const existingUpdate = this.#state.mutations.stepUpdates.get(stepKey);
      if (existingUpdate) {
        this.#state.mutations.stepUpdates.set(stepKey, {
          id: existingUpdate.id,
          data: { ...existingUpdate.data, ...data },
        });
      } else {
        this.#state.mutations.stepUpdates.set(stepKey, {
          id: snapshot.id,
          data,
        });
      }
    } else {
      const createBase = this.#buildStepCreateBase(stepKey, data);
      this.#state.mutations.stepCreates.set(stepKey, {
        ...createBase,
        ...data,
      });
    }

    const nextSnapshot = {
      ...snapshot,
      ...(existingCreate && stripDelayFields(existingCreate)),
      ...stripDelayFields(data),
    } as WorkflowStepSnapshot;

    this.#state.stepsByKey.set(stepKey, nextSnapshot);
  }

  #buildStepCreateBase(stepKey: string, data: WorkflowStepUpdateDraft): WorkflowStepCreateDraft {
    return {
      instanceRef: this.#state.instance.id,
      stepKey,
      parentStepKey: data.parentStepKey ?? null,
      depth: data.depth ?? 0,
      name: data.name ?? stepKey,
      type: data.type ?? "do",
      status: data.status ?? "waiting",
      attempts: data.attempts ?? 0,
      maxAttempts: data.maxAttempts ?? 1,
      timeoutMs: data.timeoutMs ?? null,
      nextRetryAt: data.nextRetryAt ?? null,
      wakeAt: data.wakeAt ?? null,
      waitEventType: data.waitEventType ?? null,
      result: data.result ?? null,
      errorName: data.errorName ?? null,
      errorMessage: data.errorMessage ?? null,
      settledOrder: data.settledOrder ?? null,
      nextRetryDelayMs: data.nextRetryDelayMs,
      wakeDelayMs: data.wakeDelayMs,
    };
  }
}
