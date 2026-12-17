import { describe, expect, test, assert } from "vitest";

import { buildDatabaseFragmentsTest } from "@fragno-dev/test";

import { workflowsSchema } from "./schema";
import { createWorkflowsTestHarness, type WorkflowsTestClock } from "./test";
import {
  defineWorkflow,
  type WorkflowEnqueuedHookPayload,
  type WorkflowEvent,
  type WorkflowStep,
} from "./workflow";

const SleepWorkflow = defineWorkflow(
  { name: "sleep-workflow" },
  async (event: WorkflowEvent<{ note: string }>, step: WorkflowStep) => {
    await step.sleep("sleep", "1 hour");
    return { note: event.payload.note };
  },
);

const EventWorkflow = defineWorkflow(
  { name: "event-workflow" },
  async (_event: WorkflowEvent<unknown>, step: WorkflowStep) => {
    return await step.waitForEvent("ready", { type: "ready", timeout: "2 hours" });
  },
);

describe("createWorkflowsTestHarness", () => {
  const buildPayload = (
    instance: {
      id: { internalId?: bigint };
      instanceId: string;
      workflowName: string;
    },
    reason: WorkflowEnqueuedHookPayload["reason"],
  ): WorkflowEnqueuedHookPayload => {
    return {
      workflowName: instance.workflowName,
      instanceId: instance.instanceId,
      instanceRef: instance.id.toString(),
      reason,
      runnerVersion: 2,
    };
  };

  test("drives workflows with a controllable clock", async () => {
    const workflows = {
      sleep: SleepWorkflow,
      events: EventWorkflow,
    };

    const harness = await createWorkflowsTestHarness({
      workflows,
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });

    const sleepId = await harness.createInstance("sleep", { params: { note: "alpha" } });
    const [sleepInstance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) =>
          b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
            eb.and(eb("workflowName", "=", "sleep-workflow"), eb("instanceId", "=", sleepId)),
          ),
        )
        .executeRetrieve()
    )[0];
    if (!sleepInstance) {
      throw new Error("Missing sleep instance");
    }
    await harness.runUntilIdle(buildPayload(sleepInstance, "create"));

    let sleepStatus = await harness.getStatus("sleep", sleepId);
    assert(sleepStatus.status === "waiting");

    harness.clock.advanceBy("1 hour");
    await harness.runUntilIdle(buildPayload(sleepInstance, "wake"));

    sleepStatus = await harness.getStatus("sleep", sleepId);
    assert(sleepStatus.status === "complete");

    const eventId = await harness.createInstance("events");
    const [eventInstance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) =>
          b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
            eb.and(eb("workflowName", "=", "event-workflow"), eb("instanceId", "=", eventId)),
          ),
        )
        .executeRetrieve()
    )[0];
    if (!eventInstance) {
      throw new Error("Missing event instance");
    }
    await harness.runUntilIdle(buildPayload(eventInstance, "create"));

    let eventStatus = await harness.getStatus("events", eventId);
    assert(eventStatus.status === "waiting");

    await harness.sendEvent("events", eventId, { type: "ready", payload: { ok: true } });
    await harness.runUntilIdle(buildPayload(eventInstance, "event"));

    eventStatus = await harness.getStatus("events", eventId);
    assert(eventStatus.status === "complete");
  });

  test("supports null database namespace when scheduling wake hooks", async () => {
    const workflows = {
      sleep: SleepWorkflow,
    };

    const harness = await createWorkflowsTestHarness({
      workflows,
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
      fragmentOptions: { databaseNamespace: null },
    });

    const sleepId = await harness.createInstance("sleep", { params: { note: "alpha" } });
    const [sleepInstance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) =>
          b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
            eb.and(eb("workflowName", "=", "sleep-workflow"), eb("instanceId", "=", sleepId)),
          ),
        )
        .executeRetrieve()
    )[0];
    if (!sleepInstance) {
      throw new Error("Missing sleep instance");
    }

    await harness.runUntilIdle(buildPayload(sleepInstance, "create"));

    let sleepStatus = await harness.getStatus("sleep", sleepId);
    assert(sleepStatus.status === "waiting");

    // An early wake finds nothing due, so it runs no workflow code.
    const processed = await harness.tick(buildPayload(sleepInstance, "wake"));
    expect(processed).toBe(0);

    sleepStatus = await harness.getStatus("sleep", sleepId);
    assert(sleepStatus.status === "waiting");
  });

  test("schedules retries relative to failure time", async () => {
    let attempts = 0;
    let testClock: WorkflowsTestClock | null = null;

    const RetryDelayWorkflow = defineWorkflow(
      { name: "retry-delay-workflow" },
      async (_event: WorkflowEvent<unknown>, step: WorkflowStep) => {
        return await step.do(
          "retry-delay",
          { retries: { limit: 1, delay: 60_000, backoff: "constant" } },
          () => {
            attempts += 1;
            if (attempts === 1) {
              if (!testClock) {
                throw new Error("Missing test clock");
              }
              testClock.advanceBy(5 * 60_000);
              throw new Error("RETRY_ME");
            }
            return { ok: true };
          },
        );
      },
    );

    const workflows = {
      retryDelay: RetryDelayWorkflow,
    };

    const harness = await createWorkflowsTestHarness({
      workflows,
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    testClock = harness.clock;

    const startMs = testClock.now().getTime();
    const retryId = await harness.createInstance("retryDelay");
    const [retryDelayInstance] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_instance", (b) =>
          b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
            eb.and(eb("workflowName", "=", "retry-delay-workflow"), eb("instanceId", "=", retryId)),
          ),
        )
        .executeRetrieve()
    )[0];
    if (!retryDelayInstance) {
      throw new Error("Missing retry instance");
    }
    await harness.runUntilIdle(buildPayload(retryDelayInstance, "create"));

    const nowMs = testClock.now().getTime();
    expect(nowMs - startMs).toBe(5 * 60_000);

    const [step] = (
      await harness.db
        .createUnitOfWork("read")
        .forSchema(workflowsSchema)
        .find("workflow_step", (b) => b.whereIndex("primary"))
        .executeRetrieve()
    )[0];
    assert(step?.status === "waiting");
    expect(step?.nextRetryAt).toBeInstanceOf(Date);
    expect(step?.nextRetryAt?.getTime()).toBe(nowMs + 60_000);
  });
});
