import { expect, test } from "vitest";

import { UNALLOCATED } from "@fragno-dev/backoffice-api/v0/shared/allocation";
import type { BackofficeContextScope } from "@fragno-dev/backoffice-api/v0/shared/scope";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { usageBillingForScope } from "@/fragno/billing/usage-billing";
import { allocateToWorkflow } from "@/fragno/billing/workflow-allocation";
import {
  behindBackofficeLayout,
  withBackofficeAccessToken,
} from "@/layouts/backoffice-layout.test-support";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { loader } from "./workflows";

const ORIGIN = "https://backoffice.example";
const INVOICE_SYNC = "/workspace/automations/invoice-sync.workflow.js";
const CLOSE_BOOKS = "/workspace/automations/close-books.workflow.js";
const period = new Date().toISOString().slice(0, 7);

type Vars = { sessionCookie: string; orgId: string; cookie: string };

const openWorkflows = behindBackofficeLayout(loader);

/** The Workflows tab of Ada's organization, as her browser opens it. */
async function workflowsPage(ctx: BackofficeScenarioContext<Vars>) {
  const url = new URL("/backoffice/dashboard/org/ada/workflows", ORIGIN);
  const request = new Request(url, { headers: { cookie: ctx.vars.cookie } });
  return await openWorkflows({
    request,
    url,
    pattern: url.pathname,
    params: { scopeKind: "org", scopeId: "ada" },
    context: createBackofficeRouterContextProvider(request, {
      runtime: ctx.runtime.services,
      kernel: new BackofficeKernel(ctx.runtime.services),
      env: ctx.runtime.env as unknown as CloudflareEnv,
      ctx: {} as ExecutionContext,
    }),
  } as never);
}

/** A run of the workflow at `scriptPath` in `scope` whose model calls cost `nanoUsd`. */
async function ranWorkflow(
  ctx: BackofficeScenarioContext<Vars>,
  scope: BackofficeContextScope,
  scriptPath: string,
  nanoUsd: number,
) {
  const billing = usageBillingForScope(ctx.runtime.services, scope);
  if (billing.kind !== "customer") {
    throw new Error("Workflows of organizations are billed to them.");
  }
  await billing.recordEvent(
    {
      id: `${scriptPath}:${crypto.randomUUID()}`,
      scope,
      allocation: allocateToWorkflow(UNALLOCATED, scope, scriptPath),
      source: "scenario",
      eventType: "models.classified",
      occurredAt: new Date().toISOString(),
      measurements: [
        { meter: "ai.cost.total", unit: "nano-usd", quantity: nanoUsd },
        { meter: "ai.cost.models", unit: "nano-usd", quantity: nanoUsd },
      ],
    },
    { propagationContext: null },
  );
}

test("the Workflows tab shows what each of the scope's workflows cost this month", async () => {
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
            await ranWorkflow(ctx, org, INVOICE_SYNC, 120_000);
            await ranWorkflow(ctx, org, INVOICE_SYNC, 80_000);
            await ranWorkflow(ctx, org, CLOSE_BOOKS, 50_000);
            // A project's workflow is paid from the organization's ledger, but shows in the project.
            await ranWorkflow(
              ctx,
              { kind: "project", owner: org, projectId: "books" },
              INVOICE_SYNC,
              1_000_000,
            );

            const page = await workflowsPage(ctx);
            expect(await page.costs).toEqual({
              kind: "read",
              period,
              byScriptPath: { [INVOICE_SYNC]: "200000", [CLOSE_BOOKS]: "50000" },
            });
          },
        ),
      ],
    }),
  );
});
