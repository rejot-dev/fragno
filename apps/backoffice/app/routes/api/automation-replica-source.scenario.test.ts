import { assert, expect, test } from "vitest";

import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import { backofficeContextScopeRoutePath } from "@/backoffice-runtime/scope-codec";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import {
  archiveAutomationProject,
  createAutomationProject,
  sessionUserId,
  withBackofficeAccessToken,
} from "@/layouts/backoffice-layout.test-support";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { loader } from "./automation-replica-source";

const ORIGIN = "https://backoffice.example";

type Vars = {
  adaSession: string;
  adaCookie: string;
  bobSession: string;
  adaId: string;
  bobId: string;
  orgId: string;
  books: { id: string; slug: string };
};
type Ctx = BackofficeScenarioContext<Vars>;

/** Asks for a scope's replica as the drawer does from the browser, with Ada's credential. */
async function describeReplica(ctx: Ctx, scope: BackofficeContextScope) {
  const [scopeKind, scopeId] = backofficeContextScopeRoutePath(scope).split("/");
  assert(scopeKind && scopeId);
  const url = new URL(`${ORIGIN}/api/automation-replica-source/${scopeKind}/${scopeId}`);
  const request = new Request(url, { headers: { cookie: ctx.vars.adaCookie } });
  let response: Response;
  try {
    response = await loader({
      request,
      url,
      pattern: "/api/automation-replica-source/:scopeKind/:scopeId",
      params: { scopeKind: decodeURIComponent(scopeKind), scopeId: decodeURIComponent(scopeId) },
      context: createBackofficeRouterContextProvider(request, {
        runtime: ctx.runtime.services,
        kernel: new BackofficeKernel(ctx.runtime.services),
        env: ctx.runtime.env as unknown as CloudflareEnv,
        ctx: {} as ExecutionContext,
      }),
    });
  } catch (thrown) {
    assert(thrown instanceof Response, String(thrown));
    response = thrown;
  }
  return response.ok
    ? { status: response.status, source: (await response.json()) as unknown }
    : { status: response.status };
}

test("the assistant's conversation reads its runs in every scope Ada can reach, and no other", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario<Vars>({
      name: "Automation replica sources for the person's assistant",
      objects: allLocalObjects,
      env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false" },
      vars: () => ({
        adaSession: "",
        adaCookie: "",
        bobSession: "",
        adaId: "",
        bobId: "",
        orgId: "",
        books: { id: "", slug: "" },
      }),
      steps: ({ when, then }) => [
        when.auth.signUp({ email: "ada@example.test", captureSessionCookieAs: "adaSession" }),
        when.auth.signUp({ email: "bob@example.test", captureSessionCookieAs: "bobSession" }),
        when.auth.createOrganization({
          cookie: ({ vars }) => vars.adaSession,
          name: "Ada Labs",
          slug: "ada-labs",
          captureOrganizationIdAs: "orgId",
        }),
        then.assert("Ada works in Ada Labs, which keeps its books in a project", async (ctx) => {
          ctx.vars.adaId = await sessionUserId(ctx, ctx.vars.adaSession);
          ctx.vars.bobId = await sessionUserId(ctx, ctx.vars.bobSession);
          ctx.vars.adaCookie = await withBackofficeAccessToken(
            ctx,
            ctx.vars.adaSession,
            ctx.vars.orgId,
          );
          ctx.vars.books = await createAutomationProject(ctx, {
            orgId: ctx.vars.orgId,
            name: "Books",
            createdByUserId: ctx.vars.adaId,
          });
        }),
        then.assert(
          "from the organization's pages, the drawer reads her personal scope, where her assistant works",
          async (ctx) => {
            const personal = { kind: "user", userId: ctx.vars.adaId, jurisdiction: null } as const;
            expect(await describeReplica(ctx, personal)).toEqual({
              status: 200,
              source: { resolvedScope: personal, adapterIdentity: expect.any(String) },
            });
          },
        ),
        then.assert(
          "a run her assistant started in the organization's project is read there, named as its pages name it",
          async (ctx) => {
            const books = {
              kind: "project",
              owner: { kind: "org", orgId: ctx.vars.orgId, jurisdiction: null },
              projectId: ctx.vars.books.id,
            } as const;
            expect(await describeReplica(ctx, books)).toEqual({
              status: 200,
              source: {
                resolvedScope: {
                  kind: "project",
                  owner: {
                    kind: "org",
                    organization: { id: ctx.vars.orgId, slug: "ada-labs", jurisdiction: null },
                  },
                  project: { id: ctx.vars.books.id, slug: ctx.vars.books.slug },
                },
                adapterIdentity: expect.any(String),
              },
            });

            await archiveAutomationProject(ctx, {
              orgId: ctx.vars.orgId,
              projectId: ctx.vars.books.id,
            });
            expect(await describeReplica(ctx, books)).toEqual({ status: 404 });
          },
        ),
        then.assert("a scope Ada cannot reach is not described", async (ctx) => {
          expect(
            await describeReplica(ctx, {
              kind: "user",
              userId: ctx.vars.bobId,
              jurisdiction: null,
            }),
          ).toEqual({ status: 403 });
        }),
      ],
    }),
  );
});
