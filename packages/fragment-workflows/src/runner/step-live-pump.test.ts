import { afterEach, describe, expect, test, assert } from "vitest";

import { BufferedPumpRegistry } from "@fragno-dev/db/buffered-pump";

import { internalSchema } from "@fragno-dev/db";
import type { DatabaseRequestContext } from "@fragno-dev/db";
import { buildDatabaseFragmentsTest, drainDurableHooks } from "@fragno-dev/test";

import { workflowsSchema } from "../schema";
import {
  createWorkflowEventConsumedControlPayload,
  createWorkflowStepStartedControlPayload,
  isWorkflowEventConsumedControlPayload,
} from "../step-emission-control";
import { createWorkflowsTestHarness, type WorkflowsTestHarness } from "../test";
import { defineWorkflow, type WorkflowEnqueuedHookPayload } from "../workflow";
import {
  createWorkflowStepLivePump,
  workflowStepLivePumpKey,
  workflowStepScopeKey,
} from "./step-live-pump";
import type { WorkflowStepLivePump, WorkflowStepLivePumpRegistry } from "./step-live-pump";

function openBus<TOutEmission = unknown, TInEmission = unknown>(
  registry: WorkflowStepLivePumpRegistry,
  options: {
    workflowName: string;
    instanceId: string;
  },
) {
  const handle = registry.getOrCreate(
    workflowStepLivePumpKey(options.workflowName, options.instanceId),
    () =>
      createWorkflowStepLivePump({
        workflowName: options.workflowName,
        instanceId: options.instanceId,
      }),
  );
  return handle.pump as WorkflowStepLivePump<TOutEmission, TInEmission>;
}

describe("WorkflowStepLivePump", () => {
  const registries: WorkflowStepLivePumpRegistry[] = [];
  const createStepEmissions = () => {
    const registry = new BufferedPumpRegistry<WorkflowStepLivePump>();
    registries.push(registry);
    return registry;
  };

  test("registry scopes buses by workflow name and instance id", () => {
    const registry = createStepEmissions();

    const first = openBus(registry, {
      workflowName: "first-workflow",
      instanceId: "shared-instance",
    });
    const second = openBus(registry, {
      workflowName: "second-workflow",
      instanceId: "shared-instance",
    });
    const firstAgain = openBus(registry, {
      workflowName: "first-workflow",
      instanceId: "shared-instance",
    });

    expect(firstAgain).toBe(first);
    expect(second).not.toBe(first);
    expect(first.debugLabel()).toContain("first-workflow:shared-instance");
    expect(second.debugLabel()).toContain("second-workflow:shared-instance");
  });

  afterEach(() => {
    expect(
      registries.flatMap((registry) =>
        registry
          .values()
          .filter((bus) => bus.activeSchedulerLeaseCount() > 0)
          .map((bus) => bus.debugLabel()),
      ),
    ).toEqual([]);
    registries.length = 0;
  });

  test("flushes step-start control and outbound rows while a step is still running", async () => {
    const stepEntered = deferred();
    const releaseStep = deferred();
    const workflow = defineWorkflow<
      "step-emission-bus-flush-running-workflow",
      undefined,
      { ok: true }
    >({ name: "step-emission-bus-flush-running-workflow" }, async (_event, step) => {
      await step.do("interactive", async (tx) => {
        tx.emit({ type: "started" });
        stepEntered.resolve();
        await releaseStep.promise;
      });
      return { ok: true };
    });

    const stepEmissions = createStepEmissions();
    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: workflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const instance = await readInstance(harness);
    const emissionBus = harness.fragment.inContext(function () {
      return openBus<{ type: string }>(stepEmissions, {
        workflowName: "step-emission-bus-flush-running-workflow",
        instanceId,
      });
    });

    const tick = harness.tick(buildPayload(instance, "create"));
    try {
      await stepEntered.promise;
      await flushBus(harness, emissionBus);

      expect(
        (
          await readStepEmissionRows(
            harness,
            "step-emission-bus-flush-running-workflow",
            instanceId,
          )
        )
          .map((row) => row.actor)
          .sort(),
      ).toEqual(["system", "user"]);
      const scope = emissionBus.getScopeMeta(workflowStepScopeKey(1, "do:interactive"));
      expect(scope?.flushCount).toBeGreaterThanOrEqual(1);
      await flushBus(harness, emissionBus);
      assert(scope?.applicationEmissionsFlushed === 1);
      assert(scope?.eventPollCount === 0);
    } finally {
      releaseStep.resolve();
      await tick;
      await drainDurableHooks(harness.fragment);
    }
  });

  test("persists step-start control without delivering it as outbound output", async () => {
    const stepEntered = deferred();
    const releaseStep = deferred();
    const observed: unknown[] = [];
    const stepEmissions = createStepEmissions();

    const workflow = defineWorkflow<
      "step-emission-bus-control-output-workflow",
      undefined,
      { ok: true }
    >({ name: "step-emission-bus-control-output-workflow" }, async (_event, step) => {
      await step.do("interactive", async () => {
        stepEntered.resolve();
        await releaseStep.promise;
      });
      return { ok: true };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: workflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const instance = await readInstance(harness);
    const emissionBus = harness.fragment.inContext(function () {
      return openBus<{ type: string }>(stepEmissions, {
        workflowName: "step-emission-bus-control-output-workflow",
        instanceId,
      });
    });
    const unsubscribe = emissionBus.observe((message) => {
      observed.push(message.payload);
    });

    const tick = harness.tick(buildPayload(instance, "create"));
    try {
      await stepEntered.promise;
      await flushBus(harness, emissionBus);

      expect(
        await readStepEmissionRows(
          harness,
          "step-emission-bus-control-output-workflow",
          instanceId,
        ),
      ).toMatchObject([
        {
          actor: "system",
          payload: { control: "step-started" },
          sequence: 0,
        },
      ]);
      expect(observed).toEqual([{ control: "step-started" }]);
    } finally {
      unsubscribe();
      releaseStep.resolve();
      await tick;
      await drainDurableHooks(harness.fragment);
    }
  });

  test("delivers outbound messages to observers in emission order", async () => {
    const observed = createAsyncQueue<unknown>();
    const stepEmissions = createStepEmissions();

    const workflow = defineWorkflow<
      "step-emission-bus-observe-outbound-workflow",
      undefined,
      { ok: true }
    >({ name: "step-emission-bus-observe-outbound-workflow" }, async (_event, step) => {
      await step.do("interactive", async (tx) => {
        tx.emit({ type: "message_start", text: "poem" });
        tx.emit({ type: "message_update", text: "In fields" });
        tx.emit({ type: "message_end", text: "In fields" });
      });
      return { ok: true };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: workflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const instance = await readInstance(harness);
    const emissionBus = harness.fragment.inContext(function () {
      return openBus<{ type: string; text?: string }>(stepEmissions, {
        workflowName: "step-emission-bus-observe-outbound-workflow",
        instanceId,
      });
    });
    const unsubscribe = emissionBus.observe((message) => {
      if (message.actor === "user") {
        observed.push(message.payload);
      }
    });

    try {
      await harness.tick(buildPayload(instance, "create"));
      await flushBus(harness, emissionBus);

      expect(await observed.next()).toEqual({ type: "message_start", text: "poem" });
      expect(await observed.next()).toEqual({ type: "message_update", text: "In fields" });
      expect(await observed.next()).toEqual({ type: "message_end", text: "In fields" });
      assert(observed.pendingCount() === 0);
    } finally {
      unsubscribe();
    }
  });

  test("flush persists outbound emissions in order", async () => {
    const stepEntered = deferred();
    const releaseStep = deferred();
    const stepEmissions = createStepEmissions();

    const workflow = defineWorkflow<
      "step-emission-bus-snapshot-outbound-workflow",
      undefined,
      { ok: true }
    >({ name: "step-emission-bus-snapshot-outbound-workflow" }, async (_event, step) => {
      await step.do("interactive", async (tx) => {
        tx.emit({ type: "first", tag: "a" });
        tx.emit({ type: "second", tag: "b" });
        stepEntered.resolve();
        await releaseStep.promise;
      });
      return { ok: true };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: workflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const instance = await readInstance(harness);
    const emissionBus = harness.fragment.inContext(function () {
      return openBus<{ type: string; tag?: string }>(stepEmissions, {
        workflowName: "step-emission-bus-snapshot-outbound-workflow",
        instanceId,
      });
    });

    const tick = harness.tick(buildPayload(instance, "create"));
    try {
      await stepEntered.promise;
      await flushBus(harness, emissionBus);

      const persistedRows = (await readStepEmissionRows(
        harness,
        "step-emission-bus-snapshot-outbound-workflow",
        instanceId,
      )) as Array<{
        actor: string;
        payload: { type?: string; tag?: string };
        sequence: number;
      }>;
      const outboundOnly = persistedRows.filter(
        (m) => m.actor === "user" && m.payload.type !== undefined,
      );
      const payloads = outboundOnly.map((m) => m.payload);
      expect(payloads).toEqual([
        { type: "first", tag: "a" },
        { type: "second", tag: "b" },
      ]);

      expect(outboundOnly.map((message) => message.sequence)).toEqual([1, 2]);
    } finally {
      releaseStep.resolve();
      await tick;
      await drainDurableHooks(harness.fragment);
    }
  });

  test("persists emissions across multiple live flushes", async () => {
    const firstEmitted = deferred();
    const releaseSecondEmission = deferred();
    const secondEmitted = deferred();
    const releaseStep = deferred();
    const stepEmissions = createStepEmissions();

    const workflow = defineWorkflow<
      "step-emission-bus-cumulative-snapshot-workflow",
      undefined,
      { ok: true }
    >({ name: "step-emission-bus-cumulative-snapshot-workflow" }, async (_event, step) => {
      await step.do("interactive", async (tx) => {
        tx.emit({ type: "msg", tag: "first" });
        firstEmitted.resolve();
        await releaseSecondEmission.promise;
        tx.emit({ type: "msg", tag: "second" });
        secondEmitted.resolve();
        await releaseStep.promise;
      });
      return { ok: true };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: workflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const instance = await readInstance(harness);
    const emissionBus = harness.fragment.inContext(function () {
      return openBus<{ type: string; tag: string }>(stepEmissions, {
        workflowName: "step-emission-bus-cumulative-snapshot-workflow",
        instanceId,
      });
    });
    const tick = harness.tick(buildPayload(instance, "create"));

    try {
      await firstEmitted.promise;
      await flushBus(harness, emissionBus);
      const firstRows = (await readStepEmissionRows(
        harness,
        "step-emission-bus-cumulative-snapshot-workflow",
        instanceId,
      )) as Array<{ actor: string; payload: { tag: string }; sequence: number }>;
      expect(
        firstRows
          .filter((message) => message.actor === "user")
          .map((message) => message.payload.tag),
      ).toEqual(["first"]);
      expect(
        firstRows.filter((message) => message.actor === "user").map((message) => message.sequence),
      ).toEqual([1]);

      releaseSecondEmission.resolve();
      await secondEmitted.promise;
      await flushBus(harness, emissionBus);
      const secondRows = (await readStepEmissionRows(
        harness,
        "step-emission-bus-cumulative-snapshot-workflow",
        instanceId,
      )) as Array<{ actor: string; payload: { tag: string }; sequence: number }>;
      const secondOutbound = secondRows.filter((message) => message.actor === "user");
      expect(secondOutbound.map((message) => message.payload.tag)).toEqual(
        expect.arrayContaining(["first", "second"]),
      );
      expect(secondOutbound).toHaveLength(2);
      expect(
        new Map(secondOutbound.map((message) => [message.payload.tag, message.sequence])),
      ).toEqual(
        new Map([
          ["first", 1],
          ["second", 0],
        ]),
      );
    } finally {
      releaseStep.resolve();
      await tick;
      await drainDurableHooks(harness.fragment);
    }
  });

  test("cleans a long completed step in bounded truncate pages", async () => {
    const workflow = defineWorkflow<"step-emission-bounded-cleanup", undefined, { ok: true }>(
      { name: "step-emission-bounded-cleanup" },
      async (_event, step) => {
        await step.do("interactive", async (tx) => {
          const largePayload = "x".repeat(8_192);
          for (let index = 0; index < 205; index += 1) {
            tx.emit({ index, largePayload });
          }
        });
        return { ok: true };
      },
    );
    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: workflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentOptions: { outbox: { enabled: true } },
    });

    try {
      const instanceId = await harness.createInstance("EMISSION_BUS");
      const instance = await readInstance(harness);
      await harness.tick(buildPayload(instance, "create"));
      const before = await readStepEmissionRows(harness, workflow.name, instanceId);
      expect(before.length).toBeGreaterThan(200);

      await harness.restart();
      await drainDurableHooks(harness.fragment);
      expect(await readStepEmissionRows(harness, workflow.name, instanceId)).toEqual([]);

      const [mutations] = await harness.db
        .createUnitOfWork("read-cleanup-outbox")
        .forSchema(internalSchema)
        .find("fragno_db_outbox_mutations", (b) => b.whereIndex("idx_outbox_mutations_entry"))
        .executeRetrieve();
      const truncateIds = mutations
        .filter((row) => row.op === "truncate" && row.table === "workflow_step_emission")
        .map((row) => (row.payload as { json: { externalIds: string[] } }).json.externalIds);
      expect(truncateIds.length).toBeGreaterThan(1);
      assert(truncateIds.every((ids) => ids.length > 0 && ids.length <= 100));
      expect(new Set(truncateIds.flat())).toEqual(new Set(before.map((row) => row.id.externalId)));
      expect(mutations.filter((row) => row.table === "workflow_step_emission")).toHaveLength(
        truncateIds.length,
      );
    } finally {
      await harness.test.cleanup();
    }
  }, 30_000);

  test("observers receive only emissions flushed after subscription", async () => {
    const beforeThird = deferred();
    const releaseStep = deferred();
    const stepEmissions = createStepEmissions();

    const workflow = defineWorkflow<
      "step-emission-bus-from-cursors-workflow",
      undefined,
      { ok: true }
    >({ name: "step-emission-bus-from-cursors-workflow" }, async (_event, step) => {
      await step.do("interactive", async (tx) => {
        tx.emit({ type: "msg", tag: "first" });
        tx.emit({ type: "msg", tag: "second" });
        beforeThird.resolve();
        await releaseStep.promise;
        tx.emit({ type: "msg", tag: "third" });
      });
      return { ok: true };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: workflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const instance = await readInstance(harness);
    const emissionBus = harness.fragment.inContext(function () {
      return openBus<{ type: string; tag: string }>(stepEmissions, {
        workflowName: "step-emission-bus-from-cursors-workflow",
        instanceId,
      });
    });

    const tick = harness.tick(buildPayload(instance, "create"));
    const observed = createAsyncQueue<{ tag: string; sequence: number | null }>();
    let unsubscribe = () => {};

    try {
      await beforeThird.promise;
      await flushBus(harness, emissionBus);

      const persistedRows = (await readStepEmissionRows(
        harness,
        "step-emission-bus-from-cursors-workflow",
        instanceId,
      )) as Array<{ actor: string; payload: { tag: string } }>;
      expect(
        persistedRows
          .filter((message) => message.actor === "user")
          .map((message) => message.payload.tag),
      ).toEqual(["first", "second"]);

      unsubscribe = emissionBus.observe((message) => {
        if (message.actor === "user") {
          observed.push({ tag: message.payload.tag, sequence: message.sequence });
        }
      });

      releaseStep.resolve();
      await tick;
      await flushBus(harness, emissionBus);

      expect(await observed.next()).toEqual({ tag: "third", sequence: 0 });
      assert(observed.pendingCount() === 0);
    } finally {
      unsubscribe();
      releaseStep.resolve();
      await drainDurableHooks(harness.fragment);
    }
  });

  test("sendEvent broadcasts durable events to an active step", async () => {
    const stepEntered = deferred();
    const releaseStep = deferred();
    const received = createAsyncQueue<unknown>();

    const workflow = defineWorkflow<"step-live-pump-inbound-workflow", undefined, { ok: true }>(
      { name: "step-live-pump-inbound-workflow" },
      async (_event, step) => {
        await step.do("interactive", async (tx) => {
          tx.onEvent("command", (event) => {
            received.push(event.payload);
            event.consume();
          });
          stepEntered.resolve();
          await releaseStep.promise;
        });
        return { ok: true };
      },
    );

    const stepEmissions = createStepEmissions();
    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: workflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const instance = await readInstance(harness);

    const tick = harness.tick(buildPayload(instance, "create"));
    try {
      await stepEntered.promise;

      await Promise.all([
        sendEventAndFlush(harness, {
          workflowName: "step-live-pump-inbound-workflow",
          instanceId,
          event: { type: "command", payload: { command: "continue" } },
        }),
        sendEventAndFlush(harness, {
          workflowName: "step-live-pump-inbound-workflow",
          instanceId,
          event: { type: "command", payload: { command: "status" } },
        }),
      ]);

      expect([await received.next(), await received.next()]).toEqual(
        expect.arrayContaining([{ command: "continue" }, { command: "status" }]),
      );
      assert(received.pendingCount() === 0);
    } finally {
      releaseStep.resolve();
      await tick;
    }
  });

  test("durably suppresses a consumed event from another live pump", async () => {
    const stepEntered = deferred();
    const releaseStep = deferred();
    const consumedEvent = deferred<string>();

    const workflow = defineWorkflow<
      "step-live-pump-durable-consumption-workflow",
      undefined,
      { ok: true }
    >({ name: "step-live-pump-durable-consumption-workflow" }, async (_event, step) => {
      await step.do("interactive", async (tx) => {
        tx.onEvent("command", (event) => {
          event.consume();
          consumedEvent.resolve(event.id);
        });
        stepEntered.resolve();
        await releaseStep.promise;
      });
      return { ok: true };
    });

    const stepEmissions = createStepEmissions();
    const competingStepEmissions = createStepEmissions();
    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: workflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const instance = await readInstance(harness);
    const competingBus = harness.fragment.inContext(function () {
      return openBus(competingStepEmissions, {
        workflowName: "step-live-pump-durable-consumption-workflow",
        instanceId,
      });
    });

    const tick = harness.tick(buildPayload(instance, "create"));
    let competingScope: ReturnType<typeof competingBus.openScope> | undefined;
    try {
      await stepEntered.promise;
      await sendEventAndFlush(harness, {
        workflowName: "step-live-pump-durable-consumption-workflow",
        instanceId,
        event: { type: "command", payload: { command: "continue" } },
      });

      const eventId = await consumedEvent.promise;
      const emissionBus = stepEmissions.get(
        workflowStepLivePumpKey("step-live-pump-durable-consumption-workflow", instanceId),
      );
      expect(emissionBus).toBeTruthy();
      await flushBus(harness, emissionBus!);

      const rows = await readStepEmissionRows(
        harness,
        "step-live-pump-durable-consumption-workflow",
        instanceId,
      );
      const consumptionEmission = rows.find(
        (row) =>
          row.actor === "system" &&
          isWorkflowEventConsumedControlPayload(row.payload) &&
          row.payload.eventId === eventId,
      );
      expect(consumptionEmission).toBeTruthy();

      const competingEventConsumptions = new Map();
      competingScope = competingBus.openScope(
        workflowStepScopeKey(1, consumptionEmission!.stepKey),
        {
          stepKey: consumptionEmission!.stepKey,
          runGeneration: 1,
          executionId: "competing-execution",
          epoch: "competing-epoch",
          eventConsumptions: competingEventConsumptions,
          queueEventConsumption: (event) => {
            competingEventConsumptions.set(event.id.toString(), event);
          },
          isEventConsumptionQueued: (event) => competingEventConsumptions.has(event.id.toString()),
        },
      );
      competingScope.meta.eventTypeCounts.set("command", 1);
      const competingDeliveries: unknown[] = [];
      competingScope.onDelivery((event) => {
        competingDeliveries.push(event.payload);
      });

      await flushBus(harness, competingBus);
      expect(competingDeliveries).toEqual([]);
      await harness.fragment.inContext(async function () {
        await competingScope!.flushAndClose(this.handlerTx);
      });
      competingScope = undefined;
    } finally {
      if (competingScope) {
        await harness.fragment.inContext(async function () {
          await competingScope!.flushAndClose(this.handlerTx);
        });
      }
      releaseStep.resolve();
      await tick;
      await drainDurableHooks(harness.fragment);
    }
  });

  test("does not let a losing execution consumption marker suppress event delivery", async () => {
    const workflow = defineWorkflow(
      { name: "step-live-pump-losing-consumption-workflow" },
      async () => ({ ok: true }),
    );
    const stepEmissions = createStepEmissions();
    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: workflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const instance = await readInstance(harness);
    const seedUow = harness.db
      .createUnitOfWork("seed-losing-consumption")
      .forSchema(workflowsSchema);
    seedUow.create("workflow_step", {
      instanceRef: instance.id,
      stepKey: "do:contested",
      committedByExecutionId: "winning-execution",
      name: "contested",
      type: "do",
      status: "completed",
      attempts: 1,
      maxAttempts: 1,
      timeoutMs: null,
      nextRetryAt: null,
      wakeAt: null,
      waitEventType: null,
      result: null,
      errorName: null,
      errorMessage: null,
    });
    const eventId = seedUow.create("workflow_event", {
      instanceRef: instance.id,
      actor: "user",
      type: "command",
      payload: { command: "continue" },
      deliveredAt: null,
      consumedByStepKey: null,
    });
    seedUow.create("workflow_step_emission", {
      instanceRef: instance.id,
      stepKey: "do:contested",
      executionId: "losing-execution",
      epoch: "losing-contested-epoch",
      sequence: 0,
      actor: "system",
      payload: createWorkflowStepStartedControlPayload(),
    });
    seedUow.create("workflow_step_emission", {
      instanceRef: instance.id,
      stepKey: "do:downstream",
      executionId: "losing-execution",
      epoch: "losing-downstream-epoch",
      sequence: 1,
      actor: "system",
      payload: createWorkflowEventConsumedControlPayload(eventId.toString()),
    });
    const { success } = await seedUow.executeMutations();
    assert(success);

    const bus = harness.fragment.inContext(function () {
      return openBus(stepEmissions, {
        workflowName: "step-live-pump-losing-consumption-workflow",
        instanceId,
      });
    });
    const eventConsumptions = new Map();
    const scope = bus.openScope(workflowStepScopeKey(1, "do:active"), {
      stepKey: "do:active",
      runGeneration: 1,
      executionId: "active-execution",
      epoch: "active-epoch",
      eventConsumptions,
      queueEventConsumption: (event) => {
        eventConsumptions.set(event.id.toString(), event);
      },
      isEventConsumptionQueued: (event) => eventConsumptions.has(event.id.toString()),
    });
    scope.meta.eventTypeCounts.set("command", 1);
    const deliveries: unknown[] = [];
    scope.onDelivery((event) => {
      deliveries.push(event.payload);
    });

    try {
      await flushBus(harness, bus);
      expect(deliveries).toEqual([{ command: "continue" }]);
    } finally {
      await harness.fragment.inContext(async function () {
        await scope.flushAndClose(this.handlerTx);
      });
    }
  });

  test("tx.onEvent replays an unconsumed event on retry", async () => {
    const releaseAttempt = createAsyncQueue<() => void>();
    const received = createAsyncQueue<unknown>();
    let attempt = 0;

    const workflow = defineWorkflow<
      "step-live-pump-duplicate-event-workflow",
      undefined,
      { ok: true }
    >({ name: "step-live-pump-duplicate-event-workflow" }, async (_event, step) => {
      await step.do(
        "interactive",
        { retries: { limit: 1, delay: 0, backoff: "constant" } },
        async (tx) => {
          attempt += 1;
          tx.onEvent("command", (event) => {
            received.push(event.payload);
          });
          await new Promise<void>((resolve) => {
            releaseAttempt.push(resolve);
          });
          if (attempt === 1) {
            throw new Error("retry after event delivery");
          }
        },
      );
      return { ok: true };
    });

    const stepEmissions = createStepEmissions();
    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: workflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const instance = await readInstance(harness);

    const tick = harness.tick(buildPayload(instance, "create"));
    try {
      const releaseFirstAttempt = await releaseAttempt.next();

      await sendEventAndFlush(harness, {
        workflowName: "step-live-pump-duplicate-event-workflow",
        instanceId,
        event: { type: "command", payload: { command: "continue" } },
      });

      expect(await received.next()).toEqual({ command: "continue" });

      releaseFirstAttempt();
      await tick;

      const retryTick = harness.tick(buildPayload(instance, "retry"));
      const releaseSecondAttempt = await releaseAttempt.next();
      expect(await received.next()).toEqual({ command: "continue" });

      releaseSecondAttempt();
      await retryTick;
    } finally {
      for (const release of releaseAttempt.drain()) {
        release();
      }
    }
  });
});

const readInstance = async (harness: WorkflowsTestHarness) => {
  const [instance] = (
    await harness.db
      .createUnitOfWork("read")
      .forSchema(workflowsSchema)
      .find("workflow_instance", (b) => b.whereIndex("primary"))
      .executeRetrieve()
  )[0];
  expect(instance).toBeTruthy();
  return instance!;
};

const readStepEmissionRows = async (
  harness: WorkflowsTestHarness,
  workflowName: string,
  instanceId: string,
) => {
  const [instance] = (
    await harness.db
      .createUnitOfWork("read-instance")
      .forSchema(workflowsSchema)
      .find("workflow_instance", (b) =>
        b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
          eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
        ),
      )
      .executeRetrieve()
  )[0];

  if (!instance) {
    return [];
  }

  return (
    await harness.db
      .createUnitOfWork("read")
      .forSchema(workflowsSchema)
      .find("workflow_step_emission", (b) =>
        b
          .whereIndex("idx_workflow_step_emission_instance_actor_createdAt_sequence_id", (eb) =>
            eb("instanceRef", "=", instance.id),
          )
          .orderByIndex("idx_workflow_step_emission_instance_actor_createdAt_sequence_id", "asc"),
      )
      .executeRetrieve()
  )[0];
};

const sendEventAndFlush = async (
  harness: WorkflowsTestHarness,
  params: {
    workflowName: string;
    instanceId: string;
    event: { type: string; payload?: unknown };
  },
) => {
  await harness.fragment.inContext(async function () {
    await this.handlerTx()
      .withServiceCalls(() => [
        harness.services.sendEvent(params.workflowName, params.instanceId, params.event),
      ])
      .execute();

    const busHandle = harness.fragment.$internal.deps.stepEmissions.getOrCreate(
      workflowStepLivePumpKey(params.workflowName, params.instanceId),
      () =>
        createWorkflowStepLivePump({
          workflowName: params.workflowName,
          instanceId: params.instanceId,
        }),
    );
    await busHandle.flushAndClose(this.handlerTx);
  });
};

const flushBus = async (
  harness: WorkflowsTestHarness,
  bus: { flushNow(handlerTx: DatabaseRequestContext["handlerTx"]): Promise<void> },
) => {
  await harness.fragment.inContext(async function () {
    await bus.flushNow(this.handlerTx);
  });
};

const deferred = <T = void>() => Promise.withResolvers<T>();

const createAsyncQueue = <T>() => {
  const values: T[] = [];
  const waiters: Array<(value: T) => void> = [];

  return {
    push(value: T) {
      const waiter = waiters.shift();
      if (waiter) {
        waiter(value);
        return;
      }
      values.push(value);
    },
    next() {
      const value = values.shift();
      if (value !== undefined) {
        return Promise.resolve(value);
      }
      return new Promise<T>((resolve) => {
        waiters.push(resolve);
      });
    },
    pendingCount() {
      return values.length;
    },
    drain() {
      return values.splice(0);
    },
  };
};

const buildPayload = (
  instance: { id: { toString(): string }; instanceId: string; workflowName: string },
  reason: WorkflowEnqueuedHookPayload["reason"],
): WorkflowEnqueuedHookPayload => ({
  workflowName: instance.workflowName,
  instanceId: instance.instanceId,
  instanceRef: String(instance.id),
  reason,
  runnerVersion: 2,
});
