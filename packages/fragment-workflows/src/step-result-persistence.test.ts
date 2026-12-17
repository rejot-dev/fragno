import { assert, describe, expect, test } from "vitest";

import { BufferedPumpRegistry } from "@fragno-dev/db/buffered-pump";

import { buildDatabaseFragmentsTest } from "@fragno-dev/test";

import { buildScopedInstanceRowId } from "./instance-ref";
import { runWorkflowsTick } from "./runner/tick";
import { workflowsSchema } from "./schema";
import { createWorkflowsTestHarness, type WorkflowsTestHarness } from "./test";
import { defineWorkflow, type WorkflowStepTx, type WorkflowsRegistry } from "./workflow";

const generatedUiResult = {
  recordId: "record-24",
  $ui: {
    version: 1,
    state: { count: 24 },
    spec: {
      root: "metric",
      elements: {
        metric: {
          type: "Metric",
          props: { label: "Orders", value: "24" },
          children: [],
        },
      },
    },
  },
} as const;

const DurableGeneratedUiWorkflow = defineWorkflow<
  "durable-generated-ui",
  undefined,
  { consumedRecordId: string }
>({ name: "durable-generated-ui" }, async (_event, step) => {
  const report = await step.do("build report", async () => generatedUiResult);
  await step.sleep("pause before consuming report", "1 hour");

  return await step.do("consume report data", async () => ({
    consumedRecordId: report.recordId,
  }));
});

describe("durable workflow step results", () => {
  test("commits each checkpointed step before the next starts, within one tick", async () => {
    const executedSteps: string[] = [];
    const committedBeforeStep: Record<string, string[]> = {};
    const harness = await createWorkflowsTestHarness({
      workflows: {
        CHECKPOINTED: defineWorkflow(
          { name: "checkpointed-workflow", checkpoint: "step" },
          async (_event, step) => {
            const recordStep = async (name: string) => {
              committedBeforeStep[name] = (
                await harness.getHistory("CHECKPOINTED", "checkpointed-1")
              ).steps.flatMap((committed) =>
                committed.status === "completed" ? [committed.stepKey] : [],
              );
              executedSteps.push(name);
            };
            const first = await step.do("first", async () => {
              await recordStep("first");
              return 1;
            });
            await step.sleep("pause", "1 hour");
            const second = await step.do("second", async () => {
              await recordStep("second");
              return first + 1;
            });
            return await step.do("third", async () => {
              await recordStep("third");
              return second + 1;
            });
          },
        ),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("CHECKPOINTED", { id: "checkpointed-1" });

    await harness.tick({ workflowName: "checkpointed-workflow", instanceId, reason: "create" });
    harness.clock.advanceBy("1 hour");
    await harness.tick({ workflowName: "checkpointed-workflow", instanceId, reason: "wake" });

    expect(executedSteps).toEqual(["first", "second", "third"]);
    expect(committedBeforeStep).toEqual({
      first: [],
      second: ["do:first", "sleep:pause"],
      third: ["do:first", "sleep:pause", "do:second"],
    });
    await expect(harness.getStatus("CHECKPOINTED", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: 3,
    });

    await harness.restart();
    await harness.tick({ workflowName: "checkpointed-workflow", instanceId, reason: "wake" });
    expect(executedSteps).toEqual(["first", "second", "third"]);
  });

  test("a checkpointed run is started once its first checkpoint commits", async () => {
    const startedAtSecondStep = Promise.withResolvers<unknown>();
    const harness = await createWorkflowsTestHarness({
      workflows: {
        STARTED: defineWorkflow(
          { name: "started-at-checkpoint-workflow", checkpoint: "step" },
          async (_event, step) => {
            await step.do("first", () => 1);
            await step.do("second", async () => {
              const [[instance]] = await harness.db
                .createUnitOfWork("read-started-instance")
                .forSchema(workflowsSchema)
                .find("workflow_instance", (b) => b.whereIndex("primary"))
                .executeRetrieve();
              startedAtSecondStep.resolve(instance?.startedAt);
            });
          },
        ),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("STARTED", { id: "started-1" });

    await harness.tick({
      workflowName: "started-at-checkpoint-workflow",
      instanceId,
      reason: "create",
    });

    await expect(startedAtSecondStep.promise).resolves.toBeInstanceOf(Date);
  });

  test("commits only settled steps while steps run side by side, within one tick", async () => {
    const executedSteps: string[] = [];
    const committedBeforeStep: Record<string, { stepKey: string; status: string }[]> = {};
    const leftGate = Promise.withResolvers<void>();
    const harness = await createWorkflowsTestHarness({
      workflows: {
        PARALLEL: defineWorkflow(
          { name: "parallel-checkpointed-workflow", checkpoint: "step" },
          async (_event, step) => {
            const recordStep = async (name: string) => {
              committedBeforeStep[name] = (
                await harness.getHistory("PARALLEL", "parallel-checkpointed-1")
              ).steps.map(({ stepKey, status }) => ({ stepKey, status }));
              executedSteps.push(name);
            };
            await step.do("first", async () => {
              await recordStep("first");
            });
            await Promise.all([
              step.do("left", async () => {
                await recordStep("left");
                await leftGate.promise;
              }),
              (async () => {
                await step.do("right", async () => {
                  await recordStep("right");
                });
                // Starts while "left" still runs.
                await step.do("after-right", async () => {
                  await recordStep("after-right");
                  leftGate.resolve();
                });
              })(),
            ]);
            await step.do("last", async () => {
              await recordStep("last");
            });
          },
        ),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("PARALLEL", { id: "parallel-checkpointed-1" });

    await harness.tick({
      workflowName: "parallel-checkpointed-workflow",
      instanceId,
      reason: "create",
    });

    await expect(harness.getStatus("PARALLEL", instanceId)).resolves.toMatchObject({
      status: "complete",
    });
    // "left" was running when "after-right" started, so its attempt stayed out of that checkpoint.
    expect(committedBeforeStep["after-right"]).toEqual([
      { stepKey: "do:first", status: "completed" },
      { stepKey: "do:right", status: "completed" },
    ]);
    expect(committedBeforeStep["last"]?.map(({ stepKey }) => stepKey).sort()).toEqual([
      "do:after-right",
      "do:first",
      "do:left",
      "do:right",
    ]);

    await harness.restart();
    await harness.tick({
      workflowName: "parallel-checkpointed-workflow",
      instanceId,
      reason: "wake",
    });
    expect(executedSteps).toEqual(["first", "left", "right", "after-right", "last"]);
  });

  test("yields at a checkpoint to a pause requested during the previous step", async () => {
    const executedSteps: string[] = [];
    const harness = await createWorkflowsTestHarness({
      workflows: {
        PAUSED: defineWorkflow(
          { name: "paused-checkpoint-workflow", checkpoint: "step" },
          async (_event, step) => {
            await step.do("first", async () => {
              executedSteps.push("first");
              await harness.pauseInstance("PAUSED", "paused-checkpoint-1");
            });
            await step.do("second", () => {
              executedSteps.push("second");
            });
          },
        ),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("PAUSED", { id: "paused-checkpoint-1" });

    await harness.tick({
      workflowName: "paused-checkpoint-workflow",
      instanceId,
      reason: "create",
    });
    await harness.tick({ workflowName: "paused-checkpoint-workflow", instanceId, reason: "event" });

    expect(executedSteps).toEqual(["first"]);
    await expect(harness.getStatus("PAUSED", instanceId)).resolves.toMatchObject({
      status: "paused",
    });
    expect((await harness.getHistory("PAUSED", instanceId)).steps).toMatchObject([
      { stepKey: "do:first", status: "completed" },
    ]);
  });

  test("stops at a checkpoint after the instance is terminated, even when the workflow catches it", async () => {
    const executedSteps: string[] = [];
    const harness = await createWorkflowsTestHarness({
      workflows: {
        TERMINATED: defineWorkflow(
          { name: "terminated-checkpoint-workflow", checkpoint: "step" },
          async (_event, step) => {
            await step.do("first", async () => {
              executedSteps.push("first");
              await harness.terminateInstance("TERMINATED", "terminated-checkpoint-1");
            });
            try {
              await step.do("second", () => {
                executedSteps.push("second");
              });
            } catch {
              await step.do("after caught conflict", () => {
                executedSteps.push("after caught conflict");
              });
            }
          },
        ),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("TERMINATED", {
      id: "terminated-checkpoint-1",
    });

    await expect(
      harness.tick({
        workflowName: "terminated-checkpoint-workflow",
        instanceId,
        reason: "create",
      }),
    ).resolves.toBe(0);

    expect(executedSteps).toEqual(["first"]);
    await expect(harness.getStatus("TERMINATED", instanceId)).resolves.toMatchObject({
      status: "terminated",
    });
    expect((await harness.getHistory("TERMINATED", instanceId)).steps).toEqual([]);
  });

  test("yields to a new tick once a tick runs past its checkpoint budget", async () => {
    const executedSteps: string[] = [];
    const harness = await createWorkflowsTestHarness({
      workflows: {
        BUDGETED: defineWorkflow(
          { name: "budgeted-checkpoint-workflow", checkpoint: "step" },
          async (_event, step) => {
            await step.do("slow", () => {
              executedSteps.push("slow");
              harness.clock.advanceBy("30 seconds");
            });
            await step.do("next", () => {
              executedSteps.push("next");
            });
          },
        ),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("BUDGETED", { id: "budgeted-1" });

    await harness.tick({
      workflowName: "budgeted-checkpoint-workflow",
      instanceId,
      reason: "create",
    });
    expect(executedSteps).toEqual(["slow"]);
    expect((await harness.getHistory("BUDGETED", instanceId)).steps).toMatchObject([
      { stepKey: "do:slow", status: "completed" },
    ]);

    await harness.tick({
      workflowName: "budgeted-checkpoint-workflow",
      instanceId,
      reason: "wake",
    });
    expect(executedSteps).toEqual(["slow", "next"]);
    await expect(harness.getStatus("BUDGETED", instanceId)).resolves.toMatchObject({
      status: "complete",
    });
  });

  test("replays generated UI results while preserving ordinary dataflow", async () => {
    const harness = await createWorkflowsTestHarness({
      workflows: { GENERATED_UI: DurableGeneratedUiWorkflow },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("GENERATED_UI", { id: "generated-ui-1" });

    await harness.runUntilIdle({
      workflowName: "durable-generated-ui",
      instanceId,
      reason: "create",
    });

    const waitingHistory = await harness.getHistory("GENERATED_UI", instanceId);
    expect(waitingHistory.steps.find((step) => step.stepKey === "do:build report")?.result).toEqual(
      generatedUiResult,
    );

    await harness.restart();
    harness.clock.advanceBy("1 hour");
    await harness.runUntilIdle({
      workflowName: "durable-generated-ui",
      instanceId,
      reason: "wake",
    });

    const status = await harness.getStatus("GENERATED_UI", instanceId);
    assert(status.status === "complete");
    expect(status.output).toEqual({ consumedRecordId: "record-24" });

    const completedHistory = await harness.getHistory("GENERATED_UI", instanceId);
    expect(
      completedHistory.steps.find((step) => step.stepKey === "do:build report")?.result,
    ).toEqual(generatedUiResult);
  });
});

/** Runs a tick as another process would: with its own record of the ticks it runs. */
async function tickInAnotherProcess<TRegistry extends WorkflowsRegistry>(
  harness: WorkflowsTestHarness<TRegistry>,
  payload: { workflowName: string; instanceId: string; reason: "create" | "wake" },
) {
  return await harness.fragment.inContext(async function () {
    return await runWorkflowsTick({
      handlerTx: this.handlerTx.bind(this),
      workflowsByName: harness.deps.workflowsByName,
      payload: {
        ...payload,
        instanceRef: buildScopedInstanceRowId(payload.workflowName, payload.instanceId),
        timestamp: harness.clock.now(),
        queuedByEarlierRunner: false,
      },
      createExecutionId: () => harness.runtime.random.uuid(),
      createEpoch: () => harness.runtime.random.uuid(),
      random: () => harness.runtime.random.float(),
      now: () => harness.clock.now(),
      runningTicks: new Set(),
      hook: null,
      // Another process has its own.
      stepEmissions: new BufferedPumpRegistry(),
    });
  });
}

/** A few macrotask turns, for a step to fall behind its siblings. */
async function lagBehind() {
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe("checkpointed ticks", () => {
  test("a late tick settles waits that fell due in the order they fell due", async () => {
    const harness = await createWorkflowsTestHarness({
      workflows: {
        RACE: defineWorkflow({ name: "overdue-race-workflow" }, async (_event, step) => {
          return await Promise.race([
            step.sleep("slow", "10 seconds").then(() => "slow"),
            step.sleep("fast", "1 second").then(() => "fast"),
          ]);
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("RACE", { id: "overdue-race-1" });
    await harness.tick({ workflowName: "overdue-race-workflow", instanceId, reason: "create" });

    // The tick that wakes the sleeps runs only once both are overdue.
    harness.clock.advanceBy("15 seconds");
    await harness.tick({ workflowName: "overdue-race-workflow", instanceId, reason: "wake" });

    await expect(harness.getStatus("RACE", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "fast",
    });
  });

  test("a late tick orders an event that arrived first before a deadline, while it consumes", async () => {
    const harness = await createWorkflowsTestHarness({
      workflows: {
        REPLY: defineWorkflow({ name: "reply-or-deadline-workflow" }, async (_event, step) => {
          return await Promise.race([
            step
              .waitForEvent("reply", {
                type: "reply",
                onConsume: async () => {
                  await lagBehind();
                },
              })
              .then(() => "reply"),
            step.sleep("deadline", "10 seconds").then(() => "deadline"),
          ]);
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("REPLY", { id: "reply-1" });
    const tick = (reason: "create" | "wake") =>
      harness.tick({ workflowName: "reply-or-deadline-workflow", instanceId, reason });
    await tick("create");

    // The reply arrives after a second, but no tick runs until both are due.
    await harness.sendEvent("REPLY", instanceId, {
      type: "reply",
      createdAt: new Date(harness.clock.now().getTime() + 1_000),
    });
    harness.clock.advanceBy("15 seconds");
    await tick("wake");

    await expect(harness.getStatus("REPLY", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "reply",
    });
  });

  test("waits that expired before their commit keep the moments they expired", async () => {
    const harness = await createWorkflowsTestHarness({
      workflows: {
        EXPIRED: defineWorkflow(
          { name: "expired-before-commit-workflow" },
          async (_event, step) => {
            const [winner] = await Promise.all([
              Promise.race([
                step.sleep("slow", "10 seconds").then(() => "slow"),
                step.sleep("fast", "1 second").then(() => "fast"),
              ]),
              step.do("hold the commit", () => {
                harness.clock.advanceBy("12 seconds");
              }),
            ]);
            return winner;
          },
        ),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("EXPIRED", { id: "expired-1" });
    const tick = (reason: "create" | "wake") =>
      harness.tick({ workflowName: "expired-before-commit-workflow", instanceId, reason });
    await tick("create");
    await tick("wake");

    await expect(harness.getStatus("EXPIRED", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "fast",
    });
  });

  test("a sleep beside a slow step falls due counting from when it started", async () => {
    const harness = await createWorkflowsTestHarness({
      workflows: {
        NAP: defineWorkflow({ name: "nap-beside-work-workflow" }, async (_event, step) => {
          const nap = step.sleep("nap", "10 seconds");
          await step.do("slow", async () => {
            harness.clock.advanceBy("8 seconds");
          });
          await nap;
          return "rested";
        }),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("NAP", { id: "nap-1" });
    await harness.tick({ workflowName: "nap-beside-work-workflow", instanceId, reason: "create" });

    harness.clock.advanceBy("2 seconds");
    await harness.tick({ workflowName: "nap-beside-work-workflow", instanceId, reason: "wake" });

    await expect(harness.getStatus("NAP", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "rested",
    });
  });

  test.each([
    {
      sender: "the workflow itself",
      send: async (tx: WorkflowStepTx) => {
        tx.workflowServiceCalls(() => [
          {
            type: "createEvent",
            workflowName: "cancellable-workflow",
            instanceId: "cancellable-1",
            eventId: "cancel-1",
            eventType: "cancel",
          },
        ]);
      },
    },
    {
      sender: "a raw insert of the workflow itself",
      send: async (tx: WorkflowStepTx) => {
        tx.mutate((ctx) => {
          ctx.forSchema(workflowsSchema).create("workflow_event", {
            instanceRef: buildScopedInstanceRowId("cancellable-workflow", "cancellable-1"),
            actor: "user",
            type: "cancel",
            payload: null,
            deliveredAt: null,
            consumedByStepKey: null,
          });
        });
      },
    },
    {
      sender: "someone else",
      send: async (_tx: WorkflowStepTx, sendEvent: () => Promise<unknown>) => {
        await sendEvent();
      },
    },
  ])("a checkpoint ends the tick once $sender sends the instance an event", async ({ send }) => {
    const harness = await createWorkflowsTestHarness({
      workflows: {
        CANCELLABLE: defineWorkflow(
          { name: "cancellable-workflow", checkpoint: "step" },
          async (_event, step) => {
            await step.do("request cancel", async (tx) => {
              await send(tx, async () =>
                harness.sendEvent("CANCELLABLE", "cancellable-1", { type: "cancel" }),
              );
            });
            return await Promise.race([
              step.waitForEvent("cancelled", { type: "cancel" }).then(() => "cancelled"),
              step.do("proceed", () => "go"),
            ]);
          },
        ),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("CANCELLABLE", { id: "cancellable-1" });

    await harness.tick({ workflowName: "cancellable-workflow", instanceId, reason: "create" });
    await harness.tick({ workflowName: "cancellable-workflow", instanceId, reason: "wake" });

    await expect(harness.getStatus("CANCELLABLE", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "cancelled",
    });
  });

  test("a wait that falls due while a checkpointed tick runs settles before the next step", async () => {
    const harness = await createWorkflowsTestHarness({
      workflows: {
        DEADLINE: defineWorkflow(
          { name: "deadline-during-checkpoint-workflow", checkpoint: "step" },
          async (_event, step) => {
            return await Promise.race([
              step.sleep("deadline", "1 second").then(() => "deadline"),
              (async () => {
                await step.do("slow", () => {
                  harness.clock.advanceBy("2 seconds");
                });
                await step.do("next", () => {});
                return "work";
              })(),
            ]);
          },
        ),
      },
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("DEADLINE", { id: "deadline-1" });

    await harness.runUntilIdle({
      workflowName: "deadline-during-checkpoint-workflow",
      instanceId,
      reason: "create",
    });

    await expect(harness.getStatus("DEADLINE", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "deadline",
    });
  });

  test("another process's tick cannot commit a rival race winner beside a checkpoint", async () => {
    const release = Promise.withResolvers<void>();
    const calls = { left: 0, right: 0, after: 0 };
    const workflows = {
      RIVALS: defineWorkflow(
        { name: "rival-checkpoints-workflow", checkpoint: "step" },
        async (_event, step) => {
          const winner = await Promise.race([
            step.do("left", async () => {
              calls.left += 1;
              if (calls.left > 1) {
                await lagBehind();
              }
              return "left";
            }),
            step.do("right", async () => {
              calls.right += 1;
              if (calls.right === 1) {
                await release.promise;
              }
              return "right";
            }),
          ]);
          await step.do("after", async () => {
            calls.after += 1;
            if (calls.after === 1) {
              await release.promise;
            }
          });
          return winner;
        },
      ),
    };
    const harness = await createWorkflowsTestHarness({
      workflows,
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("RIVALS", { id: "rivals-1" });
    const payload = {
      workflowName: "rival-checkpoints-workflow",
      instanceId,
      reason: "create",
    } as const;

    // Two processes read the same steps. In the first "left" wins, in the second "right" does,
    // and each checkpoints its winner before running "after".
    const firstTick = harness.tick(payload);
    await tickInAnotherProcess(harness, payload);
    release.resolve();
    await firstTick;

    const [steps] = await harness.db
      .createUnitOfWork("read-rival-steps")
      .forSchema(workflowsSchema)
      .find("workflow_step", (b) => b.whereIndex("primary"))
      .executeRetrieve();
    const winners = steps.filter((committed) => committed.settledOrder === 0);
    expect(winners.map((committed) => committed.stepKey)).toEqual(["do:left"]);
    await expect(harness.getStatus("RIVALS", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "left",
    });
  });

  test("a redelivered hook resumes a tick that stopped after checkpointing a race winner", async () => {
    const release = Promise.withResolvers<void>();
    const afterStarted = Promise.withResolvers<void>();
    let afterCalls = 0;
    const workflows = {
      RACED: defineWorkflow(
        { name: "raced-checkpoint-workflow", checkpoint: "step" },
        async (_event, step) => {
          const winner = await Promise.race([
            step.sleep("deadline", "1 second").then(() => "deadline"),
            step.waitForEvent("reply", { type: "reply" }).then(() => "reply"),
          ]);
          await step.do("after", async () => {
            afterCalls += 1;
            if (afterCalls === 1) {
              afterStarted.resolve();
              // Stands in for a runner that died here.
              await release.promise;
            }
          });
          return winner;
        },
      ),
    };
    const harness = await createWorkflowsTestHarness({
      workflows,
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("RACED", { id: "raced-1" });
    const payload = { workflowName: "raced-checkpoint-workflow", instanceId } as const;
    await harness.tick({ ...payload, reason: "create" });

    harness.clock.advanceBy("1 second");
    const strandedTick = harness.tick({ ...payload, reason: "wake" });
    await afterStarted.promise;
    // The only step still waiting is the race's loser, which no event will move.
    await tickInAnotherProcess(harness, { ...payload, reason: "wake" });

    await expect(harness.getStatus("RACED", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "deadline",
    });
    release.resolve();
    await strandedTick;
  });

  test("a redelivered hook resumes a tick that stopped after a checkpoint", async () => {
    const release = Promise.withResolvers<void>();
    const secondStarted = Promise.withResolvers<void>();
    const calls = { first: 0, second: 0 };
    const workflows = {
      RESUMED: defineWorkflow(
        { name: "resumed-checkpoint-workflow", checkpoint: "step" },
        async (_event, step) => {
          await step.do("first", () => {
            calls.first += 1;
          });
          await step.do("second", async () => {
            calls.second += 1;
            if (calls.second === 1) {
              secondStarted.resolve();
              // Stands in for a runner that died here.
              await release.promise;
            }
          });
          return "done";
        },
      ),
    };
    const harness = await createWorkflowsTestHarness({
      workflows,
      adapter: { type: "in-memory" },
      testBuilder: buildDatabaseFragmentsTest(),
      autoTickHooks: false,
    });
    const instanceId = await harness.createInstance("RESUMED", { id: "resumed-1" });
    const payload = {
      workflowName: "resumed-checkpoint-workflow",
      instanceId,
      reason: "create",
    } as const;

    const strandedTick = harness.tick(payload);
    await secondStarted.promise;
    await tickInAnotherProcess(harness, payload);

    await expect(harness.getStatus("RESUMED", instanceId)).resolves.toMatchObject({
      status: "complete",
      output: "done",
    });
    assert(calls.first === 1);
    release.resolve();
    await strandedTick;
  });
});
