import { assert, expect, test } from "vitest";

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite";
import {
  openNodeSqliteDatabase,
  openNodeSqliteStorage,
} from "@earendil-works/pi-durable/storage/sqlite/node";
import type { PiAgentConfig } from "@fragno-dev/backoffice-api/v0/pi";

import {
  createRegistry,
  defineExtension,
  defineTask,
  Harness,
  MemoryStorage,
  ROOT_CONVERSATION_ID,
  UsageDoc,
  type UsageState,
} from "@earendil-works/pi-durable";

import type { BillingEventInput } from "@/fragno/billing/contracts";

import {
  allocateNewPiConversation,
  allocatePiConversation,
  createPiBilling,
  PiDurableBillingDoc,
  restorePiConversationAllocation,
  type PiBilling,
} from "./billing-extension";
import { piBillingCountersFromUsage } from "./usage-counters";

/** Delivers usage through the committed watermark, as an agent's wakeups do. */
async function deliverUsage(billing: PiBilling, harness: Harness, nowEpochMs: number) {
  for (;;) {
    const taskId = await billing.ensure(harness, nowEpochMs, BACKGROUND_CONTEXT);
    if (taskId === null) {
      return;
    }
    harness.resume();
    await harness.waitForTask(taskId, BACKGROUND_CONTEXT);
    await billing.assertNotFailed(harness, taskId, BACKGROUND_CONTEXT);
  }
}

const config: PiAgentConfig = {
  scope: {
    kind: "project",
    owner: { kind: "org", orgId: "org-1", jurisdiction: null },
    projectId: "project-1",
  },
  agentName: "assistant",
};

const committedUsage: UsageState = {
  models: {
    "faux/faux-1": {
      input: 100,
      output: 25,
      cacheRead: 10,
      cacheWrite: 5,
      totalTokens: 140,
      cost: {
        input: 0.0003,
        output: 0.000375,
        cacheRead: 0.000003,
        cacheWrite: 0.00001875,
        total: 0.00069675,
      },
    },
  },
  tools: {},
};

test("durable Pi billing retries the exact event after delivery succeeds before local acknowledgement", async () => {
  const acceptedEvents = new Map<string, BillingEventInput>();
  const attempts: BillingEventInput[] = [];
  let failAfterFirstDelivery = true;
  const billing = createPiBilling({
    config,
    retryDelayMs: () => 0,
    recordLegacyEvent: async () => {
      throw new Error("Unexpected legacy delivery");
    },
    recordEvent: async (event) => {
      attempts.push(structuredClone(event));
      const existing = acceptedEvents.get(event.id);
      if (existing) {
        expect(event).toEqual(existing);
      } else {
        acceptedEvents.set(event.id, structuredClone(event));
      }
      if (failAfterFirstDelivery) {
        failAfterFirstDelivery = false;
        throw new Error("Simulated crash after Billing accepted the event.");
      }
      return { accepted: existing === undefined, eventId: event.id };
    },
  });
  const registry = createRegistry();
  registry.install(billing.extension);
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry, onReport: () => {} },
    BACKGROUND_CONTEXT,
  );

  try {
    await harness.root(BACKGROUND_CONTEXT);
    await harness.commit(async (tx) => {
      const usage = await tx.doc(UsageDoc, ROOT_CONVERSATION_ID);
      usage.models = committedUsage.models;
    }, BACKGROUND_CONTEXT);

    await deliverUsage(billing, harness, Date.parse("2026-10-03T12:00:00.000Z"));

    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
    expect(acceptedEvents).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      scope: config.scope,
      source: "pi-durable",
      eventType: "usage.committed",
      occurredAt: "2026-10-03T12:00:00.000Z",
      metadata: { agentName: "assistant" },
    });
    expect(
      Object.fromEntries(attempts[0].measurements.map(({ meter, quantity }) => [meter, quantity])),
    ).toMatchObject({
      "ai.tokens.input": 100,
      "ai.tokens.total": 140,
      "ai.cost.total": 696_750,
    });

    const billingState = await harness.snapshot(PiDurableBillingDoc, BACKGROUND_CONTEXT);
    expect(billingState).toMatchObject({ activeTaskId: null });
    expect(billingState?.delivered).toMatchObject({ totalTokens: 140, totalNanoUsd: 696_750 });

    await deliverUsage(billing, harness, Date.parse("2026-10-03T12:01:00.000Z"));
    expect(attempts).toHaveLength(2);
  } finally {
    await harness.close(BACKGROUND_CONTEXT);
  }
});

test("durable Pi billing restores an event delivered before its SQLite acknowledgement", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "pi-durable-billing-"));
  const snapshotPath = path.join(directory, "before-acknowledgement.sqlite");
  const acceptedEvents = new Map<string, BillingEventInput>();
  const attempts: BillingEventInput[] = [];
  const database = openNodeSqliteDatabase(":memory:");
  const destinations: string[] = [];
  async function accept(event: BillingEventInput, destination: string) {
    destinations.push(destination);
    attempts.push(structuredClone(event));
    const existing = acceptedEvents.get(event.id);
    if (existing) {
      expect(event).toEqual(existing);
    } else {
      acceptedEvents.set(event.id, structuredClone(event));
      if (attempts.length === 1) {
        await (await database).run("VACUUM INTO ?", snapshotPath);
      }
    }
    return { accepted: existing === undefined, eventId: event.id };
  }
  const createTask = (destination: string) =>
    createPiBilling({
      config,
      retryDelayMs: () => 0,
      recordEvent: (event) => accept(event, destination),
      recordLegacyEvent: (event) => accept(event, "legacy"),
    });

  try {
    const sourceBilling = createTask("original");
    const sourceRegistry = createRegistry();
    sourceRegistry.install(sourceBilling.extension);
    const sourceHarness = await Harness.open(
      await SqliteStorage.open(await database),
      { models: createModels(), registry: sourceRegistry },
      BACKGROUND_CONTEXT,
    );
    await sourceHarness.root(BACKGROUND_CONTEXT);
    await sourceHarness.commit(async (tx) => {
      const usage = await tx.doc(UsageDoc, ROOT_CONVERSATION_ID);
      usage.models = committedUsage.models;
    }, BACKGROUND_CONTEXT);
    await deliverUsage(sourceBilling, sourceHarness, Date.parse("2026-10-03T12:00:00.000Z"));
    await sourceHarness.close(BACKGROUND_CONTEXT);

    const restoredBilling = createTask("owner");
    const restoredRegistry = createRegistry();
    restoredRegistry.install(restoredBilling.extension);
    const restoredHarness = await Harness.open(
      await openNodeSqliteStorage(snapshotPath),
      { models: createModels(), registry: restoredRegistry },
      BACKGROUND_CONTEXT,
    );
    try {
      await deliverUsage(restoredBilling, restoredHarness, Date.parse("2026-10-03T12:01:00.000Z"));
      expect(attempts).toHaveLength(2);
      expect(attempts[1]).toEqual(attempts[0]);
      expect(acceptedEvents).toHaveLength(1);
      expect(destinations).toEqual(["original", "owner"]);
      expect(await restoredHarness.snapshot(PiDurableBillingDoc, BACKGROUND_CONTEXT)).toMatchObject(
        {
          activeTaskId: null,
          delivered: { totalTokens: 140, totalNanoUsd: 696_750 },
        },
      );
      await restoredHarness.commit(async (tx) => {
        const usage = await tx.doc(UsageDoc, ROOT_CONVERSATION_ID);
        usage.models["faux/faux-1"].input += 10;
        usage.models["faux/faux-1"].totalTokens += 10;
      }, BACKGROUND_CONTEXT);
      await deliverUsage(restoredBilling, restoredHarness, Date.parse("2026-10-03T12:02:00.000Z"));
      expect(destinations).toEqual(["original", "owner", "owner"]);
      expect(acceptedEvents).toHaveLength(2);
      expect(attempts[2].measurements).toContainEqual({
        meter: "ai.tokens.total",
        unit: "token",
        quantity: 10,
      });
    } finally {
      await restoredHarness.close(BACKGROUND_CONTEXT);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("root conversation cancellation does not abort ownerless billing delivery", async () => {
  let releaseRecordEvent = () => {};
  const recordEventMayFinish = new Promise<void>((resolve) => {
    releaseRecordEvent = resolve;
  });
  let notifyRecordEventStarted = () => {};
  const recordEventStarted = new Promise<void>((resolve) => {
    notifyRecordEventStarted = resolve;
  });
  const events: BillingEventInput[] = [];
  const billing = createPiBilling({
    config,
    retryDelayMs: () => 0,
    recordLegacyEvent: async () => {
      throw new Error("Unexpected legacy delivery");
    },
    recordEvent: async (event) => {
      events.push(structuredClone(event));
      notifyRecordEventStarted();
      await recordEventMayFinish;
      return { accepted: true, eventId: event.id };
    },
  });
  const registry = createRegistry();
  registry.install(billing.extension);
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry },
    BACKGROUND_CONTEXT,
  );

  try {
    const root = await harness.root(BACKGROUND_CONTEXT);
    await harness.commit(async (tx) => {
      const usage = await tx.doc(UsageDoc, ROOT_CONVERSATION_ID);
      usage.models = committedUsage.models;
    }, BACKGROUND_CONTEXT);

    const flushing = deliverUsage(billing, harness, Date.parse("2026-10-03T12:00:00.000Z"));
    await recordEventStarted;
    await root.abort(BACKGROUND_CONTEXT, { background: true });
    releaseRecordEvent();
    await flushing;

    expect(events).toHaveLength(1);
    expect(await harness.snapshot(PiDurableBillingDoc, BACKGROUND_CONTEXT)).toMatchObject({
      activeTaskId: null,
      delivered: { totalTokens: 140 },
    });
  } finally {
    releaseRecordEvent();
    await harness.close(BACKGROUND_CONTEXT);
  }
});

/** Opens an agent's sessions in memory with its billing, and records what Billing accepted. */
async function openBilling(
  recordEvent: (event: BillingEventInput) => Promise<void> = async () => {},
  extensions: Parameters<ReturnType<typeof createRegistry>["install"]>[0][] = [],
) {
  const attempts: BillingEventInput[] = [];
  const accepted = new Map<string, BillingEventInput>();
  const billing = createPiBilling({
    config,
    retryDelayMs: () => 0,
    recordLegacyEvent: async () => {
      throw new Error("Unexpected legacy delivery");
    },
    recordEvent: async (event) => {
      attempts.push(structuredClone(event));
      await recordEvent(event);
      const existing = accepted.get(event.id);
      if (existing) {
        expect(event).toEqual(existing);
      } else {
        accepted.set(event.id, structuredClone(event));
      }
      return { accepted: existing === undefined, eventId: event.id };
    },
  });
  const registry = createRegistry();
  registry.install(billing.extension);
  for (const extension of extensions) {
    registry.install(extension);
  }
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry, onReport: () => {} },
    BACKGROUND_CONTEXT,
  );
  await harness.root(BACKGROUND_CONTEXT);
  return { billing, harness, attempts, accepted };
}

const forAcme = { "app:books": { client: ["acme"] } } as const;
const forGlobex = { "app:books": { client: ["globex"] } } as const;

test("a delivery aborted after Billing acknowledged some of its events leaves the rest to the next, and bills none twice", async () => {
  let releaseSecond = () => {};
  const secondMayFinish = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });
  let notifySecondStarted = () => {};
  const secondStarted = new Promise<void>((resolve) => {
    notifySecondStarted = resolve;
  });
  let calls = 0;
  const { billing, harness, attempts, accepted } = await openBilling(async () => {
    calls += 1;
    if (calls === 2) {
      notifySecondStarted();
      await secondMayFinish;
    }
  });
  try {
    // A turn for Acme, then one for Globex: one event each.
    await harness.commit(async (tx) => {
      await allocatePiConversation(tx, ROOT_CONVERSATION_ID, forAcme);
      (await tx.doc(UsageDoc, ROOT_CONVERSATION_ID)).models = structuredClone(
        committedUsage.models,
      );
    }, BACKGROUND_CONTEXT);
    await harness.commit(async (tx) => {
      await allocatePiConversation(tx, ROOT_CONVERSATION_ID, forGlobex);
      const usage = await tx.doc(UsageDoc, ROOT_CONVERSATION_ID);
      usage.models["faux/faux-1"].input += 50;
      usage.models["faux/faux-1"].totalTokens += 50;
    }, BACKGROUND_CONTEXT);

    const now = Date.parse("2026-10-03T12:00:00.000Z");
    const taskId = await billing.ensure(harness, now, BACKGROUND_CONTEXT);
    assert(taskId !== null);
    harness.resume();
    await secondStarted;
    // Billing records Globex's event, but the task is aborted before it hears so.
    const aborting = harness.abortTask(taskId, BACKGROUND_CONTEXT);
    while (!(await harness.getTask(taskId, BACKGROUND_CONTEXT))?.abortRequested) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    releaseSecond();
    await aborting;
    await harness.waitForTask(taskId, BACKGROUND_CONTEXT);

    await deliverUsage(billing, harness, now);
    expect(attempts.map(({ allocation }) => allocation)).toEqual([forAcme, forGlobex, forGlobex]);
    expect(attempts[2]).toEqual(attempts[1]);
    expect(accepted).toHaveLength(2);
    expect(
      [...accepted.values()].map(
        ({ measurements }) =>
          measurements.find(({ meter }) => meter === "ai.tokens.input")?.quantity,
      ),
    ).toEqual([100, 50]);
  } finally {
    releaseSecond();
    await harness.close(BACKGROUND_CONTEXT);
  }
});

test("conversations for one allocation, whatever order its axes were named in, are billed as one event", async () => {
  const { billing, harness, attempts } = await openBilling();
  try {
    await harness.commit(async (tx) => {
      const other = await tx.createConversation({ ownership: { kind: "ownerless" } });
      await allocatePiConversation(tx, ROOT_CONVERSATION_ID, {
        "app:books": { client: ["acme"], person: ["ada"] },
      });
      await allocatePiConversation(tx, other.id, {
        "app:books": { person: ["ada"], client: ["acme"] },
      });
      for (const id of [ROOT_CONVERSATION_ID, other.id]) {
        (await tx.doc(UsageDoc, id)).models = structuredClone(committedUsage.models);
      }
    }, BACKGROUND_CONTEXT);
    await deliverUsage(billing, harness, Date.parse("2026-10-03T12:00:00.000Z"));
    expect(
      attempts.map(
        ({ measurements }) =>
          measurements.find(({ meter }) => meter === "ai.tokens.input")?.quantity,
      ),
    ).toEqual([200]);
  } finally {
    await harness.close(BACKGROUND_CONTEXT);
  }
});

/** Stands in for a subagent's anchor: it owns the subagent's conversation until it ends. */
const anchorTask = defineTask<object, { phase: "run" }, null>({
  name: "test.subagent-anchor",
  version: 1,
  initial: () => ({ phase: "run" }),
  phases: {
    run: async (_task, runtime, context) => {
      await runtime.sleepUntil(Date.parse("2100-01-01T00:00:00.000Z"), { phase: "run" }, context);
    },
  },
  abort: async (_task, runtime, context) => {
    await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
  },
});

test("a subagent's allocation outlasts billing that runs before its first run, and ends with its anchor", async () => {
  const { billing, harness, attempts } = await openBilling(undefined, [
    defineExtension({ name: "test.subagents", tasks: [anchorTask] }),
  ]);
  try {
    const subagent = await harness.commit(async (tx) => {
      const taskId = await tx.createTask(
        anchorTask,
        {},
        { ownership: { kind: "conversation" }, conversationId: ROOT_CONVERSATION_ID },
      );
      const conversation = await tx.createConversation({ ownership: { kind: "task", taskId } });
      await allocateNewPiConversation(tx, conversation.id, forAcme);
      return { taskId, conversationId: conversation.id };
    }, BACKGROUND_CONTEXT);
    const now = Date.parse("2026-10-03T12:00:00.000Z");
    await deliverUsage(billing, harness, now);
    const conversations = async () =>
      Object.keys((await harness.snapshot(PiDurableBillingDoc, BACKGROUND_CONTEXT))!.conversations);
    expect(await conversations()).toEqual([String(subagent.conversationId)]);

    // Its run uses the model, for Acme.
    await harness.commit(async (tx) => {
      (await tx.doc(UsageDoc, subagent.conversationId)).models = structuredClone(
        committedUsage.models,
      );
    }, BACKGROUND_CONTEXT);
    await deliverUsage(billing, harness, now);
    expect(attempts.map(({ allocation }) => allocation)).toEqual([forAcme]);

    await harness.abortTask(subagent.taskId, BACKGROUND_CONTEXT);
    await harness.waitForTask(subagent.taskId, BACKGROUND_CONTEXT);
    await deliverUsage(billing, harness, now);
    expect(await conversations()).toEqual([]);
  } finally {
    await harness.close(BACKGROUND_CONTEXT);
  }
});

test.each([
  // 100.4 nano-USD rounds to 100 alone, and two of to 201.
  { nanoUsdEach: 100.4, roundedApart: 200 },
  // 100.6 rounds to 101 alone, and two of to 201.
  { nanoUsdEach: 100.6, roundedApart: 202 },
])(
  "counters delivered rounded across conversations bill none of the same usage again, rounded apart ($nanoUsdEach nano-USD each)",
  async ({ nanoUsdEach, roundedApart }) => {
    const { billing, harness, attempts } = await openBilling();
    const used = (input: number) => ({
      input,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: input,
      cost: {
        input: nanoUsdEach / 1e9,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: nanoUsdEach / 1e9,
      },
    });
    try {
      await harness.commit(async (tx) => {
        const other = await tx.createConversation({ ownership: { kind: "ownerless" } });
        (await tx.doc(UsageDoc, ROOT_CONVERSATION_ID)).models = { "faux/faux-1": used(10) };
        (await tx.doc(UsageDoc, other.id)).models = { "faux/faux-1": used(10) };
        // All of it delivered when the agent's usage was counted as a whole, but 5 tokens.
        const state = await tx.doc(PiDurableBillingDoc);
        state.delivered = {
          ...state.delivered,
          inputTokens: 15,
          totalTokens: 15,
          inputNanoUsd: 201,
          totalNanoUsd: 201,
        };
        state.rounding = "agent";
      }, BACKGROUND_CONTEXT);

      await deliverUsage(billing, harness, Date.parse("2026-10-03T12:00:00.000Z"));
      expect(attempts).toHaveLength(1);
      expect(
        Object.fromEntries(
          attempts[0].measurements.map(({ meter, quantity }) => [meter, quantity]),
        ),
      ).toMatchObject({ "ai.tokens.input": 5, "ai.cost.total": 0 });
      expect(await harness.snapshot(PiDurableBillingDoc, BACKGROUND_CONTEXT)).toMatchObject({
        rounding: "conversations",
        delivered: { inputTokens: 20, inputNanoUsd: roundedApart, totalNanoUsd: roundedApart },
      });
    } finally {
      await harness.close(BACKGROUND_CONTEXT);
    }
  },
);

test("a prompt Pi did not admit leaves the conversation's usage for the turn before", async () => {
  const { billing, harness, attempts } = await openBilling();
  try {
    await harness.commit(async (tx) => {
      await allocatePiConversation(tx, ROOT_CONVERSATION_ID, forAcme);
      (await tx.doc(UsageDoc, ROOT_CONVERSATION_ID)).models = structuredClone(
        committedUsage.models,
      );
    }, BACKGROUND_CONTEXT);
    // A prompt for Globex is recorded, and then not admitted.
    const change = await harness.commit(
      async (tx) => await allocatePiConversation(tx, ROOT_CONVERSATION_ID, forGlobex),
      BACKGROUND_CONTEXT,
    );
    await harness.commit(async (tx) => {
      await restorePiConversationAllocation(tx, ROOT_CONVERSATION_ID, change);
      // Acme's turn goes on.
      const usage = await tx.doc(UsageDoc, ROOT_CONVERSATION_ID);
      usage.models["faux/faux-1"].input += 50;
      usage.models["faux/faux-1"].totalTokens += 50;
    }, BACKGROUND_CONTEXT);

    await deliverUsage(billing, harness, Date.parse("2026-10-03T12:00:00.000Z"));
    expect(
      attempts.map(({ allocation, measurements }) => [
        allocation,
        measurements.find(({ meter }) => meter === "ai.tokens.input")?.quantity,
      ]),
    ).toEqual([[forAcme, 150]]);
  } finally {
    await harness.close(BACKGROUND_CONTEXT);
  }
});

/** An event as a delivery stored before the outbox held it. */
function storedEvent(id: string, quantity: number) {
  return {
    id,
    scope: config.scope,
    source: "pi-durable",
    eventType: "usage.committed",
    occurredAt: "2026-10-03T12:00:00.000Z",
    measurements: [{ meter: "ai.cost.total", unit: "nano-usd", quantity }],
    metadata: {},
  };
}

const unallocatedEvent = storedEvent("pi-durable:legacy:1", 696_750);
// Allocations as they were stored before Backoffice labelled usage too.
const acknowledgedEvent = {
  ...storedEvent("pi-durable:allocated:0", 600_000),
  allocation: { kind: "unallocated" },
};
const unsentEvent = {
  ...storedEvent("pi-durable:allocated:1", 96_750),
  allocation: { kind: "app", appId: "books", paths: { client: ["acme"] } },
};

test.each([
  {
    stored: "before allocations, of before owner attribution, with its one event",
    documentVersion: 1,
    checkpoint: { event: unallocatedEvent },
    sent: [["legacy", { ...unallocatedEvent, allocation: {} }]],
  },
  {
    stored: "with an event per allocation, the first acknowledged",
    documentVersion: 2,
    checkpoint: {
      attribution: "owner",
      conversations: {},
      events: [acknowledgedEvent, unsentEvent],
      delivered: 1,
    },
    sent: [["owner", { ...unsentEvent, allocation: forAcme }]],
  },
])(
  "a delivery stored $stored sends what Billing has not acknowledged, once, and counts its usage delivered",
  async ({ documentVersion, checkpoint, sent }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "pi-durable-billing-"));
    const snapshotPath = path.join(directory, "before-outbox.sqlite");
    const destinations: [string, BillingEventInput][] = [];
    const createTask = () =>
      createPiBilling({
        config,
        retryDelayMs: () => 0,
        recordEvent: async (event) => {
          destinations.push(["owner", structuredClone(event)]);
          return { accepted: true, eventId: event.id };
        },
        recordLegacyEvent: async (event) => {
          destinations.push(["legacy", structuredClone(event)]);
          return { accepted: true, eventId: event.id };
        },
      });
    try {
      const database = await openNodeSqliteDatabase(":memory:");
      const sourceBilling = createTask();
      const sourceRegistry = createRegistry();
      sourceRegistry.install(sourceBilling.extension);
      const sourceHarness = await Harness.open(
        await SqliteStorage.open(database),
        { models: createModels(), registry: sourceRegistry },
        BACKGROUND_CONTEXT,
      );
      await sourceHarness.root(BACKGROUND_CONTEXT);
      await sourceHarness.commit(async (tx) => {
        (await tx.doc(UsageDoc, ROOT_CONVERSATION_ID)).models = committedUsage.models;
      }, BACKGROUND_CONTEXT);
      // A delivery task, which has not run.
      await sourceBilling.ensure(
        sourceHarness,
        Date.parse("2026-10-03T12:00:00.000Z"),
        BACKGROUND_CONTEXT,
      );
      await database.run("VACUUM INTO ?", snapshotPath);
      await sourceHarness.close(BACKGROUND_CONTEXT);

      // As that build stored it: the agent's billing, and the task delivering its usage.
      const snapshot = await openNodeSqliteDatabase(snapshotPath);
      await snapshot.run(
        "UPDATE tasks SET record = json_set(record, '$.version', 1, '$.state.checkpoint', json(?)) WHERE kind = ?",
        JSON.stringify({
          phase: "deliver",
          through: piBillingCountersFromUsage(Object.values(committedUsage.models)),
          attempt: 0,
          retryAtEpochMs: 0,
          ...checkpoint,
        }),
        JSON.stringify("backoffice.pi.billing-delivery"),
      );
      await snapshot.run(
        `UPDATE document_revisions SET version = ?,
          content = json_remove(content, '$.rounding', '$.outbox'${documentVersion === 1 ? ", '$.conversations'" : ""})
        WHERE document_id IN (SELECT id FROM documents WHERE kind = ?)`,
        documentVersion,
        JSON.stringify("backoffice.pi.billing"),
      );
      await snapshot.close();

      const restoredBilling = createTask();
      const restoredRegistry = createRegistry();
      restoredRegistry.install(restoredBilling.extension);
      const restoredHarness = await Harness.open(
        await openNodeSqliteStorage(snapshotPath),
        { models: createModels(), registry: restoredRegistry },
        BACKGROUND_CONTEXT,
      );
      try {
        await deliverUsage(
          restoredBilling,
          restoredHarness,
          Date.parse("2026-10-03T12:01:00.000Z"),
        );
        expect(destinations).toEqual(sent);
        expect(
          await restoredHarness.snapshot(PiDurableBillingDoc, BACKGROUND_CONTEXT),
        ).toMatchObject({
          activeTaskId: null,
          outbox: [],
          delivered: { totalTokens: 140, totalNanoUsd: 696_750 },
        });

        // What the agent uses next is the owner's.
        await restoredHarness.commit(async (tx) => {
          const usage = await tx.doc(UsageDoc, ROOT_CONVERSATION_ID);
          usage.models["faux/faux-1"].input += 10;
          usage.models["faux/faux-1"].totalTokens += 10;
        }, BACKGROUND_CONTEXT);
        await deliverUsage(
          restoredBilling,
          restoredHarness,
          Date.parse("2026-10-03T12:02:00.000Z"),
        );
        expect(destinations.slice(sent.length).map(([destination]) => destination)).toEqual([
          "owner",
        ]);
        expect(destinations.at(-1)![1].measurements).toContainEqual({
          meter: "ai.tokens.total",
          unit: "token",
          quantity: 10,
        });
      } finally {
        await restoredHarness.close(BACKGROUND_CONTEXT);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
