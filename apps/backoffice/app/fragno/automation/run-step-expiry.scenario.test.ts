import { expect, test, assert } from "vitest";

import type { AutomationEvent } from "@leyway/api/v0/events";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";

import { createBackofficeSystemExecution } from "@/backoffice-runtime/context";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { CODEMODE_WORKFLOW } from "@/fragno/automation/engine/codemode-invocation";
import { readAutomationReplica, replayAutomationOutbox } from "@/fragno/automation/lofi/testing";
import {
  backofficeFiles,
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";

import { ApiObject } from "../../../workers/api-object";
import { AuthObject } from "../../../workers/auth-object";
import { AutomationsObject } from "../../../workers/automations-object";
import { BillingObject } from "../../../workers/billing-object";
import { CodemodeObject } from "../../../workers/codemode-object";
import { OverridesObject } from "../../../workers/overrides-object";

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  BILLING: (input) => new BillingObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  OVERRIDES: (input) => new OverridesObject(input),
  MCP: null,
  TELEGRAM: null,
  UPLOAD: null,
} satisfies LocalBackofficeObjects;

const orgScope = { kind: "org", orgId: "org-1", jurisdiction: null } as const;

const files = backofficeFiles.custom({
  workspace: {
    "automations/greet.workflow.js": `export default defineWorkflow({ name: "greet" }, async (event, step) =>
  await step.do("greet", async () => "hello " + event.payload.name));`,
    "automations/approve.workflow.js": `export default defineWorkflow({ name: "approve" }, async (event, step) => {
  await step.do("ask", async () => "asked");
  await step.waitForEvent("approval", { type: "approved" });
});`,
  },
});

/** Greets whoever ordered, once per name. */
const greetRoute = {
  orgId: "org-1",
  id: "greet",
  name: "Greet whoever orders",
  enabled: true,
  priority: 10,
  trigger: { kind: "event", source: "shop", eventType: "order.placed", matcher: null },
  action: {
    kind: "start_workflow",
    authority: { kind: "organization-automation", grants: [] },
    workflowScriptPath: "/workspace/automations/greet.workflow.js",
    instanceIdTemplate: "greet-${event.payload.name}",
    existingRun: "keep",
  },
} as const;

function orderPlaced(id: string, name: string): AutomationEvent {
  return {
    id,
    scopeRestriction: null,
    allocation: UNALLOCATED,
    scope: orgScope,
    source: "shop",
    eventType: "order.placed",
    occurredAt: "2026-01-01T00:00:00.000Z",
    sequence: null,
    payload: { name },
    actors: createBackofficeSystemExecution(orgScope).actors,
    subject: { scope: orgScope },
    causation: { kind: "origin" },
  };
}

/** What the organization's browser shows of a run: its outcome, and the steps it recorded. */
async function shownRun(ctx: BackofficeScenarioContext, instanceId: string) {
  const replica = ctx.lofi.automations.forOrg("org-1");
  await replica.drain();
  const [run] = await readAutomationReplica(replica.replica, "workflowRuns", {
    type: "instance",
    workflowName: CODEMODE_WORKFLOW,
    instanceId,
  });
  return run
    ? {
        status: run.status,
        runGeneration: run.runGeneration,
        output: run.output,
        steps: run.workflowSteps.map(({ name }) => name),
      }
    : null;
}

const context = { execution: createBackofficeSystemExecution(orgScope), propagationContext: null };

function workflowsRequest(path: string, body: unknown = null) {
  return new Request(
    `https://automations.test/api/workflows/${CODEMODE_WORKFLOW}/instances/${path}`,
    body === null
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
  );
}

/** What the server keeps of a run. */
async function storedRun(ctx: BackofficeScenarioContext, instanceId: string) {
  const response = await ctx.runtime.objects.automations
    .for(orgScope)
    .http.fetchAuthorized(workflowsRequest(instanceId), context);
  const { details } = await response.json<{
    details: { status: string; runGeneration: number };
  }>();
  return { status: details.status, runGeneration: details.runGeneration };
}

test("a run leaves browsers 30 days after it finished, and the server keeps it", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "old greetings leave browsers",
      files,
      setup: ({ given }) => [
        given.featureFlag({ scope: orgScope, key: "run-expiry", enabled: true }),
        given.organization.exists({ id: "org-1", name: "Ada Labs" }),
        given.router.route(greetRoute),
      ],
      steps: ({ when, then, runner }) => [
        when.automation.ingestEvent(orderPlaced("order-1", "Ada")),
        when.workflow.createInstance({
          orgId: "org-1",
          instanceId: "approve-1",
          path: "/workspace/automations/approve.workflow.js",
          event: orderPlaced("order-2", "Grace"),
        }),
        when.time.advance("29 days"),
        runner.restartObject({ binding: "AUTOMATIONS", scope: orgScope }),
        runner.drain(),
        then.assert("nothing expires before its 30 days are up", async (ctx) => {
          expect(await shownRun(ctx, "greet-Ada")).toEqual({
            status: "complete",
            runGeneration: 1,
            output: "hello Ada",
            steps: ["greet"],
          });
        }),
        when.time.advance("2 days"),
        when.automation.ingestEvent(orderPlaced("order-3", "Linus")),
        then.assert(
          "the old run leaves the browser and its download, and stays on the server",
          async (ctx) => {
            expect(await shownRun(ctx, "greet-Ada")).toBeNull();
            expect(await storedRun(ctx, "greet-Ada")).toEqual({
              status: "complete",
              runGeneration: 1,
            });
            // A new run, and a run still waiting however old, stay.
            expect(await shownRun(ctx, "greet-Linus")).toMatchObject({ steps: ["greet"] });
            expect(await shownRun(ctx, "approve-1")).toMatchObject({
              status: "waiting",
              steps: ["ask", "approval"],
            });

            const operations = await replayAutomationOutbox(ctx, orgScope);
            const expiredIds = new Set(
              operations
                .filter(({ op }) => op === "truncate")
                .flatMap(({ externalIds }) => externalIds ?? []),
            );
            const downloaded = operations.filter(
              ({ op, externalId }) => op !== "truncate" && expiredIds.has(externalId ?? ""),
            );
            assert(
              operations.some(
                ({ op, table }) => op === "truncate" && table === "workflow_instance",
              ),
            );
            expect(downloaded).toEqual([]);
            // Nor does the browser download the sweeps' own bookkeeping.
            expect(operations.filter(({ table }) => table === "run_step_expiry")).toEqual([]);
          },
        ),
        // The server still holds the run's ID, so the route still greets Ada only once.
        when.automation.ingestEvent(orderPlaced("order-4", "Ada")),
        then.assert("a keyed run that left browsers is not started again", async (ctx) => {
          expect(await storedRun(ctx, "greet-Ada")).toEqual({
            status: "complete",
            runGeneration: 1,
          });
          expect(await shownRun(ctx, "greet-Ada")).toBeNull();
        }),
        then.assert("restarting it brings it back to browsers", async (ctx) => {
          const response = await ctx.runtime.objects.automations.for(orgScope).http.fetchAuthorized(
            workflowsRequest("greet-Ada/restart-or-create", {
              create: {},
              restart: { precondition: { status: { in: ["complete"] } } },
            }),
            context,
          );
          assert(response.status === 200);
        }),
        when.time.advance("1 second"),
        then.assert("the restarted run shows with its new steps", async (ctx) => {
          expect(await shownRun(ctx, "greet-Ada")).toEqual({
            status: "complete",
            runGeneration: 2,
            output: "hello Ada",
            steps: ["greet"],
          });
        }),
        then.hooks.noFailed({ orgId: "org-1", objects: ["automations", "workflows"] }),
      ],
    }),
  );
});

test("runs expire only where the run-expiry flag is on", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "old greetings leave browsers once the flag is on",
      files,
      setup: ({ given }) => [
        given.organization.exists({ id: "org-1", name: "Ada Labs" }),
        given.router.route(greetRoute),
      ],
      steps: ({ given, when, then }) => [
        when.automation.ingestEvent(orderPlaced("order-1", "Ada")),
        when.time.advance("31 days"),
        when.automation.ingestEvent(orderPlaced("order-2", "Grace")),
        then.assert("with the flag off, the old run keeps its steps", async (ctx) => {
          expect(await shownRun(ctx, "greet-Ada")).toMatchObject({ steps: ["greet"] });
        }),
        given.featureFlag({ scope: orgScope, key: "run-expiry", enabled: true }),
        when.time.advance("1 day"),
        when.automation.ingestEvent(orderPlaced("order-3", "Linus")),
        then.assert("within a day of the flag turning on, it leaves", async (ctx) => {
          expect(await shownRun(ctx, "greet-Ada")).toBeNull();
          expect(await shownRun(ctx, "greet-Grace")).toMatchObject({ steps: ["greet"] });
        }),
        then.hooks.noFailed({ orgId: "org-1", objects: ["automations", "workflows"] }),
      ],
    }),
  );
});
