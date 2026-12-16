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

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  BILLING: (input) => new BillingObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  MCP: null,
  TELEGRAM: null,
  UPLOAD: null,
} satisfies LocalBackofficeObjects;

const orgScope = { kind: "org", orgId: "org-1", jurisdiction: null } as const;
const WORKFLOW_PATH = "/workspace/automations/greet.workflow.js";
// Marks the program's source, to count where a browser downloads it.
const SOURCE_MARKER = "greets-whoever-ordered";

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

test("runs of one program share it, so a browser downloads it once", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "three greetings from one saved workflow",
      files: backofficeFiles.custom({
        workspace: {
          "automations/greet.workflow.js": `// ${SOURCE_MARKER}
export default defineWorkflow({ name: "greet" }, async (event, step) =>
  await step.do("greet", async () => "hello " + (event.payload.name ?? "everyone")));`,
        },
      }),
      setup: ({ given }) => [
        given.organization.exists({ id: "org-1", name: "Ada Labs" }),
        given.router.route({
          orgId: "org-1",
          id: "greet",
          name: "Greet whoever orders",
          enabled: true,
          priority: 10,
          trigger: { kind: "event", source: "shop", eventType: "order.placed", matcher: null },
          action: {
            kind: "start_workflow",
            authority: { kind: "organization-automation", grants: [] },
            workflowScriptPath: WORKFLOW_PATH,
            instanceIdTemplate: "greet-${event.id}",
            existingRun: "keep",
          },
        }),
      ],
      steps: ({ when, then }) => [
        when.automation.ingestEvent(orderPlaced("order-1", "Ada")),
        when.automation.ingestEvent(orderPlaced("order-2", "Grace")),
        when.workflow.createInstance({
          orgId: "org-1",
          instanceId: "greet-by-hand",
          path: WORKFLOW_PATH,
          event: orderPlaced("order-3", "Linus"),
        }),
        then.assert("each run greets, drawn from the program they share", async (ctx) => {
          const replica = ctx.lofi.automations.forOrg("org-1");
          await replica.drain();
          const runs = await Promise.all(
            ["greet-order-1", "greet-order-2", "greet-by-hand"].map(async (instanceId) => {
              const [run] = await readAutomationReplica(replica.replica, "workflowRuns", {
                type: "instance",
                workflowName: "codemode-script",
                instanceId,
              });
              return {
                status: run?.status,
                output: run?.output,
                drawn: run?.codemode?.code?.includes(SOURCE_MARKER),
              };
            }),
          );
          expect(runs).toEqual([
            { status: "complete", output: "hello Ada", drawn: true },
            { status: "complete", output: "hello Grace", drawn: true },
            { status: "complete", output: "hello Linus", drawn: true },
          ]);

          const operations = await replayAutomationOutbox(ctx, orgScope);
          const withSource = operations.filter((operation) =>
            JSON.stringify(operation).includes(SOURCE_MARKER),
          );
          expect(withSource.map(({ op, table }) => `${op} ${table}`)).toEqual([
            "create codemode_workflow_program",
          ]);
        }),
      ],
    }),
  );
});

const GREET_SOURCE = `// ${SOURCE_MARKER}
export default defineWorkflow({ name: "greet" }, async () => "hello");`;

/** A request to the workflows API for Codemode runs. */
function codemodeRunRequest(path: string, body: unknown) {
  return new Request(`https://automations.test/api/workflows/${CODEMODE_WORKFLOW}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function manualRun(program: unknown, trigger: unknown = { type: "manual", payload: {} }) {
  return { program, trigger, replyTo: null };
}

const wholeProgram = {
  filename: WORKFLOW_PATH,
  modules: { [WORKFLOW_PATH]: GREET_SOURCE },
  dependencies: {},
  workflowName: "greet",
};

test("the workflows API takes whole programs, and stores none for a request it rejects", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "rejected Codemode runs",
      setup: ({ given }) => [given.organization.exists({ id: "org-1", name: "Ada Labs" })],
      steps: ({ then }) => [
        then.assert("each request is rejected, and nothing reaches a browser", async (ctx) => {
          const automations = ctx.runtime.objects.automations.for(orgScope);
          const context = {
            execution: createBackofficeSystemExecution(orgScope),
            propagationContext: null,
          };
          const rejected = [
            // Only the Automations object names stored programs.
            codemodeRunRequest("/instances", {
              id: "named-program",
              remoteWorkflowName: "greet",
              params: manualRun({ filename: WORKFLOW_PATH, workflowName: "greet", programId: "x" }),
            }),
            codemodeRunRequest("/instances", {
              id: "bad-trigger",
              remoteWorkflowName: "greet",
              params: manualRun(wholeProgram, { type: "telepathy" }),
            }),
            // A batch is rejected whole when any run in it is invalid.
            codemodeRunRequest("/instances/batch", {
              remoteWorkflowName: "greet",
              instances: [
                { id: "good-run", params: manualRun(wholeProgram) },
                { id: "bad-run", params: manualRun(wholeProgram, { type: "telepathy" }) },
              ],
            }),
          ];
          const responses = [];
          for (const request of rejected) {
            const response = await automations.http.fetchAuthorized(request, context);
            responses.push({ status: response.status, body: await response.json() });
          }
          expect(responses).toEqual(
            rejected.map(() => ({
              status: 400,
              body: { message: "Invalid workflow params", code: "WORKFLOW_PARAMS_INVALID" },
            })),
          );

          const operations = await replayAutomationOutbox(ctx, orgScope);
          expect(
            operations.filter(({ table }) =>
              ["codemode_workflow_program", "workflow_instance"].includes(table),
            ),
          ).toEqual([]);
        }),
      ],
    }),
  );
});

test("the workflows API stores a program once, however its modules are listed, and only with a run it creates", async () => {
  const helperPath = "/workspace/automations/helper.js";
  const helperSource = "export const unused = true;";
  const context = {
    execution: createBackofficeSystemExecution(orgScope),
    propagationContext: null,
  };
  const statusOf = async (ctx: BackofficeScenarioContext, instanceId: string) => {
    const response = await ctx.runtime.objects.automations
      .for(orgScope)
      .http.fetchAuthorized(
        new Request(
          `https://automations.test/api/workflows/${CODEMODE_WORKFLOW}/instances/${instanceId}`,
        ),
        context,
      );
    const { details } = await response.json<{
      details: { status: string; runGeneration: number };
    }>();
    return { status: details.status, runGeneration: details.runGeneration };
  };

  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "one program, listed two ways, restarted",
      setup: ({ given }) => [given.organization.exists({ id: "org-1", name: "Ada Labs" })],
      steps: ({ when, then }) => [
        then.assert("both runs start", async (ctx) => {
          const automations = ctx.runtime.objects.automations.for(orgScope);
          const listings = [
            { [WORKFLOW_PATH]: GREET_SOURCE, [helperPath]: helperSource },
            { [helperPath]: helperSource, [WORKFLOW_PATH]: GREET_SOURCE },
          ];
          const statuses = [];
          for (const [index, modules] of listings.entries()) {
            const response = await automations.http.fetchAuthorized(
              codemodeRunRequest("/instances", {
                id: `greet-${index}`,
                remoteWorkflowName: "greet",
                params: manualRun({ ...wholeProgram, modules }),
              }),
              context,
            );
            statuses.push(response.status);
          }
          expect(statuses).toEqual([200, 200]);
        }),
        when.time.advance("1 second"),
        then.assert(
          "a restart runs the program again, ignoring the params it was sent",
          async (ctx) => {
            expect(await statusOf(ctx, "greet-0")).toEqual({
              status: "complete",
              runGeneration: 1,
            });
            const automations = ctx.runtime.objects.automations.for(orgScope);
            const restart = await automations.http.fetchAuthorized(
              codemodeRunRequest("/instances/greet-0/restart-or-create", {
                create: { params: {} },
                restart: { precondition: { status: { in: ["complete"] } } },
              }),
              context,
            );
            assert(restart.status === 200);
            // A run that exists is returned as it is, and its program sent along is not stored.
            const existing = await automations.http.fetchAuthorized(
              codemodeRunRequest("/instances", {
                id: "greet-1",
                remoteWorkflowName: "greet",
                params: manualRun({
                  ...wholeProgram,
                  modules: { [WORKFLOW_PATH]: `${GREET_SOURCE}\n` },
                }),
              }),
              context,
            );
            assert(existing.status === 200);
          },
        ),
        when.time.advance("1 second"),
        then.assert("the restarted run completes, and the program was stored once", async (ctx) => {
          expect(await statusOf(ctx, "greet-0")).toEqual({ status: "complete", runGeneration: 2 });
          expect(await statusOf(ctx, "greet-1")).toEqual({ status: "complete", runGeneration: 1 });
          const operations = await replayAutomationOutbox(ctx, orgScope);
          expect(
            operations
              .filter(({ table }) => table === "codemode_workflow_program")
              .map(({ op }) => op),
          ).toEqual(["create"]);
        }),
      ],
    }),
  );
});
