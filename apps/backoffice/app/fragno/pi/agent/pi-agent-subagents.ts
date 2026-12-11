import type { Context } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import type { PiOlderSubagents, PiSubagentAsk, PiSubagentSummary } from "@leyway/api/v0/pi";

import {
  defineDoc,
  defineDocFamily,
  defineTask,
  ProviderDoc,
  ROOT_CONVERSATION_ID,
  SubmissionSettled,
  type ConversationId,
  type Cursor,
  type DocumentObserver,
  type DocumentReader,
  type DocumentWatch,
  type EntryId,
  type Harness,
  type Storage,
  type TaskGraph,
  type TaskId,
  type TaskRecord,
  type Tx,
} from "@earendil-works/pi-durable";

/**
 * Where a subagent stands, as its agent knows it: waiting in the queue for a slot, or dropped
 * before it started. Once the queue starts it, its anchor task owns it and its conversation (see
 * `PiSubagentAnchorTask`): `opened` until its prompt is submitted there, then `started`. One
 * `interrupted` started before anchors, in a conversation of its own, and its handover may have
 * stopped before its prompt was submitted there; the next one finds out.
 */
export type PiSubagentState =
  | { status: "waiting" }
  | { status: "dropped"; reason: string }
  | { status: "interrupted"; conversationId: number }
  | { status: "opened"; taskId: number; conversationId: number }
  | { status: "started"; conversationId: number };

/**
 * A subagent of the agent, by the request ID that asked for it, from when the queue takes it. It
 * stays after the subagent ends, so its submission and transcript stay readable by that request
 * ID, and those waiting for it can watch it before it starts.
 */
const PiSubagentDoc = defineDocFamily<PiSubagentState, PiSubagentState>({
  kind: "backoffice.pi.subagent",
  version: 3,
  scope: "session",
  family: true,
  initial: (seed) => seed,
  migrate: (value, fromVersion) => {
    // Version 1 recorded only started subagents, by their conversation. Version 2 had no anchor
    // tasks; one it left starting had its conversation, but perhaps no prompt there yet.
    if (fromVersion === 1) {
      return { status: "started", conversationId: value.conversationId as number };
    }
    if (value.status === "starting") {
      return { status: "interrupted", conversationId: value.conversationId as number };
    }
    return value as PiSubagentState;
  },
  checkpointWhen: () => true,
});

/**
 * What the subagents waiting for a slot were asked, by request ID, so the agent's viewers see them
 * before they start.
 */
const PiWaitingSubagentsDoc = defineDoc<{ waiting: { [requestId: string]: PiSubagentAsk } }>({
  kind: "backoffice.pi.subagents.waiting",
  version: 1,
  scope: "session",
  initial: () => ({ waiting: {} }),
  // Each subagent adds and removes its entry; a base every 32 changes keeps reopening cheap.
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 31,
});

/**
 * Records that the queue holds a subagent until a slot frees; one it already started, or dropped,
 * stays. Returns whether it waits.
 */
export async function recordWaitingPiSubagent(tx: Tx, ask: PiSubagentAsk): Promise<boolean> {
  const recorded = await tx.doc(PiSubagentDoc, ask.requestId, { status: "waiting" });
  if (recorded.status !== "waiting") {
    return false;
  }
  (await tx.doc(PiWaitingSubagentsDoc)).waiting[ask.requestId] = ask;
  return true;
}

/**
 * Records that the queue dropped a subagent that waited; one it already started stays. Returns
 * what it was asked, when it was dropped now; null otherwise.
 */
export async function recordDroppedPiSubagent(
  tx: Tx,
  requestId: string,
  reason: string,
): Promise<PiSubagentAsk | null> {
  const recorded = await tx.doc(PiSubagentDoc, requestId, { status: "dropped", reason });
  if (recorded.status !== "waiting") {
    return null;
  }
  replaceState(recorded, { status: "dropped", reason });
  const { waiting } = await tx.doc(PiWaitingSubagentsDoc);
  const ask = waiting[requestId] ?? null;
  delete waiting[requestId];
  return ask && { ...ask };
}

/**
 * The oldest subagents waiting for a slot, up to `limit`, as their viewers see them: those start
 * first.
 */
export async function readWaitingPiSubagents(
  read: DocumentReader,
  limit: number,
  context: Context,
): Promise<PiSubagentSummary[]> {
  const waiting = (await read.snapshot(PiWaitingSubagentsDoc, context))?.waiting ?? {};
  return Object.values(waiting)
    .sort((left, right) => left.askedAt.localeCompare(right.askedAt))
    .slice(0, limit)
    .map((ask) => ({ ...ask, state: { status: "waiting" } }));
}

/** What a subagent's anchor task was given: what it was asked, and when it started. */
type PiSubagentAnchorInput = { ask: PiSubagentAsk; startedAt: string };

/**
 * How a subagent ended, as its anchor task completes with it: as its viewers see it, or
 * `unstarted` when a stop ended it before its prompt was submitted, which leaves the request to
 * start again under a new anchor.
 */
type PiSubagentAnchorResult =
  | Extract<PiSubagentSummary["state"], { status: "answered" | "stopped" | "failed" }>
  | { status: "unstarted"; startedAt: string };

const ANSWERED = "answered";

/**
 * Owns a subagent's conversation, as Pi Durable's background subagents are: it lives in the
 * agent's own conversation as a background task, so the agent's turns neither wait for it nor stop
 * it, while stopping the agent's background work stops it and its conversation's work. The
 * handover creates it with the conversation; it submits the subagent's prompt there itself, asking
 * Pi to signal it once the prompt settles, and ends with how the subagent ended. Pi keeps task
 * records, ended ones too, so its anchors are the agent's subagents, live or ended, and hold all a
 * list of them shows.
 */
const PiSubagentAnchorTask = defineTask<
  PiSubagentAnchorInput,
  { phase: "start" } | { phase: "settled" },
  PiSubagentAnchorResult
>({
  name: "backoffice.pi.subagent",
  version: 1,
  initial: () => ({ phase: "start" }),
  phases: {
    start: async (task, runtime, context) => {
      const { requestId, task: content } = task.input.ask;
      const conversationId = await piSubagentConversation(runtime, requestId, context);
      const conversation =
        conversationId === null ? undefined : await runtime.conversation(conversationId, context);
      if (conversationId === null || conversation === undefined) {
        throw new Error(`Subagent ${requestId} has no conversation to submit its prompt to.`);
      }
      // Pi checks the abort mark before committing, so a stop either lands first, and its prompt
      // never exists, or after, and stops it.
      await runtime.commit(async (tx) => {
        await conversation.admit(tx, {
          type: "input",
          requestId,
          content,
          notify: { taskId: runtime.taskId, key: ANSWERED },
        });
        // Only once its prompt is submitted, so a turn waiting for it finds the submission.
        const recorded = await tx.doc(PiSubagentDoc, requestId, { status: "waiting" });
        replaceState(recorded, { status: "started", conversationId });
        return {
          status: "sleeping",
          checkpoint: { phase: "settled" },
          signals: [SubmissionSettled.key(ANSWERED)],
        };
      }, context);
    },
    settled: async (task, runtime, context) => {
      const settled = await runtime.readSignal(SubmissionSettled, ANSWERED, context);
      if (settled?.kind !== "value") {
        throw new Error("A subagent's anchor woke before its prompt settled.");
      }
      const submission = settled.value;
      const { startedAt } = task.input;
      if (submission.status === "done" && submission.answer === undefined) {
        throw new Error("A subagent's prompt settled done without an answer.");
      }
      await runtime.commit(async (tx) => {
        const result: PiSubagentAnchorResult =
          submission.status === "done"
            ? { status: "answered", startedAt, answeredAt: await answerTime(tx, submission.answer) }
            : submission.reason === ABORTED_REASON
              ? { status: "stopped", startedAt }
              : { status: "failed", startedAt, reason: submission.reason };
        return { status: "terminal", outcome: { status: "completed", result } };
      }, context);
    },
  },
  abort: async (task, runtime, context) => {
    await runtime.commit(async (tx) => {
      const { ask, startedAt } = task.input;
      // The anchor is its request's newest: a handover anchors a request again only once it ended.
      const recorded = await tx.doc(PiSubagentDoc, ask.requestId, { status: "waiting" });
      // Its prompt is submitted in the commit that records it started (see the start phase).
      return recorded.status === "started"
        ? { status: "terminal", outcome: { status: "aborted" } }
        : {
            status: "terminal",
            outcome: { status: "completed", result: { status: "unstarted", startedAt } },
          };
    }, context);
  },
});

/** The tasks Backoffice's extension registers for subagents. */
export const PI_SUBAGENT_TASKS = [PiSubagentAnchorTask] as const;

/** Pi settles a prompt a stop cut off as unanswered with this reason. */
const ABORTED_REASON = "aborted";

/**
 * When a subagent's answer, entry `answer` of its conversation, was answered: its last response's
 * end. A response is stamped when its generation starts, and the anchor wakes later still.
 */
async function answerTime(tx: Tx, answer: EntryId): Promise<string> {
  const stored = await tx.entry(answer);
  const response = stored?.model?.filter((message) => message.role === "assistant").at(-1);
  // Pi answers with a response; should one lack it, now is close, and the subagent did answer.
  return new Date(
    response?.role === "assistant" ? response.timestamp + (response.durationMs ?? 0) : Date.now(),
  ).toISOString();
}

/**
 * Starts a subagent: its anchor task with its conversation, owned by the anchor, which submits its
 * prompt there; unless a handover of it already did. `prepare` sets the conversation up in the same
 * commit. Returns where its start stands. An anchor a stop ended before it submitted the prompt
 * started nothing anyone sees, so a later handover starts the subagent again.
 */
export async function startPiSubagentAnchor(
  harness: Harness,
  ask: PiSubagentAsk,
  startedAt: number,
  prepare: (tx: Tx, conversationId: ConversationId) => Promise<void>,
  context: Context,
): Promise<PiSubagentState> {
  return await harness.commit(async (tx) => {
    const recorded = await tx.doc(PiSubagentDoc, ask.requestId, { status: "waiting" });
    if (recorded.status === "started") {
      return { ...recorded };
    }
    if (recorded.status === "interrupted") {
      const { conversationId } = recorded;
      if (await tx.submissionByRequest(conversationId as ConversationId, ask.requestId)) {
        const state: PiSubagentState = { status: "started", conversationId };
        replaceState(recorded, state);
        return state;
      }
    }
    if (recorded.status === "opened") {
      const anchor = await tx.task(recorded.taskId as TaskId);
      if (anchor !== undefined && anchor.state.status !== "terminal") {
        return { ...recorded };
      }
    }
    delete (await tx.doc(PiWaitingSubagentsDoc)).waiting[ask.requestId];
    const taskId = await tx.createTask(
      PiSubagentAnchorTask,
      { ask, startedAt: new Date(startedAt).toISOString() },
      {
        ownership: { kind: "conversation" },
        conversationId: ROOT_CONVERSATION_ID,
        background: true,
      },
    );
    // In the anchor's commit, so every anchor has its conversation, which its viewers follow.
    const conversation = await tx.createConversation({ ownership: { kind: "task", taskId } });
    await prepare(tx, conversation.id);
    const state: PiSubagentState = { status: "opened", taskId, conversationId: conversation.id };
    replaceState(recorded, state);
    return state;
  }, context);
}

// A tracked document changes in place, so a state of another shape replaces its fields.
function replaceState(recorded: PiSubagentState, state: PiSubagentState) {
  for (const key of Object.keys(recorded)) {
    delete (recorded as Record<string, unknown>)[key];
  }
  Object.assign(recorded, state);
}

/** The conversation of the subagent `requestId` started; null when it has none yet. */
export async function piSubagentConversation(
  read: DocumentReader,
  requestId: string,
  context: Context,
): Promise<ConversationId | null> {
  const subagent = await read.snapshot(PiSubagentDoc, requestId, context);
  return subagent?.status === "opened" || subagent?.status === "started"
    ? (subagent.conversationId as ConversationId)
    : null;
}

/** Watches the subagent `requestId` asked for; undefined when the agent has none by that ID. */
export async function watchPiSubagent(
  observer: DocumentObserver,
  requestId: string,
  context: Context,
): Promise<DocumentWatch<PiSubagentState> | undefined> {
  return await observer.watchDoc(PiSubagentDoc, requestId, context);
}

/** The conversations of the subagents whose anchors are live in `graph`, by anchor. */
function liveSubagents(graph: TaskGraph): Map<TaskId, ConversationId | null> {
  const live = new Map<TaskId, ConversationId | null>();
  for (const node of Object.values(graph.tasks)) {
    if (node.kind === PiSubagentAnchorTask.definition.name) {
      live.set(node.id, node.conversations[0] ?? null);
    }
  }
  return live;
}

/** A subagent, by its anchor task and conversation. */
export type PiAnchoredSubagent = { taskId: TaskId; conversationId: ConversationId };

/** The agent's live subagents, as its task graph shows their anchors. */
export type PiLiveSubagents = {
  /** The subagents that run. */
  running(): PiAnchoredSubagent[];
};

/**
 * Follows the agent's subagents through its task graph: `changed` hears of each subagent whose
 * conversation appears, and of each that had one once its anchor ends. It is called as Pi adopts
 * the commit, so it only records what changed.
 */
export async function observePiSubagents(
  harness: Harness,
  changed: (subagents: PiAnchoredSubagent[]) => void,
  context: Context,
): Promise<PiLiveSubagents> {
  let live = new Map<TaskId, ConversationId | null>();
  const observation = await harness.observeTaskGraph(
    {
      advance(call) {
        if (call.kind !== "value") {
          return;
        }
        const next = liveSubagents(call.value);
        const changes = [
          ...[...next].flatMap(([taskId, conversationId]) =>
            conversationId !== null && (live.get(taskId) ?? null) === null
              ? [{ taskId, conversationId }]
              : [],
          ),
          ...[...live].flatMap(([taskId, conversationId]) =>
            conversationId !== null && !next.has(taskId) ? [{ taskId, conversationId }] : [],
          ),
        ];
        live = next;
        if (changes.length > 0) {
          changed(changes);
        }
      },
      end() {},
    },
    context,
  );
  live = liveSubagents(observation.value);
  return {
    running: () =>
      [...live].flatMap(([taskId, conversationId]) =>
        conversationId === null ? [] : [{ taskId, conversationId }],
      ),
  };
}

/**
 * The conversation a model request comes from, by the provider session ID Pi sends with it: the
 * root's, or a running subagent's. Null for any other, which has no turn to run as.
 */
export async function piConversationOfSession(
  read: DocumentReader,
  subagents: PiLiveSubagents,
  sessionId: string,
  context: Context,
): Promise<ConversationId | null> {
  for (const conversationId of [
    ROOT_CONVERSATION_ID,
    ...subagents.running().map((running) => running.conversationId),
  ]) {
    if ((await read.snapshot(ProviderDoc, conversationId, context))?.sessionId === sessionId) {
      return conversationId;
    }
  }
  return null;
}

/** The subagent whose anchor `taskId` is, as its viewers see it. */
export async function readPiSubagentSummary(
  harness: Harness,
  taskId: TaskId,
  context: Context,
): Promise<PiSubagentSummary> {
  const anchor = await harness.getTask(taskId, context);
  if (anchor === undefined) {
    throw new Error(`Subagent anchor ${taskId} does not exist.`);
  }
  return piSubagentSummary(anchor);
}

/** A subagent as its viewers see it, from its anchor, which holds what it was asked and its end. */
function piSubagentSummary(anchor: TaskRecord<JsonValue, JsonValue, unknown>): PiSubagentSummary {
  const { ask, startedAt } = anchor.input as PiSubagentAnchorInput;
  return { ...ask, state: anchorState(anchor, startedAt) };
}

/**
 * Whether a list shows the anchor: not one a stop ended before its prompt, as its request starts
 * again under a new one. Its viewers saw that stop as it happened.
 */
function listed(anchor: TaskRecord<JsonValue, JsonValue, unknown>) {
  return !(
    anchor.state.status === "terminal" &&
    anchor.state.outcome.status === "completed" &&
    (anchor.state.outcome.result as PiSubagentAnchorResult).status === "unstarted"
  );
}

function anchorState(
  anchor: TaskRecord<JsonValue, JsonValue, unknown>,
  startedAt: string,
): PiSubagentSummary["state"] {
  if (anchor.state.status !== "terminal") {
    return { status: "running", startedAt };
  }
  const { outcome } = anchor.state;
  switch (outcome.status) {
    case "completed": {
      const result = outcome.result as PiSubagentAnchorResult;
      return result.status === "unstarted" ? { status: "stopped", startedAt } : result;
    }
    case "aborted":
      return { status: "stopped", startedAt };
    case "failed":
    case "faulted":
      return { status: "failed", startedAt, reason: outcome.error.message };
    case "orphaned":
      return { status: "failed", startedAt, reason: outcome.reason };
  }
  throw new Error("Unsupported task outcome.", { cause: outcome satisfies never });
}

/**
 * A page of the agent's subagents, newest first, by their anchors: up to `limit` from `cursor`,
 * which a page before this one left, or from the newest. Each anchor holds all its row shows, so
 * the page is one scan.
 */
export async function listPiSubagents(
  storage: Storage,
  cursor: Cursor | null,
  limit: number,
  context: Context,
): Promise<{ subagents: PiSubagentSummary[]; older: PiOlderSubagents | null }> {
  const page = await storage.scanTasks(
    { kind: PiSubagentAnchorTask.definition.name, order: "descending" },
    limit,
    cursor ?? undefined,
    context,
  );
  const oldest = page.items.at(-1);
  return {
    subagents: page.items.filter(listed).map(piSubagentSummary),
    older:
      page.next === undefined || oldest === undefined
        ? null
        : { through: oldest.id - 1, cursor: JSON.stringify(page.next) },
  };
}

/** Every status a live task is in. */
const LIVE_TASK_STATUSES = ["pending", "running", "waiting", "sleeping", "completing"] as const;

/**
 * The running subagents whose anchors have Pi IDs up to `through`, which a page of the newest
 * leaves out: up to `limit` of them, newest first. The queue runs a handful at once.
 */
export async function listOlderRunningPiSubagents(
  storage: Storage,
  through: number,
  limit: number,
  context: Context,
): Promise<PiSubagentSummary[]> {
  // One indexed scan per status: a task query matches a single one.
  const pages = await Promise.all(
    LIVE_TASK_STATUSES.map((status) =>
      storage.scanTasks(
        { kind: PiSubagentAnchorTask.definition.name, status, order: "descending" },
        limit,
        undefined,
        context,
      ),
    ),
  );
  return pages
    .flatMap((page) => page.items)
    .filter((anchor) => anchor.id <= through)
    .sort((left, right) => right.id - left.id)
    .slice(0, limit)
    .map(piSubagentSummary);
}

/** A subagent that ended, by its anchor: what it was asked, how it ended, and its conversation. */
export type PiEndedSubagent = {
  taskId: TaskId;
  summary: PiSubagentAsk & {
    state: Extract<PiSubagentSummary["state"], { status: "answered" | "stopped" | "failed" }>;
  };
  conversationId: ConversationId;
};

/**
 * The subagent the ended anchor `anchor` holds; null for one a stop ended before its prompt, which
 * said nothing, as its request starts again under a new anchor.
 */
async function endedSubagent(
  storage: Storage,
  anchor: TaskRecord<JsonValue, JsonValue, unknown>,
  context: Context,
): Promise<PiEndedSubagent | null> {
  if (!listed(anchor)) {
    return null;
  }
  const {
    items: [conversation],
  } = await storage.scanConversations({ ownerTaskId: anchor.id }, 1, undefined, context);
  // The handover creates every anchor with its conversation (see `startPiSubagentAnchor`).
  if (conversation === undefined) {
    throw new Error(`Subagent anchor ${anchor.id} has no conversation.`);
  }
  return {
    taskId: anchor.id,
    // An ended anchor's subagent ended: see `anchorState`.
    summary: piSubagentSummary(anchor) as PiEndedSubagent["summary"],
    conversationId: conversation.id,
  };
}

/** The Pi ID of the agent's oldest live subagent anchor; null when none is live. */
async function oldestLiveAnchor(storage: Storage, context: Context): Promise<number | null> {
  const pages = await Promise.all(
    LIVE_TASK_STATUSES.map((status) =>
      storage.scanTasks(
        { kind: PiSubagentAnchorTask.definition.name, status, order: "ascending" },
        1,
        undefined,
        context,
      ),
    ),
  );
  const ids = pages.flatMap((page) => page.items.map((anchor) => anchor.id));
  return ids.length === 0 ? null : Math.min(...ids);
}

/** How many ended anchors a scan for those settled reads at once. */
const SETTLED_PAGE_SIZE = 8;

/**
 * The ended anchors before the oldest live one, newest first, down to Pi ID `after`, exclusive.
 * Every anchor before the oldest live one ended, so one ending later is never among those older
 * than an anchor this returned. A scan newest first needs no cursor kept between calls.
 */
async function* settledAnchors(
  storage: Storage,
  after: number | null,
  context: Context,
): AsyncGenerator<TaskRecord<JsonValue, JsonValue, unknown>> {
  const oldestLive = await oldestLiveAnchor(storage, context);
  let cursor: Cursor | undefined;
  do {
    const page = await storage.scanTasks(
      { kind: PiSubagentAnchorTask.definition.name, status: "terminal", order: "descending" },
      SETTLED_PAGE_SIZE,
      cursor,
      context,
    );
    for (const anchor of page.items) {
      if (after !== null && anchor.id <= after) {
        return;
      }
      if (oldestLive === null || anchor.id < oldestLive) {
        yield anchor;
      }
    }
    cursor = page.next;
  } while (cursor !== undefined);
}

/**
 * The Pi ID of the newest subagent anchor that ended with every anchor before it; null when none
 * has.
 */
export async function settledPiSubagentsThrough(
  storage: Storage,
  context: Context,
): Promise<number | null> {
  for await (const anchor of settledAnchors(storage, null, context)) {
    return anchor.id;
  }
  return null;
}

/**
 * The oldest subagent anchor after Pi ID `after` that ended with every anchor before it, with its
 * subagent, null for one that said nothing; null when no anchor after `after` has.
 */
export async function nextSettledPiSubagent(
  storage: Storage,
  after: number | null,
  context: Context,
): Promise<{ taskId: TaskId; subagent: PiEndedSubagent | null } | null> {
  let oldest: TaskRecord<JsonValue, JsonValue, unknown> | null = null;
  for await (const anchor of settledAnchors(storage, after, context)) {
    oldest = anchor;
  }
  return oldest && { taskId: oldest.id, subagent: await endedSubagent(storage, oldest, context) };
}

/**
 * A page of the agent's ended subagents, oldest first: up to `limit` anchors from `cursor`, which
 * a page before this one left, or from the oldest. Those that said nothing are left out.
 */
export async function scanEndedPiSubagents(
  storage: Storage,
  cursor: Cursor | null,
  limit: number,
  context: Context,
): Promise<{ subagents: PiEndedSubagent[]; next: Cursor | null }> {
  const page = await storage.scanTasks(
    { kind: PiSubagentAnchorTask.definition.name, status: "terminal", order: "ascending" },
    limit,
    cursor ?? undefined,
    context,
  );
  const subagents: PiEndedSubagent[] = [];
  for (const anchor of page.items) {
    const subagent = await endedSubagent(storage, anchor, context);
    if (subagent !== null) {
      subagents.push(subagent);
    }
  }
  return { subagents, next: page.next ?? null };
}
