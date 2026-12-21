import { assert, expect, test } from "vitest";

import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";
import { z } from "zod";

import { createBackofficeUserExecution } from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { codemodeRunnerFor } from "@/fragno/codemode/codemode-object-execute";
import { runBackofficeCodemode } from "@/fragno/codemode/execute";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";
import { createBackofficeToolContext } from "@/fragno/runtime-tools/tool-context";
import { runtimeToolFamilies } from "@/fragno/runtime-tools/tool-families";
import { behindBackofficeLayout } from "@/layouts/backoffice-layout.test-support";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { ApiObject } from "../../../../workers/api-object";
import { AppInstallationsObject } from "../../../../workers/app-installations-object";
import { AuthObject } from "../../../../workers/auth-object";
import { AutomationsObject } from "../../../../workers/automations-object";
import { BillingObject } from "../../../../workers/billing-object";
import { CodemodeObject } from "../../../../workers/codemode-object";
import { GitHubObject } from "../../../../workers/github-object";
import { GitHubWebhookRouterObject } from "../../../../workers/github-webhook-router-object";
import { OtpObject } from "../../../../workers/otp-object";
import { ProjectConnectorObject } from "../../../../workers/project-connector-object";
import { TelegramObject } from "../../../../workers/telegram-object";
import { UploadObject } from "../../../../workers/upload-object";
import type { DashboardCommandResult } from "../dashboard-terminal";
import { action as terminalCommandAction } from "../terminal-command";
import { action as dashboardAction } from "./dashboard";

const ORIGIN = "https://backoffice.example";

const scenarioObjects = {
  MCP: null,
  APP_INSTALLATIONS: (input) => new AppInstallationsObject(input),
  BILLING: (input) => new BillingObject(input),
  GITHUB: (input) => new GitHubObject(input),
  GITHUB_WEBHOOK_ROUTER: (input) => new GitHubWebhookRouterObject(input),
  PROJECT_CONNECTOR: (input) => new ProjectConnectorObject(input),
  OTP: (input) => new OtpObject(input),
  TELEGRAM: (input) => new TelegramObject(input),
  API: (input) => new ApiObject(input),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  UPLOAD: (input) => new UploadObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
} satisfies LocalBackofficeObjects;

type PersonalProjectsVars = {
  adaSession: string;
  adaCookie: string;
  adaId: string;
};

/** Builds the route arguments React Router passes for one signed-in browser request. */
function routeRequest(
  ctx: BackofficeScenarioContext,
  cookie: string,
  path: string,
  form?: Record<string, string>,
) {
  const url = new URL(path, ORIGIN);
  const [, , , scopeKind, scopeId] = url.pathname.split("/").map(decodeURIComponent);
  assert(scopeKind && scopeId, `Expected a scoped page path, got ${path}`);
  const request = new Request(url, {
    method: form ? "POST" : "GET",
    headers: { cookie, origin: ORIGIN },
    body: form ? new URLSearchParams(form) : undefined,
  });
  return {
    request,
    url,
    pattern: path,
    params: { scopeKind, scopeId },
    context: createBackofficeRouterContextProvider(request, {
      runtime: ctx.runtime.services,
      kernel: new BackofficeKernel(ctx.runtime.services),
      env: ctx.runtime.env as unknown as CloudflareEnv,
      ctx: {} as ExecutionContext,
    }),
  };
}

function authRequest(
  ctx: BackofficeScenarioContext,
  pathname: string,
  cookie: string,
  body?: unknown,
) {
  return ctx.runtime.objects.auth.singleton().http.fetch(
    new Request(`${ORIGIN}/api/auth${pathname}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        cookie,
        origin: ORIGIN,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

/** Signs a session in to Backoffice, as the browser does before loading any page. */
async function backofficeCookie(ctx: BackofficeScenarioContext, session: string): Promise<string> {
  const exchange = await authRequest(ctx, "/backoffice-token", session, {
    selection: "preferred",
  });
  assert(exchange.ok, await exchange.clone().text());
  return [
    session,
    ...exchange.headers.getSetCookie().map((header) => header.split(";", 1)[0]),
  ].join("; ");
}

/** The page scope of a request the shell let through. */
function openPage(ctx: BackofficeScenarioContext, cookie: string, path: string) {
  return behindBackofficeLayout(async ({ context }: { context: Readonly<RouterContextProvider> }) =>
    requireScopeSelection(context),
  )(routeRequest(ctx, cookie, path));
}

/** Runs a command in the terminal of the scope a terminal page path names. */
async function runTerminal(
  ctx: BackofficeScenarioContext,
  cookie: string,
  path: string,
  command: string,
) {
  return (await behindBackofficeLayout(terminalCommandAction)(
    routeRequest(ctx, cookie, path, { intent: "run-command", cwd: "/", command }),
  )) as DashboardCommandResult;
}

/** The permissions deferred work, such as a workflow, has as the user in the scope. */
async function deferredPermissions(
  ctx: BackofficeScenarioContext,
  userId: string,
  scope: BackofficeContextScope,
) {
  const execution = createBackofficeUserExecution({ scope, userId });
  assert(execution.actors.principal);
  return await ctx.runtime.services.authorityResolver.resolvePrincipalPermissions({
    principal: execution.actors.principal,
    execution,
  });
}

/**
 * Runs code as the user's deferred work in their own personal workspace, as their assistant runs
 * it, where `context.user(id)` reaches other people's workspaces.
 */
async function runAsAssistant(ctx: BackofficeScenarioContext, userId: string, code: string) {
  const execution = createBackofficeUserExecution({
    scope: { kind: "user", userId, jurisdiction: null },
    userId,
  });
  const runtimeContext = createRouteBackedRuntimeContext({
    emitter: { kind: "caller" },
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    execution,
  });
  return await runBackofficeCodemode({
    code,
    codemode: codemodeRunnerFor(
      ctx.runtime.objects.codemode.for(execution.scope).commands,
      execution,
    ),
    families: runtimeToolFamilies,
    toolContext: createBackofficeToolContext(runtimeContext),
  });
}

/** The `review.forwarded` events stored in the scope. */
async function forwardedEvents(ctx: BackofficeScenarioContext, scope: BackofficeContextScope) {
  const { events } = await ctx.runtime.objects.automations
    .for(scope)
    .commands.listEventsOfType({ source: "custom", eventType: "review.forwarded", cursor: null });
  return events;
}

async function rejection(promise: Promise<unknown>): Promise<Response> {
  const thrown = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  assert(thrown instanceof Response, `Expected a thrown Response, got ${String(thrown)}`);
  return thrown;
}

test("a personal workspace has no projects, so it offers none to open or create", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario<PersonalProjectsVars>({
      objects: scenarioObjects,
      name: "Personal workspaces have no projects",
      vars: () => ({ adaSession: "", adaCookie: "", adaId: "" }),
      steps: ({ when, then }) => [
        when.auth.signUp({ email: "ada@example.test", captureSessionCookieAs: "adaSession" }),
        then.assert("Ada signs in to Backoffice", async (ctx) => {
          const session = await authRequest(ctx, "/get-session", ctx.vars.adaSession);
          ctx.vars.adaId = z
            .object({ user: z.object({ id: z.string() }) })
            .parse(await session.json()).user.id;
          ctx.vars.adaCookie = await backofficeCookie(ctx, ctx.vars.adaSession);
        }),
        then.assert("her personal dashboard does not create a project", async (ctx) => {
          const response = await rejection(
            behindBackofficeLayout(dashboardAction)(
              routeRequest(
                ctx,
                ctx.vars.adaCookie,
                `/backoffice/dashboard/user/${ctx.vars.adaId}`,
                {
                  intent: "create-project",
                  name: "Ledger",
                },
              ),
            ),
          );
          assert(response.status === 404);
        }),
        then.assert("her personal terminal offers no project commands", async (ctx) => {
          for (const command of ["projects.create --name Ledger", "projects.list"]) {
            const result = await runTerminal(
              ctx,
              ctx.vars.adaCookie,
              `/backoffice/terminal/user/${ctx.vars.adaId}`,
              command,
            );
            assert.isFalse(result.ok, result.output);
            expect(result.output).toContain("unavailable");
          }
        }),
        then.assert("a page URL naming a personal project does not open", async (ctx) => {
          const response = await rejection(
            openPage(
              ctx,
              ctx.vars.adaCookie,
              `/backoffice/dashboard/project/user:${ctx.vars.adaId}:ledger`,
            ),
          );
          assert(response.status === 404, `Expected 404, got ${response.status}`);
        }),
      ],
    }),
  );
});

type MemberWorkspaceVars = {
  adaSession: string;
  adaCookie: string;
  adaId: string;
  beaSession: string;
  beaCookie: string;
  beaId: string;
  cyCookie: string;
  cyId: string;
  acmeId: string;
  invitationId: string;
};

test("an organization's owners and admins work in its members' personal workspaces", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario<MemberWorkspaceVars>({
      objects: scenarioObjects,
      name: "Member workspaces",
      env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false" },
      vars: () => ({
        adaSession: "",
        adaCookie: "",
        adaId: "",
        beaSession: "",
        beaCookie: "",
        beaId: "",
        cyCookie: "",
        cyId: "",
        acmeId: "",
        invitationId: "",
      }),
      steps: ({ when, then }) => [
        when.auth.signUp({ email: "ada@example.test", captureSessionCookieAs: "adaSession" }),
        when.auth.signUp({ email: "bea@example.test", captureSessionCookieAs: "beaSession" }),
        when.auth.signUp({ email: "cy@example.test", captureSessionCookieAs: "cyCookie" }),
        when.auth.createOrganization({
          cookie: ({ vars }) => vars.adaSession,
          name: "Acme",
          slug: "acme",
          captureOrganizationIdAs: "acmeId",
        }),
        when.auth.inviteMember({
          cookie: ({ vars }) => vars.adaSession,
          organizationId: ({ vars }) => vars.acmeId,
          email: "bea@example.test",
          captureInvitationIdAs: "invitationId",
        }),
        when.auth.acceptInvitation({
          cookie: ({ vars }) => vars.beaSession,
          invitationId: ({ vars }) => vars.invitationId,
        }),
        then.assert("Ada owns Acme, Bea is its member, and Cy is neither", async (ctx) => {
          for (const [session, id] of [
            [ctx.vars.adaSession, "adaId"],
            [ctx.vars.beaSession, "beaId"],
            [ctx.vars.cyCookie, "cyId"],
          ] as const) {
            const response = await authRequest(ctx, "/get-session", session);
            ctx.vars[id] = z
              .object({ user: z.object({ id: z.string() }) })
              .parse(await response.json()).user.id;
          }
          ctx.vars.adaCookie = await backofficeCookie(ctx, ctx.vars.adaSession);
          ctx.vars.beaCookie = await backofficeCookie(ctx, ctx.vars.beaSession);
          ctx.vars.cyCookie = await backofficeCookie(ctx, ctx.vars.cyCookie);
        }),
        then.assert("Ada opens Bea's personal dashboard, named for Bea", async (ctx) => {
          expect(
            await openPage(ctx, ctx.vars.adaCookie, `/backoffice/dashboard/user/${ctx.vars.beaId}`),
          ).toEqual({
            kind: "user",
            userId: ctx.vars.beaId,
            jurisdiction: null,
            label: "bea@example.test",
          });
        }),
        then.assert(
          "a member cannot open their administrator's personal workspace",
          async (ctx) => {
            const response = await rejection(
              openPage(ctx, ctx.vars.beaCookie, `/backoffice/dashboard/user/${ctx.vars.adaId}`),
            );
            assert(response.status === 404);
          },
        ),
        then.assert("someone outside Acme cannot open Bea's personal workspace", async (ctx) => {
          const response = await rejection(
            openPage(ctx, ctx.vars.cyCookie, `/backoffice/dashboard/user/${ctx.vars.beaId}`),
          );
          assert(response.status === 404);
        }),
        then.assert("Ada's deferred work in Bea's workspace acts as Bea would", async (ctx) => {
          expect(
            await deferredPermissions(ctx, ctx.vars.adaId, {
              kind: "user",
              userId: ctx.vars.beaId,
              jurisdiction: null,
            }),
          ).toContainEqual(BACKOFFICE_PERMISSION.store.modify);
        }),
        then.assert(
          "Bea forwards events from Acme into her own workspace, but not into Cy's",
          async (ctx) => {
            const exchange = await authRequest(ctx, "/backoffice-token", ctx.vars.beaSession, {
              selection: "required",
              organizationId: ctx.vars.acmeId,
            });
            assert(exchange.ok, await exchange.clone().text());
            const acmeCookie = [
              ctx.vars.beaSession,
              ...exchange.headers.getSetCookie().map((header) => header.split(";", 1)[0]),
            ].join("; ");
            const fire = (userId: string) =>
              runTerminal(
                ctx,
                acmeCookie,
                "/backoffice/terminal/org/acme",
                `events.fire --source custom --event-type review.forwarded --target-scope-json '${JSON.stringify({ kind: "user", userId })}' --format json`,
              );
            const own = await fire(ctx.vars.beaId);
            assert.isTrue(own.ok, own.output);
            const foreign = await fire(ctx.vars.cyId);
            assert.isFalse(foreign.ok, foreign.output);
            expect(
              await forwardedEvents(ctx, {
                kind: "user",
                userId: ctx.vars.beaId,
                jurisdiction: null,
              }),
            ).toHaveLength(1);
            expect(
              await forwardedEvents(ctx, {
                kind: "user",
                userId: ctx.vars.cyId,
                jurisdiction: null,
              }),
            ).toEqual([]);
          },
        ),
        then.assert(
          "Ada's assistant, working from her own workspace, lists Bea's integrations",
          async (ctx) => {
            const run = await runAsAssistant(
              ctx,
              ctx.vars.adaId,
              `async () => await context.user(${JSON.stringify(ctx.vars.beaId)}).integrations.list({ cursor: null })`,
            );
            expect(run.error).toBeUndefined();
            expect(run.result).toMatchObject({ connections: [] });
          },
        ),
        then.assert(
          "Cy's assistant reaches Bea's workspace but may neither list nor fire anything there",
          async (ctx) => {
            const bea = JSON.stringify(ctx.vars.beaId);
            const listed = await runAsAssistant(
              ctx,
              ctx.vars.cyId,
              `async () => await context.user(${bea}).integrations.list({ cursor: null })`,
            );
            expect(listed.error).toContain("integrations.read");
            const fired = await runAsAssistant(
              ctx,
              ctx.vars.cyId,
              `async () => await context.user(${bea}).events.fire({ source: "custom", eventType: "review.forwarded" })`,
            );
            expect(fired.error).toContain("events.emit");
            expect(
              await forwardedEvents(ctx, {
                kind: "user",
                userId: ctx.vars.beaId,
                jurisdiction: null,
              }),
            ).toHaveLength(1);
          },
        ),
        when.auth.removeMember({
          orgId: ({ vars }) => vars.acmeId,
          userId: ({ vars }) => vars.beaId,
        }),
        then.assert(
          "once Bea leaves Acme, Ada can no longer open, change, or work in her workspace",
          async (ctx) => {
            expect(
              await deferredPermissions(ctx, ctx.vars.adaId, {
                kind: "user",
                userId: ctx.vars.beaId,
                jurisdiction: null,
              }),
            ).toEqual([]);
            const opened = await rejection(
              openPage(ctx, ctx.vars.adaCookie, `/backoffice/dashboard/user/${ctx.vars.beaId}`),
            );
            assert(opened.status === 404);
            const created = await rejection(
              behindBackofficeLayout(dashboardAction)(
                routeRequest(
                  ctx,
                  ctx.vars.adaCookie,
                  `/backoffice/dashboard/user/${ctx.vars.beaId}`,
                  { intent: "create-project", name: "Audit" },
                ),
              ),
            );
            assert(created.status === 404);
            const listed = await rejection(
              runTerminal(
                ctx,
                ctx.vars.adaCookie,
                `/backoffice/terminal/user/${ctx.vars.beaId}`,
                "projects.list",
              ),
            );
            assert(listed.status === 404);
            const assisted = await runAsAssistant(
              ctx,
              ctx.vars.adaId,
              `async () => await context.user(${JSON.stringify(ctx.vars.beaId)}).integrations.list({ cursor: null })`,
            );
            expect(assisted.error).toContain("integrations.read");
          },
        ),
      ],
    }),
  );
});
