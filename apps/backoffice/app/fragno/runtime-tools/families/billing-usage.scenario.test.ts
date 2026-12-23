import { afterAll, beforeAll, assert, expect, test } from "vitest";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createCodemodeNodeExecutor } from "@fragno-dev/codemode/remote/codemode-node-executor";
import { createCodemodeTestServer } from "@fragno-dev/codemode/testing/codemode-test-server";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import { allBackofficePermissionRequirements } from "@leyway/api/v0/shared/permissions";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import {
  backofficeExecutionScopeRestriction,
  createBackofficeUserExecution,
} from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { allocateToWorkflowRun } from "@/fragno/billing/workflow-allocation";
import { createBackofficeAgentContext } from "@/fragno/pi/agent/backoffice-agent-context";
import { createCodemodeTool } from "@/fragno/pi/extensions/backoffice/codemode-tool";
import { createInteractiveBashHost } from "@/fragno/runtime-tools/automation-host";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";

let server: Awaited<ReturnType<typeof createCodemodeTestServer>>;
beforeAll(async () => {
  server = await createCodemodeTestServer();
});
afterAll(async () => {
  await server?.close();
});

const acme = { kind: "org", orgId: "acme", jurisdiction: null } as const;
const globex = { kind: "org", orgId: "globex", jurisdiction: null } as const;
const website = { kind: "project", owner: acme, projectId: "website" } as const;
const bookkeeping = { kind: "app", owner: acme, appId: "bookkeeping" } as const;
// A month gone by, so the reads' own codemode runs, recorded this month, are not in it.
const period = "2026-11";
const occurredAt = "2026-11-16T09:30:00.000Z";

/** An AI charge of `nanoUsd`, of one kind of work. */
function aiCost(kind: "ai.cost.agents" | "ai.cost.models", nanoUsd: number) {
  return [
    { meter: "ai.cost.total", unit: "nano-usd", quantity: nanoUsd },
    { meter: kind, unit: "nano-usd", quantity: nanoUsd },
  ];
}

/** Runs `code` as the assistant of `userId`, in `scope`. */
async function asAssistant(
  ctx: BackofficeScenarioContext,
  userId: string,
  scope: BackofficeContextScope,
  code: string,
) {
  const execution = createBackofficeUserExecution({ scope, userId });
  const tool = createCodemodeTool(
    createBackofficeAgentContext({
      config: { agentName: "assistant", scope },
      runtime: ctx.runtime.services,
      readActiveTurn: async () => ({
        requestId: null,
        turn: {
          actors: execution.actors,
          scopeRestriction: backofficeExecutionScopeRestriction(execution),
          allocation: UNALLOCATED,
          agent: {
            model: { provider: "test", modelId: "test", thinkingLevel: "low" },
            instructions: "",
            permissions: [...allBackofficePermissionRequirements],
            skills: null,
            skillFolders: [],
            disabledSkills: [],
          },
        },
      }),
    }),
    null,
  );
  const { isError, details } = await tool.execute(
    { code },
    { taskId: "usage", details: async () => {} } as never,
    BACKGROUND_CONTEXT,
  );
  assert(details && typeof details === "object" && !Array.isArray(details));
  return isError
    ? { error: (details.errorDetails as { name: string }).name }
    : { result: details.result };
}

/** Each meter's quantity, by meter. */
function quantities(meters: readonly { meter: string; quantity: string }[]) {
  return Object.fromEntries(meters.map(({ meter, quantity }) => [meter, quantity]));
}

/** The terminal of `userId`, in `scope`. */
async function terminal(
  ctx: BackofficeScenarioContext,
  userId: string,
  scope: BackofficeContextScope,
) {
  return (
    await createInteractiveBashHost({
      context: createRouteBackedRuntimeContext({
        emitter: { kind: "caller" },
        runtime: ctx.runtime.services,
        kernel: new BackofficeKernel(ctx.runtime.services),
        execution: createBackofficeUserExecution({ scope, userId }),
      }),
    })
  ).bash;
}

test("members read what their organization used, and administrators what anyone did", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "billing usage reads",
      objects: allLocalObjects,
      env: { codemode: createCodemodeNodeExecutor(server) },
      setup: ({ given }) => [
        given.auth.user({ id: "owner" }),
        given.auth.organization({ id: acme.orgId, slug: "acme", ownerUserId: "owner" }),
        given.auth.user({ id: "member" }),
        given.auth.member({ orgId: acme.orgId, userId: "member", roles: ["member"] }),
        given.auth.user({ id: "stranger" }),
        given.auth.organization({ id: globex.orgId, slug: "globex", ownerUserId: "stranger" }),
        given.auth.user({ id: "admin-1", role: "admin" }),
        given.billing.usage({
          id: "acme-agent-turn",
          scope: acme,
          allocation: UNALLOCATED,
          source: "pi",
          eventType: "turn",
          occurredAt,
          measurements: aiCost("ai.cost.agents", 3_000),
        }),
        given.billing.usage({
          id: "website-invoice-run",
          scope: website,
          allocation: allocateToWorkflowRun(UNALLOCATED, {
            scope: website,
            scriptPath: "workflows/invoices.js",
            instanceId: "invoice-7",
            runGeneration: 1,
          }),
          source: "models",
          eventType: "classify",
          occurredAt,
          measurements: aiCost("ai.cost.models", 5_000),
        }),
        given.billing.usage({
          id: "bookkeeping-extraction",
          scope: bookkeeping,
          allocation: UNALLOCATED,
          source: "models",
          eventType: "extract",
          occurredAt,
          measurements: aiCost("ai.cost.models", 2_000),
        }),
        given.billing.usage({
          id: "globex-agent-turn",
          scope: globex,
          allocation: UNALLOCATED,
          source: "pi",
          eventType: "turn",
          occurredAt,
          measurements: aiCost("ai.cost.agents", 7_000),
        }),
      ],
      steps: ({ then }) => [
        then.assert(
          "a member reads each scope's own usage, the organization's apart from its project's",
          async (ctx) => {
            const { result: organization } = await asAssistant(
              ctx,
              "member",
              acme,
              `async () => await billing.scopeUsage({ period: "${period}" })`,
            );
            expect(organization).toMatchObject({
              meters: [
                expect.objectContaining({ meter: "ai.cost.agents", quantity: "3000" }),
                expect.objectContaining({ meter: "ai.cost.total", quantity: "3000" }),
              ],
              workflows: { files: [], otherFiles: { count: 0 } },
            });

            const { result: project } = await asAssistant(
              ctx,
              "member",
              acme,
              `async () => await context.project("website").billing.scopeUsage({ period: "${period}" })`,
            );
            expect(project).toMatchObject({
              meters: [
                expect.objectContaining({ meter: "ai.cost.models", quantity: "5000" }),
                expect.objectContaining({ meter: "ai.cost.total", quantity: "5000" }),
              ],
              workflows: {
                files: [
                  {
                    path: "workflows/invoices.js",
                    cost: expect.objectContaining({ total: "5000", models: "5000" }),
                  },
                ],
              },
            });
          },
        ),
        then.assert("a member's terminal prints the usage as text", async (ctx) => {
          const bash = await terminal(ctx, "member", website);
          const scope = await bash.exec(`billing.usage.scope --period ${period}`);
          expect(scope.exitCode, scope.stderr).toBe(0);
          expect(scope.stdout).toBe(
            [
              `Usage in ${period}:`,
              "  ai.cost.models  $0.000005  1 event",
              "  ai.cost.total   $0.000005  1 event",
              "Workflows by AI cost:",
              "  workflows/invoices.js  $0.000005",
              "",
            ].join("\n"),
          );
        }),
        then.assert(
          "a member reads what an app installed in the organization used",
          async (ctx) => {
            const bash = await terminal(ctx, "member", bookkeeping);
            const usage = await bash.exec(`billing.usage.scope --period ${period} --format json`);
            expect(usage.exitCode, usage.stderr).toBe(0);
            expect(quantities(JSON.parse(usage.stdout).meters)).toEqual({
              "ai.cost.models": "2000",
              "ai.cost.total": "2000",
            });
          },
        ),
        then.assert("no one reads an organization they are not in", async (ctx) => {
          expect(
            await asAssistant(
              ctx,
              "member",
              acme,
              `async () => await context.org("globex").billing.scopeUsage({ period: "${period}" })`,
            ),
          ).toEqual({ error: "BackofficeForbiddenError" });
        }),
        then.assert("an administrator reads any scope", async (ctx) => {
          const bash = await terminal(ctx, "admin-1", { kind: "system" });
          const scope = await bash.exec(
            `admin.usage.scope --scope project:org:acme:website --period ${period} --format json`,
          );
          expect(scope.exitCode, scope.stderr).toBe(0);
          expect(quantities(JSON.parse(scope.stdout).meters)).toMatchObject({
            "ai.cost.total": "5000",
          });
          // Owners nest: an app installed by an organization is addressed through it.
          const app = await bash.exec(
            `admin.usage.scope --scope app:org:acme:bookkeeping --period ${period} --format json`,
          );
          expect(app.exitCode, app.stderr).toBe(0);
          expect(quantities(JSON.parse(app.stdout).meters)).toMatchObject({
            "ai.cost.total": "2000",
          });

          const foreign = await bash.exec(
            `admin.usage.scope --scope org:globex --period ${period}`,
          );
          expect(foreign.exitCode, foreign.stderr).toBe(0);
          expect(foreign.stdout).toContain(
            [
              `Usage in ${period}:`,
              "  ai.cost.agents  $0.000007  1 event",
              "  ai.cost.total   $0.000007  1 event",
            ].join("\n"),
          );
        }),
      ],
    }),
  );
});
