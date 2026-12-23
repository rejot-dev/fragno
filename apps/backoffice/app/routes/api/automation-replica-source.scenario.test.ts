import { assert, expect, test } from "vitest";

import {
  backofficeScopePathSegment,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import { backofficeContextScopeRoutePath } from "@/backoffice-runtime/scope-codec";
import { CODEMODE_WORKFLOW } from "@/fragno/automation/engine/codemode-invocation";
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
import { loader as automationsScopedLoader } from "./automations-scoped";
import { action as workspaceFileAction } from "./files-scoped-workspace";
import { action as uploadScopedAction, loader as uploadScopedLoader } from "./upload-scoped";
import { action as workflowsAction } from "./workflows";

const ORIGIN = "https://backoffice.example";

type Vars = {
  adaSession: string;
  adaCookie: string;
  bobSession: string;
  adaId: string;
  bobId: string;
  orgId: string;
  venturesId: string;
  bobOrgId: string;
  books: { id: string; slug: string };
};
type Ctx = BackofficeScenarioContext<Vars>;

/** Requests a scope's route from the browser, with Ada's credential, which acts in Ada Labs. */
async function requestAsAda(
  ctx: Ctx,
  scope: BackofficeContextScope,
  route: "automation-replica-source" | "automations-scoped" | "upload-scoped",
) {
  const [scopeKind, scopeId] = backofficeContextScopeRoutePath(scope).split("/");
  assert(scopeKind && scopeId);
  const suffix = route === "automation-replica-source" ? "" : "/_internal";
  const url = new URL(`${ORIGIN}/api/${route}/${scopeKind}/${scopeId}${suffix}`);
  const request = new Request(url, { headers: { cookie: ctx.vars.adaCookie } });
  const params = {
    scopeKind: decodeURIComponent(scopeKind),
    scopeId: decodeURIComponent(scopeId),
  };
  const context = createBackofficeRouterContextProvider(request, {
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    env: ctx.runtime.env as unknown as CloudflareEnv,
    ctx: {} as ExecutionContext,
  });
  try {
    switch (route) {
      case "automations-scoped":
        return await automationsScopedLoader({
          request,
          context,
          params: { ...params, "*": "_internal" },
        });
      case "upload-scoped":
        return await uploadScopedLoader({
          request,
          url,
          pattern: "/api/upload-scoped/:scopeKind/:scopeId/*",
          params: { ...params, "*": "_internal" },
          context,
        });
      case "automation-replica-source":
        return await loader({
          request,
          url,
          pattern: "/api/automation-replica-source/:scopeKind/:scopeId",
          params,
          context,
        });
      default:
        throw new Error("Unknown route.", { cause: route satisfies never });
    }
  } catch (thrown) {
    assert(thrown instanceof Response, String(thrown));
    return thrown;
  }
}

/** Writes a file to a scope's workspace, through the browser's Upload proxy and as the CLI does. */
async function writeFiles(ctx: Ctx, scope: BackofficeContextScope) {
  const [scopeKind, scopeId] = backofficeContextScopeRoutePath(scope).split("/");
  assert(scopeKind && scopeId);
  const params = {
    scopeKind: decodeURIComponent(scopeKind),
    scopeId: decodeURIComponent(scopeId),
  };
  const send = async (
    path: string,
    body: BodyInit,
    headers: Record<string, string>,
    write: typeof workspaceFileAction,
    splat: Record<string, string>,
  ) => {
    const url = new URL(path, ORIGIN);
    const request = new Request(url, {
      method: "POST",
      headers: { cookie: ctx.vars.adaCookie, ...headers },
      body,
    });
    const response = await write({
      request,
      url,
      pattern: url.pathname,
      params: { ...params, ...splat },
      context: createBackofficeRouterContextProvider(request, {
        runtime: ctx.runtime.services,
        kernel: new BackofficeKernel(ctx.runtime.services),
        env: ctx.runtime.env as unknown as CloudflareEnv,
        ctx: {} as ExecutionContext,
      }),
    });
    return response.status;
  };
  const form = new FormData();
  form.set("fileKey", "proxied.md");
  form.set("file", new File(["Hi"], "proxied.md", { type: "text/markdown" }));
  return {
    proxy: await send(
      `/api/upload-scoped/${scopeKind}/${scopeId}/files`,
      form,
      {},
      uploadScopedAction,
      { "*": "files" },
    ),
    cli: await send(
      `/api/files-scoped/${scopeKind}/${scopeId}/workspace?path=/workspace/sent.md`,
      "Hi",
      { "content-length": "2", "content-type": "text/markdown" },
      workspaceFileAction,
      {},
    ),
  };
}

/** Answers a run's form in `scope` from its card, as the drawer does, with Ada's credential. */
async function answerForm(ctx: Ctx, scope: BackofficeContextScope, instanceId: string) {
  const scopeSegment = backofficeScopePathSegment(scope);
  const path = `${CODEMODE_WORKFLOW}/instances/${instanceId}/events`;
  const url = new URL(`${ORIGIN}/api/workflows/${encodeURIComponent(scopeSegment)}/${path}`);
  const request = new Request(url, {
    method: "POST",
    headers: { cookie: ctx.vars.adaCookie, "content-type": "application/json" },
    body: JSON.stringify({ id: `answer-${instanceId}`, type: "answer", payload: { ok: true } }),
  });
  try {
    return await workflowsAction({
      request,
      url,
      pattern: "/api/workflows/:scopeSegment/*",
      params: { scopeSegment, "*": path },
      context: createBackofficeRouterContextProvider(request, {
        runtime: ctx.runtime.services,
        kernel: new BackofficeKernel(ctx.runtime.services),
        env: ctx.runtime.env as unknown as CloudflareEnv,
        ctx: {} as ExecutionContext,
      }),
    });
  } catch (thrown) {
    assert(thrown instanceof Response, String(thrown));
    return thrown;
  }
}

/** Asks for a scope's replica as the drawer does. */
async function describeReplica(ctx: Ctx, scope: BackofficeContextScope) {
  const response = await requestAsAda(ctx, scope, "automation-replica-source");
  return response.ok
    ? { status: response.status, source: (await response.json()) as unknown }
    : { status: response.status };
}

/** Reads the start of a scope's Automations and Upload replicas, as the replicas do. */
async function readReplicas(ctx: Ctx, scope: BackofficeContextScope) {
  return {
    automations: (await requestAsAda(ctx, scope, "automations-scoped")).status,
    upload: (await requestAsAda(ctx, scope, "upload-scoped")).status,
  };
}

test("the assistant's conversation reads and answers its runs in every scope Ada can reach, and no other", async () => {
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
        venturesId: "",
        bobOrgId: "",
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
        when.auth.createOrganization({
          cookie: ({ vars }) => vars.adaSession,
          name: "Ada Ventures",
          slug: "ada-ventures",
          captureOrganizationIdAs: "venturesId",
        }),
        when.auth.createOrganization({
          cookie: ({ vars }) => vars.bobSession,
          name: "Bob Bakery",
          slug: "bob-bakery",
          captureOrganizationIdAs: "bobOrgId",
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
        then.assert(
          "her other organization is described and read through her membership, though her credential acts in Ada Labs",
          async (ctx) => {
            const ventures = {
              kind: "org",
              orgId: ctx.vars.venturesId,
              jurisdiction: null,
            } as const;
            expect(await describeReplica(ctx, ventures)).toEqual({
              status: 200,
              source: {
                resolvedScope: {
                  kind: "org",
                  organization: {
                    id: ctx.vars.venturesId,
                    slug: "ada-ventures",
                    jurisdiction: null,
                  },
                },
                adapterIdentity: expect.any(String),
              },
            });
            expect(await readReplicas(ctx, ventures)).toEqual({ automations: 200, upload: 200 });
          },
        ),
        then.assert(
          "she answers a form waiting in her other organization, though her credential acts in Ada Labs",
          async (ctx) => {
            const ventures = {
              kind: "org",
              orgId: ctx.vars.venturesId,
              jurisdiction: null,
            } as const;
            await ctx.runCodemode({
              scope: ventures,
              code: `async () => {
                await state.writeFile({
                  path: "/workspace/automations/ask.workflow.js",
                  content: 'export default defineWorkflow({ name: "ask" }, async (event, step) => await step.waitForEvent("answer", { type: "answer", timeout: "1 day" }));',
                });
                await workflow.createInstance({ path: "/workspace/automations/ask.workflow.js", instanceId: "ventures-form" });
              }`,
            });
            await ctx.runtime.drain();
            const answered = await answerForm(ctx, ventures, "ventures-form");
            assert(answered.ok, `${answered.status} ${await answered.clone().text()}`);
            await ctx.runtime.drain();
            const done = await ctx.runCodemode({
              scope: ventures,
              code: `async () => await workflow.getInstance({ instanceId: "ventures-form" })`,
            });
            expect(done.result).toMatchObject({ details: { status: "complete" } });
          },
        ),
        then.assert(
          "she writes her organization's files, but only reads those of an app's workspace",
          async (ctx) => {
            const labs = { kind: "org", orgId: ctx.vars.orgId, jurisdiction: null } as const;
            const ventures = { ...labs, orgId: ctx.vars.venturesId } as const;
            expect(await writeFiles(ctx, labs)).toEqual({ proxy: 200, cli: 200 });
            for (const owner of [labs, ventures]) {
              const workspace = { kind: "app", owner, appId: "bookkeeping" } as const;
              expect(await readReplicas(ctx, workspace)).toMatchObject({ upload: 200 });
              expect(await writeFiles(ctx, workspace)).toEqual({ proxy: 403, cli: 403 });
            }
          },
        ),
        then.assert("scopes Ada cannot reach are neither described nor read", async (ctx) => {
          const bobs = { kind: "user", userId: ctx.vars.bobId, jurisdiction: null } as const;
          const bakery = { kind: "org", orgId: ctx.vars.bobOrgId, jurisdiction: null } as const;
          expect(await describeReplica(ctx, bobs)).toEqual({ status: 403 });
          expect(await describeReplica(ctx, bakery)).toEqual({ status: 403 });
          expect(await readReplicas(ctx, bakery)).toEqual({ automations: 403, upload: 403 });
          assert.equal((await answerForm(ctx, bakery, "any-run")).status, 403);
        }),
      ],
    }),
  );
});
