import { beforeAll, afterAll, expect, test } from "vitest";

import { createCodemodeNodeExecutor } from "@fragno-dev/codemode/remote/codemode-node-executor";
import { createCodemodeTestServer } from "@fragno-dev/codemode/testing/codemode-test-server";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { createBackofficeSystemExecution } from "@/backoffice-runtime/context";
import { createNodeBackofficeRuntimeConfiguration } from "@/backoffice-runtime/node/node-runtime-env";
import {
  backofficeFiles,
  defineBackofficeScenario,
  runBackofficeScenario,
} from "@/fragno/automation/scenario";

const scenarioObjects = allLocalObjects;

let server: Awaited<ReturnType<typeof createCodemodeTestServer>>;
beforeAll(async () => {
  server = await createCodemodeTestServer();
});
afterAll(async () => {
  await server?.close();
});

test("Node runs checkpointed workflow codemode through a Worker WebSocket without repeating steps", async () => {
  const { runtimeEnv: env } = createNodeBackofficeRuntimeConfiguration({
    bridgeUrl: server.url,
    bridgeApiKey: server.apiKey,
    env: {},
  });
  const scope = { kind: "org" as const, orgId: "org-1", jurisdiction: null };
  const execution = createBackofficeSystemExecution(scope);
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "Node checkpointed workflow through an ordinary Worker socket",
      env,
      files: backofficeFiles.custom({
        workspace: {
          "automations/remote-checkpointed.workflow.js": `export default defineWorkflow(
        { name: "remote-checkpointed", checkpoint: "step" },
        async (_event, step) => {
          const first = await step.do("first", async () => {
            const previous = await context.current.store.get({ key: "checkpoint-count" });
            const count = Number(previous?.value ?? 0) + 1;
            await context.current.store.set({ key: "checkpoint-count", value: String(count) });
            return count;
          });
          const second = await step.do("second", async () => first + 1);
          return await step.do("third", async () => second + 1);
        },
      );`,
        },
      }),
      setup: ({ given }) => [given.organization.exists({ id: "org-1", name: "Ada Labs" })],
      steps: ({ when, then }) => [
        when.workflow.createInstance({
          orgId: "org-1",
          path: "/workspace/automations/remote-checkpointed.workflow.js",
          remoteWorkflowName: "remote-checkpointed",
          instanceId: "remote-checkpointed-1",
          event: {
            id: "remote-event",
            scopeRestriction: null,
            allocation: UNALLOCATED,
            scope,
            source: "scenario",
            eventType: "remote.workflow.requested",
            occurredAt: "2026-09-29T00:00:00.000Z",
            sequence: null,
            payload: {},
            actors: execution.actors,
            causation: { kind: "origin" },
          },
        }),
        then.workflow.instance({
          remoteWorkflowName: "remote-checkpointed",
          instanceId: "remote-checkpointed-1",
          status: "complete",
          output: 3,
        }),
        then.workflow.steps({
          remoteWorkflowName: "remote-checkpointed",
          instanceId: "remote-checkpointed-1",
          include: ["first", "second", "third"],
        }),
        when.codemode.run({
          scope: { kind: "org", orgId: "org-1", jurisdiction: null },
          code: 'async () => await context.current.store.get({ key: "checkpoint-count" })',
        }),
        then.assert("completed step did not repeat its mutation during replay", (ctx) => {
          expect(ctx.codemodeRuns.at(-1)?.result.result).toMatchObject({ value: "1" });
        }),
      ],
    }),
  );
});

test("remote event consumption and sleep resume with Date values intact", async () => {
  const { runtimeEnv: env } = createNodeBackofficeRuntimeConfiguration({
    bridgeUrl: server.url,
    bridgeApiKey: server.apiKey,
    env: {},
  });
  const scope = { kind: "org" as const, orgId: "org-1", jurisdiction: null };
  const execution = createBackofficeSystemExecution(scope);
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "remote wait, onConsume, and sleep",
      env,
      files: backofficeFiles.custom({
        workspace: {
          "automations/remote-wait.workflow.js": `export default defineWorkflow({ name: "remote-wait" }, async (event, step) => {
        const received = await step.waitForEvent("ready", { type: "ready", onConsume: async (tx, received) => {
          tx.emit({ timestamp: received.timestamp.toISOString() });
        } });
        await step.sleepUntil("cooldown", new Date(event.timestamp.getTime() + 1000));
        return await step.do("save", async () => {
          await context.current.store.set({ key: "event-value", value: received.payload.value });
          return { value: received.payload.value, preservedDate: received.timestamp instanceof Date };
        });
      });`,
        },
      }),
      setup: ({ given }) => [given.organization.exists({ id: "org-1", name: "Ada Labs" })],
      steps: ({ when, then }) => [
        when.workflow.createInstance({
          orgId: "org-1",
          path: "/workspace/automations/remote-wait.workflow.js",
          remoteWorkflowName: "remote-wait",
          instanceId: "remote-wait-1",
          event: {
            id: "wait-event",
            scopeRestriction: null,
            allocation: UNALLOCATED,
            scope,
            source: "scenario",
            eventType: "remote.wait.requested",
            occurredAt: "2026-09-29T00:00:00Z",
            sequence: null,
            payload: {},
            actors: execution.actors,
            causation: { kind: "origin" },
          },
        }),
        then.workflow.instance({
          remoteWorkflowName: "remote-wait",
          instanceId: "remote-wait-1",
          status: "waiting",
          waitingFor: "ready",
        }),
        when.workflow.sendEvent({
          orgId: "org-1",
          instanceId: "remote-wait-1",
          type: "ready",
          payload: { value: "delivered" },
        }),
        when.time.advance("2 seconds"),
        then.workflow.instance({
          remoteWorkflowName: "remote-wait",
          instanceId: "remote-wait-1",
          status: "complete",
          output: { value: "delivered", preservedDate: true },
        }),
        then.store.entry({ orgId: "org-1", key: "event-value", value: "delivered" }),
      ],
    }),
  );
});

test("interruption preserves host retry scheduling without falsely committing tool effects", async () => {
  const execute = createCodemodeNodeExecutor(server);
  const scope = { kind: "org" as const, orgId: "org-1", jurisdiction: null };
  const execution = createBackofficeSystemExecution(scope);
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "interrupted step retries through the Node runner",
      env: {
        codemode: (activation, host) =>
          execute(
            activation.kind === "module-build" ? activation : { ...activation, timeoutMs: 750 },
            host,
          ),
      },
      files: backofficeFiles.custom({
        workspace: {
          "automations/remote-interrupted.workflow.js": `export default defineWorkflow({ name: "remote-interrupted" }, async (_event, step) => {
        return await step.do("interrupted", { retries: { limit: 1, delay: "1 second" } }, async () => {
          const previous = await context.current.store.get({ key: "interrupted-effects" });
          await context.current.store.set({ key: "interrupted-effects", value: String(Number(previous?.value ?? 0) + 1) });
          await new Promise(() => {});
          return "must not commit";
        });
      });`,
        },
      }),
      setup: ({ given }) => [given.organization.exists({ id: "org-1", name: "Ada Labs" })],
      steps: ({ when, then }) => [
        when.workflow.createInstance({
          orgId: "org-1",
          path: "/workspace/automations/remote-interrupted.workflow.js",
          remoteWorkflowName: "remote-interrupted",
          instanceId: "remote-interrupted-1",
          event: {
            id: "interrupted-event",
            scopeRestriction: null,
            allocation: UNALLOCATED,
            scope,
            source: "scenario",
            eventType: "remote.interrupted.requested",
            occurredAt: "2026-09-29T00:00:00Z",
            sequence: null,
            payload: {},
            actors: execution.actors,
            causation: { kind: "origin" },
          },
        }),
        then.store.entry({ orgId: "org-1", key: "interrupted-effects", value: "1" }),
        // The timed-out attempt follows the step's own retry delay.
        when.time.advance("2 seconds"),
        then.store.entry({ orgId: "org-1", key: "interrupted-effects", value: "2" }),
        // The second timeout exhausts the step; the interrupted tick runs again, and the workflow
        // code sees the step's failure.
        when.time.advance("1 minute"),
        then.workflow.instance({
          remoteWorkflowName: "remote-interrupted",
          instanceId: "remote-interrupted-1",
          status: "errored",
        }),
        then.store.entry({ orgId: "org-1", key: "interrupted-effects", value: "2" }),
      ],
      options: { allowErroredWorkflows: true },
    }),
  );
});

test("a step may outlast the drain timeout while its sibling sleeps", async () => {
  const hostDrainTimeoutMs = 250;
  const scope = { kind: "org" as const, orgId: "org-1", jurisdiction: null };
  const execution = createBackofficeSystemExecution(scope);
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "a step outlasts the drain timeout beside a sleeping sibling",
      env: { codemode: createCodemodeNodeExecutor(server, { hostDrainTimeoutMs }) },
      files: backofficeFiles.custom({
        workspace: {
          // The sleep leaves the tick nothing else to wait for while "slow" runs on past the host's
          // drain timeout, then calls tools.
          "automations/remote-side-by-side.workflow.js": `export default defineWorkflow({ name: "remote-side-by-side" }, async (_event, step) => {
        return await Promise.all([
          step.sleep("nap", "1 minute").then(() => "rested"),
          step.do("slow", async () => {
            await new Promise((resolve) => setTimeout(resolve, ${hostDrainTimeoutMs + 750}));
            const previous = await context.current.store.get({ key: "slow-runs" });
            await context.current.store.set({ key: "slow-runs", value: String(Number(previous?.value ?? 0) + 1) });
            return "slow";
          }),
        ]);
      });`,
        },
      }),
      setup: ({ given }) => [given.organization.exists({ id: "org-1", name: "Ada Labs" })],
      steps: ({ when, then }) => [
        when.workflow.createInstance({
          orgId: "org-1",
          path: "/workspace/automations/remote-side-by-side.workflow.js",
          remoteWorkflowName: "remote-side-by-side",
          instanceId: "remote-side-by-side-1",
          event: {
            id: "side-by-side-event",
            scopeRestriction: null,
            allocation: UNALLOCATED,
            scope,
            source: "scenario",
            eventType: "remote.side-by-side.requested",
            occurredAt: "2026-09-29T00:00:00Z",
            sequence: null,
            payload: {},
            actors: execution.actors,
            causation: { kind: "origin" },
          },
        }),
        then.workflow.instance({
          remoteWorkflowName: "remote-side-by-side",
          instanceId: "remote-side-by-side-1",
          status: "waiting",
        }),
        then.store.entry({ orgId: "org-1", key: "slow-runs", value: "1" }),
        when.time.advance("1 minute"),
        then.workflow.instance({
          remoteWorkflowName: "remote-side-by-side",
          instanceId: "remote-side-by-side-1",
          status: "complete",
          output: ["rested", "slow"],
        }),
        then.store.entry({ orgId: "org-1", key: "slow-runs", value: "1" }),
      ],
    }),
  );
});

test("permanent guest failures bypass the real Node runner's configured retry policy", async () => {
  const { runtimeEnv: env } = createNodeBackofficeRuntimeConfiguration({
    bridgeUrl: server.url,
    bridgeApiKey: server.apiKey,
    env: {},
  });
  const scope = { kind: "org" as const, orgId: "org-1", jurisdiction: null };
  const execution = createBackofficeSystemExecution(scope);
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "Cap'n Web preserves non-retryable callback outcomes",
      env,
      files: backofficeFiles.custom({
        workspace: {
          "automations/remote-permanent.workflow.js": `export default defineWorkflow({ name: "remote-permanent" }, async (_event, step) => {
        return await step.do("permanent", { retries: { limit: 3, delay: "1 second" } }, async () => {
          const previous = await context.current.store.get({ key: "permanent-attempts" });
          await context.current.store.set({ key: "permanent-attempts", value: String(Number(previous?.value ?? 0) + 1) });
          const error = new Error("permanent rejection");
          error.name = "NonRetryableError";
          throw error;
        });
      });`,
        },
      }),
      setup: ({ given }) => [given.organization.exists({ id: "org-1", name: "Ada Labs" })],
      steps: ({ when, then }) => [
        when.workflow.createInstance({
          orgId: "org-1",
          path: "/workspace/automations/remote-permanent.workflow.js",
          remoteWorkflowName: "remote-permanent",
          instanceId: "remote-permanent-1",
          event: {
            id: "permanent-event",
            scope,
            scopeRestriction: null,
            allocation: UNALLOCATED,
            source: "scenario",
            eventType: "remote.permanent.requested",
            occurredAt: "2026-10-05T00:00:00Z",
            sequence: null,
            payload: {},
            actors: execution.actors,
            causation: { kind: "origin" },
          },
        }),
        then.workflow.instance({
          remoteWorkflowName: "remote-permanent",
          instanceId: "remote-permanent-1",
          status: "errored",
        }),
        when.time.advance("5 seconds"),
        then.store.entry({ orgId: "org-1", key: "permanent-attempts", value: "1" }),
      ],
      options: { allowErroredWorkflows: true },
    }),
  );
});
