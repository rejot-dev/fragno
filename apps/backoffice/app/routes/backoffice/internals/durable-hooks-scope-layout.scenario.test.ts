import { expect, test, assert } from "vitest";

import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";

import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import type { BackofficeMeData } from "@/fragno/auth/contracts";
import { AUTOMATION_SYSTEM_INITIATOR } from "@/fragno/automation/actors";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { provideBackofficeShellRequest } from "@/layouts/backoffice-layout.test-support";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { AuthObject } from "../../../../workers/auth-object";
import { AutomationsObject } from "../../../../workers/automations-object";
import { action as failHookAction, loader as hookDetailLoader } from "./durable-hooks-scope-detail";
import { action, loader } from "./durable-hooks-scope-layout";

const scenarioObjects = {
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
} satisfies LocalBackofficeObjects;

const origin = "https://backoffice.example";
const pagePath = "/backoffice/internals/system/system/durable-hooks/automations";
const administrator = {
  user: {
    id: "admin-1",
    personalScope: { kind: "user", userId: "admin-1", jurisdiction: null },
    email: "admin@example.test",
    role: "admin",
  },
} as unknown as BackofficeMeData;

function routeArgs(ctx: BackofficeScenarioContext, request: Request, hookId?: string) {
  const context = createBackofficeRouterContextProvider(request, {
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    env: ctx.runtime.env as unknown as CloudflareEnv,
    ctx: {} as ExecutionContext,
  });
  provideBackofficeShellRequest(context, { me: administrator, routeScope: { kind: "system" } });
  return {
    request,
    context,
    url: new URL(request.url),
    params: { scopeKind: "system", scopeId: "system", objectId: "automations", hookId },
  } as never;
}

async function openIngestHooks(ctx: BackofficeScenarioContext, search = "") {
  const { items } = await loader(routeArgs(ctx, new Request(`${origin}${pagePath}${search}`)));
  return items.filter((hook) => hook.hookName === "internalIngestEvent");
}

async function openHook(ctx: BackofficeScenarioContext, hookId: string) {
  const { hook } = await hookDetailLoader(
    routeArgs(ctx, new Request(`${origin}${pagePath}/${hookId}`), hookId),
  );
  return hook;
}

async function markHookFailed(ctx: BackofficeScenarioContext, hookId: string) {
  const { failed } = await failHookAction(
    routeArgs(
      ctx,
      new Request(`${origin}${pagePath}/${hookId}`, { method: "POST", headers: { origin } }),
      hookId,
    ),
  );
  return failed;
}

async function ingestEvent(ctx: BackofficeScenarioContext, id: string) {
  await ctx.runtime.objects.automations.singleton().commands.ingestEvent({
    id,
    scopeRestriction: null,
    allocation: UNALLOCATED,
    scope: { kind: "system" },
    source: "custom",
    eventType: "intake.received",
    occurredAt: "2026-01-01T00:00:00.000Z",
    sequence: null,
    payload: {},
    actors: { initiator: AUTOMATION_SYSTEM_INITIATOR, principal: null, delegation: [] },
    subject: null,
    causation: { kind: "origin" },
  });
}

test("an administrator wakes the hooks a lost alarm left pending", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "an administrator wakes the hooks a lost alarm left pending",
      // Only alarms run hooks here, as on Cloudflare: draining would run them regardless.
      options: { drain: false },
      steps: ({ then, runner }) => [
        then.assert("ingesting an event queues its hook", async (ctx) => {
          await ingestEvent(ctx, "intake-event");
          expect(await openIngestHooks(ctx)).toEqual([
            expect.objectContaining({ status: "pending" }),
          ]);
        }),
        runner.dropObjectAlarm({ binding: "AUTOMATIONS", scope: { kind: "singleton" } }),
        then.assert("without its alarm, the hook stays pending", async (ctx) => {
          await ctx.runtime.drainAlarms();
          expect(await openIngestHooks(ctx)).toEqual([
            expect.objectContaining({ status: "pending" }),
          ]);
        }),
        then.assert("waking the object's hooks runs the pending hook", async (ctx) => {
          const woke = await action(
            routeArgs(
              ctx,
              new Request(`${origin}${pagePath}`, { method: "POST", headers: { origin } }),
            ),
          );
          expect(woke).toEqual({ woke: true });
          await ctx.runtime.drainAlarms();
          expect(await openIngestHooks(ctx)).toEqual([
            expect.objectContaining({ status: "completed" }),
          ]);
        }),
      ],
    }),
  );
});

test("an administrator marks a hook failed so it no longer runs", async () => {
  let stoppedHookId = "";
  let otherHookId = "";

  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "an administrator marks a hook failed so it no longer runs",
      options: { drain: false },
      steps: ({ then, runner }) => [
        then.assert("two ingested events queue two hooks", async (ctx) => {
          await ingestEvent(ctx, "intake-stopped");
          await ingestEvent(ctx, "intake-other");
          expect(await openIngestHooks(ctx, "?status=pending")).toHaveLength(2);
          expect(await openIngestHooks(ctx, "?status=failed")).toEqual([]);
        }),
        runner.dropObjectAlarm({ binding: "AUTOMATIONS", scope: { kind: "singleton" } }),
        then.assert("a hook's detail opens by id, off any page of the queue", async (ctx) => {
          const [firstPageHook] = await openIngestHooks(ctx, "?status=pending&pageSize=1");
          const offPageHook = (await openIngestHooks(ctx, "?status=pending")).find(
            (hook) => hook.id !== firstPageHook!.id,
          );
          otherHookId = firstPageHook!.id;
          stoppedHookId = offPageHook!.id;
          expect(await openHook(ctx, stoppedHookId)).toEqual(
            expect.objectContaining({ id: stoppedHookId, status: "pending" }),
          );
        }),
        then.assert("marking the hook failed moves it to the failed hooks", async (ctx) => {
          assert((await markHookFailed(ctx, stoppedHookId)) === "failed");
          expect(await openIngestHooks(ctx, "?status=failed")).toEqual([
            expect.objectContaining({
              id: stoppedHookId,
              error: "Marked failed by an administrator.",
            }),
          ]);
          expect(await openIngestHooks(ctx, "?status=pending")).toEqual([
            expect.objectContaining({ id: otherHookId }),
          ]);
        }),
        then.assert("waking the hooks runs only the other hook", async (ctx) => {
          await action(
            routeArgs(
              ctx,
              new Request(`${origin}${pagePath}`, { method: "POST", headers: { origin } }),
            ),
          );
          await ctx.runtime.drainAlarms();
          expect(await openHook(ctx, stoppedHookId)).toEqual(
            expect.objectContaining({ status: "failed" }),
          );
          expect(await openHook(ctx, otherHookId)).toEqual(
            expect.objectContaining({ status: "completed" }),
          );
          assert((await markHookFailed(ctx, otherHookId)) === "not_active");
        }),
      ],
    }),
  );
});
