import { assert, describe, expect, test } from "vitest";

import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import {
  createBackofficeSystemExecution,
  createBackofficeUserExecution,
} from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { createInteractiveBashHost } from "@/fragno/runtime-tools/automation-host";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";

import { ApiObject } from "../../../../workers/api-object";
import { AppInstallationsObject } from "../../../../workers/app-installations-object";
import { AppsObject } from "../../../../workers/apps-object";
import { AuthObject } from "../../../../workers/auth-object";
import { AutomationsObject } from "../../../../workers/automations-object";
import { McpObject } from "../../../../workers/mcp-object";
import { OtpObject } from "../../../../workers/otp-object";
import { OverridesObject } from "../../../../workers/overrides-object";
import { TelegramObject } from "../../../../workers/telegram-object";
import { UploadObject } from "../../../../workers/upload-object";

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  APPS: (input) => new AppsObject(input),
  APP_INSTALLATIONS: (input) => new AppInstallationsObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  MCP: (input) => new McpObject(input),
  OTP: (input) => new OtpObject(input),
  OVERRIDES: (input) => new OverridesObject(input),
  TELEGRAM: (input) => new TelegramObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

const acme: BackofficeContextScope = { kind: "org", orgId: "org-acme", jurisdiction: null };

async function terminal(
  ctx: BackofficeScenarioContext,
  userId: string,
  scope: BackofficeContextScope,
) {
  const context = createRouteBackedRuntimeContext({
    emitter: { kind: "caller" },
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    execution: createBackofficeUserExecution({ scope, userId }),
  });
  assert(context.stateBackend);
  return (
    await createInteractiveBashHost({ context: { ...context, stateBackend: context.stateBackend } })
  ).bash;
}

async function systemTerminal(ctx: BackofficeScenarioContext) {
  return (
    await createInteractiveBashHost({
      context: createRouteBackedRuntimeContext({
        emitter: { kind: "caller" },
        runtime: ctx.runtime.services,
        kernel: new BackofficeKernel(ctx.runtime.services),
        execution: createBackofficeSystemExecution({ kind: "system" }),
      }),
    })
  ).bash;
}

const authOrigin = "https://backoffice.example";

async function callAuth(ctx: BackofficeScenarioContext, path: string, body: unknown) {
  return await ctx.runtime.objects.auth.singleton().http.fetch(
    new Request(`${authOrigin}/api/auth${path}`, {
      method: "POST",
      headers: {
        origin: authOrigin,
        "content-type": "application/json",
        "x-forwarded-for": "192.0.2.10",
      },
      body: JSON.stringify(body),
    }),
  );
}

async function runJson(bash: Awaited<ReturnType<typeof terminal>>, command: string) {
  const result = await bash.exec(`${command} --format json`);
  assert.equal(result.exitCode, 0, result.stderr);
  return JSON.parse(result.stdout);
}

describe("account and organization runtime tool scenarios", () => {
  test("an agency adds a client's people, who sign in without signing up", async () => {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "member provisioning through runtime tools",
        env: {
          DOCS_PUBLIC_BASE_URL: "https://backoffice.test/",
          // People open the app on a host of its own, which their links name.
          BACKOFFICE_APP_URL: "https://app.backoffice.test/",
          AUTH_EMAIL_VERIFICATION_ENABLED: "true",
          SIGN_UP_ACCESS_CODES_REQUIRED: "true",
        },
        fakes: ({ fake }) => ({ resend: fake.resend() }),
        vars: () => ({ patUserId: "" }),
        setup: ({ given }) => [
          given.auth.user({ id: "agency-owner", email: "owner@agency.example" }),
          given.auth.user({ id: "founder", email: "founder@example.com" }),
          given.auth.user({ id: "existing", email: "existing@example.com" }),
          given.auth.organization({
            id: "org-agency",
            name: "Agency",
            slug: "agency",
            ownerUserId: "agency-owner",
          }),
          given.auth.organization({
            id: "org-acme",
            name: "Acme",
            slug: "acme",
            ownerUserId: "founder",
          }),
        ],
        steps: ({ when, then }) => [
          {
            kind: "when",
            type: "auth.setOrganizationManager",
            label: "the agency manages Acme",
            async run(ctx) {
              await ctx.runtime.objects.auth.singleton().commands.setOrganizationManager({
                organizationId: "org-acme",
                managingOrganizationId: "org-agency",
              });
            },
          },
          when.auth.removeMember({ orgId: "org-acme", userId: "founder" }),
          then.assert("someone administrators have not vouched for only invites", async (ctx) => {
            const bash = await terminal(ctx, "agency-owner", acme);
            const refused = await bash.exec(
              'org.members.provision --email pat@example.com --name "Pat" --role owner',
            );
            assert.equal(refused.exitCode, 1);
            expect(refused.stderr).toContain("members.provision entitlement");
            expect((await runJson(bash, "org.members.list")).members).toEqual([]);

            const granted = await (
              await systemTerminal(ctx)
            ).exec(
              "admin.entitlements.set --scope user:agency-owner --key members.provision --value create-accounts",
            );
            assert.equal(granted.exitCode, 0, granted.stderr);
          }),
          then.assert(
            "the agency adds Acme's owner, whose personal workspace exists",
            async (ctx) => {
              const bash = await terminal(ctx, "agency-owner", acme);
              const added = await runJson(
                bash,
                'org.members.provision --email Pat@Example.com --name "Pat" --role owner',
              );
              expect(added).toMatchObject({ kind: "provisioned", roles: ["owner"] });
              ctx.vars.patUserId = added.userId;
              // Pat did not sign up, so nothing asks them to verify; an administrator does.
              await ctx.drain();
              expect(ctx.fakes.resend?.queueEmailCalls).toEqual([]);
              expect((await runJson(bash, "org.members.list")).members).toMatchObject([
                { userId: added.userId, email: "pat@example.com", name: "Pat", roles: ["owner"] },
              ]);
              expect(
                await ctx.runtime.objects.auth
                  .singleton()
                  .commands.findRootOwnerScope({ kind: "user", userId: added.userId }),
              ).toEqual({ kind: "user", userId: added.userId, jurisdiction: null });

              const secondOwner = await bash.exec(
                'org.members.provision --email sam@example.com --name "Sam" --role owner',
              );
              assert.equal(secondOwner.exitCode, 1);
              expect(
                (await runJson(bash, "org.members.list")).members.map(
                  ({ email }: { email: string }) => email,
                ),
              ).toEqual(["pat@example.com"]);
            },
          ),
          then.assert("an address with an account is invited instead", async (ctx) => {
            const bash = await terminal(ctx, "agency-owner", acme);
            const invited = await runJson(
              bash,
              'org.members.provision --email existing@example.com --name "Ex" --role member',
            );
            expect(invited).toMatchObject({
              kind: "invited",
              invitation: { email: "existing@example.com", roles: ["member"] },
            });
            expect(invited.invitation.url).toBe(
              `https://app.backoffice.test/backoffice/invitations/${invited.invitation.invitationId}`,
            );
            expect(
              (await runJson(bash, "org.members.list")).members.map(
                ({ email }: { email: string }) => email,
              ),
            ).toEqual(["pat@example.com"]);
          }),
          then.assert("an administrator verifies the address", async (ctx) => {
            const verified = await (
              await systemTerminal(ctx)
            ).exec("admin.users.verify-email --email pat@example.com");
            assert.equal(verified.exitCode, 0, verified.stderr);
            assert.equal(verified.stdout, "Verified pat@example.com.\n");
          }),
          {
            kind: "when",
            type: "auth.requestPasswordReset",
            label: "Pat asks to reset the password they never had",
            async run(ctx) {
              const requested = await callAuth(ctx, "/request-password-reset", {
                email: "pat@example.com",
              });
              assert(requested.ok, await requested.text());
            },
          },
          then.resend.queuedEmail({
            to: "pat@example.com",
            subject: "Reset your Leyway password",
          }),
          then.assert("the password from the reset signs Pat in", async (ctx) => {
            const link = ctx.fakes.resend?.queueEmailCalls
              .map(
                (call) =>
                  /https:\S+\/backoffice\/reset-password\?token=\S+/u.exec(
                    call.input.text ?? "",
                  )?.[0],
              )
              .find((match) => match !== undefined);
            assert(link, "Expected a reset link.");
            const token = new URL(link).searchParams.get("token");
            const reset = await callAuth(ctx, "/reset-password", {
              token,
              newPassword: "pats-new-password",
            });
            assert(reset.ok, await reset.text());
            const signedIn = await callAuth(ctx, "/sign-in/email", {
              email: "pat@example.com",
              password: "pats-new-password",
            });
            assert(signedIn.ok, await signedIn.clone().text());
            expect(await signedIn.json()).toMatchObject({
              user: { id: ctx.vars.patUserId, emailVerified: true },
            });
            expect(
              await runJson(await terminal(ctx, ctx.vars.patUserId, acme), "org.get"),
            ).toMatchObject({ roles: ["owner"], through: "membership" });
          }),
        ],
      }),
    );
  });

  test("an administrator adds people to any organization, creating accounts as needed", async () => {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "administrator member provisioning",
        env: { DOCS_PUBLIC_BASE_URL: "https://backoffice.test/" },
        setup: ({ given }) => [
          given.auth.user({ id: "owner", email: "owner@example.com" }),
          given.auth.user({ id: "existing", email: "existing@example.com" }),
          given.auth.organization({
            id: "org-acme",
            name: "Acme",
            slug: "acme",
            ownerUserId: "owner",
          }),
        ],
        steps: ({ then }) => [
          then.assert("new and existing addresses both become members", async (ctx) => {
            const owner = await terminal(ctx, "owner", acme);
            await runJson(
              owner,
              "org.invitations.create --email existing@example.com --role owner",
            );
            const bash = await systemTerminal(ctx);
            const created = await runJson(
              bash,
              'admin.org.members.provision --org acme --email new@example.com --name "New" --role admin',
            );
            expect(created).toMatchObject({
              organizationId: "org-acme",
              roles: ["admin"],
              created: true,
            });
            expect(
              await runJson(
                bash,
                'admin.org.members.provision --org acme --email existing@example.com --name "Ex" --role member',
              ),
            ).toEqual({
              organizationId: "org-acme",
              userId: "existing",
              roles: ["member"],
              created: false,
            });
            const members = (await runJson(bash, "admin.org.members.list --org acme")).members;
            expect(
              members.map(({ email, roles }: { email: string; roles: string[] }) => ({
                email,
                roles,
              })),
            ).toEqual(
              expect.arrayContaining([
                { email: "new@example.com", roles: ["admin"] },
                { email: "existing@example.com", roles: ["member"] },
              ]),
            );
            // An invitation still pending would add a second membership when accepted.
            expect(await runJson(owner, "org.invitations.list")).toMatchObject({
              invitations: [],
            });
          }),
        ],
      }),
    );
  });

  test("an organization admin invites a user who accepts from their own account", async () => {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "organization invitation through runtime tools",
        env: { DOCS_PUBLIC_BASE_URL: "https://backoffice.test/" },
        vars: () => ({ invitationId: "" }),
        setup: ({ given }) => [
          given.auth.user({ id: "owner", email: "owner@example.com" }),
          given.auth.user({ id: "admin", email: "admin@example.com" }),
          given.auth.user({ id: "member", email: "member@example.com" }),
          given.auth.user({ id: "invitee", email: "invitee@example.com" }),
          given.auth.organization({
            id: "org-acme",
            name: "Acme",
            slug: "acme",
            ownerUserId: "owner",
          }),
          given.auth.member({ orgId: "org-acme", userId: "admin", roles: ["admin"] }),
          given.auth.member({ orgId: "org-acme", userId: "member", roles: ["member"] }),
        ],
        steps: ({ then }) => [
          then.assert("members can read but not manage the organization", async (ctx) => {
            const bash = await terminal(ctx, "member", acme);
            expect(await runJson(bash, "org.get")).toMatchObject({
              organization: { name: "Acme", slug: "acme" },
              roles: ["member"],
            });
            const denied = await bash.exec(
              "org.invitations.create --email invitee@example.com --role member",
            );
            assert.equal(denied.exitCode, 1);
            expect(denied.stderr).toContain("Required permission: org.manage.");
          }),
          then.assert("admins cannot invite owners", async (ctx) => {
            const denied = await (
              await terminal(ctx, "admin", acme)
            ).exec("org.invitations.create --email invitee@example.com --role owner");
            assert.equal(denied.exitCode, 1);
            expect(denied.stderr).toMatch(/not allowed to invite a user with this role/iu);
          }),
          then.assert("admins rename the organization and invite by link", async (ctx) => {
            const bash = await terminal(ctx, "admin", acme);
            expect(await runJson(bash, 'org.update --name "Acme Inc."')).toMatchObject({
              name: "Acme Inc.",
              slug: "acme",
            });
            const created = await bash.exec(
              "org.invitations.create --email Invitee@Example.com --role member",
            );
            assert.equal(created.exitCode, 0, created.stderr);
            const [invitation] = (await runJson(bash, "org.invitations.list")).invitations;
            expect(invitation).toMatchObject({ email: "invitee@example.com", roles: ["member"] });
            expect(created.stdout).toBe(
              `https://backoffice.test/backoffice/invitations/${invitation.invitationId}\n`,
            );
            expect(invitation.url).toBe(created.stdout.trim());
            ctx.vars.invitationId = invitation.invitationId;

            const repeated = await bash.exec(
              "org.invitations.create --email invitee@example.com --role member",
            );
            assert.equal(repeated.exitCode, 1);
            expect(repeated.stderr).toMatch(/already invited/iu);
          }),
          then.assert("the invitee accepts from their own account", async (ctx) => {
            const bash = await terminal(ctx, "invitee", {
              kind: "user",
              userId: "invitee",
              jurisdiction: null,
            });
            expect(await runJson(bash, "account.orgs.list")).toEqual({ organizations: [] });
            expect((await runJson(bash, "account.invitations.list")).invitations).toMatchObject([
              {
                invitationId: ctx.vars.invitationId,
                organization: { name: "Acme Inc.", slug: "acme" },
                roles: ["member"],
              },
            ]);
            const accepted = await bash.exec(
              `account.invitations.accept --invitation ${ctx.vars.invitationId}`,
            );
            assert.equal(accepted.exitCode, 0, accepted.stderr);
            assert(accepted.stdout === "Joined Acme Inc. (acme): member\n");
            expect(await runJson(bash, "account.invitations.list")).toEqual({ invitations: [] });
          }),
          then.assert("the organization reflects the accepted invitation", async (ctx) => {
            const bash = await terminal(ctx, "invitee", acme);
            expect(await runJson(bash, "org.invitations.list")).toMatchObject({
              invitations: [],
            });
            const firstPage = await runJson(bash, "org.members.list --page-size 3");
            assert.equal(firstPage.hasNextPage, true);
            const secondPage = await runJson(
              bash,
              `org.members.list --page-size 3 --cursor ${firstPage.nextCursor}`,
            );
            assert.equal(secondPage.hasNextPage, false);
            const members = [...firstPage.members, ...secondPage.members];
            expect(
              members.map(({ email, roles }: { email: string; roles: string[] }) => ({
                email,
                roles,
              })),
            ).toEqual(
              expect.arrayContaining([
                { email: "owner@example.com", roles: ["owner"] },
                { email: "admin@example.com", roles: ["admin"] },
                { email: "member@example.com", roles: ["member"] },
                { email: "invitee@example.com", roles: ["member"] },
              ]),
            );
            assert.equal(members.length, 4);
          }),
          then.assert("users manage only their own profile", async (ctx) => {
            const bash = await terminal(ctx, "invitee", acme);
            expect(await runJson(bash, 'account.profile.update --name "Ivy"')).toMatchObject({
              userId: "invitee",
              name: "Ivy",
            });
            const me = await bash.exec("account.me --print name");
            assert.equal(me.exitCode, 0, me.stderr);
            assert.equal(me.stdout, "Ivy\n");
            expect(await runJson(bash, "account.applications.list")).toMatchObject({
              consents: [],
              hasNextPage: false,
            });
          }),
          then.assert("members leave, but not the only owner", async (ctx) => {
            const owner = await (
              await terminal(ctx, "owner", { kind: "user", userId: "owner", jurisdiction: null })
            ).exec("account.orgs.leave --org acme");
            assert.equal(owner.exitCode, 1);
            const invitee = await terminal(ctx, "invitee", {
              kind: "user",
              userId: "invitee",
              jurisdiction: null,
            });
            const left = await invitee.exec("account.orgs.leave --org acme");
            assert.equal(left.exitCode, 0, left.stderr);
            assert.equal(left.stdout, "Left Acme Inc. (acme).\n");
            expect(await runJson(invitee, "account.orgs.list")).toEqual({ organizations: [] });
            const members = (await runJson(await terminal(ctx, "owner", acme), "org.members.list"))
              .members;
            expect(members.map(({ email }: { email: string }) => email)).toContain(
              "owner@example.com",
            );
            expect(members).toHaveLength(3);
          }),
        ],
      }),
    );
  });
});
