import type { Context } from "@earendil-works/chord/context";
import type { PiAgentConfig } from "@fragno-dev/backoffice-api/v0/pi";
import {
  type BackofficeAllocation,
  backofficeAllocationsEqual,
  storedBackofficeAllocationSchema,
} from "@fragno-dev/backoffice-api/v0/shared/allocation";

import {
  defineDoc,
  defineExtension,
  defineTask,
  ROOT_CONVERSATION_ID,
  UsageDoc,
  type ConversationId,
  type Extension,
  type Harness,
  type JsonObject,
  type Task,
  type TaskId,
  type Tx,
} from "@earendil-works/pi-durable";

import type { BillingEventInput, BillingRecordEventResult } from "@/fragno/billing/contracts";

import {
  addPiBillingCounters,
  createPiDurableBillingEvent,
  hasPiBillingUsage,
  piBillingCountersFromUsage,
  subtractPiBillingCounters,
  type PiBillingCounters,
  type PiBillingUsageInput,
} from "./usage-counters";

/**
 * An allocation as the document holds it: JSON, which has no readonly arrays. Documents stored
 * before Backoffice labelled usage too hold an older shape, which `storedBackofficeAllocationSchema`
 * reads.
 */
type StoredAllocation = { [owner: string]: { [axis: string]: string[] } };

function storedAllocation(allocation: BackofficeAllocation): StoredAllocation {
  return Object.fromEntries(
    Object.entries(allocation).map(([owner, paths]) => [
      owner,
      Object.fromEntries(Object.entries(paths!).map(([axis, path]) => [axis, [...path]])),
    ]),
  );
}

/** An allocation the document holds, in whichever shape it was stored, as today's. */
function readStoredAllocation(allocation: StoredAllocation): StoredAllocation {
  return storedAllocation(storedBackofficeAllocationSchema.parse(allocation));
}

type StoredBillingEvent = Omit<BillingEventInput, "allocation" | "metadata"> & {
  allocation: StoredAllocation;
  metadata: JsonObject;
};

/**
 * How a conversation's usage is billed: each turn's to the turn's allocation. A conversation runs
 * one turn at a time, so where its usage stood when a turn began divides its earlier turns' usage
 * from that turn's.
 */
type PiConversationBillingState = {
  /**
   * The conversation's usage billed so far. Usage from before its billing was tracked counts here
   * as billed, and is billed unallocated with the agent's untracked usage.
   */
  delivered: PiBillingCounters;
  /**
   * The allocations of earlier turns not yet billed, oldest first, each with the conversation's
   * usage when the turn after it began.
   */
  closed: { allocation: StoredAllocation; through: PiBillingCounters }[];
  /** The allocation of the conversation's current or latest turn. */
  allocation: StoredAllocation;
};

/** Where an event goes: deliveries created before owner attribution keep their destination. */
type BillingAttribution = "owner" | "legacy";

/**
 * How the agent's delivered counters were rounded: across all its conversations at once, as
 * Backoffice counted them before it billed each conversation apart, or as the sum of its
 * conversations'. The two differ by a few nano-USD either way, so the next delivery first rebases
 * counters rounded the first way (`rebasedDelivered`).
 */
type BillingRounding = "agent" | "conversations";

type PiDurableBillingState = {
  /**
   * The agent's usage counted as delivered, across all of its conversations: billed, or in
   * `outbox` for Billing.
   */
  delivered: PiBillingCounters;
  rounding: BillingRounding;
  conversationId: number | null;
  activeTaskId: number | null;
  /** By conversation ID. */
  conversations: { [conversationId: string]: PiConversationBillingState };
  /**
   * The events of delivered usage Billing has not acknowledged, oldest first. A delivery task sends
   * them in order; one that ends before it sent them all, as when it is aborted, leaves the rest to
   * the next, which sends them under the same IDs, so Billing records each once.
   */
  outbox: { attribution: BillingAttribution; event: StoredBillingEvent }[];
};

/** Where a conversation's billing stood when a delivery task was created. */
type PiConversationBillingSnapshot = {
  /** The conversation's usage then. */
  through: PiBillingCounters;
  /** How many of its closed allocations the task bills. */
  closed: number;
  /** The allocation its usage since the last of those was for. */
  allocation: StoredAllocation;
};

type PiDurableBillingTaskInput = {
  /** The agent's usage, the sum of its conversations' at the same commit. */
  through: PiBillingCounters;
  occurredAt: string;
  conversations: { [conversationId: string]: PiConversationBillingSnapshot };
};

/** A delivery's usage, which it counts as delivered and puts in the outbox as one commit. */
type PiDurableBillingPrepareCheckpoint = {
  phase: "prepare";
  attribution: BillingAttribution;
  rounding: BillingRounding;
  through: PiBillingCounters;
  occurredAt: string;
  conversations: { [conversationId: string]: PiConversationBillingSnapshot };
};

/** Sending the outbox, with the IDs of the events Billing acknowledged so far. */
type PiDurableBillingSendCheckpoint = {
  phase: "send";
  sent: string[];
  attempt: number;
  retryAtEpochMs: number;
};

/**
 * A delivery stored before the outbox, which counts its usage as delivered only once Billing
 * acknowledged all of its events: `pending` are those it had not sent yet.
 */
type LegacyDeliverCheckpoint = {
  phase: "deliver";
  attribution: BillingAttribution;
  rounding: BillingRounding;
  through: PiBillingCounters;
  conversations: { [conversationId: string]: PiConversationBillingSnapshot };
  pending: StoredBillingEvent[];
  attempt: number;
  retryAtEpochMs: number;
};

/**
 * The shapes version 1 stored a delivery in: before allocations, with the one event it delivers,
 * unallocated, and the agent's usage rounded across its conversations; with allocations, with an
 * event per allocation and how many Billing acknowledged.
 */
type StoredDeliverCheckpoint = {
  phase: "deliver";
  attribution?: BillingAttribution;
  through: PiBillingCounters;
  attempt: number;
  retryAtEpochMs: number;
} & (
  | { event: Omit<StoredBillingEvent, "allocation"> }
  | {
      conversations: { [conversationId: string]: PiConversationBillingSnapshot };
      events: StoredBillingEvent[];
      delivered: number;
    }
);

function legacyDeliverCheckpoint(stored: StoredDeliverCheckpoint): LegacyDeliverCheckpoint {
  const { attempt, retryAtEpochMs, through } = stored;
  const attribution = stored.attribution ?? "legacy";
  if ("event" in stored) {
    return {
      phase: "deliver",
      attribution,
      rounding: "agent",
      through,
      conversations: {},
      pending: [{ ...stored.event, allocation: {} }],
      attempt,
      retryAtEpochMs,
    };
  }
  return {
    phase: "deliver",
    attribution,
    rounding: "conversations",
    through,
    conversations: stored.conversations,
    pending: stored.events.slice(stored.delivered),
    attempt,
    retryAtEpochMs,
  };
}

type PiDurableBillingTaskResult = {
  eventIds: string[];
};

export const PiDurableBillingDoc = defineDoc<PiDurableBillingState>({
  kind: "backoffice.pi.billing",
  version: 3,
  scope: "session",
  // A few counters per conversation billing has not finished, and the events Billing has not
  // acknowledged, so every change stores the whole document.
  checkpointWhen: () => true,
  initial: () => ({
    delivered: piBillingCountersFromUsage([]),
    rounding: "conversations",
    conversationId: null,
    activeTaskId: null,
    conversations: {},
    outbox: [],
  }),
  // Version 1 billed the agent's usage as a whole, rounded across its conversations at once.
  // Version 2 billed conversations apart, and kept a delivery's events in its task.
  migrate: (value, fromVersion) => {
    const stored = value as Omit<PiDurableBillingState, "rounding" | "outbox" | "conversations"> &
      Partial<Pick<PiDurableBillingState, "conversations">>;
    return {
      ...stored,
      conversations: stored.conversations ?? {},
      rounding: fromVersion < 2 ? "agent" : "conversations",
      outbox: [],
    };
  },
});

/** Returns the bounded exponential delay before a durable Pi billing retry. */
export function calculatePiDurableBillingRetryDelayMs(attempt: number) {
  return Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5));
}

async function durableBillingEventIdBase(config: PiAgentConfig, taskId: number) {
  const source = JSON.stringify(["agent", config.scope, config.agentName]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  const agentHash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `pi-durable:${agentHash}:${taskId}`;
}

/** JSON with its objects' keys in order, so equal documents compare equal. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) =>
    nested !== null && typeof nested === "object" && !Array.isArray(nested)
      ? Object.fromEntries(
          Object.entries(nested).sort(([left], [right]) => left.localeCompare(right)),
        )
      : nested,
  );
}

async function conversationUsage(tx: Tx, conversationId: ConversationId) {
  const usage = await tx.doc(UsageDoc, conversationId);
  return piBillingCountersFromUsage(Object.values(usage.models));
}

/**
 * Starts billing a new conversation, such as a subagent's, whose usage is all its first turn's.
 * Call in the commit that creates it.
 */
export async function allocateNewPiConversation(
  tx: Tx,
  conversationId: ConversationId,
  allocation: BackofficeAllocation,
): Promise<void> {
  const billing = await tx.doc(PiDurableBillingDoc);
  billing.conversations[String(conversationId)] = {
    delivered: piBillingCountersFromUsage([]),
    closed: [],
    allocation: storedAllocation(allocation),
  };
}

/**
 * What `allocatePiConversation` changed, for `restorePiConversationAllocation` to undo: nothing,
 * when the conversation's usage was already for the allocation; its billing, which it started;
 * or its allocation, which it switched from `previous` where the conversation's usage stood.
 */
export type PiConversationAllocationChange =
  | { kind: "unchanged" }
  | { kind: "started" }
  | {
      kind: "switched";
      previous: { allocation: StoredAllocation; through: PiBillingCounters };
      allocation: StoredAllocation;
    };

/**
 * Bills the conversation's usage from now on to `allocation`, the allocation of the turn it admits
 * next. Call in the commit that records the turn, before it writes any table: what the
 * conversation used until then stays its earlier turns'.
 */
export async function allocatePiConversation(
  tx: Tx,
  conversationId: ConversationId,
  allocation: BackofficeAllocation,
): Promise<PiConversationAllocationChange> {
  const through = await conversationUsage(tx, conversationId);
  const billing = await tx.doc(PiDurableBillingDoc);
  const key = String(conversationId);
  const conversation = billing.conversations[key];
  if (conversation === undefined) {
    billing.conversations[key] = {
      delivered: through,
      closed: [],
      allocation: storedAllocation(allocation),
    };
    return { kind: "started" };
  }
  if (
    backofficeAllocationsEqual(
      storedBackofficeAllocationSchema.parse(conversation.allocation),
      allocation,
    )
  ) {
    return { kind: "unchanged" };
  }
  // Copies, as the document's values are drafts of this commit only.
  const previous = { allocation: readStoredAllocation(conversation.allocation), through };
  const switched = storedAllocation(allocation);
  conversation.closed.push(structuredClone(previous));
  conversation.allocation = structuredClone(switched);
  return { kind: "switched", previous, allocation: switched };
}

/**
 * Undoes `change` for a turn Pi did not admit, so the conversation's usage stays for the turn it
 * was for: unless another turn changed its allocation since, which then owns it.
 */
export async function restorePiConversationAllocation(
  tx: Tx,
  conversationId: ConversationId,
  change: PiConversationAllocationChange,
): Promise<void> {
  const billing = await tx.doc(PiDurableBillingDoc);
  const key = String(conversationId);
  const conversation = billing.conversations[key];
  if (change.kind === "unchanged" || conversation === undefined) {
    return;
  }
  if (change.kind === "started") {
    // Never switched since, so all its usage is still the turn's, and none was delivered for it.
    if (conversation.closed.length === 0) {
      delete billing.conversations[key];
    }
    return;
  }
  if (canonicalJson(conversation.allocation) !== canonicalJson(change.allocation)) {
    return;
  }
  // The boundary is still open unless a delivery billed the usage before it since.
  const last = conversation.closed.at(-1);
  if (last !== undefined && canonicalJson(last) === canonicalJson(change.previous)) {
    conversation.closed.pop();
  }
  conversation.allocation = change.previous.allocation;
}

/**
 * The usage events of a delivery: each conversation's usage since it was last billed, split at its
 * turns' boundaries, and the agent's other usage unallocated, one event per allocation.
 */
function allocatedUsage(
  billing: Readonly<PiDurableBillingState>,
  checkpoint: Pick<PiDurableBillingPrepareCheckpoint, "through" | "conversations">,
): { allocation: StoredAllocation; delta: PiBillingCounters }[] {
  const segments: { allocation: StoredAllocation; delta: PiBillingCounters }[] = [];
  for (const [conversationId, snapshot] of Object.entries(checkpoint.conversations)) {
    const conversation = billing.conversations[conversationId];
    let billed = conversation.delivered;
    for (const closed of conversation.closed.slice(0, snapshot.closed)) {
      segments.push({
        allocation: readStoredAllocation(closed.allocation),
        delta: subtractPiBillingCounters(closed.through, billed),
      });
      billed = closed.through;
    }
    segments.push({
      allocation: readStoredAllocation(snapshot.allocation),
      delta: subtractPiBillingCounters(snapshot.through, billed),
    });
  }
  const allocated = segments.reduce(
    (sum, { delta }) => addPiBillingCounters(sum, delta),
    piBillingCountersFromUsage([]),
  );
  segments.push({
    allocation: {},
    delta: subtractPiBillingCounters(
      subtractPiBillingCounters(checkpoint.through, billing.delivered),
      allocated,
    ),
  });

  const byAllocation = new Map<
    string,
    { allocation: StoredAllocation; delta: PiBillingCounters }
  >();
  for (const segment of segments) {
    // Equal allocations, whatever order their axes were named in, are one event.
    const key = canonicalJson(segment.allocation);
    const existing = byAllocation.get(key);
    byAllocation.set(
      key,
      existing
        ? { ...existing, delta: addPiBillingCounters(existing.delta, segment.delta) }
        : segment,
    );
  }
  return [...byAllocation.values()].filter(({ delta }) => hasPiBillingUsage(delta));
}

/** Counts a delivery's usage as delivered, of the agent and of each conversation. */
function countDelivered(
  billing: PiDurableBillingState,
  checkpoint: Pick<PiDurableBillingPrepareCheckpoint, "through" | "conversations" | "rounding">,
) {
  billing.delivered = checkpoint.through;
  billing.rounding = checkpoint.rounding;
  for (const [conversationId, snapshot] of Object.entries(checkpoint.conversations)) {
    const conversation = billing.conversations[conversationId];
    conversation.delivered = snapshot.through;
    conversation.closed.splice(0, snapshot.closed);
  }
}

/** Reads the agent's billing for the task that owns it. */
async function ownedBilling(tx: Tx, taskId: number) {
  const billing = await tx.doc(PiDurableBillingDoc);
  if (billing.activeTaskId !== taskId) {
    throw new Error(`PI_DURABLE_BILLING_TASK_OWNERSHIP_MISMATCH:${taskId}:${billing.activeTaskId}`);
  }
  return billing;
}

/** The checkpoint that sends the outbox, from its first event; or the delivery's end, when empty. */
function sendOutbox(billing: PiDurableBillingState, sent: string[], nowEpochMs: number) {
  if (billing.outbox.length > 0) {
    return {
      status: "running" as const,
      checkpoint: {
        phase: "send" as const,
        sent,
        attempt: 0,
        retryAtEpochMs: nowEpochMs,
      } satisfies PiDurableBillingSendCheckpoint,
    };
  }
  billing.activeTaskId = null;
  return {
    status: "terminal" as const,
    outcome: { status: "completed" as const, result: { eventIds: sent } },
  };
}

type PiDurableBillingCheckpoint =
  | PiDurableBillingPrepareCheckpoint
  | PiDurableBillingSendCheckpoint
  | LegacyDeliverCheckpoint;

/**
 * Creates the durable task that delivers the agent's usage: it counts the usage as delivered and
 * puts its events in the outbox in one commit, then sends the outbox to Billing, an event at a
 * time, each under an idempotent ID.
 */
function createPiDurableBillingTask(input: {
  config: PiAgentConfig;
  recordEvent: (event: BillingEventInput) => Promise<BillingRecordEventResult>;
  recordLegacyEvent: (event: BillingEventInput) => Promise<BillingRecordEventResult>;
  retryDelayMs: (attempt: number) => number;
}): Task<
  PiDurableBillingTaskInput,
  PiDurableBillingCheckpoint,
  PiDurableBillingTaskResult,
  object
> {
  const { config, recordEvent, recordLegacyEvent, retryDelayMs } = input;

  return defineTask<
    PiDurableBillingTaskInput,
    PiDurableBillingCheckpoint,
    PiDurableBillingTaskResult
  >({
    name: "backoffice.pi.billing-delivery",
    version: 2,
    // Version 1 tasks of before allocations carry no conversations, and the agent's usage
    // rounded across them; those of before owner attribution carry no attribution.
    migrate: (input, checkpoint) => {
      const stored = checkpoint as unknown as PiDurableBillingCheckpoint & {
        attribution?: BillingAttribution;
        conversations?: PiDurableBillingPrepareCheckpoint["conversations"];
      };
      const attribution = stored.attribution ?? "legacy";
      return {
        input: {
          conversations: {},
          ...(input as Omit<PiDurableBillingTaskInput, "conversations">),
        },
        checkpoint:
          stored.phase === "prepare"
            ? {
                ...stored,
                attribution,
                rounding: stored.conversations === undefined ? "agent" : "conversations",
                conversations: stored.conversations ?? {},
              }
            : stored.phase === "deliver"
              ? legacyDeliverCheckpoint(stored as unknown as StoredDeliverCheckpoint)
              : stored,
      };
    },
    initial: (taskInput: PiDurableBillingTaskInput) => ({
      phase: "prepare" as const,
      attribution: "owner" as const,
      rounding: "conversations" as const,
      through: taskInput.through,
      occurredAt: taskInput.occurredAt,
      conversations: taskInput.conversations,
    }),
    phases: {
      prepare: async (task, runtime, context) => {
        const { checkpoint } = task.state;
        const eventIdBase = await durableBillingEventIdBase(config, task.id);
        await runtime.commit(async (tx) => {
          const billing = await ownedBilling(tx, task.id);
          const usage = allocatedUsage(billing, checkpoint);
          countDelivered(billing, checkpoint);
          billing.outbox.push(
            ...usage.map(({ allocation, delta }, index) => {
              const event = createPiDurableBillingEvent({
                eventId: `${eventIdBase}:${index}`,
                scope: config.scope,
                allocation,
                agentName: config.agentName,
                taskId: task.id,
                occurredAt: checkpoint.occurredAt,
                through: checkpoint.through,
                delta,
              });
              // Its metadata is the agent, the task, and counters: JSON.
              return {
                attribution: checkpoint.attribution,
                event: { ...event, allocation, metadata: event.metadata as JsonObject },
              };
            }),
          );
          return sendOutbox(billing, [], runtime.now());
        }, context);
      },
      // A delivery stored before the outbox moves the events it had not sent there, and sends
      // them as any other.
      deliver: async (task, runtime, context) => {
        const { checkpoint } = task.state;
        await runtime.commit(async (tx) => {
          const billing = await ownedBilling(tx, task.id);
          countDelivered(billing, checkpoint);
          billing.outbox.push(
            ...checkpoint.pending.map((event) => ({ attribution: checkpoint.attribution, event })),
          );
          return {
            status: "running",
            checkpoint: {
              phase: "send",
              sent: [],
              attempt: checkpoint.attempt,
              retryAtEpochMs: checkpoint.retryAtEpochMs,
            },
          };
        }, context);
      },
      send: async (task, runtime, context) => {
        const { checkpoint } = task.state;
        if (checkpoint.retryAtEpochMs > runtime.now()) {
          await runtime.sleepUntil(checkpoint.retryAtEpochMs, checkpoint, context);
          return;
        }
        // Only this task changes the outbox while it owns the agent's billing.
        const [next] = (await runtime.snapshot(PiDurableBillingDoc, context))!.outbox;
        // Documents stored before allocations were paths hold another shape, billed unallocated.
        const event = {
          ...next.event,
          allocation: storedBackofficeAllocationSchema.parse(next.event.allocation),
        };
        let result: BillingRecordEventResult;
        try {
          result = await (next.attribution === "owner"
            ? recordEvent(event)
            : recordLegacyEvent(event));
        } catch (error) {
          runtime.report(error);
          const retryAtEpochMs = runtime.now() + retryDelayMs(checkpoint.attempt);
          await runtime.sleepUntil(
            retryAtEpochMs,
            { ...checkpoint, attempt: checkpoint.attempt + 1, retryAtEpochMs },
            context,
          );
          return;
        }

        if (result.eventId !== event.id) {
          throw new Error(`PI_DURABLE_BILLING_EVENT_ID_MISMATCH:${event.id}:${result.eventId}`);
        }

        await runtime.commit(async (tx) => {
          const billing = await ownedBilling(tx, task.id);
          if (billing.outbox[0]?.event.id !== event.id) {
            throw new Error(`PI_DURABLE_BILLING_OUTBOX_MISMATCH:${event.id}`);
          }
          billing.outbox.shift();
          return sendOutbox(billing, [...checkpoint.sent, event.id], runtime.now());
        }, context);
      },
    },
    // The usage it counted as delivered stays in the outbox for the next delivery.
    abort: async (task, runtime, context) => {
      await runtime.commit(async (tx) => {
        const billing = await tx.doc(PiDurableBillingDoc);
        if (billing.activeTaskId === task.id) {
          billing.activeTaskId = null;
        }
        return { status: "terminal", outcome: { status: "aborted" } };
      }, context);
    },
  });
}

type PiDurableBillingTask = ReturnType<typeof createPiDurableBillingTask>;

/**
 * Whether a subagent's billing is done for good: all its usage billed, under one allocation, and
 * its anchor, the task that owns its conversation and runs it, ended. A subagent does no work of
 * its own once it answered; before its anchor starts its first run, it has done none yet.
 */
async function finishedSubagentBilling(
  tx: Tx,
  conversationId: ConversationId,
  conversation: Readonly<PiConversationBillingState>,
  through: PiBillingCounters,
) {
  if (
    conversationId === ROOT_CONVERSATION_ID ||
    conversation.closed.length > 0 ||
    hasPiBillingUsage(subtractPiBillingCounters(through, conversation.delivered))
  ) {
    return false;
  }
  const owner = (await tx.conversation(conversationId))?.owner;
  const anchor = owner === undefined ? undefined : await tx.task(owner.taskId);
  return anchor === undefined || anchor.state.status === "terminal";
}

function addModelUsage(
  sum: PiBillingUsageInput | undefined,
  usage: PiBillingUsageInput,
): PiBillingUsageInput {
  if (sum === undefined) {
    return { ...usage, cost: { ...usage.cost } };
  }
  return {
    input: sum.input + usage.input,
    output: sum.output + usage.output,
    cacheRead: sum.cacheRead + usage.cacheRead,
    cacheWrite: sum.cacheWrite + usage.cacheWrite,
    totalTokens: sum.totalTokens + usage.totalTokens,
    cost: {
      input: sum.cost.input + usage.cost.input,
      output: sum.cost.output + usage.cost.output,
      cacheRead: sum.cost.cacheRead + usage.cost.cacheRead,
      cacheWrite: sum.cost.cacheWrite + usage.cost.cacheWrite,
      total: sum.cost.total + usage.cost.total,
    },
  };
}

/**
 * Delivered counters rounded across the agent's conversations, as the sum of its conversations'
 * counts them: what they left undelivered, rounded the same way, stays undelivered, so the switch
 * neither bills usage again nor skips any. Where rounding apart counts less in all than is
 * undelivered, by a few nano-USD, it is all undelivered.
 */
function rebasedDelivered(
  delivered: PiBillingCounters,
  roundedAcross: PiBillingCounters,
  roundedApart: PiBillingCounters,
): PiBillingCounters {
  const undelivered = subtractPiBillingCounters(roundedAcross, delivered);
  const rebased = { ...roundedApart };
  for (const key of Object.keys(rebased) as (keyof PiBillingCounters)[]) {
    rebased[key] = Math.max(0, roundedApart[key] - undelivered[key]);
  }
  return rebased;
}

async function ensurePiDurableBillingTask(input: {
  harness: Harness;
  task: PiDurableBillingTask;
  nowEpochMs: number;
  context: Context;
}): Promise<TaskId<PiDurableBillingTaskResult> | null> {
  const { harness, task, nowEpochMs, context } = input;

  return await harness.commit(async (tx) => {
    const billing = await tx.doc(PiDurableBillingDoc);
    if (billing.activeTaskId !== null) {
      const activeTaskId = billing.activeTaskId as TaskId<PiDurableBillingTaskResult>;
      const activeTask = await tx.task(activeTaskId);
      if (activeTask && activeTask.state.status !== "terminal") {
        return activeTaskId;
      }
      billing.activeTaskId = null;
    }

    // Every conversation's usage, read in one commit, so the agent's total and each
    // conversation's agree. Reads come before the task's creation, which writes a table.
    const usages = new Map<string, PiBillingCounters>();
    let through = piBillingCountersFromUsage([]);
    // Each model's usage across the conversations, as delivered counters were once rounded.
    const byModel = new Map<string, PiBillingUsageInput>();
    let cursor: Parameters<Tx["scanConversations"]>[2];
    do {
      const page = await tx.scanConversations({}, 100, cursor);
      for (const { id } of page.items) {
        const { models } = await tx.doc(UsageDoc, id);
        const usage = piBillingCountersFromUsage(Object.values(models));
        usages.set(String(id), usage);
        through = addPiBillingCounters(through, usage);
        for (const [model, modelUsage] of Object.entries(models)) {
          byModel.set(model, addModelUsage(byModel.get(model), modelUsage));
        }
      }
      cursor = page.next;
    } while (cursor !== undefined);
    if (billing.rounding === "agent") {
      billing.delivered = rebasedDelivered(
        billing.delivered,
        piBillingCountersFromUsage(byModel.values()),
        through,
      );
      billing.rounding = "conversations";
    }

    const conversations: PiDurableBillingTaskInput["conversations"] = {};
    for (const [conversationId, conversation] of Object.entries(billing.conversations)) {
      const usage = usages.get(conversationId) ?? piBillingCountersFromUsage([]);
      if (
        await finishedSubagentBilling(
          tx,
          Number(conversationId) as ConversationId,
          conversation,
          usage,
        )
      ) {
        delete billing.conversations[conversationId];
        continue;
      }
      conversations[conversationId] = {
        through: usage,
        closed: conversation.closed.length,
        allocation: conversation.allocation,
      };
    }

    if (
      !hasPiBillingUsage(subtractPiBillingCounters(through, billing.delivered)) &&
      billing.outbox.length === 0
    ) {
      return null;
    }

    let conversationId = billing.conversationId as ConversationId | null;
    if (conversationId === null) {
      conversationId = (await tx.createConversation({ ownership: { kind: "ownerless" } })).id;
      billing.conversationId = conversationId;
    }
    const taskId = await tx.createTask(
      task,
      { through, occurredAt: new Date(nowEpochMs).toISOString(), conversations },
      {
        ownership: { kind: "conversation" },
        conversationId,
        background: true,
      },
    );
    billing.activeTaskId = taskId;
    return taskId;
  }, context);
}

/** Throws for a delivery task that ended without delivering, so the wakeup that ran it fails. */
async function assertPiDurableBillingTaskNotFailed(
  harness: Harness,
  taskId: TaskId<PiDurableBillingTaskResult>,
  context: Context,
): Promise<void> {
  const task = await harness.getTask(taskId, context);
  if (task?.state.status !== "terminal") {
    return;
  }
  const { status } = task.state.outcome;
  if (status === "failed" || status === "faulted" || status === "orphaned") {
    throw new Error(`PI_DURABLE_BILLING_TASK_FAILED:${taskId}:${status}`);
  }
}

/**
 * Delivers committed model usage to an agent's root owner through a background durable task, each
 * turn's usage for the turn's allocation.
 */
export type PiBilling = {
  extension: Extension;
  /** Atomically repairs the billing watermark and admits at most one delivery task. */
  ensure(
    harness: Harness,
    nowEpochMs: number,
    context: Context,
  ): Promise<TaskId<PiDurableBillingTaskResult> | null>;
  /** Throws when a delivery task `ensure` returned ended without delivering. */
  assertNotFailed(
    harness: Harness,
    taskId: TaskId<PiDurableBillingTaskResult>,
    context: Context,
  ): Promise<void>;
};

export function createPiBilling(input: {
  config: PiAgentConfig;
  recordEvent: (event: BillingEventInput) => Promise<BillingRecordEventResult>;
  recordLegacyEvent: (event: BillingEventInput) => Promise<BillingRecordEventResult>;
  retryDelayMs: (attempt: number) => number;
}): PiBilling {
  const task = createPiDurableBillingTask(input);
  return {
    extension: defineExtension({ name: "backoffice.billing", tasks: [task] }),
    ensure: async (harness, nowEpochMs, context) =>
      await ensurePiDurableBillingTask({ harness, task, nowEpochMs, context }),
    assertNotFailed: assertPiDurableBillingTaskNotFailed,
  };
}
