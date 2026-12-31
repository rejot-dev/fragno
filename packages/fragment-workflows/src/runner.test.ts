// Tests for the new runner using the workflows test harness.
import { afterEach, describe, expect, test, assert, onTestFinished, vi } from "vitest";

import { BufferedPumpRegistry } from "@fragno-dev/db/buffered-pump";
import { createDurableHooksProcessor } from "@fragno-dev/db/dispatchers/node";
import { column, idColumn, schema } from "@fragno-dev/db/schema";
import { z } from "zod";

import { defineFragment, instantiate, type AnyFragnoInstantiatedFragment } from "@fragno-dev/core";
import {
  ConcurrencyConflictError,
  DatabaseConstraintError,
  getDurableHooksService,
  withDatabase,
  type DatabaseRequestContext,
} from "@fragno-dev/db";
import { buildDatabaseFragmentsTest, drainDurableHooks } from "@fragno-dev/test";

import { buildScopedInstanceRowId } from "./instance-ref";
import { createWorkflowStepLivePump, workflowStepLivePumpKey } from "./runner/step-live-pump";
import type { WorkflowStepLivePump, WorkflowStepLivePumpRegistry } from "./runner/step-live-pump";
import { runWorkflowsTick } from "./runner/tick";
import { workflowsSchema } from "./schema";
import {
  createWorkflowEventConsumedControlPayload,
  createWorkflowStepStartedControlPayload,
} from "./step-emission-control";
import {
  createWorkflowsTestHarness,
  createWorkflowsTestRuntime,
  recordWorkflowStepRunForTest,
} from "./test";
import { defineWorkflow, NonRetryableError, type WorkflowEnqueuedHookPayload } from "./workflow";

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

describe("Workflows Runner", () => {
  const registries: WorkflowStepLivePumpRegistry[] = [];
  const createStepEmissions = () => {
    const registry = new BufferedPumpRegistry<WorkflowStepLivePump>();
    registries.push(registry);
    return registry;
  };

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
  test("workflow step tx can create another workflow instance", async () => {
    const ChildWorkflow = defineWorkflow<"child-workflow", { value: number }, { doubled: number }>(
      { name: "child-workflow" },
      async (event) => ({ doubled: event.payload.value * 2 }),
    );
    const ParentWorkflow = defineWorkflow<"parent-workflow", undefined, { childId: string }>(
      { name: "parent-workflow" },
      async (_event, step) => {
        await step.do("create-child", async (tx) => {
          tx.workflowServiceCalls(() => [
            {
              type: "createInstance",
              workflowName: "child-workflow",
              instanceId: "child-from-step",
              params: { value: 21 },
            },
          ]);
        });

        return { childId: "child-from-step" };
      },
    );
    const harness = await createWorkflowsTestHarness({
      workflows: { PARENT: ParentWorkflow, CHILD: ChildWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    const parentId = await harness.createInstance("PARENT", { id: "parent-1" });
    await harness.runUntilIdle({
      workflowName: "parent-workflow",
      instanceId: parentId,
      reason: "create",
    });

    await expect(harness.getStatus("PARENT", parentId)).resolves.toMatchObject({
      status: "complete",
      output: { childId: "child-from-step" },
    });
    await expect(harness.getStatus("CHILD", "child-from-step")).resolves.toMatchObject({
      status: "active",
    });

    await harness.runUntilIdle({
      workflowName: "child-workflow",
      instanceId: "child-from-step",
      reason: "create",
    });

    await expect(harness.getStatus("CHILD", "child-from-step")).resolves.toMatchObject({
      status: "complete",
      output: { doubled: 42 },
    });
  });

  test("step emission bus can flush while a step callback is still running", async () => {
    const stepEntered = deferred();
    const releaseStep = deferred();

    const EmissionBusWorkflow = defineWorkflow<
      "step-emission-bus-workflow",
      undefined,
      { ok: true }
    >({ name: "step-emission-bus-workflow" }, async (_event, step) => {
      await step.do("interactive", async (tx) => {
        tx.emit({ type: "started" });
        stepEntered.resolve();
        await releaseStep.promise;
      });
      return { ok: true };
    });

    const stepEmissions = createStepEmissions();
    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: EmissionBusWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const emissionBus = harness.fragment.inContext(function () {
      return openBus<{ type: string }>(stepEmissions, {
        workflowName: "step-emission-bus-workflow",
        instanceId,
      });
    });

    const tick = harness.tick(buildPayload(instance!, "create"));
    try {
      await stepEntered.promise;
      await flushBus(harness, emissionBus);

      const rowsWhileRunning = await readStepEmissionRows(
        harness,
        "step-emission-bus-workflow",
        instanceId,
      );
      expect(rowsWhileRunning.map((row) => row.actor).sort()).toEqual(["system", "user"]);
    } finally {
      releaseStep.resolve();
      await tick;
      await drainDurableHooks(harness.fragment);
    }

    expect(
      await readStepEmissionRows(harness, "step-emission-bus-workflow", instanceId),
    ).toHaveLength(0);
  });

  test("WorkflowStepTx previousEmissions returns rows loaded before the current attempt", async () => {
    const observedPayloads: unknown[][] = [];

    const PreviousEmissionsWorkflow = defineWorkflow<
      "previous-emissions-workflow",
      undefined,
      { ok: true }
    >({ name: "previous-emissions-workflow" }, async (_event, step) => {
      await step.do("recoverable", async (tx) => {
        tx.emit({ type: "current-attempt" });
        observedPayloads.push((await tx.previousEmissions()).map((emission) => emission.payload));
      });
      return { ok: true };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { PREVIOUS_EMISSIONS: PreviousEmissionsWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    await harness.createInstance("PREVIOUS_EMISSIONS");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const seedUow = harness.db
      .createUnitOfWork("seed-previous-emission")
      .forSchema(workflowsSchema);
    seedUow.create("workflow_step_emission", {
      instanceRef: instance!.id,
      stepKey: "do:recoverable",
      executionId: "fixture-execution",
      epoch: "previous-epoch",
      sequence: 0,
      actor: "user",
      payload: { type: "checkpoint" },
    });
    const { success } = await seedUow.executeMutations();
    assert(success);

    await harness.tick(buildPayload(instance!, "create"));

    expect(observedPayloads).toEqual([[{ type: "checkpoint" }]]);
  });

  test("WorkflowStepTx previousEmissions returns one selected epoch in persisted order", async () => {
    const observedEmissions: Array<
      Array<{
        actor: string;
        executionId: string;
        epoch: string;
        sequence: number;
        payload: unknown;
      }>
    > = [];

    const CanonicalPreviousEmissionsWorkflow = defineWorkflow<
      "canonical-previous-emissions-workflow",
      undefined,
      { ok: true }
    >({ name: "canonical-previous-emissions-workflow" }, async (_event, step) => {
      await step.do("recoverable", async (tx) => {
        observedEmissions.push(
          (await tx.previousEmissions()).map((emission) => ({
            actor: emission.actor,
            executionId: emission.executionId,
            epoch: emission.epoch,
            sequence: emission.sequence,
            payload: emission.payload,
          })),
        );
      });
      return { ok: true };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { CANONICAL_PREVIOUS_EMISSIONS: CanonicalPreviousEmissionsWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    await harness.createInstance("CANONICAL_PREVIOUS_EMISSIONS");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read-canonical-previous-emissions-instance")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const seedUow = harness.db
      .createUnitOfWork("seed-canonical-previous-emissions")
      .forSchema(workflowsSchema);
    const createEmission = (options: {
      executionId: string;
      epoch: string;
      sequence: number;
      actor: "system" | "user";
      payload: unknown;
      createdAt: Date;
    }) =>
      seedUow.create("workflow_step_emission", {
        instanceRef: instance!.id,
        stepKey: "do:recoverable",
        ...options,
      });

    createEmission({
      executionId: "older-execution",
      epoch: "older-epoch",
      sequence: 0,
      actor: "system",
      payload: createWorkflowStepStartedControlPayload(),
      createdAt: new Date("2026-08-17T10:00:00.000Z"),
    });
    createEmission({
      executionId: "older-execution",
      epoch: "older-epoch",
      sequence: 1,
      actor: "user",
      payload: { kind: "older-entry" },
      createdAt: new Date("2026-08-17T10:00:00.001Z"),
    });
    createEmission({
      executionId: "selected-execution",
      epoch: "selected-epoch",
      sequence: 0,
      actor: "system",
      payload: createWorkflowStepStartedControlPayload(),
      createdAt: new Date("2026-08-17T10:00:01.000Z"),
    });
    for (const sequence of [3, 1, 2]) {
      createEmission({
        executionId: "selected-execution",
        epoch: "selected-epoch",
        sequence,
        actor: "user",
        payload: { kind: "selected-entry", sequence },
        createdAt: new Date("2026-08-17T10:00:01.001Z"),
      });
    }
    const { success } = await seedUow.executeMutations();
    assert(success);

    await harness.tick(buildPayload(instance!, "create"));

    expect(observedEmissions).toEqual([
      [
        {
          actor: "system",
          executionId: "selected-execution",
          epoch: "selected-epoch",
          sequence: 0,
          payload: { control: "step-started" },
        },
        ...[1, 2, 3].map((sequence) => ({
          actor: "user",
          executionId: "selected-execution",
          epoch: "selected-epoch",
          sequence,
          payload: { kind: "selected-entry", sequence },
        })),
      ],
    ]);
  });

  test("redelivers a live-consumed event after its execution is interrupted", async () => {
    const observedEvents: unknown[] = [];

    const PreviousConsumedEventsWorkflow = defineWorkflow<
      "previous-consumed-events-workflow",
      undefined,
      { command: string }
    >({ name: "previous-consumed-events-workflow" }, async (_event, step) => {
      await step.do("recoverable", async (tx) => {
        observedEvents.push(await tx.previousConsumedEvents<{ command: string }>());
      });
      const fallback = await step.waitForEvent<{ command: string }>("fallback", {
        type: "command",
      });
      return { command: fallback.payload.command };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { PREVIOUS_CONSUMED_EVENTS: PreviousConsumedEventsWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    await harness.createInstance("PREVIOUS_CONSUMED_EVENTS");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const seedUow = harness.db
      .createUnitOfWork("seed-previous-consumed-event")
      .forSchema(workflowsSchema);
    const eventId = seedUow.create("workflow_event", {
      instanceRef: instance!.id,
      actor: "user",
      type: "command",
      payload: { command: "continue" },
      deliveredAt: null,
      consumedByStepKey: null,
    });
    seedUow.create("workflow_step_emission", {
      instanceRef: instance!.id,
      stepKey: "do:recoverable",
      executionId: "fixture-execution",
      epoch: "previous-epoch",
      sequence: 0,
      actor: "system",
      payload: createWorkflowEventConsumedControlPayload(eventId.toString()),
    });
    const { success } = await seedUow.executeMutations();
    assert(success);

    await harness.tick(buildPayload(instance!, "create"));

    expect(observedEvents).toEqual([
      [
        {
          id: eventId.toString(),
          type: "command",
          payload: { command: "continue" },
          timestamp: expect.any(Date),
        },
      ],
    ]);
    await expect(
      harness.getStatus("PREVIOUS_CONSUMED_EVENTS", instance!.instanceId),
    ).resolves.toMatchObject({ status: "complete", output: { command: "continue" } });
    const [events] = await harness.db
      .createUnitOfWork("read-recovered-consumed-event")
      .forSchema(workflowsSchema)
      .find("workflow_event", (b) => b.whereIndex("primary"))
      .executeRetrieve();
    expect(events).toMatchObject([
      { id: eventId, consumedByStepKey: "waitForEvent:fallback", deliveredAt: expect.any(Date) },
    ]);
  });

  test("step recovery APIs exclude emissions and consumed events from a proven losing execution", async () => {
    const observedEmissions: unknown[][] = [];
    const observedConsumedEvents: unknown[][] = [];

    const CanonicalRecoveryWorkflow = defineWorkflow<
      "canonical-recovery-workflow",
      undefined,
      { command: string }
    >({ name: "canonical-recovery-workflow" }, async (_event, step) => {
      await step.do("recoverable", async (tx) => {
        observedEmissions.push((await tx.previousEmissions()).map((emission) => emission.payload));
        observedConsumedEvents.push(await tx.previousConsumedEvents());
      });
      const fallback = await step.waitForEvent<{ command: string }>("fallback", {
        type: "command",
      });
      return { command: fallback.payload.command };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { CANONICAL_RECOVERY: CanonicalRecoveryWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    await harness.createInstance("CANONICAL_RECOVERY");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const seedUow = harness.db.createUnitOfWork("seed-losing-recovery").forSchema(workflowsSchema);
    seedUow.create("workflow_step", {
      instanceRef: instance!.id,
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
    const consumedEventId = seedUow.create("workflow_event", {
      instanceRef: instance!.id,
      actor: "user",
      type: "command",
      payload: { command: "discard" },
      deliveredAt: null,
      consumedByStepKey: null,
    });
    seedUow.create("workflow_step_emission", {
      instanceRef: instance!.id,
      stepKey: "do:contested",
      executionId: "losing-execution",
      epoch: "losing-contested-epoch",
      sequence: 0,
      actor: "user",
      payload: { type: "losing-contested" },
    });
    seedUow.create("workflow_step_emission", {
      instanceRef: instance!.id,
      stepKey: "do:recoverable",
      executionId: "losing-execution",
      epoch: "losing-recoverable-epoch",
      sequence: 1,
      actor: "user",
      payload: { type: "losing-downstream" },
    });
    seedUow.create("workflow_step_emission", {
      instanceRef: instance!.id,
      stepKey: "do:recoverable",
      executionId: "losing-execution",
      epoch: "losing-recoverable-epoch",
      sequence: 2,
      actor: "system",
      payload: createWorkflowEventConsumedControlPayload(consumedEventId.toString()),
    });
    const { success } = await seedUow.executeMutations();
    assert(success);

    await harness.tick(buildPayload(instance!, "create"));

    expect(observedEmissions).toEqual([[]]);
    expect(observedConsumedEvents).toEqual([[]]);

    const [steps, emissions] = await Promise.all([
      harness.db
        .createUnitOfWork("read-canonical-recovery-step")
        .forSchema(workflowsSchema)
        .find("workflow_step", (b) =>
          b.whereIndex("idx_workflow_step_instanceRef_stepKey", (eb) =>
            eb.and(eb("instanceRef", "=", instance!.id), eb("stepKey", "=", "do:recoverable")),
          ),
        )
        .executeRetrieve()
        .then(([rows]) => rows),
      readStepEmissionRows(harness, "canonical-recovery-workflow", instance!.instanceId),
    ]);
    const recoveredStep = steps[0];
    expect(recoveredStep).toBeTruthy();
    const committedExecutionEmissions = emissions.filter(
      (emission) => emission.executionId === recoveredStep!.committedByExecutionId,
    );
    expect(new Set(committedExecutionEmissions.map((emission) => emission.executionId))).toEqual(
      new Set([recoveredStep!.committedByExecutionId]),
    );
    assert(emissions.some((emission) => emission.executionId === "losing-execution"));
    await expect(
      harness.getStatus("CANONICAL_RECOVERY", instance!.instanceId),
    ).resolves.toMatchObject({
      status: "complete",
      output: { command: "discard" },
    });
    const [events] = await harness.db
      .createUnitOfWork("read-losing-consumption-event")
      .forSchema(workflowsSchema)
      .find("workflow_event", (b) => b.whereIndex("primary"))
      .executeRetrieve();
    expect(events).toMatchObject([
      { id: consumedEventId, consumedByStepKey: "waitForEvent:fallback" },
    ]);
  });

  test("central step emission bus observes outbound events from the active in-process step", async () => {
    const stepEntered = deferred();
    const releaseStep = deferred();
    const observed = createAsyncQueue<unknown>();
    const stepEmissions = createStepEmissions();

    const EmissionBusWorkflow = defineWorkflow<
      "central-message-bus-outbound-workflow",
      undefined,
      { ok: true }
    >({ name: "central-message-bus-outbound-workflow" }, async (_event, step) => {
      await step.do("interactive", async (tx) => {
        tx.emit({ type: "started" });
        stepEntered.resolve();
        await releaseStep.promise;
      });
      return { ok: true };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: EmissionBusWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const emissionBus = harness.fragment.inContext(function () {
      return openBus<{ type: string }>(stepEmissions, {
        workflowName: "central-message-bus-outbound-workflow",
        instanceId,
      });
    });
    const unsubscribe = emissionBus.observe((message) => {
      if (message.actor === "user") {
        observed.push(message.payload);
      }
    });

    const tick = harness.tick(buildPayload(instance!, "create"));
    try {
      await stepEntered.promise;
      await flushBus(harness, emissionBus);

      expect(
        (
          await readStepEmissionRows(harness, "central-message-bus-outbound-workflow", instanceId)
        ).map((row) => row.actor),
      ).toContain("user");
      expect(await observed.next()).toEqual({ type: "started" });
      assert(observed.pendingCount() === 0);
    } finally {
      unsubscribe();
      releaseStep.resolve();
      await tick;
    }
  });

  test("central step emission bus drains emissions queued behind an in-flight flush before step close", async () => {
    const observed = createAsyncQueue<unknown>();
    const stepEmissions = createStepEmissions();

    const EmissionBusWorkflow = defineWorkflow<
      "central-message-bus-drain-before-close-workflow",
      undefined,
      { ok: true }
    >({ name: "central-message-bus-drain-before-close-workflow" }, async (_event, step) => {
      await step.do("interactive", async (tx) => {
        tx.emit({ type: "message_start", text: "poem" });
        tx.emit({ type: "message_update", text: "In fields" });
        tx.emit({ type: "message_update", text: "In fields where silent shadows creep" });
        tx.emit({ type: "message_end", text: "In fields where silent shadows creep" });
      });
      return { ok: true };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: EmissionBusWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const emissionBus = harness.fragment.inContext(function () {
      return openBus<{ type: string; text?: string }>(stepEmissions, {
        workflowName: "central-message-bus-drain-before-close-workflow",
        instanceId,
      });
    });
    const unsubscribe = emissionBus.observe((message) => {
      if (message.actor === "user") {
        observed.push(message.payload);
      }
    });

    try {
      await harness.tick(buildPayload(instance!, "create"));
      await flushBus(harness, emissionBus);

      expect(await observed.next()).toEqual({ type: "message_start", text: "poem" });
      expect(await observed.next()).toEqual({ type: "message_update", text: "In fields" });
      expect(await observed.next()).toEqual({
        type: "message_update",
        text: "In fields where silent shadows creep",
      });
      expect(await observed.next()).toEqual({
        type: "message_end",
        text: "In fields where silent shadows creep",
      });
      assert(observed.pendingCount() === 0);
    } finally {
      unsubscribe();
    }
  });

  test("a live-consumed event is unavailable to the next waitForEvent", async () => {
    const stepEntered = deferred();
    const releaseStep = deferred();
    const received = createAsyncQueue<unknown>();

    const EmissionBusWorkflow = defineWorkflow<
      "step-message-inbound-workflow",
      undefined,
      { ok: true }
    >({ name: "step-message-inbound-workflow" }, async (_event, step) => {
      await step.do("interactive", async (tx) => {
        tx.onEvent("command", (event) => {
          received.push(event.payload);
          event.consume();
        });
        stepEntered.resolve();
        await releaseStep.promise;
      });
      await step.waitForEvent("fallback", { type: "command" });
      return { ok: true };
    });

    const stepEmissions = createStepEmissions();
    const harness = await createWorkflowsTestHarness({
      workflows: { EMISSION_BUS: EmissionBusWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("EMISSION_BUS");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();
    const seedUow = harness.db
      .createUnitOfWork("seed-prequeued-live-event")
      .forSchema(workflowsSchema);
    seedUow.create("workflow_event", {
      instanceRef: instance!.id,
      actor: "user",
      type: "command",
      payload: { command: "continue" },
      deliveredAt: null,
      consumedByStepKey: null,
    });
    const { success } = await seedUow.executeMutations();
    assert(success);

    const tick = harness.tick(buildPayload(instance!, "create"));
    try {
      await stepEntered.promise;
      const emissionBus = stepEmissions.get(
        workflowStepLivePumpKey("step-message-inbound-workflow", instanceId),
      );
      expect(emissionBus).toBeTruthy();
      await flushBus(harness, emissionBus!);

      expect(await received.next()).toEqual({ command: "continue" });
      assert(received.pendingCount() === 0);
    } finally {
      releaseStep.resolve();
      await tick;
    }

    await expect(harness.getStatus("EMISSION_BUS", instanceId)).resolves.toMatchObject({
      status: "waiting",
    });
    const [events] = await harness.db
      .createUnitOfWork("read-live-consumed-event")
      .forSchema(workflowsSchema)
      .find("workflow_event", (b) => b.whereIndex("primary"))
      .executeRetrieve();
    expect(events).toMatchObject([
      { consumedByStepKey: "do:interactive", deliveredAt: expect.any(Date) },
    ]);
  });

  test("a tx.onEvent handler cannot call another step", async () => {
    const stepEntered = deferred();
    const handled = deferred();
    let childRuns = 0;
    let handlerError: unknown;

    const NestedHandlerWorkflow = defineWorkflow(
      { name: "step-message-nested-handler-workflow" },
      async (_event, step) => {
        await step.do("interactive", async (tx) => {
          tx.onEvent("command", async (event) => {
            try {
              await step.do("child", () => {
                childRuns += 1;
              });
            } catch (error) {
              handlerError = error;
            }
            event.consume();
            handled.resolve();
          });
          stepEntered.resolve();
          await handled.promise;
        });
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { NESTED_HANDLER: NestedHandlerWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions: createStepEmissions() },
    });

    const instanceId = await harness.createInstance("NESTED_HANDLER");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read-nested-handler-instance")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    assert(instance);

    const tick = harness.tick(buildPayload(instance, "create"));
    await stepEntered.promise;
    await sendEventAndFlush(harness, {
      workflowName: "step-message-nested-handler-workflow",
      instanceId,
      event: { type: "command", payload: {} },
    });
    await tick;

    expect(childRuns).toBe(0);
    expect(handlerError).toMatchObject({
      name: "NonRetryableError",
      message: expect.stringContaining('WORKFLOW_STEP_NESTED_IN_DO: step "child"'),
    });
  });

  test("step completion waits for a racing live-event consumption", async () => {
    const stepEntered = deferred();
    const handlerEntered = deferred();
    const releaseHandler = deferred();
    const releaseStep = deferred();

    const RacingConsumptionWorkflow = defineWorkflow<
      "step-message-racing-consumption-workflow",
      undefined,
      { ok: true }
    >({ name: "step-message-racing-consumption-workflow" }, async (_event, step) => {
      await step.do("interactive", async (tx) => {
        tx.onEvent("command", async (event) => {
          handlerEntered.resolve();
          await releaseHandler.promise;
          event.consume();
        });
        stepEntered.resolve();
        await releaseStep.promise;
      });
      await step.waitForEvent("fallback", { type: "command" });
      return { ok: true };
    });

    const stepEmissions = createStepEmissions();
    const harness = await createWorkflowsTestHarness({
      workflows: { RACING_CONSUMPTION: RacingConsumptionWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("RACING_CONSUMPTION");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read-racing-consumption-instance")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const tick = harness.tick(buildPayload(instance!, "create"));
    let tickSettled = false;
    void tick.then(
      () => {
        tickSettled = true;
      },
      () => {
        tickSettled = true;
      },
    );

    try {
      await stepEntered.promise;
      const delivery = sendEventAndFlush(harness, {
        workflowName: "step-message-racing-consumption-workflow",
        instanceId,
        event: { type: "command", payload: { command: "continue" } },
      });
      await handlerEntered.promise;

      releaseStep.resolve();
      await Promise.resolve();
      assert(!tickSettled);

      releaseHandler.resolve();
      await delivery;
      await tick;
    } finally {
      releaseHandler.resolve();
      releaseStep.resolve();
      await tick.catch(() => {});
    }

    await expect(harness.getStatus("RACING_CONSUMPTION", instanceId)).resolves.toMatchObject({
      status: "waiting",
    });
    const [events] = await harness.db
      .createUnitOfWork("read-racing-consumed-event")
      .forSchema(workflowsSchema)
      .find("workflow_event", (b) => b.whereIndex("primary"))
      .executeRetrieve();
    expect(events).toMatchObject([
      { consumedByStepKey: "do:interactive", deliveredAt: expect.any(Date) },
    ]);
  });

  const readStepEmissionRows = async (
    harness: { db: WorkflowsTestHarnessDatabase },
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
          b.whereIndex("idx_workflow_step_emission_instance_actor_createdAt_sequence_id", (eb) =>
            eb("instanceRef", "=", instance.id),
          ),
        )
        .executeRetrieve()
    )[0];
  };

  type WorkflowsTestHarnessDatabase = Awaited<ReturnType<typeof createWorkflowsTestHarness>>["db"];
  type WorkflowsTestHarness = Awaited<ReturnType<typeof createWorkflowsTestHarness>>;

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
  });

  test("marks workflow errored when completed output violates outputSchema", async () => {
    const InvalidOutputWorkflow = defineWorkflow(
      { name: "invalid-output-workflow", outputSchema: z.object({ ok: z.boolean() }) },
      async () => ({ ok: "not-a-boolean" }) as unknown as { ok: boolean },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { INVALID_OUTPUT: InvalidOutputWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
    });

    const instanceId = await harness.createInstance("INVALID_OUTPUT");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    await harness.tick(buildPayload(instance!, "create"));

    const finalStatus = await harness.getStatus("INVALID_OUTPUT", instanceId);
    expect(finalStatus).toMatchObject({
      status: "errored",
      error: {
        name: "WorkflowOutputValidationError",
        message: "WORKFLOW_OUTPUT_INVALID",
      },
    });
    expect(finalStatus.output).toBeUndefined();
  });

  test("waitForEvent should reject events created after wakeAt", async () => {
    const TimeoutWorkflow = defineWorkflow(
      { name: "event-timeout-late-event-workflow" },
      async (_event, step) => {
        await step.waitForEvent("ready", { type: "ready", timeout: "5 minutes" });
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { TIMEOUT: TimeoutWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
    });

    const instanceId = await harness.createInstance("TIMEOUT");
    await drainDurableHooks(harness.fragment);

    const [stepRecord] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_step", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(stepRecord?.wakeAt).toBeInstanceOf(Date);

    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const wakeAt = stepRecord!.wakeAt!;
    harness.clock.set(new Date(wakeAt.getTime() + 1));

    await harness.sendEvent("TIMEOUT", instanceId, { type: "ready", payload: { ok: true } });

    await harness.tick(buildPayload(instance!, "wake"));

    const finalStatus = await harness.getStatus("TIMEOUT", instanceId);
    assert(finalStatus.status === "errored");
    assert(finalStatus.error?.message === "WAIT_FOR_EVENT_TIMEOUT");
  });

  test("marks workflow errored when WorkflowStepTx mutation fails", async () => {
    const mutationErrorSchema = schema("mutation_error_test", (s) =>
      s.addTable("mutation_record", (t) =>
        t
          .addColumn("id", idColumn())
          .addColumn("note", column("string"))
          .addColumn(
            "createdAt",
            column("timestamp").defaultTo((b) => b.now()),
          )
          .createIndex("idx_note_unique", ["note"], { unique: true }),
      ),
    );

    const mutationErrorFragmentDefinition = defineFragment("mutation-error-fragment")
      .extend(withDatabase(mutationErrorSchema))
      .build();

    const MutationErrorWorkflow = defineWorkflow(
      { name: "mutation-error-workflow" },
      async (event, step) => {
        const note = `dup-${event.instanceId}`;
        await step.do("mutate", (tx) => {
          tx.mutate((ctx) => {
            const uow = ctx.forSchema(mutationErrorSchema);
            uow.create("mutation_record", { note });
            uow.create("mutation_record", { note });
          });
          return "done";
        });
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { MUTATION_ERROR: MutationErrorWorkflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      configureBuilder: (builder) =>
        builder.withFragment("mutationError", instantiate(mutationErrorFragmentDefinition)),
    });

    const instanceId = await harness.createInstance("MUTATION_ERROR");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    await harness.tick(buildPayload(instance!, "create"));

    const status = await harness.getStatus("MUTATION_ERROR", instanceId);
    assert(status.status === "errored");
    expect(status.error?.message).toBeTruthy();

    const mutationRows = (
      await harness.fragments["mutationError"].db
        .createUnitOfWork("read")
        .forSchema(mutationErrorSchema)
        .find("mutation_record", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(mutationRows).toHaveLength(0);
  });

  test("does not commit onTerminalError mutations for retryable failures", async () => {
    const terminalErrorSchema = schema("terminal_error_test", (s) =>
      s.addTable("mutation_record", (t) =>
        t
          .addColumn("id", idColumn())
          .addColumn("note", column("string"))
          .addColumn(
            "createdAt",
            column("timestamp").defaultTo((b) => b.now()),
          )
          .createIndex("idx_note", ["note"]),
      ),
    );

    const terminalErrorFragmentDefinition = defineFragment("terminal-error-fragment")
      .extend(withDatabase(terminalErrorSchema))
      .build();

    const TerminalErrorWorkflow = defineWorkflow(
      { name: "terminal-error-workflow" },
      async (event, step) => {
        await step.do(
          "unstable",
          { retries: { limit: 1, delay: 0, backoff: "constant" } },
          (tx) => {
            tx.onTerminalError.mutate((ctx) => {
              ctx.forSchema(terminalErrorSchema).create("mutation_record", {
                note: `terminal-${event.instanceId}`,
              });
            });
            throw new Error("RETRY_ME");
          },
        );
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { TERMINAL_ERROR: TerminalErrorWorkflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      configureBuilder: (builder) =>
        builder.withFragment("terminalError", instantiate(terminalErrorFragmentDefinition)),
    });

    const instanceId = await harness.createInstance("TERMINAL_ERROR");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    await harness.tick(buildPayload(instance!, "create"));

    const waitingStatus = await harness.getStatus("TERMINAL_ERROR", instanceId);
    assert(waitingStatus.status === "waiting");

    const rows = await (async () => {
      return (
        await harness.fragments["terminalError"].db
          .createUnitOfWork("read")
          .forSchema(terminalErrorSchema)
          .find("mutation_record", (b) => b.whereIndex("primary"))
          .executeRetrieve()
      )[0];
    })();
    expect(rows).toHaveLength(0);
  });

  test("commits onTerminalError mutations for terminal failures", async () => {
    const terminalErrorSchema = schema("terminal_error_commit_test", (s) =>
      s.addTable("mutation_record", (t) =>
        t
          .addColumn("id", idColumn())
          .addColumn("note", column("string"))
          .addColumn(
            "createdAt",
            column("timestamp").defaultTo((b) => b.now()),
          )
          .createIndex("idx_note", ["note"]),
      ),
    );

    const terminalErrorFragmentDefinition = defineFragment("terminal-error-commit-fragment")
      .extend(withDatabase(terminalErrorSchema))
      .build();

    const TerminalErrorWorkflow = defineWorkflow(
      { name: "terminal-error-commit-workflow" },
      async (event, step) => {
        await step.do(
          "unstable",
          { retries: { limit: 1, delay: 0, backoff: "constant" } },
          (tx) => {
            tx.onTerminalError.mutate((ctx) => {
              ctx.forSchema(terminalErrorSchema).create("mutation_record", {
                note: `terminal-${event.instanceId}`,
              });
            });
            throw new NonRetryableError("NO_RETRY");
          },
        );
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { TERMINAL_ERROR_COMMIT: TerminalErrorWorkflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      configureBuilder: (builder) =>
        builder.withFragment("terminalErrorCommit", instantiate(terminalErrorFragmentDefinition)),
    });

    const instanceId = await harness.createInstance("TERMINAL_ERROR_COMMIT");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    await harness.tick(buildPayload(instance!, "create"));

    const finalStatus = await harness.getStatus("TERMINAL_ERROR_COMMIT", instanceId);
    assert(finalStatus.status === "errored");
    assert(finalStatus.error?.message === "NO_RETRY");

    const rows = await (async () => {
      return (
        await harness.fragments["terminalErrorCommit"].db
          .createUnitOfWork("read")
          .forSchema(terminalErrorSchema)
          .find("mutation_record", (b) => b.whereIndex("primary"))
          .executeRetrieve()
      )[0];
    })();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ note: `terminal-${instanceId}` });
  });

  test("does not retry NonRetryableError", async () => {
    let attempts = 0;
    const NonRetryWorkflow = defineWorkflow(
      { name: "non-retry-workflow" },
      async (_event, step) => {
        await step.do("boom", { retries: { limit: 2, delay: 0, backoff: "constant" } }, () => {
          attempts += 1;
          throw new NonRetryableError("NO_RETRY");
        });
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { NO_RETRY: NonRetryWorkflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
    });

    const instanceId = await harness.createInstance("NO_RETRY");
    await drainDurableHooks(harness.fragment);

    const status = await harness.getStatus("NO_RETRY", instanceId);
    assert(status.status === "errored");
    assert(status.error?.message === "NO_RETRY");
    expect(attempts).toBe(1);

    const [stepRecord] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_step", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(stepRecord).toMatchObject({
      stepKey: "do:boom",
      status: "errored",
      attempts: 1,
    });
  });

  test("does not execute a retry tick when persisted attempts already reached maxAttempts", async () => {
    let attempts = 0;
    const RetryCapWorkflow = defineWorkflow(
      { name: "retry-cap-workflow" },
      async (_event, step) => {
        await step.do("flaky", { retries: { limit: 2, delay: 0, backoff: "constant" } }, () => {
          attempts += 1;
          throw new Error("SHOULD_NOT_RUN");
        });
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { RETRY_CAP: RetryCapWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    const instanceId = await harness.createInstance("RETRY_CAP", { id: "retry-cap-1" });
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    {
      const uow = harness.db.createUnitOfWork("seed-retry-cap").forSchema(workflowsSchema);
      uow.update("workflow_instance", instance!.id, (b) =>
        b.set({ status: "waiting", updatedAt: new Date() }),
      );
      uow.create("workflow_step", {
        instanceRef: instance!.id,
        stepKey: "do:flaky",
        committedByExecutionId: "fixture-execution",
        name: "flaky",
        type: "do",
        status: "waiting",
        attempts: 3,
        maxAttempts: 3,
        timeoutMs: null,
        nextRetryAt: new Date(Date.now() - 1_000),
        wakeAt: null,
        waitEventType: null,
        result: null,
        errorName: "Error",
        errorMessage: "RETRY_EXHAUSTED",
      });
      const { success } = await uow.executeMutations();
      assert(success);
    }

    const processed = await harness.tick({
      workflowName: "retry-cap-workflow",
      instanceId,
      instanceRef: String(instance!.id),
      reason: "retry",
    });
    expect(processed).toBe(1);
    expect(attempts).toBe(0);

    const status = await harness.getStatus("RETRY_CAP", instanceId);
    assert(status.status === "errored");
    assert(status.error?.message === "RETRY_EXHAUSTED");

    const [stepRecord] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_step", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(stepRecord).toMatchObject({
      stepKey: "do:flaky",
      status: "errored",
      attempts: 3,
      maxAttempts: 3,
      errorMessage: "RETRY_EXHAUSTED",
    });
  });

  test("retry route reopens an errored step and resumes from completed steps", async () => {
    let stableRuns = 0;
    let flakyRuns = 0;
    const ManualRetryWorkflow = defineWorkflow(
      { name: "manual-retry-workflow" },
      async (_event, step) => {
        const stable = await step.do("stable", () => {
          stableRuns += 1;
          return "stable";
        });
        const flaky = await step.do("flaky", () => {
          flakyRuns += 1;
          if (flakyRuns === 1) {
            throw new Error("MANUAL_RETRY");
          }
          return "ok";
        });
        return { stable, flaky };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { MANUAL_RETRY: ManualRetryWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    const instanceId = await harness.createInstance("MANUAL_RETRY", { id: "manual-retry-1" });
    await harness.runUntilIdle({
      workflowName: "manual-retry-workflow",
      instanceId,
      reason: "create",
    });

    await expect(harness.getStatus("MANUAL_RETRY", instanceId)).resolves.toMatchObject({
      status: "errored",
      error: { message: "MANUAL_RETRY" },
    });
    expect(stableRuns).toBe(1);
    expect(flakyRuns).toBe(1);

    const retryResponse = await harness.fragment.callRoute(
      "POST",
      "/:workflowName/instances/:instanceId/retry-failed-step",
      {
        pathParams: { workflowName: "manual-retry-workflow", instanceId },
        body: {},
      },
    );
    if (retryResponse.type !== "json") {
      throw new Error(`Expected retry route to return json, got ${retryResponse.type}`);
    }
    expect(retryResponse.data).toMatchObject({
      accepted: true,
      instance: { id: instanceId, details: { status: "waiting" } },
      retry: { stepKey: "do:flaky", attempts: 1, maxAttempts: 2 },
    });

    await harness.runUntilIdle({
      workflowName: "manual-retry-workflow",
      instanceId,
      reason: "retry",
    });

    await expect(harness.getStatus("MANUAL_RETRY", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: { stable: "stable", flaky: "ok" },
    });
    expect(stableRuns).toBe(1);
    expect(flakyRuns).toBe(2);

    const steps = (await harness.getHistory("MANUAL_RETRY", instanceId)).steps;
    expect(steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stepKey: "do:stable", status: "completed", attempts: 1 }),
        expect.objectContaining({
          stepKey: "do:flaky",
          status: "completed",
          attempts: 2,
          maxAttempts: 2,
        }),
      ]),
    );
  });

  test("restart route reruns from the beginning after deleting pre-restart events", async () => {
    let prepareRuns = 0;
    const RestartWorkflow = defineWorkflow({ name: "restart-workflow" }, async (_event, step) => {
      const run = await step.do("prepare", () => {
        prepareRuns += 1;
        return prepareRuns;
      });
      const approval = await step.waitForEvent<{ approved: boolean }>("approval", {
        type: "approval",
      });
      return { run, approved: approval.payload.approved };
    });

    const harness = await createWorkflowsTestHarness({
      workflows: { RESTART: RestartWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    try {
      const instanceId = await harness.createInstance("RESTART", { id: "restart-1" });
      await harness.runUntilIdle({
        workflowName: "restart-workflow",
        instanceId,
        reason: "create",
      });
      expect(prepareRuns).toBe(1);

      await harness.sendEvent("RESTART", instanceId, {
        type: "approval",
        payload: { approved: true },
      });

      const restartResponse = await harness.fragment.callRoute(
        "POST",
        "/:workflowName/instances/:instanceId/restart",
        {
          pathParams: { workflowName: "restart-workflow", instanceId },
        },
      );
      if (restartResponse.type !== "json") {
        throw new Error(`Expected restart route to return json, got ${restartResponse.type}`);
      }
      expect(restartResponse.data).toEqual({ ok: true });
      await expect(harness.getStatus("RESTART", instanceId)).resolves.toMatchObject({
        status: "active",
      });

      const restartedHistory = await harness.getHistory("RESTART", instanceId);
      expect(restartedHistory.steps).toEqual([]);
      expect(restartedHistory.events).toEqual([]);

      await harness.runUntilIdle({
        workflowName: "restart-workflow",
        instanceId,
        reason: "create",
      });
      expect(prepareRuns).toBe(2);
      await expect(harness.getStatus("RESTART", instanceId)).resolves.toMatchObject({
        status: "waiting",
      });

      await harness.sendEvent("RESTART", instanceId, {
        type: "approval",
        payload: { approved: true },
      });
      await harness.runUntilIdle({
        workflowName: "restart-workflow",
        instanceId,
        reason: "event",
      });

      await expect(harness.getStatus("RESTART", instanceId)).resolves.toMatchObject({
        status: "complete",
        output: { run: 2, approved: true },
      });
    } finally {
      await harness.test.cleanup();
    }
  });

  test("restart-or-create route applies its status precondition atomically", async () => {
    const RestartOrCreateWorkflow = defineWorkflow(
      {
        name: "restart-or-create-route-workflow",
        schema: z.object({ source: z.string() }),
      },
      async (event, step) =>
        await step.do("complete", () => ({
          source: (event.payload as { source: string }).source,
        })),
    );
    const harness = await createWorkflowsTestHarness({
      workflows: { RESTART_OR_CREATE: RestartOrCreateWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    const callRestartOrCreate = (createSource: unknown, runGeneration?: number) =>
      harness.fragment.callRoute("POST", "/:workflowName/instances/:instanceId/restart-or-create", {
        pathParams: {
          workflowName: "restart-or-create-route-workflow",
          instanceId: "restart-or-create-route-1",
        },
        body: {
          create: { params: { source: createSource } },
          restart: {
            precondition: {
              status: { in: ["complete"] },
              ...(runGeneration === undefined ? {} : { runGeneration: { equals: runGeneration } }),
            },
          },
        },
      });

    try {
      const createdResponse = await callRestartOrCreate("original");
      expect(createdResponse).toMatchObject({
        type: "json",
        data: { action: "created", details: { status: "active" } },
      });

      const unchangedResponse = await callRestartOrCreate({ ignored: "invalid create params" });
      expect(unchangedResponse).toMatchObject({
        type: "json",
        data: {
          action: "unchanged",
          observedStatus: "active",
          details: { status: "active" },
        },
      });

      await harness.runUntilIdle({
        workflowName: "restart-or-create-route-workflow",
        instanceId: "restart-or-create-route-1",
        reason: "create",
      });

      const staleGenerationResponse = await callRestartOrCreate(
        { ignored: "invalid create params" },
        2,
      );
      expect(staleGenerationResponse).toMatchObject({
        type: "json",
        data: {
          action: "unchanged",
          observedStatus: "complete",
          details: { status: "complete", runGeneration: 1 },
        },
      });

      const restartedResponse = await callRestartOrCreate({ ignored: "invalid create params" }, 1);
      expect(restartedResponse).toMatchObject({
        type: "json",
        data: {
          action: "restarted",
          previousStatus: "complete",
          details: { status: "active", runGeneration: 2 },
        },
      });

      const [instance] = (
        await harness.db
          .createUnitOfWork("read-restart-or-create-route-instance")
          .forSchema(workflowsSchema)
          .find("workflow_instance", (b) => b.whereIndex("primary"))
          .executeRetrieve()
      )[0];
      expect(instance).toMatchObject({
        params: { source: "original" },
        runGeneration: 2,
      });
    } finally {
      await harness.test.cleanup();
    }
  });

  test("restart fences an in-flight tick before starting the new run", async () => {
    let runs = 0;
    const firstRunStarted = Promise.withResolvers<void>();
    const releaseFirstRun = Promise.withResolvers<void>();
    const RestartDuringExecutionWorkflow = defineWorkflow(
      { name: "restart-during-execution-workflow" },
      async (_event, step) => {
        return await step.do("work", async () => {
          runs += 1;
          if (runs === 1) {
            firstRunStarted.resolve();
            await releaseFirstRun.promise;
          }
          return { run: runs };
        });
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { RESTART_DURING: RestartDuringExecutionWorkflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    try {
      const instanceId = await harness.createInstance("RESTART_DURING", {
        id: "restart-during-1",
      });
      const [instance] = (
        await harness.db
          .createUnitOfWork("read-restart-during-instance")
          .forSchema(workflowsSchema)
          .find("workflow_instance", (b) => b.whereIndex("primary"))
          .executeRetrieve()
      )[0];
      expect(instance).toBeTruthy();

      const staleTick = harness.tick(buildPayload(instance!, "create"));
      await firstRunStarted.promise;

      await harness.restartInstance("RESTART_DURING", instanceId);
      releaseFirstRun.resolve();

      await expect(staleTick).resolves.toBe(1);
      expect(runs).toBe(2);
      await expect(harness.getStatus("RESTART_DURING", instanceId)).resolves.toMatchObject({
        status: "complete",
        output: { run: 2 },
      });
      expect((await harness.getHistory("RESTART_DURING", instanceId)).steps).toEqual([
        expect.objectContaining({
          stepKey: "do:work",
          status: "completed",
          attempts: 1,
          result: { run: 2 },
        }),
      ]);
    } finally {
      releaseFirstRun.resolve();
      await harness.test.cleanup();
    }
  });

  test("pausing during an in-flight tick pauses on the next tick", async () => {
    // report: pausing mid-tick should not interrupt the current work but should take effect next tick.
    let runs = 0;
    const started = Promise.withResolvers<void>();
    const blocker = Promise.withResolvers<void>();
    const BlockingWorkflow = defineWorkflow(
      { name: "pause-during-execution-workflow" },
      async (_event, step) => {
        const value = await step.do("block", async () => {
          runs += 1;
          started.resolve();
          await blocker.promise;
          return runs;
        });
        await step.waitForEvent("continue", { type: "continue" });
        return { value };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { PAUSE_DURING: BlockingWorkflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    const instanceId = await harness.createInstance("PAUSE_DURING");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const tickPromise = harness.tick(buildPayload(instance!, "create"));

    await started.promise;

    const pauseResponse = await (harness.fragment as AnyFragnoInstantiatedFragment).callRoute(
      "POST",
      "/:workflowName/instances/:instanceId/pause",
      {
        pathParams: { workflowName: "pause-during-execution-workflow", instanceId },
      },
    );
    assert(pauseResponse.type === "json");
    assert((pauseResponse.data as { ok: true }).ok);

    blocker.resolve();
    const processed = await tickPromise;
    expect(processed).toBe(1);

    const status = await harness.getStatus("PAUSE_DURING", instanceId);
    assert(status.status === "waiting");
    expect(runs).toBe(1);

    const steps = await (async () => {
      return (
        await harness.db
          .createUnitOfWork("read")
          .forSchema(workflowsSchema)
          .find("workflow_step", (b) => b.whereIndex("primary"))
          .executeRetrieve()
      )[0];
    })();
    expect(steps).toHaveLength(2);

    await harness.tick(buildPayload(instance!, "event"));

    const pausedStatus = await harness.getStatus("PAUSE_DURING", instanceId);
    assert(pausedStatus.status === "paused");
    expect(runs).toBe(1);
  });

  test("does not apply step mutations when callback throws", async () => {
    // report: step tx mutations should only apply after a successful callback.
    const mutationOrderSchema = schema("mutation_order_test", (s) =>
      s.addTable("mutation_record", (t) =>
        t
          .addColumn("id", idColumn())
          .addColumn("note", column("string"))
          .createIndex("idx_note", ["note"]),
      ),
    );

    const mutationOrderFragmentDefinition = defineFragment("mutation-order-fragment")
      .extend(withDatabase(mutationOrderSchema))
      .build();

    const MutationOrderWorkflow = defineWorkflow(
      { name: "mutation-order-workflow" },
      async (_event, step) => {
        await step.do("mutate", (tx) => {
          tx.mutate((ctx) => {
            const uow = ctx.forSchema(mutationOrderSchema);
            uow.create("mutation_record", { note: "pending" });
          });
          throw new Error("CALLBACK_FAILED");
        });
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { MUTATION_ORDER: MutationOrderWorkflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      configureBuilder: (builder) =>
        builder.withFragment("mutationOrder", instantiate(mutationOrderFragmentDefinition)),
    });

    const instanceId = await harness.createInstance("MUTATION_ORDER");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    await harness.tick(buildPayload(instance!, "create"));

    const status = await harness.getStatus("MUTATION_ORDER", instanceId);
    assert(status.status === "errored");
    assert(status.error?.message === "CALLBACK_FAILED");

    const rows = (
      await harness.fragments["mutationOrder"].db
        .createUnitOfWork("read")
        .forSchema(mutationOrderSchema)
        .find("mutation_record", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(rows).toHaveLength(0);
  });

  test("can create a new workflow instance from a step using serviceCalls", async () => {
    const ChildWorkflow = defineWorkflow({ name: "service-call-child-workflow" }, async () => {
      return { createdByParent: true };
    });

    let services: WorkflowsTestHarness["services"] | undefined;
    const ParentWorkflow = defineWorkflow(
      { name: "service-call-parent-workflow" },
      async (event, step) => {
        const childId = `child-${event.instanceId}`;
        await step.do("create child", (tx) => {
          const workflowServices = services;
          if (!workflowServices) {
            throw new Error("MISSING_WORKFLOW_SERVICES");
          }
          tx.serviceCalls(() => [
            workflowServices.createInstance("service-call-child-workflow", {
              id: childId,
            }),
          ]);
          return childId;
        });
        return { childId };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { PARENT: ParentWorkflow, CHILD: ChildWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    services = harness.services;

    const parentId = await harness.createInstance("PARENT");
    const [parentInstance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) =>
          b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
            eb.and(
              eb("workflowName", "=", "service-call-parent-workflow"),
              eb("instanceId", "=", parentId),
            ),
          ),
        )
        .executeRetrieve()
    )[0];
    expect(parentInstance).toBeTruthy();

    await harness.tick(buildPayload(parentInstance!, "create"));

    const childId = `child-${parentId}`;
    expect(await harness.getStatus("PARENT", parentId)).toMatchObject({
      status: "complete",
      output: { childId },
    });
    expect(await harness.getStatus("CHILD", childId)).toMatchObject({ status: "active" });

    const [childInstance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) =>
          b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
            eb.and(
              eb("workflowName", "=", "service-call-child-workflow"),
              eb("instanceId", "=", childId),
            ),
          ),
        )
        .executeRetrieve()
    )[0];
    expect(childInstance).toBeTruthy();

    await harness.tick(buildPayload(childInstance!, "create"));

    expect(await harness.getStatus("CHILD", childId)).toMatchObject({
      status: "complete",
      output: { createdByParent: true },
    });
  });

  test("can apply nested mutate-only serviceCalls from a workflow step", async () => {
    const nestedServiceCallsSchema = schema("nested_service_calls_test", (s) =>
      s.addTable("record", (t) =>
        t.addColumn("id", idColumn()).addColumn("note", column("string")),
      ),
    );

    const nestedServiceCallsFragmentDefinition = defineFragment("nested-service-calls-fragment")
      .extend(withDatabase(nestedServiceCallsSchema))
      .providesBaseService(({ defineService }) =>
        defineService({
          createRecord: function (values: { id: string; note: string }) {
            return this.serviceTx(nestedServiceCallsSchema)
              .mutate(({ uow }) => {
                uow.create("record", values);
              })
              .build();
          },
          createRecordThroughNestedServiceCall: function (values: { id: string; note: string }) {
            const createRecord = this.serviceTx(nestedServiceCallsSchema)
              .mutate(({ uow }) => {
                uow.create("record", values);
              })
              .build();
            return this.serviceTx(nestedServiceCallsSchema)
              .withServiceCalls(() => [createRecord] as const)
              .mutate(() => {})
              .build();
          },
        }),
      )
      .build();

    type NestedServiceCallsFragment = AnyFragnoInstantiatedFragment & {
      services: {
        createRecordThroughNestedServiceCall(values: { id: string; note: string }): never;
      };
      db: { createUnitOfWork(mode: "read"): ReturnType<typeof harness.db.createUnitOfWork> };
    };
    let fragment: NestedServiceCallsFragment | undefined;

    const ParentWorkflow = defineWorkflow(
      { name: "nested-service-call-parent-workflow" },
      async (event, step) => {
        await step.do("create nested record", (tx) => {
          const currentFragment = fragment;
          if (!currentFragment) {
            throw new Error("MISSING_FRAGMENT");
          }
          tx.serviceCalls(() => [
            currentFragment.services.createRecordThroughNestedServiceCall({
              id: `record-${event.instanceId}`,
              note: "created",
            }),
          ]);
        });
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { PARENT: ParentWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      configureBuilder: (builder) =>
        builder.withFragment(
          "nestedServiceCalls",
          instantiate(nestedServiceCallsFragmentDefinition),
        ),
    });
    fragment = harness.fragments.nestedServiceCalls as unknown as NestedServiceCallsFragment;

    const parentId = await harness.createInstance("PARENT");
    const [parentInstance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(parentInstance).toBeTruthy();

    await harness.tick(buildPayload(parentInstance!, "create"));

    const status = await harness.getStatus("PARENT", parentId);
    expect(status.error?.message).toBeUndefined();
    expect(status).toMatchObject({ status: "complete" });

    const records = (
      await harness.fragments["nestedServiceCalls"].db
        .createUnitOfWork("read")
        .forSchema(nestedServiceCallsSchema)
        .find("record", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(records).toEqual([expect.objectContaining({ id: expect.anything(), note: "created" })]);
  });

  test("marks workflow errored when a step throws a falsy value", async () => {
    const FalsyThrowWorkflow = defineWorkflow(
      { name: "falsy-throw-workflow" },
      async (_event, step) => {
        await step.do("throws-false", () => {
          // oxlint-disable-next-line typescript/only-throw-error -- This regression test verifies that workflows normalize falsy thrown values.
          throw false;
        });
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { FALSY_THROW: FalsyThrowWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
    });

    const instanceId = await harness.createInstance("FALSY_THROW");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    await harness.tick(buildPayload(instance!, "create"));

    const status = await harness.getStatus("FALSY_THROW", instanceId);
    expect(status).toMatchObject({
      status: "errored",
      error: { message: "UNKNOWN_ERROR" },
    });
  });

  test("step mutations do not re-run on replay", async () => {
    // report: completed steps should not re-apply tx mutations on duplicate ticks.
    const mutationReplaySchema = schema("mutation_replay_test", (s) =>
      s.addTable("mutation_log", (t) =>
        t
          .addColumn("id", idColumn())
          .addColumn("note", column("string"))
          .createIndex("idx_note", ["note"]),
      ),
    );

    const mutationReplayFragmentDefinition = defineFragment("mutation-replay-fragment")
      .extend(withDatabase(mutationReplaySchema))
      .build();

    let runs = 0;
    const MutationReplayWorkflow = defineWorkflow(
      { name: "mutation-replay-workflow" },
      async (_event, step) => {
        await step.do("seed", (tx) => {
          runs += 1;
          tx.mutate((ctx) => {
            const uow = ctx.forSchema(mutationReplaySchema);
            uow.create("mutation_log", { note: `run-${runs}` });
          });
          return runs;
        });
        await step.waitForEvent("ready", { type: "ready" });
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { MUTATION_REPLAY: MutationReplayWorkflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      configureBuilder: (builder) =>
        builder.withFragment("mutationReplay", instantiate(mutationReplayFragmentDefinition)),
    });

    await harness.createInstance("MUTATION_REPLAY");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    await harness.tick(buildPayload(instance!, "create"));

    const initialRows = (
      await harness.fragments["mutationReplay"].db
        .createUnitOfWork("read")
        .forSchema(mutationReplaySchema)
        .find("mutation_log", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(initialRows).toHaveLength(1);
    expect(runs).toBe(1);

    await harness.tick(buildPayload(instance!, "event"));

    const replayRows = await (async () => {
      return (
        await harness.fragments["mutationReplay"].db
          .createUnitOfWork("read")
          .forSchema(mutationReplaySchema)
          .find("mutation_log", (b) => b.whereIndex("primary"))
          .executeRetrieve()
      )[0];
    })();
    expect(replayRows).toHaveLength(1);
    expect(runs).toBe(1);
  });

  test("workflow step insertion retries metadata-free unique conflicts", async () => {
    const recorded = await recordWorkflowStepRunForTest({
      workflowName: "step-insert-conflict-workflow",
      instanceId: "step-insert-conflict-1",
      run: async (step) => await step.do("result", async () => "done"),
    });
    const stepCreate = recorded.mutations.find(
      (operation) => operation.type === "create" && operation.table === "workflow_step",
    );

    assert(stepCreate?.type === "create");
    assert(stepCreate.retryOnUniqueConflict);
    assert(
      stepCreate.retryOnUniqueConflict({
        error: new DatabaseConstraintError({ kind: "unique" }),
        operation: {
          type: "create",
          schema: workflowsSchema.name,
          namespace: null,
          table: "workflow_step",
        },
      }),
    );
  });

  test("automatic ticks allocate execution and epoch ids through the configured runtime", async () => {
    const baseRuntime = createWorkflowsTestRuntime();
    let uuidCount = 0;
    const runtime = {
      ...baseRuntime,
      random: {
        ...baseRuntime.random,
        uuid: () => `runtime-uuid-${(uuidCount += 1)}`,
      },
    };
    const RuntimeIdWorkflow = defineWorkflow(
      { name: "runtime-id-workflow" },
      async (_event, step) => {
        await step.do("emit", async (tx) => {
          tx.emit({ phase: "running" });
          return "done";
        });
        return { ok: true };
      },
    );
    const harness = await createWorkflowsTestHarness({
      workflows: { RUNTIME_ID: RuntimeIdWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      runtime,
    });

    await harness.createInstance("RUNTIME_ID", { id: "runtime-id-1" });
    await drainDurableHooks(harness.fragment, { mode: "singlePass" });

    const [steps] = await harness.db
      .createUnitOfWork("read-runtime-generated-ids")
      .forSchema(workflowsSchema)
      .find("workflow_step", (b) => b.whereIndex("primary"))
      .executeRetrieve();

    expect(uuidCount).toBe(2);
    expect(steps).toEqual([
      expect.objectContaining({
        status: "completed",
        committedByExecutionId: "runtime-uuid-1",
      }),
    ]);
  });

  test("allocates a new execution id for every automatic handler transaction retry", async () => {
    let workflowRuns = 0;
    const RetryWorkflow = defineWorkflow(
      { name: "transaction-retry-execution-workflow" },
      async (_event, step) => {
        await step.do("retryable", async (tx) => {
          workflowRuns += 1;
          tx.emit({ run: workflowRuns });
          return "done";
        });
        return { ok: true };
      },
    );
    const workflows = { RETRY: RetryWorkflow };
    const stepEmissions = createStepEmissions();
    const harness = await createWorkflowsTestHarness({
      workflows,
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });

    const instanceId = await harness.createInstance("RETRY");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    let injectedConflict = false;
    let allocatedExecutions = 0;
    const processed = await harness.fragment.inContext(async function () {
      const baseHandlerTx = this.handlerTx.bind(this);
      const retryingHandlerTx = ((txOptions) =>
        baseHandlerTx({
          ...txOptions,
          onBeforeMutate: (uow) => {
            txOptions?.onBeforeMutate?.(uow);
            if (!injectedConflict) {
              injectedConflict = true;
              throw new ConcurrencyConflictError();
            }
          },
        })) as DatabaseRequestContext["handlerTx"];

      return await runWorkflowsTick({
        handlerTx: retryingHandlerTx,
        busHandlerTx: baseHandlerTx,
        workflowsByName: harness.deps.workflowsByName,
        payload: {
          ...buildPayload(instance!, "create"),
          timestamp: harness.clock.now(),
          queuedByEarlierRunner: false,
        },
        createExecutionId: () => `execution-${(allocatedExecutions += 1)}`,
        createEpoch: () => `epoch-${allocatedExecutions}`,
        random: Math.random,
        now: () => harness.clock.now(),
        runningTicks: new Set(),
        hook: null,
        stepEmissions,
      });
    });

    expect(processed).toBe(1);
    expect(workflowRuns).toBe(2);
    expect(allocatedExecutions).toBe(2);

    const steps = (
      await harness.db
        .createUnitOfWork("read-step")
        .forSchema(workflowsSchema)
        .find("workflow_step", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(steps).toHaveLength(1);
    assert(steps[0]?.committedByExecutionId === "execution-2");

    const emissions = await readStepEmissionRows(
      harness,
      "transaction-retry-execution-workflow",
      instanceId,
    );
    expect(new Set(emissions.map((emission) => emission.executionId))).toEqual(
      new Set(["execution-1", "execution-2"]),
    );
  });

  test("concurrent ticks are idempotent", async () => {
    // report: duplicate in-flight ticks should not produce duplicate step records.
    const started = Promise.withResolvers<void>();
    const blocker = Promise.withResolvers<void>();

    const ConcurrencyWorkflow = defineWorkflow(
      { name: "concurrent-tick-workflow" },
      async (_event, step) => {
        await step.do("block", async () => {
          started.resolve();
          await blocker.promise;
          return "done";
        });
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { CONCURRENCY: ConcurrencyWorkflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    const instanceId = await harness.createInstance("CONCURRENCY");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const tickOne = harness.tick(buildPayload(instance!, "create"));
    await started.promise;
    const tickTwo = harness.tick(buildPayload(instance!, "create"));

    await new Promise((resolve) => setTimeout(resolve, 0));
    blocker.resolve();

    const [firstResult, secondResult] = await Promise.all([tickOne, tickTwo]);
    const processed = [firstResult, secondResult].filter((value) => value > 0);
    expect(processed).toHaveLength(1);

    const steps = await (async () => {
      return (
        await harness.db
          .createUnitOfWork("read")
          .forSchema(workflowsSchema)
          .find("workflow_step", (b) => b.whereIndex("primary"))
          .executeRetrieve()
      )[0];
    })();
    expect(steps).toHaveLength(1);

    const status = await harness.getStatus("CONCURRENCY", instanceId);
    assert(status.status === "complete");
  });

  test("a tick that meets a concurrent tick's step commits nothing, even when the workflow catches it", async () => {
    // Remote workflow code sees the conflict only as a failed step call, as this caught one does.
    const started = Promise.withResolvers<void>();
    const blocker = Promise.withResolvers<void>();

    const CaughtConflictWorkflow = defineWorkflow(
      { name: "caught-concurrent-tick-workflow" },
      async (_event, step) => {
        try {
          await step.do("block", async () => {
            started.resolve();
            await blocker.promise;
          });
          return { outcome: "completed" };
        } catch {
          return { outcome: "caught" };
        }
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { CAUGHT_CONFLICT: CaughtConflictWorkflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    const instanceId = await harness.createInstance("CAUGHT_CONFLICT");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    assert(instance);

    const tickOne = harness.tick(buildPayload(instance, "create"));
    await started.promise;
    await expect(harness.tick(buildPayload(instance, "create"))).resolves.toBe(0);
    blocker.resolve();
    await expect(tickOne).resolves.toBe(1);

    await expect(harness.getStatus("CAUGHT_CONFLICT", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: { outcome: "completed" },
    });
  });

  test("a checkpointed workflow completes when a concurrent request changes a row its step mutates", async () => {
    const counterSchema = schema("checkpoint_conflict_test", (s) =>
      s.addTable("counter", (t) =>
        t.addColumn("id", idColumn()).addColumn("value", column("integer")),
      ),
    );
    const counterFragmentDefinition = defineFragment("checkpoint-conflict-fragment")
      .extend(withDatabase(counterSchema))
      .build();
    const readCounter = async () =>
      (
        await harness.fragments["counter"].db
          .createUnitOfWork("read-counter")
          .forSchema(counterSchema)
          .find("counter", (b) => b.whereIndex("primary"))
          .executeRetrieve()
      )[0][0];
    let concurrentRequestSent = false;

    const harness = await createWorkflowsTestHarness({
      workflows: {
        COUNTER: defineWorkflow(
          { name: "checkpoint-application-conflict-workflow", checkpoint: "step" },
          async (_event, step) => {
            await step.do("increment", async (tx) => {
              const counter = await readCounter();
              assert(counter);
              if (!concurrentRequestSent) {
                concurrentRequestSent = true;
                const request = harness.fragments["counter"].db
                  .createUnitOfWork("concurrent-request")
                  .forSchema(counterSchema);
                request.update("counter", counter.id, (b) => b.set({ value: 10 }).check());
                assert((await request.executeMutations()).success);
              }
              tx.mutate((ctx) => {
                ctx
                  .forSchema(counterSchema)
                  .update("counter", counter.id, (b) =>
                    b.set({ value: counter.value + 1 }).check(),
                  );
              });
            });
            await step.do("after increment", () => "done");
          },
        ),
      },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      configureBuilder: (builder) =>
        builder.withFragment("counter", instantiate(counterFragmentDefinition)),
    });
    const seed = harness.fragments["counter"].db
      .createUnitOfWork("seed-counter")
      .forSchema(counterSchema);
    seed.create("counter", { value: 0 });
    assert((await seed.executeMutations()).success);

    const instanceId = await harness.createInstance("COUNTER");
    await harness.runUntilIdle({
      workflowName: "checkpoint-application-conflict-workflow",
      instanceId,
      reason: "create",
    });

    await expect(harness.getStatus("COUNTER", instanceId)).resolves.toMatchObject({
      status: "complete",
    });
    assert((await readCounter())?.value === 11);
  });

  test.each([{ first: "do" }, { first: "waitForEvent" }])(
    "steps started together after a checkpointed step all record their results (%o)",
    async ({ first }) => {
      const harness = await createWorkflowsTestHarness({
        workflows: {
          PARALLEL: defineWorkflow(
            { name: "checkpoint-parallel-workflow", checkpoint: "step" },
            async (_event, step) => {
              await step.do("first", () => 1);
              const second = () => step.do("second", () => 2);
              const ready = () => step.waitForEvent("ready", { type: "ready" });
              await Promise.all(first === "do" ? [second(), ready()] : [ready(), second()]);
            },
          ),
        },
        adapter: { type: "kysely-sqlite" },
        testBuilder: buildDatabaseFragmentsTest(),
        autoTickHooks: false,
      });
      const instanceId = await harness.createInstance("PARALLEL");
      await harness.sendEvent("PARALLEL", instanceId, { type: "ready" });

      await harness.runUntilIdle({
        workflowName: "checkpoint-parallel-workflow",
        instanceId,
        reason: "create",
      });

      const history = await harness.getHistory("PARALLEL", instanceId);
      expect(history.steps.map(({ stepKey, status }) => `${stepKey} ${status}`).toSorted()).toEqual(
        ["do:first completed", "do:second completed", "waitForEvent:ready completed"],
      );
      expect(history.events).toMatchObject([
        { type: "ready", consumedByStepKey: "waitForEvent:ready" },
      ]);
      await expect(harness.getStatus("PARALLEL", instanceId)).resolves.toMatchObject({
        status: "complete",
      });
    },
  );

  test("wakeups of a running instance leave hook capacity for other instances", async () => {
    const busyStarted = Promise.withResolvers<void>();
    const releaseBusy = Promise.withResolvers<void>();
    const harness = await createWorkflowsTestHarness({
      workflows: {
        BUSY: defineWorkflow({ name: "busy-workflow" }, async (_event, step) => {
          await step.do("work", async () => {
            busyStarted.resolve();
            await releaseBusy.promise;
          });
        }),
        QUICK: defineWorkflow({ name: "quick-workflow" }, async (_event, step) => {
          await step.do("work", () => "done");
        }),
      },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: true,
    });
    const dispatcher = createDurableHooksProcessor([harness.fragment], { pollIntervalMs: 10 });
    dispatcher.startPolling();
    onTestFinished(() => {
      dispatcher.stopPolling();
    });

    const busyId = await harness.createInstance("BUSY");
    await busyStarted.promise;
    // With the busy tick's own hook, these fill all 16 hook slots.
    for (let index = 0; index < 15; index += 1) {
      await harness.sendEvent("BUSY", busyId, { type: "nudge" });
    }
    const quickId = await harness.createInstance("QUICK");

    await vi.waitFor(async () => {
      await expect(harness.getStatus("QUICK", quickId)).resolves.toMatchObject({
        status: "complete",
      });
    });
    releaseBusy.resolve();
    await vi.waitFor(async () => {
      await expect(harness.getStatus("BUSY", busyId)).resolves.toMatchObject({
        status: "complete",
      });
    });
  });

  test("an event sent while a restart commits wakes the run that has it", async () => {
    const workflows = {
      GO: defineWorkflow({ name: "go-after-restart-workflow" }, async (_event, step) => {
        return (await step.waitForEvent<string>("go", { type: "go" })).payload;
      }),
    };
    // Durable hooks fall due by database time, which follows the test clock only in memory.
    const harness = await createWorkflowsTestHarness({
      workflows,
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: true,
    });
    const instanceId = await harness.createInstance("GO");
    await drainDurableHooks(harness.fragment);

    // The send reads the instance, then the instance restarts and its new run parks, and then the
    // send inserts its event.
    await harness.fragment.inContext(async function () {
      await this.handlerTx({
        onAfterRetrieve: async () => {
          await harness.restartInstance("GO", instanceId);
          await drainDurableHooks(harness.fragment);
        },
      })
        .withServiceCalls(
          () =>
            [
              harness.fragment.services.sendEvent("go-after-restart-workflow", instanceId, {
                type: "go",
                payload: "went",
              }),
            ] as const,
        )
        .execute();
    });
    await drainDurableHooks(harness.fragment);

    await expect(harness.getStatus("GO", instanceId)).resolves.toMatchObject({
      status: "complete",
      runGeneration: 2,
      output: "went",
    });
  });

  test("a failed write does not end a run that a restart started meanwhile", async () => {
    const uniqueNoteSchema = schema("restart_after_failure_test", (s) =>
      s.addTable("note", (t) =>
        t
          .addColumn("id", idColumn())
          .addColumn("text", column("string"))
          .createIndex("idx_note_text_unique", ["text"], { unique: true }),
      ),
    );
    const uniqueNoteFragmentDefinition = defineFragment("restart-after-failure-fragment")
      .extend(withDatabase(uniqueNoteSchema))
      .build();
    const workflows = {
      FAILING: defineWorkflow(
        { name: "restarted-after-failure-workflow" },
        async (_event, step) => {
          await step.do("duplicate notes", (tx) => {
            // Fails only when the tick commits it.
            tx.mutate((ctx) => {
              const uow = ctx.forSchema(uniqueNoteSchema);
              uow.create("note", { text: "same" });
              uow.create("note", { text: "same" });
            });
          });
        },
      ),
    };
    const harness = await createWorkflowsTestHarness({
      workflows,
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      configureBuilder: (builder) =>
        builder.withFragment("uniqueNote", instantiate(uniqueNoteFragmentDefinition)),
    });
    const instanceId = await harness.createInstance("FAILING");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    assert(instance);

    // The tick's write fails; before the tick records the failure, the instance restarts.
    let transactions = 0;
    await harness.fragment.inContext(async function () {
      const baseHandlerTx = this.handlerTx.bind(this);
      const handlerTx = ((txOptions) =>
        baseHandlerTx({
          ...txOptions,
          onAfterRetrieve: async (uow, results) => {
            transactions += 1;
            if (transactions === 2) {
              await harness.restartInstance("FAILING", instanceId);
            }
            await txOptions?.onAfterRetrieve?.(uow, results);
          },
        })) as DatabaseRequestContext["handlerTx"];
      return await runWorkflowsTick({
        handlerTx,
        busHandlerTx: baseHandlerTx,
        workflowsByName: harness.deps.workflowsByName,
        payload: {
          ...buildPayload(instance, "create"),
          timestamp: harness.clock.now(),
          queuedByEarlierRunner: false,
        },
        createExecutionId: () => harness.runtime.random.uuid(),
        createEpoch: () => harness.runtime.random.uuid(),
        random: Math.random,
        now: () => harness.clock.now(),
        runningTicks: new Set(),
        hook: null,
        stepEmissions: createStepEmissions(),
      });
    });

    await expect(harness.getStatus("FAILING", instanceId)).resolves.toMatchObject({
      status: "active",
      runGeneration: 2,
    });
  });

  test.each([{ first: "do" }, { first: "waitForEvent" }])(
    "a failed checkpoint stops a parallel waitForEvent before it consumes (%o)",
    async ({ first }) => {
      const uniqueNoteSchema = schema("checkpoint_failure_test", (s) =>
        s.addTable("note", (t) =>
          t
            .addColumn("id", idColumn())
            .addColumn("text", column("string"))
            .createIndex("idx_note_text_unique", ["text"], { unique: true }),
        ),
      );
      const uniqueNoteFragmentDefinition = defineFragment("checkpoint-failure-fragment")
        .extend(withDatabase(uniqueNoteSchema))
        .build();
      let consumeCalls = 0;
      let mutateCalls = 0;

      const harness = await createWorkflowsTestHarness({
        workflows: {
          FAILING: defineWorkflow(
            { name: "checkpoint-failure-workflow", checkpoint: "step" },
            async (_event, step) => {
              await step.do("duplicate notes", (tx) => {
                // Fails only when the checkpoint commits it.
                tx.mutate((ctx) => {
                  mutateCalls += 1;
                  const uow = ctx.forSchema(uniqueNoteSchema);
                  uow.create("note", { text: "same" });
                  uow.create("note", { text: "same" });
                });
              });
              const second = () => step.do("second", () => 2);
              const ready = () =>
                step.waitForEvent("ready", {
                  type: "ready",
                  onConsume: () => {
                    consumeCalls += 1;
                  },
                });
              await Promise.all(first === "do" ? [second(), ready()] : [ready(), second()]);
            },
          ),
        },
        adapter: { type: "kysely-sqlite" },
        testBuilder: buildDatabaseFragmentsTest(),
        autoTickHooks: false,
        configureBuilder: (builder) =>
          builder.withFragment("uniqueNote", instantiate(uniqueNoteFragmentDefinition)),
      });
      const instanceId = await harness.createInstance("FAILING");
      await harness.sendEvent("FAILING", instanceId, { type: "ready" });

      await harness.runUntilIdle({
        workflowName: "checkpoint-failure-workflow",
        instanceId,
        reason: "create",
      });

      await expect(harness.getStatus("FAILING", instanceId)).resolves.toMatchObject({
        status: "errored",
      });
      assert(consumeCalls === 0);
      // The checkpoint already ran it; the tick's final commit must not run it again.
      assert(mutateCalls === 1);
    },
  );

  test("a pause requested mid-tick stops a checkpointed workflow before its next step", async () => {
    let consumeCalls = 0;
    const harness = await createWorkflowsTestHarness({
      workflows: {
        PAUSED: defineWorkflow(
          { name: "checkpoint-pause-workflow", checkpoint: "step" },
          async (_event, step) => {
            await step.do("first", async () => {
              await harness.pauseInstance("PAUSED", "paused-1");
            });
            try {
              await step.waitForEvent("ready", {
                type: "ready",
                onConsume: () => {
                  consumeCalls += 1;
                },
              });
            } catch {
              // Workflow code cannot keep the tick from yielding to the pause.
              return "fallback";
            }
            return "done";
          },
        ),
      },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("PAUSED", { id: "paused-1" });
    await harness.sendEvent("PAUSED", instanceId, { type: "ready" });

    await harness.runUntilIdle({
      workflowName: "checkpoint-pause-workflow",
      instanceId,
      reason: "create",
    });

    await expect(harness.getStatus("PAUSED", instanceId)).resolves.toMatchObject({
      status: "paused",
    });
    assert(consumeCalls === 0);
  });

  test("a tick whose checkpoint cannot read the database fails, leaving the instance to retry", async () => {
    const workflows = {
      TRANSIENT: defineWorkflow(
        { name: "checkpoint-transient-error-workflow", checkpoint: "step" },
        async (_event, step) => {
          await step.do("first", () => 1);
          await step.do("second", () => 2);
          return "done";
        },
      ),
    };
    const stepEmissions = createStepEmissions();
    const harness = await createWorkflowsTestHarness({
      workflows,
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentConfig: { stepEmissions },
    });
    const instanceId = await harness.createInstance("TRANSIENT");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    assert(instance);

    const tick = harness.fragment.inContext(async function () {
      const baseHandlerTx = this.handlerTx.bind(this);
      let handlerTxCalls = 0;
      // The tick's own transaction is the first call; the second is the first checkpoint.
      const handlerTx = ((txOptions) => {
        handlerTxCalls += 1;
        if (handlerTxCalls !== 2) {
          return baseHandlerTx(txOptions);
        }
        return baseHandlerTx({
          ...txOptions,
          onAfterRetrieve: () => {
            throw new Error("TRANSIENT_DATABASE_ERROR");
          },
        });
      }) as DatabaseRequestContext["handlerTx"];

      return await runWorkflowsTick({
        handlerTx,
        busHandlerTx: baseHandlerTx,
        workflowsByName: harness.deps.workflowsByName,
        payload: {
          ...buildPayload(instance, "create"),
          timestamp: harness.clock.now(),
          queuedByEarlierRunner: false,
        },
        createExecutionId: () => harness.runtime.random.uuid(),
        createEpoch: () => harness.runtime.random.uuid(),
        random: Math.random,
        now: () => harness.clock.now(),
        runningTicks: new Set(),
        hook: null,
        stepEmissions,
      });
    });

    // Failing the tick fails its durable hook, which retries it.
    await expect(tick).rejects.toThrow("TRANSIENT_DATABASE_ERROR");
    await harness.runUntilIdle({
      workflowName: "checkpoint-transient-error-workflow",
      instanceId,
      reason: "create",
    });
    await expect(harness.getStatus("TRANSIENT", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "done",
    });
  });

  test("a restart runs while a tick of the run it replaced hangs", async () => {
    const hung = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let runs = 0;
    const harness = await createWorkflowsTestHarness({
      workflows: {
        RESTARTED: defineWorkflow({ name: "restarted-workflow" }, async (_event, step) => {
          runs += 1;
          const run = runs;
          // Each run names its step apart, so the runs share no step.
          return await step.do(`work ${run}`, async () => {
            if (run === 1) {
              hung.resolve();
              await release.promise;
            }
            return run;
          });
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("RESTARTED");
    const payload = { workflowName: "restarted-workflow", instanceId, reason: "create" } as const;

    const hungTick = harness.tick(payload);
    await hung.promise;
    await harness.restartInstance("RESTARTED", instanceId);
    await harness.tick(payload);

    await expect(harness.getStatus("RESTARTED", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: 2,
    });
    release.resolve();
    await hungTick;
    await expect(harness.getStatus("RESTARTED", instanceId)).resolves.toMatchObject({
      output: 2,
    });
  });

  test("a restart runs the step a tick of the run it replaced never returns from", async () => {
    const hung = Promise.withResolvers<void>();
    const never = Promise.withResolvers<void>();
    onTestFinished(() => {
      never.resolve();
    });
    let runs = 0;
    const harness = await createWorkflowsTestHarness({
      workflows: {
        RESTARTED: defineWorkflow({ name: "restarted-in-step-workflow" }, async (_event, step) => {
          return await step.do("work", async (tx) => {
            runs += 1;
            const run = runs;
            if (run === 1) {
              hung.resolve();
              await never.promise;
            }
            tx.emit({ run });
            return run;
          });
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("RESTARTED");
    const payload = {
      workflowName: "restarted-in-step-workflow",
      instanceId,
      reason: "create",
    } as const;
    void harness.tick(payload);
    await hung.promise;

    await harness.restartInstance("RESTARTED", instanceId);
    await harness.tick(payload);

    await expect(harness.getStatus("RESTARTED", instanceId)).resolves.toMatchObject({
      status: "complete",
      runGeneration: 2,
      output: 2,
    });
  });

  test("a continuation the earlier runner queued runs the code beside a wait that cannot resume", async () => {
    let continued = false;
    let secondRuns = 0;
    const harness = await createWorkflowsTestHarness({
      workflows: {
        CONTINUED: defineWorkflow(
          { name: "earlier-continuation-workflow", checkpoint: "step" },
          async (_event, step) => {
            await Promise.all([
              step.waitForEvent("approval", { type: "approval" }),
              (async () => {
                await step.do("first", () => 1);
                if (continued) {
                  await step.do("second", () => {
                    secondRuns += 1;
                  });
                }
              })(),
            ]);
          },
        ),
      },
      // Durable hooks fall due by database time, which follows the test clock only in memory.
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: true,
    });
    const instanceId = await harness.createInstance("CONTINUED");
    await drainDurableHooks(harness.fragment);

    // As the earlier runner left it at the checkpoint before "second": waiting, beside a wait no
    // event will resume, with a continuation queued.
    continued = true;
    await harness.fragment.inContext(async function () {
      await this.handlerTx()
        .mutate(({ forSchema }) => {
          forSchema(workflowsSchema).triggerHook("onWorkflowEnqueued", {
            workflowName: "earlier-continuation-workflow",
            instanceId,
            instanceRef: buildScopedInstanceRowId("earlier-continuation-workflow", instanceId),
            reason: "wake",
          } as WorkflowEnqueuedHookPayload);
        })
        .execute();
    });
    await drainDurableHooks(harness.fragment);

    assert.equal(secondRuns, 1);
  });

  test("a wait the code no longer reaches, overdue, does not make its ticks run again and again", async () => {
    let version = 1;
    let passages = 0;
    const harness = await createWorkflowsTestHarness({
      workflows: {
        CHANGED: defineWorkflow({ name: "changed-wait-workflow" }, async (_event, step) => {
          passages += 1;
          if (version === 1) {
            await step.sleep("pause", "1 second");
          } else {
            await step.waitForEvent("go", { type: "go" });
          }
        }),
      },
      // Durable hooks fall due by database time, which follows the test clock only in memory.
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: true,
    });
    const instanceId = await harness.createInstance("CHANGED");
    await drainDurableHooks(harness.fragment);

    // A deploy replaces the sleep with an event wait; the sleep's row stays waiting, and overdue.
    version = 2;
    harness.clock.advanceBy("1 second");
    await drainDurableHooks(harness.fragment);

    assert.equal(passages, 2);
    await expect(harness.getStatus("CHANGED", instanceId)).resolves.toMatchObject({
      status: "waiting",
    });
  });

  test("an event sent after its wait's deadline neither resumes the wait nor runs its tick", async () => {
    let passages = 0;
    const harness = await createWorkflowsTestHarness({
      workflows: {
        DEADLINE: defineWorkflow({ name: "late-event-workflow" }, async (_event, step) => {
          passages += 1;
          await step.waitForEvent("go", { type: "go", timeout: "1 minute" });
        }),
      },
      // Durable hooks fall due by database time, which follows the test clock only in memory.
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: true,
    });
    const instanceId = await harness.createInstance("DEADLINE");
    await drainDurableHooks(harness.fragment);

    await harness.sendEvent("DEADLINE", instanceId, {
      type: "go",
      createdAt: new Date(harness.clock.now().getTime() + 2 * 60_000),
    });
    await drainDurableHooks(harness.fragment);

    assert.equal(passages, 1);
    await expect(harness.getStatus("DEADLINE", instanceId)).resolves.toMatchObject({
      status: "waiting",
    });
  });

  test("a step whose callback throws an error named like the runner's suspension fails", async () => {
    const harness = await createWorkflowsTestHarness({
      workflows: {
        IMPOSTOR: defineWorkflow({ name: "impostor-suspension-workflow" }, async (_event, step) => {
          await step.do("throws an impostor", () => {
            throw Object.assign(new Error("not a suspension"), {
              name: "RunnerStepSuspended",
              reason: { type: "sleep", stepKey: "do:throws an impostor", delayMs: null },
            });
          });
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("IMPOSTOR");

    await harness.tick({
      workflowName: "impostor-suspension-workflow",
      instanceId,
      reason: "create",
    });

    await expect(harness.getStatus("IMPOSTOR", instanceId)).resolves.toMatchObject({
      status: "errored",
      error: { name: "RunnerStepSuspended", message: "not a suspension" },
    });
  });

  test("a tick of a waiting instance with nothing due runs no workflow code", async () => {
    let passages = 0;
    const harness = await createWorkflowsTestHarness({
      workflows: {
        SIGNAL: defineWorkflow({ name: "awaiting-signal-workflow" }, async (_event, step) => {
          passages += 1;
          return (await step.waitForEvent("signal", { type: "signal" })).payload;
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("SIGNAL");
    const tick = () =>
      harness.tick({ workflowName: "awaiting-signal-workflow", instanceId, reason: "event" });
    await tick();

    // No step waits for this event, so its tick moves nothing.
    await harness.sendEvent("SIGNAL", instanceId, { type: "noise" });
    await tick();
    assert.equal(passages, 1);

    await harness.sendEvent("SIGNAL", instanceId, { type: "signal", payload: "go" });
    await tick();
    assert.equal(passages, 2);
    await expect(harness.getStatus("SIGNAL", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "go",
    });
  });

  test.each([{ sibling: "sleep" as const }, { sibling: "waitForEvent" as const }])(
    "a retried wait runs again while a sibling $sibling cannot resume",
    async ({ sibling }) => {
      const harness = await createWorkflowsTestHarness({
        workflows: {
          APPROVAL: defineWorkflow(
            { name: "approval-with-sibling-workflow" },
            async (_event, step) => {
              const [, approval] = await Promise.all([
                sibling === "sleep"
                  ? step.sleep("cool down", "1 day")
                  : step.waitForEvent("countersigned", { type: "countersigned" }),
                step.waitForEvent<string>("approval", { type: "approved", timeout: "1 hour" }),
              ]);
              return approval.payload;
            },
          ),
        },
        adapter: { type: "in-memory" },
        testBuilder: buildDatabaseFragmentsTest(),
        autoTickHooks: false,
      });
      const instanceId = await harness.createInstance("APPROVAL");
      const tick = (reason: "create" | "wake" | "retry" | "event") =>
        harness.tick({ workflowName: "approval-with-sibling-workflow", instanceId, reason });
      await tick("create");
      harness.clock.advanceBy("1 hour");
      await tick("wake");
      await expect(harness.getStatus("APPROVAL", instanceId)).resolves.toMatchObject({
        status: "errored",
      });

      await harness.retryFailedStep("APPROVAL", instanceId);
      await harness.sendEvent("APPROVAL", instanceId, { type: "approved", payload: "yes" });
      // The sibling cannot resume yet, so only the retried wait can move the instance on.
      await tick("retry");

      const history = await harness.getHistory("APPROVAL", instanceId);
      expect(history.steps.find((step) => step.stepKey === "waitForEvent:approval")).toMatchObject({
        status: "completed",
      });
      if (sibling === "sleep") {
        harness.clock.advanceBy("1 day");
        await tick("wake");
      } else {
        await harness.sendEvent("APPROVAL", instanceId, { type: "countersigned" });
        await tick("event");
      }
      await expect(harness.getStatus("APPROVAL", instanceId)).resolves.toMatchObject({
        status: "complete",
        output: "yes",
      });
    },
  );

  test.each([{ checkpoint: "step" as const }, { checkpoint: undefined }])(
    "a commit whose notification fails fails the tick's hook, not its workflow (%o)",
    async ({ checkpoint }) => {
      let firstRuns = 0;
      const workflows = {
        NOTIFIED: defineWorkflow(
          { name: "notified-workflow", checkpoint },
          async (_event, step) => {
            await step.do("first", () => {
              firstRuns += 1;
            });
            return await step.do("second", () => "done");
          },
        ),
      };
      const harness = await createWorkflowsTestHarness({
        workflows,
        adapter: { type: "in-memory" },
        testBuilder: buildDatabaseFragmentsTest(),
        autoTickHooks: false,
      });
      const instanceId = await harness.createInstance("NOTIFIED");
      const [instance] = (
        await harness.db
          .createUnitOfWork("read")
          .forSchema(workflowsSchema)
          .find("workflow_instance", (b) => b.whereIndex("primary"))
          .executeRetrieve()
      )[0];
      assert(instance);

      // The tick's first commit succeeds, and what runs after it, which notifies the hook
      // dispatcher, fails.
      let failNextNotification = true;
      const failingTick = harness.fragment.inContext(async function () {
        const baseHandlerTx = this.handlerTx.bind(this);
        const handlerTx = ((txOptions) =>
          baseHandlerTx({
            ...txOptions,
            onAfterMutate: async (uow) => {
              await txOptions?.onAfterMutate?.(uow);
              if (failNextNotification) {
                failNextNotification = false;
                throw new Error("DISPATCHER_UNREACHABLE");
              }
            },
          })) as DatabaseRequestContext["handlerTx"];
        return await runWorkflowsTick({
          handlerTx,
          busHandlerTx: baseHandlerTx,
          workflowsByName: harness.deps.workflowsByName,
          payload: {
            ...buildPayload(instance, "create"),
            timestamp: harness.clock.now(),
            queuedByEarlierRunner: false,
          },
          createExecutionId: () => harness.runtime.random.uuid(),
          createEpoch: () => harness.runtime.random.uuid(),
          random: Math.random,
          now: () => harness.clock.now(),
          runningTicks: new Set(),
          hook: null,
          stepEmissions: createStepEmissions(),
        });
      });
      await expect(failingTick).rejects.toThrow("WORKFLOW_TICK_NOTIFICATION_FAILED");
      const status = await harness.getStatus("NOTIFIED", instanceId);
      assert(status.status !== "errored");

      // The hook's retry replays from what the failed tick committed.
      await harness.tick({ workflowName: "notified-workflow", instanceId, reason: "create" });
      await expect(harness.getStatus("NOTIFIED", instanceId)).resolves.toMatchObject({
        status: "complete",
        output: "done",
      });
      assert.equal(firstRuns, 1);
    },
  );

  test("a step of a replaced run that consumed an event does not hide one with its ID from the new run", async () => {
    const oldHeard = Promise.withResolvers<void>();
    const never = Promise.withResolvers<void>();
    onTestFinished(() => {
      never.resolve();
    });
    const received: number[] = [];
    let runs = 0;
    const harness = await createWorkflowsTestHarness({
      workflows: {
        LISTENER: defineWorkflow({ name: "reused-event-id-workflow" }, async (_event, step) => {
          return await step.do("listen", async (tx) => {
            runs += 1;
            const run = runs;
            const heard = Promise.withResolvers<void>();
            tx.onEvent("go", (event) => {
              received.push(run);
              event.consume();
              heard.resolve();
            });
            await heard.promise;
            if (run === 1) {
              oldHeard.resolve();
              await never.promise;
            }
            return run;
          });
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("LISTENER");
    const payload = {
      workflowName: "reused-event-id-workflow",
      instanceId,
      reason: "create",
    } as const;
    void harness.tick(payload);
    await harness.sendEvent("LISTENER", instanceId, { id: "go-1", type: "go" });
    await oldHeard.promise;

    // The restart deletes the event, so the new run can be sent one with the same ID.
    await harness.restartInstance("LISTENER", instanceId);
    const newTick = harness.tick(payload);
    await harness.sendEvent("LISTENER", instanceId, { id: "go-1", type: "go" });
    await newTick;

    await expect(harness.getStatus("LISTENER", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: 2,
    });
    expect(received).toEqual([1, 2]);
  });

  test("a step of a replaced run that still runs receives none of the new run's events", async () => {
    const oldListening = Promise.withResolvers<void>();
    const never = Promise.withResolvers<void>();
    onTestFinished(() => {
      never.resolve();
    });
    const received: number[] = [];
    let runs = 0;
    const harness = await createWorkflowsTestHarness({
      workflows: {
        LISTENER: defineWorkflow({ name: "replaced-listener-workflow" }, async (_event, step) => {
          return await step.do("listen", async (tx) => {
            runs += 1;
            const run = runs;
            const heard = Promise.withResolvers<void>();
            tx.onEvent("go", (event) => {
              received.push(run);
              event.consume();
              heard.resolve();
            });
            if (run === 1) {
              oldListening.resolve();
              await never.promise;
            }
            await heard.promise;
            return run;
          });
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("LISTENER");
    const payload = {
      workflowName: "replaced-listener-workflow",
      instanceId,
      reason: "create",
    } as const;
    void harness.tick(payload);
    await oldListening.promise;

    await harness.restartInstance("LISTENER", instanceId);
    const newTick = harness.tick(payload);
    await harness.sendEvent("LISTENER", instanceId, { type: "go" });
    await newTick;

    await expect(harness.getStatus("LISTENER", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: 2,
    });
    expect(received).toEqual([2]);
  });

  test("ticks that find their run's tick running each wait in the database, and none is lost", async () => {
    const tickStarted = Promise.withResolvers<void>();
    const releaseTick = Promise.withResolvers<void>();
    let passages = 0;
    const harness = await createWorkflowsTestHarness({
      workflows: {
        INBOX: defineWorkflow({ name: "inbox-workflow" }, async (_event, step) => {
          passages += 1;
          if (passages === 1) {
            tickStarted.resolve();
            await releaseTick.promise;
          }
          const first = await step.waitForEvent<number>("first", { type: "message" });
          const second = await step.waitForEvent<number>("second", { type: "message" });
          return first.payload + second.payload;
        }),
      },
      // Durable hooks fall due by database time, which follows the test clock only in memory.
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: true,
    });
    const instanceId = await harness.createInstance("INBOX");
    const runningTick = harness.tick({
      workflowName: "inbox-workflow",
      instanceId,
      reason: "create",
    });
    await tickStarted.promise;
    for (const payload of [1, 2, 3]) {
      await harness.sendEvent("INBOX", instanceId, { type: "message", payload });
    }
    await drainDurableHooks(harness.fragment);

    const { hookService, namespace } = getDurableHooksService(harness.fragment);
    const pendingTicks = async () =>
      (
        await harness.fragment.inContext(async function () {
          return await this.handlerTx()
            .withServiceCalls(() => [hookService.getHooksByNamespace(namespace)] as const)
            .transform(({ serviceResult: [hooks] }) => hooks)
            .execute();
        })
      ).filter((hook) => hook.hookName === "onWorkflowEnqueued" && hook.status === "pending");
    // The create hook and the three event hooks found the tick running, and each defers.
    expect(await pendingTicks()).toHaveLength(4);

    releaseTick.resolve();
    await runningTick;
    // The running tick read the instance before the messages arrived.
    await expect(harness.getStatus("INBOX", instanceId)).resolves.toMatchObject({
      status: "waiting",
    });
    harness.clock.advanceBy("5 seconds");
    await drainDurableHooks(harness.fragment);
    await expect(harness.getStatus("INBOX", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: 3,
    });
    assert.equal(passages, 2);
  });

  test("a tick that waits for its instance's running tick still runs when that tick fails", async () => {
    const tickStarted = Promise.withResolvers<void>();
    const releaseTick = Promise.withResolvers<void>();
    let blockNextPassage = true;
    const workflows = {
      SIGNALLED: defineWorkflow({ name: "deferred-event-workflow" }, async (_event, step) => {
        if (blockNextPassage) {
          blockNextPassage = false;
          tickStarted.resolve();
          await releaseTick.promise;
        }
        await step.waitForEvent("go", { type: "go" });
        return "went";
      }),
    };
    // Durable hooks fall due by database time, which follows the test clock only in memory.
    const harness = await createWorkflowsTestHarness({
      workflows,
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: true,
    });
    const instanceId = await harness.createInstance("SIGNALLED");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    assert(instance);

    // A tick of the instance runs, then fails, and nothing retries it.
    const failingTick = harness.fragment.inContext(async function () {
      const baseHandlerTx = this.handlerTx.bind(this);
      const handlerTx = ((txOptions) =>
        baseHandlerTx({
          ...txOptions,
          onAfterRetrieve: async (uow, results) => {
            await txOptions?.onAfterRetrieve?.(uow, results);
            throw new Error("TRANSIENT_DATABASE_ERROR");
          },
        })) as DatabaseRequestContext["handlerTx"];
      return await runWorkflowsTick({
        handlerTx,
        busHandlerTx: baseHandlerTx,
        workflowsByName: harness.deps.workflowsByName,
        payload: {
          ...buildPayload(instance, "create"),
          timestamp: harness.clock.now(),
          queuedByEarlierRunner: false,
        },
        createExecutionId: () => harness.runtime.random.uuid(),
        createEpoch: () => harness.runtime.random.uuid(),
        random: Math.random,
        now: () => harness.clock.now(),
        runningTicks: harness.fragment.$internal.deps.runningTicks,
        hook: null,
        stepEmissions: createStepEmissions(),
      });
    });
    await tickStarted.promise;
    // Meanwhile the instance's hooks find it running, and defer.
    await harness.sendEvent("SIGNALLED", instanceId, { type: "go" });
    await drainDurableHooks(harness.fragment);
    releaseTick.resolve();
    await expect(failingTick).rejects.toThrow("TRANSIENT_DATABASE_ERROR");
    await expect(harness.getStatus("SIGNALLED", instanceId)).resolves.toMatchObject({
      status: "active",
    });

    // The deferred hooks stayed in the database, so they run once their delay passes.
    harness.clock.advanceBy("31 seconds");
    await drainDurableHooks(harness.fragment);
    await expect(harness.getStatus("SIGNALLED", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "went",
    });
  });

  test("a step that sends its instance the event its next wait takes, with no hook, resumes it", async () => {
    const harness = await createWorkflowsTestHarness({
      workflows: {
        SELF: defineWorkflow({ name: "self-addressed-workflow" }, async (_event, step) => {
          await step.do("send a reminder", (tx) => {
            // A raw insert, which queues no hook for the event.
            tx.mutate((ctx) => {
              ctx.forSchema(workflowsSchema).create("workflow_event", {
                instanceRef: buildScopedInstanceRowId("self-addressed-workflow", "self-1"),
                actor: "user",
                type: "reminder",
                payload: "remember",
                deliveredAt: null,
                consumedByStepKey: null,
              });
            });
          });
          return (await step.waitForEvent<string>("reminder", { type: "reminder" })).payload;
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: true,
    });
    const instanceId = await harness.createInstance("SELF", { id: "self-1" });
    await drainDurableHooks(harness.fragment);

    await expect(harness.getStatus("SELF", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "remember",
    });
  });

  test("a step's event handler that the step's end delivers to can still use its tx", async () => {
    const harness = await createWorkflowsTestHarness({
      workflows: {
        LISTENER: defineWorkflow({ name: "late-delivery-workflow" }, async (_event, step) => {
          return await step.do("listen", (tx) => {
            tx.onEvent("note", (event) => {
              event.consume();
              tx.mutate(() => {});
            });
            // Returns at once: the event already waiting reaches the handler as the step ends.
            return "listened";
          });
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("LISTENER");
    await harness.sendEvent("LISTENER", instanceId, { type: "note" });

    await harness.tick({ workflowName: "late-delivery-workflow", instanceId, reason: "create" });

    await expect(harness.getStatus("LISTENER", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "listened",
    });
  });

  test("work a step leaves running cannot write through its tx once the step settled", async () => {
    const lateWrite = Promise.withResolvers<unknown>();
    const harness = await createWorkflowsTestHarness({
      workflows: {
        LEFTOVER: defineWorkflow({ name: "leftover-work-workflow" }, async (_event, step) => {
          await step.do("first", (tx) => {
            setTimeout(() => {
              try {
                tx.mutate((ctx) => {
                  ctx.forSchema(workflowsSchema).create("workflow_event", {
                    instanceRef: buildScopedInstanceRowId("leftover-work-workflow", "leftover-1"),
                    actor: "user",
                    type: "late",
                    payload: null,
                    deliveredAt: null,
                    consumedByStepKey: null,
                  });
                });
                lateWrite.resolve("accepted");
              } catch (error) {
                lateWrite.resolve(error);
              }
            }, 0);
          });
          // Runs until the leftover work tried its write, before the tick commits "first".
          await step.do("second", async () => {
            await lateWrite.promise;
          });
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("LEFTOVER", { id: "leftover-1" });

    await harness.tick({ workflowName: "leftover-work-workflow", instanceId, reason: "create" });

    await expect(lateWrite.promise).resolves.toMatchObject({
      message: expect.stringContaining("WORKFLOW_STEP_ATTEMPT_ENDED"),
    });
    await expect(harness.getStatus("LEFTOVER", instanceId)).resolves.toMatchObject({
      status: "complete",
    });
    expect((await harness.getHistory("LEFTOVER", instanceId)).events).toEqual([]);
  });

  test("terminate during in-flight tick does not get overwritten", async () => {
    // report: terminating while a tick is running should persist termination over completion.
    const started = Promise.withResolvers<void>();
    const blocker = Promise.withResolvers<void>();

    const TerminateWorkflow = defineWorkflow(
      { name: "terminate-in-flight-workflow" },
      async (_event, step) => {
        await step.do("block", async () => {
          started.resolve();
          await blocker.promise;
          return "done";
        });
        return { ok: true };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { TERMINATE: TerminateWorkflow },
      adapter: { type: "kysely-sqlite" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    const instanceId = await harness.createInstance("TERMINATE");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    const tickPromise = harness.tick(buildPayload(instance!, "create"));
    await started.promise;

    const terminateResponse = await (harness.fragment as AnyFragnoInstantiatedFragment).callRoute(
      "POST",
      "/:workflowName/instances/:instanceId/terminate",
      {
        pathParams: { workflowName: "terminate-in-flight-workflow", instanceId },
      },
    );
    assert(terminateResponse.type === "json");

    blocker.resolve();
    await tickPromise;

    const status = await harness.getStatus("TERMINATE", instanceId);
    assert(status.status === "terminated");
  });

  test("a late failure of a race's loser does not override the winner", async () => {
    const LateFailureWorkflow = defineWorkflow(
      { name: "late-loser-failure-workflow" },
      async (_event, step) => {
        const raceReturn = await Promise.race([
          (async () => {
            await step.sleep("slow failure delay", 1000);
            return await step.do("slow failure", async () => {
              throw new NonRetryableError("LATE_LOSER_FAILURE");
            });
          })(),
          step.do("fast success", async () => "fast"),
        ]);
        // Keeps the run going until after the loser fails.
        await step.sleep("cool down", 2000);
        return { raceReturn };
      },
    );

    const harness = await createWorkflowsTestHarness({
      workflows: { LATE_FAILURE: LateFailureWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    const instanceId = await harness.createInstance("LATE_FAILURE");
    const [instance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    expect(instance).toBeTruthy();

    await harness.tick(buildPayload(instance!, "create"));
    harness.clock.advanceBy(1000);
    await harness.runUntilIdle(buildPayload(instance!, "wake"));
    expect(await harness.getStatus("LATE_FAILURE", instanceId)).toMatchObject({
      status: "waiting",
    });
    harness.clock.advanceBy(1000);
    await harness.runUntilIdle(buildPayload(instance!, "wake"));

    const status = await harness.getStatus("LATE_FAILURE", instanceId);
    assert(status.status === "complete");
    expect(status.output).toEqual({ raceReturn: "fast" });
  });
});
