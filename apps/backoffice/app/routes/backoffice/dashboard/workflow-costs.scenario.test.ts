import { assert, expect, test } from "vitest";

import { UNALLOCATED } from "@fragno-dev/backoffice-api/v0/shared/allocation";
import { backofficeScopePathSegment } from "@fragno-dev/backoffice-api/v0/shared/scope";
import type { BackofficeContextScope } from "@fragno-dev/backoffice-api/v0/shared/scope";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { usageBillingForScope } from "@/fragno/billing/usage-billing";
import { allocateToWorkflowStep } from "@/fragno/billing/workflow-allocation";
import {
  behindBackofficeLayout,
  withBackofficeAccessToken,
} from "@/layouts/backoffice-layout.test-support";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { loader as usageLoader } from "../organization-billing";
import { loader as stepCostsLoader } from "./workflow-step-costs";
import { loader as workflowsLoader } from "./workflows";

const ORIGIN = "https://backoffice.example";
const INVOICE_SYNC = "/workspace/automations/invoice-sync.workflow.js";
const CLOSE_BOOKS = "/workspace/automations/close-books.workflow.js";
const now = new Date();
const period = now.toISOString().slice(0, 7);
const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15));

type Vars = { sessionCookie: string; orgId: string; cookie: string };

const openWorkflows = behindBackofficeLayout(workflowsLoader);
const openStepCosts = behindBackofficeLayout(stepCostsLoader);
const openUsage = behindBackofficeLayout(usageLoader);

/** The route arguments React Router passes for Ada's browser opening `path`. */
function routeRequest(
  ctx: BackofficeScenarioContext<Vars>,
  path: string,
  params: Record<string, string>,
) {
  const url = new URL(path, ORIGIN);
  const request = new Request(url, { headers: { cookie: ctx.vars.cookie } });
  return {
    request,
    url,
    pattern: url.pathname,
    params,
    context: createBackofficeRouterContextProvider(request, {
      runtime: ctx.runtime.services,
      kernel: new BackofficeKernel(ctx.runtime.services),
      env: ctx.runtime.env as unknown as CloudflareEnv,
      ctx: {} as ExecutionContext,
    }),
  } as never;
}

const adaOrg = { scopeKind: "org", scopeId: "ada" };

/**
 * A step of a run of the workflow at `scriptPath` in `scope` whose model calls cost `nanoUsd`, at
 * `at`.
 */
async function ranStep(
  ctx: BackofficeScenarioContext<Vars>,
  run: {
    scope: BackofficeContextScope;
    scriptPath: string;
    instanceId: string;
    runGeneration: number;
  },
  stepKey: string,
  nanoUsd: number,
  at: Date = now,
) {
  const billing = usageBillingForScope(ctx.runtime.services, run.scope);
  if (billing.kind !== "customer") {
    throw new Error("Workflows of organizations are billed to them.");
  }
  await billing.recordEvent(
    {
      id: `${run.instanceId}:${stepKey}:${crypto.randomUUID()}`,
      scope: run.scope,
      allocation: allocateToWorkflowStep(UNALLOCATED, run, stepKey),
      source: "scenario",
      eventType: "models.classified",
      occurredAt: at.toISOString(),
      measurements: [
        { meter: "ai.cost.total", unit: "nano-usd", quantity: nanoUsd },
        { meter: "ai.cost.models", unit: "nano-usd", quantity: nanoUsd },
      ],
    },
    { propagationContext: null },
  );
}

function models(nanoUsd: number) {
  return expect.objectContaining({ total: String(nanoUsd), models: String(nanoUsd) });
}

test("the Workflows tab shows what each workflow, each of its steps, and each run's steps cost", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "workflow costs",
      objects: allLocalObjects,
      env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false", SIGN_UP_ACCESS_CODES_REQUIRED: "false" },
      vars: (): Vars => ({ sessionCookie: "", orgId: "", cookie: "" }),
      steps: ({ when, then }) => [
        when.auth.signUp({ email: "ada@example.test", captureSessionCookieAs: "sessionCookie" }),
        when.auth.createOrganization({
          cookie: ({ vars }) => vars.sessionCookie,
          name: "Ada",
          slug: "ada",
          captureOrganizationIdAs: "orgId",
        }),
        then.assert("Ada signs in to Backoffice", async (ctx) => {
          ctx.vars.cookie = await withBackofficeAccessToken(
            ctx,
            ctx.vars.sessionCookie,
            ctx.vars.orgId,
          );
        }),
        then.assert(
          "each workflow shows its own runs' cost, not a project's workflow of the same ledger",
          async (ctx) => {
            const org = { kind: "org", orgId: ctx.vars.orgId, jurisdiction: null } as const;
            const firstSync = {
              scope: org,
              scriptPath: INVOICE_SYNC,
              instanceId: "sync-1",
              runGeneration: 1,
            };
            const secondSync = {
              scope: org,
              scriptPath: INVOICE_SYNC,
              instanceId: "sync-2",
              runGeneration: 1,
            };
            await ranStep(ctx, firstSync, "do:fetch", 120_000);
            await ranStep(ctx, firstSync, "do:post", 80_000);
            // A step of another type, of a name a step already has, which health counts as one.
            await ranStep(ctx, firstSync, "waitForEvent:post", 5_000);
            await ranStep(ctx, secondSync, "do:fetch", 30_000);
            // A second step of the same name in one run.
            await ranStep(ctx, secondSync, "do:fetch#1", 20_000);
            await ranStep(
              ctx,
              { scope: org, scriptPath: CLOSE_BOOKS, instanceId: "close-1", runGeneration: 1 },
              "do:close",
              50_000,
            );
            // A project's workflow is paid from the organization's ledger, but shows in the project.
            await ranStep(
              ctx,
              {
                scope: { kind: "project", owner: org, projectId: "books" },
                scriptPath: INVOICE_SYNC,
                instanceId: "sync-1",
                runGeneration: 1,
              },
              "do:fetch",
              1_000_000,
            );

            const page = await openWorkflows(
              routeRequest(ctx, "/backoffice/dashboard/org/ada/workflows", adaOrg),
            );
            expect(await page.costs).toEqual({
              kind: "read",
              period,
              byScriptPath: { [INVOICE_SYNC]: "255000", [CLOSE_BOOKS]: "50000" },
              unlisted: 0,
            });

            const stepCosts = async (search: Record<string, string>) =>
              await openStepCosts(
                routeRequest(
                  ctx,
                  `/backoffice/dashboard/org/ada/workflows/step-costs?${new URLSearchParams(search)}`,
                  adaOrg,
                ),
              );
            // This month, a step's occurrences across runs add up.
            expect(await stepCosts({ file: INVOICE_SYNC })).toEqual({
              kind: "read",
              from: period,
              total: models(255_000),
              outsideSteps: models(0),
              steps: [
                { step: "fetch", cost: models(170_000) },
                { step: "post", cost: models(85_000) },
              ],
              otherSteps: { count: 0, cost: models(0) },
            });
            // In one run, each occurrence is a step of its own.
            expect(
              await stepCosts({
                file: INVOICE_SYNC,
                run: "sync-2",
                generation: "1",
                since: period,
              }),
            ).toMatchObject({
              kind: "read",
              total: models(50_000),
              steps: [
                { step: "do:fetch", cost: models(30_000) },
                { step: "do:fetch#1", cost: models(20_000) },
              ],
            });
          },
        ),
        then.assert(
          "a run that worked across months shows its steps' cost over all of them, costliest first",
          async (ctx) => {
            const org = { kind: "org", orgId: ctx.vars.orgId, jurisdiction: null } as const;
            const run = {
              scope: org,
              scriptPath: CLOSE_BOOKS,
              instanceId: "close-0",
              runGeneration: 1,
            };
            await ranStep(ctx, run, "do:close", 900_000, lastMonth);
            await ranStep(ctx, run, "do:tidy", 10_000);
            const since = lastMonth.toISOString().slice(0, 7);
            expect(
              await openStepCosts(
                routeRequest(
                  ctx,
                  `/backoffice/dashboard/org/ada/workflows/step-costs?${new URLSearchParams({ file: CLOSE_BOOKS, run: "close-0", generation: "1", since })}`,
                  adaOrg,
                ),
              ),
            ).toMatchObject({
              kind: "read",
              from: since,
              total: models(910_000),
              steps: [
                { step: "do:close", cost: models(900_000) },
                { step: "do:tidy", cost: models(10_000) },
              ],
            });
          },
        ),
        then.assert(
          "the usage page explores the ledger's allocation trees, down to a workflow's steps",
          async (ctx) => {
            const usage = async (search: string) =>
              (
                await openUsage(
                  routeRequest(ctx, `/backoffice/organizations/ada/billing?${search}`, {
                    orgSlug: "ada",
                  }),
                )
              ).explorer;
            expect(await usage(`period=${period}`)).toEqual({
              kind: "roots",
              roots: [
                { owner: "backoffice", axis: "steps", cost: models(1_315_000) },
                { owner: "backoffice", axis: "workflow", cost: models(1_315_000) },
              ],
            });
            const org = backofficeScopePathSegment({
              kind: "org",
              orgId: ctx.vars.orgId,
              jurisdiction: null,
            });
            const node = (axis: string, path: string[]) => {
              const search = new URLSearchParams({ period, owner: "backoffice", axis });
              for (const segment of path) {
                search.append("path", segment);
              }
              return search.toString();
            };
            expect(await usage(node("workflow", [org]))).toMatchObject({
              kind: "node",
              node: {
                children: [
                  { segment: INVOICE_SYNC, periods: [{ cost: models(255_000) }] },
                  { segment: CLOSE_BOOKS, periods: [{ cost: models(60_000) }] },
                ],
              },
            });
            expect(await usage(node("steps", [org, INVOICE_SYNC]))).toMatchObject({
              kind: "node",
              node: {
                children: [
                  { segment: "fetch", periods: [{ cost: models(170_000) }] },
                  { segment: "post", periods: [{ cost: models(85_000) }] },
                ],
              },
            });
            // A workflow file's runs are too many to rank on a page view, and a path the ledger
            // cannot hold is no node of it.
            for (const search of [
              node("workflow", [org, INVOICE_SYNC]),
              node("workflow", [`${org}\u001f${INVOICE_SYNC}`]),
            ]) {
              await expect(usage(search)).rejects.toMatchObject({ status: 400 });
            }
          },
        ),
        then.assert(
          "past the files a read lists, the Workflows tab knows others cost something too",
          async (ctx) => {
            const org = { kind: "org", orgId: ctx.vars.orgId, jurisdiction: null } as const;
            // With the two above, three more files than a read lists, each costing less.
            for (let index = 0; index < 201; index += 1) {
              const scriptPath = `/workspace/automations/bulk-${String(index).padStart(3, "0")}.workflow.js`;
              await ranStep(
                ctx,
                { scope: org, scriptPath, instanceId: "bulk-1", runGeneration: 1 },
                "do:work",
                1_000,
              );
            }
            const page = await openWorkflows(
              routeRequest(ctx, "/backoffice/dashboard/org/ada/workflows", adaOrg),
            );
            const costs = await page.costs;
            assert(costs.kind === "read");
            expect(Object.keys(costs.byScriptPath)).toHaveLength(200);
            expect(costs.byScriptPath).toMatchObject({ [INVOICE_SYNC]: "255000" });
            assert(costs.unlisted === 3);
          },
        ),
        then.assert(
          "a restarted run shows only its own steps' cost, and its file both runs'",
          async (ctx) => {
            const org = { kind: "org", orgId: ctx.vars.orgId, jurisdiction: null } as const;
            const restarted = {
              scope: org,
              scriptPath: INVOICE_SYNC,
              instanceId: "sync-2",
              runGeneration: 2,
            };
            await ranStep(ctx, restarted, "do:post", 7_000);
            const stepCosts = async (search: Record<string, string>) =>
              await openStepCosts(
                routeRequest(
                  ctx,
                  `/backoffice/dashboard/org/ada/workflows/step-costs?${new URLSearchParams({ file: INVOICE_SYNC, ...search })}`,
                  adaOrg,
                ),
              );
            expect(
              await stepCosts({ run: "sync-2", generation: "2", since: period }),
            ).toMatchObject({
              total: models(7_000),
              steps: [{ step: "do:post", cost: models(7_000) }],
            });
            expect(
              await stepCosts({ run: "sync-2", generation: "1", since: period }),
            ).toMatchObject({ total: models(50_000) });
            expect(await stepCosts({})).toMatchObject({
              steps: expect.arrayContaining([{ step: "post", cost: models(92_000) }]),
            });
          },
        ),
      ],
    }),
  );
});
