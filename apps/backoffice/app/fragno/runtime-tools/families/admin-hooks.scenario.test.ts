import { assert, expect, test } from "vitest";

import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import {
  createBackofficeSystemExecution,
  createBackofficeUserExecution,
} from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { AUTOMATION_SYSTEM_INITIATOR } from "@/fragno/automation/actors";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { createInteractiveBashHost } from "@/fragno/runtime-tools/automation-host";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";

import { AuthObject } from "../../../../workers/auth-object";
import { AutomationsObject } from "../../../../workers/automations-object";
import { OtpObject } from "../../../../workers/otp-object";
import { TelegramObject } from "../../../../workers/telegram-object";
import { UploadObject } from "../../../../workers/upload-object";

const objects = {
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  // An organization's terminal keeps its files in Upload; no step here uses API.
  UPLOAD: (input) => new UploadObject(input),
  // Signing up takes an access code from OTP.
  OTP: (input) => new OtpObject(input),
  // No bot is set up, so System's Telegram has no hooks.
  TELEGRAM: (input) => new TelegramObject(input),
  API: null,
} satisfies LocalBackofficeObjects;

const acme = { kind: "org", orgId: "org-1", jurisdiction: null } as const;
const ingestHooks = "--scope org:acme --object automations";

async function terminal(ctx: BackofficeScenarioContext, scope: BackofficeContextScope) {
  const context = createRouteBackedRuntimeContext({
    emitter: { kind: "caller" },
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    execution:
      scope.kind === "system"
        ? createBackofficeUserExecution({ scope, userId: "admin-1" })
        : createBackofficeSystemExecution(scope),
  });
  assert(context.stateBackend);
  return (
    await createInteractiveBashHost({ context: { ...context, stateBackend: context.stateBackend } })
  ).bash;
}

async function admin(ctx: BackofficeScenarioContext, command: string) {
  const result = await (await terminal(ctx, { kind: "system" })).exec(`${command} --format json`);
  assert.equal(result.exitCode, 0, result.stderr);
  return JSON.parse(result.stdout);
}

async function ingestHooksOfStatus(ctx: BackofficeScenarioContext, status: string) {
  const queue = await admin(ctx, `admin.hooks.list ${ingestHooks} --status ${status}`);
  return (queue.items as { id: string; hookName: string }[]).filter(
    (hook) => hook.hookName === "internalIngestEvent",
  );
}

async function signUp(ctx: BackofficeScenarioContext, email: string) {
  const created = await ctx.runtime.objects.otp.singleton().commands.createAccessCode({
    label: `Sign-up for ${email}`,
    codeSource: "random",
    expiresInDays: null,
  });
  assert(created.ok);
  const response = await ctx.runtime.objects.auth.singleton().http.fetch(
    new Request("https://backoffice.example/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "New User",
        email,
        password: "password123",
        accessCode: created.accessCode.code,
      }),
    }),
  );
  assert(response.ok, await response.text());
}

async function ingestEvent(ctx: BackofficeScenarioContext, id: string) {
  await ctx.runtime.objects.automations.for(acme).commands.ingestEvent({
    id,
    scopeRestriction: null,
    allocation: UNALLOCATED,
    scope: acme,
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

test("a System administrator inspects and stops any scope's durable hooks", async () => {
  let stoppedHookId = "";
  let otherHookId = "";

  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "a System administrator inspects and stops any scope's durable hooks",
      objects,
      // Only alarms run hooks here, as on Cloudflare: draining would run them regardless.
      options: { drain: false, allowFailedDurableHooks: true },
      setup: ({ given }) => [
        given.auth.user({ id: "admin-1", role: "admin" }),
        given.organization.exists({ id: acme.orgId, slug: "acme" }),
      ],
      steps: ({ then, runner }) => [
        then.assert("two ingested events queue two hooks", async (ctx) => {
          await ingestEvent(ctx, "intake-stopped");
          await ingestEvent(ctx, "intake-other");
        }),
        runner.dropObjectAlarm({ binding: "AUTOMATIONS", scope: acme }),
        then.assert("the administrator lists the organization's pending hooks", async (ctx) => {
          const pending = await ingestHooksOfStatus(ctx, "pending");
          expect(pending).toHaveLength(2);
          // Payloads can be large; reading one hook returns its own.
          expect(pending[0]).not.toHaveProperty("payload");
          [stoppedHookId, otherHookId] = pending.map((hook) => hook.id) as [string, string];
          expect(await ingestHooksOfStatus(ctx, "failed")).toEqual([]);
        }),
        then.assert("marking a hook failed records why and keeps it from running", async (ctx) => {
          expect(
            await admin(ctx, `admin.hooks.fail ${ingestHooks} --hook-id ${stoppedHookId}`),
          ).toEqual({ result: "failed" });
          expect(
            await admin(ctx, `admin.hooks.get ${ingestHooks} --hook-id ${stoppedHookId}`),
          ).toMatchObject({ status: "failed", error: "Marked failed by an administrator." });

          await admin(ctx, `admin.hooks.wake ${ingestHooks}`);
          await ctx.runtime.drainAlarms();
          expect(
            await admin(ctx, `admin.hooks.get ${ingestHooks} --hook-id ${otherHookId}`),
          ).toMatchObject({ status: "completed" });
          expect(await ingestHooksOfStatus(ctx, "failed")).toEqual([
            expect.objectContaining({ id: stoppedHookId }),
          ]);
          expect(
            await admin(ctx, `admin.hooks.fail ${ingestHooks} --hook-id ${otherHookId}`),
          ).toEqual({ result: "not_active" });
        }),
        then.assert("Auth's own queue reads and stops the same way", async (ctx) => {
          // Signing up queues an Auth hook; the step leaves it queued, where when.auth.signUp
          // would run it.
          await signUp(ctx, "new-user@example.com");
          const authHooks = "--scope system --object auth";
          const queue = await admin(ctx, `admin.hooks.list ${authHooks} --status pending`);
          const [userCreated] = (queue.items as { id: string; hookName: string }[]).filter(
            (hook) => hook.hookName === "onUserCreated",
          );
          assert(userCreated);
          expect(
            await admin(ctx, `admin.hooks.get ${authHooks} --hook-id ${userCreated.id}`),
          ).toMatchObject({
            status: "pending",
            payload: { user: { email: "new-user@example.com" } },
          });

          expect(
            await admin(ctx, `admin.hooks.fail ${authHooks} --hook-id ${userCreated.id}`),
          ).toEqual({ result: "failed" });
          await admin(ctx, `admin.hooks.wake ${authHooks}`);
          await ctx.runtime.drainAlarms();
          expect(
            await admin(ctx, `admin.hooks.get ${authHooks} --hook-id ${userCreated.id}`),
          ).toMatchObject({ status: "failed", attempts: 0 });
        }),
        then.assert(
          "an object a scope lacks, or has not set up, has no hooks there",
          async (ctx) => {
            const bash = await terminal(ctx, { kind: "system" });
            const missing = await bash.exec("admin.hooks.list --scope org:acme --object auth");
            expect(missing.exitCode).not.toBe(0);
            expect(missing.stderr).toContain("Auth has no durable hooks in org:acme.");
            const notSetUp = await bash.exec("admin.hooks.list --scope system --object telegram");
            expect(notSetUp.exitCode).not.toBe(0);
            expect(notSetUp.stderr).toContain("Telegram has no durable hooks in system.");
          },
        ),
        then.assert("outside System, no scope reads hooks", async (ctx) => {
          const bash = await terminal(ctx, acme);
          expect(
            (await bash.exec("admin.hooks.list --scope org:acme --object automations")).stderr,
          ).toContain(
            "Backoffice command unavailable: 'admin.hooks.list' is not supported in the current organization scope.",
          );
          expect((await bash.exec("hooks.list --fragment automations")).stderr).toContain(
            "hooks.list: command not found",
          );
        }),
      ],
    }),
  );
});
