import { assert, expect, test } from "vitest";

import { integrationSetupProgressSchema } from "@leyway/api/v0/integrations";
import type { BackofficeUserContextScope } from "@leyway/api/v0/shared/scope";

import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import type { BackofficeScenarioContext } from "@/fragno/automation/scenario";
import { setOverrideInScope } from "@/fragno/overrides/overrides.server";
import { action as connectorWebhook } from "@/routes/api/connector-webhook";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { AppInstallationsObject } from "../../../../../workers/app-installations-object";
import { AppsObject } from "../../../../../workers/apps-object";
import { AuthObject } from "../../../../../workers/auth-object";
import { AutomationsObject } from "../../../../../workers/automations-object";
import { BillingObject } from "../../../../../workers/billing-object";
import { CodemodeObject } from "../../../../../workers/codemode-object";
import { OverridesObject } from "../../../../../workers/overrides-object";
import { ProjectConnectorObject } from "../../../../../workers/project-connector-object";
import { UploadObject } from "../../../../../workers/upload-object";
import { runProjectConnectorScenario } from "../project-connector-scenario.test-utils";
import { encodeConnectorConnectionId } from "./connector-connection-id";

const scenarioObjects = {
  APPS: (input) => new AppsObject(input),
  APP_INSTALLATIONS: (input) => new AppInstallationsObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  BILLING: (input) => new BillingObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  OVERRIDES: (input) => new OverridesObject(input),
  PROJECT_CONNECTOR: (input) => new ProjectConnectorObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

const organization = { kind: "org", orgId: "org-1", jurisdiction: null } as const;
const members = ["user-a", "user-b", "user-c"] as const;
const personal = (userId: string): BackofficeUserContextScope => ({
  kind: "user",
  userId,
  jurisdiction: null,
});
// Discovery preassigns the service as the name for the gateway's only Gmail provider.
const connectionId = encodeConnectorConnectionId(["named", "project-1", "gmail-provider", "gmail"]);
// One email, as each mailbox's poll reports it: Gmail's ID differs per mailbox, its Message-ID not.
const internetMessageId = "<CAF1234@mail.gmail.com>";
const gmailMessage = (userId: string) => ({
  messageId: `msg-${userId}`,
  threadId: `thread-${userId}`,
  historyId: null,
  labelIds: ["INBOX", "UNREAD"],
  subject: "Invoice question",
  sender: "Customer <Customer@Acme.com>",
  to: "a@us.test, b@us.test",
  messageTimestamp: "1798535640000",
});

async function runIntegrations(ctx: BackofficeScenarioContext, userId: string, call: string) {
  const run = await ctx.runCodemode({
    scope: personal(userId),
    label: `integrations for ${userId}`,
    code: `async () => {
      try {
        return { ok: true, value: await integrations.${call} };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    }`,
  });
  return run.result as { ok: true; value: unknown } | { ok: false; error: string };
}

async function requireIntegrations(ctx: BackofficeScenarioContext, userId: string, call: string) {
  const result = await runIntegrations(ctx, userId, call);
  assert(result.ok, result.ok ? "" : result.error);
  return result.value;
}

const execute = (actionId: string, input: Record<string, unknown>) =>
  `execute(${JSON.stringify({ connectionId, actionId, input })})`;

/** Connects Gmail through setup, as an agent would; the gateway's link ends in the request ID. */
async function connectGmail(
  ctx: BackofficeScenarioContext,
  gateway: { authorize(requestId: string, accountId: string): void },
  userId: string,
) {
  const progress = integrationSetupProgressSchema.parse(
    await requireIntegrations(
      ctx,
      userId,
      `setup({ kind: "input", connectionId: ${JSON.stringify(connectionId)}, input: { start: true } })`,
    ),
  );
  assert(progress.status === "needs-authorization");
  const requestId = new URL(progress.authorizationUrl).pathname.split("/").at(-1);
  assert(requestId);
  gateway.authorize(requestId, `gmail-${userId}`);
  expect(
    await requireIntegrations(
      ctx,
      userId,
      `setup({ kind: "check", connectionId: ${JSON.stringify(connectionId)} })`,
    ),
  ).toMatchObject({ status: "ready" });
}

/** Posts a delivery to the Worker's endpoint, as OOMOL would. */
async function deliver(
  ctx: BackofficeScenarioContext,
  delivery: { body: string; headers: Record<string, string> },
) {
  const request = new Request("https://backoffice.example/api/connector-webhook", {
    method: "POST",
    headers: delivery.headers,
    body: delivery.body,
  });
  const response = await connectorWebhook({
    request,
    url: new URL(request.url),
    pattern: "/api/connector-webhook",
    params: {},
    context: createBackofficeRouterContextProvider(request, {
      runtime: ctx.runtime.services,
      kernel: new BackofficeKernel(ctx.runtime.services),
      env: ctx.runtime.env as unknown as CloudflareEnv,
      ctx: {} as ExecutionContext,
    }),
  });
  return { status: response.status, body: await response.json() };
}

test("members who share Gmail each bring their copy of an email into the organization, once per delivery", async () => {
  await runProjectConnectorScenario<{ subscriptions: Record<string, string> }>((gateway) => {
    gateway.actionHandlers.set("gmail.fetch_message_by_message_id", () => ({
      output: { payload: { headers: [{ name: "Message-ID", value: internetMessageId }] } },
    }));
    return {
      objects: scenarioObjects,
      name: "Connector triggers shared with an organization",
      vars: () => ({ subscriptions: {} }),
      setup: ({ given }) => [
        ...members.map((id) => given.auth.user({ id })),
        given.auth.organization({ id: "org-1", ownerUserId: "user-a" }),
        given.auth.member({ orgId: "org-1", userId: "user-b" }),
        given.auth.member({ orgId: "org-1", userId: "user-c" }),
        given.organization.exists({ id: "org-1", ownerUserId: "user-a" }),
        ...members.map((id) =>
          given.featureFlag({ scope: personal(id), key: "connector-triggers", enabled: true }),
        ),
      ],
      steps: ({ then, runner }) => [
        then.assert("each member subscribes and shares, sharing one subscription", async (ctx) => {
          for (const userId of members) {
            await connectGmail(ctx, gateway, userId);
            expect(
              await requireIntegrations(ctx, userId, execute("triggers.types", {})),
            ).toMatchObject({ eventTypes: [{ source: "gmail", eventType: "message.received" }] });
            const subscribed = (await requireIntegrations(
              ctx,
              userId,
              execute("triggers.subscribe", { eventType: "message.received" }),
            )) as { subscription: { subscriptionId: string }; created: boolean };
            assert(subscribed.created);
            ctx.vars.subscriptions[userId] = subscribed.subscription.subscriptionId;
            // A second workflow on the event shares the subscription.
            expect(
              await requireIntegrations(
                ctx,
                userId,
                execute("triggers.subscribe", { eventType: "message.received" }),
              ),
            ).toMatchObject({ created: false });
            expect(
              await requireIntegrations(
                ctx,
                userId,
                execute("triggers.share", {
                  eventType: "message.received",
                  organizationId: "org-1",
                }),
              ),
            ).toMatchObject({ shared: true });
          }
          // Each polled every 30 minutes, not OOMOL's default of two.
          expect(
            [...gateway.triggerSubscriptions.values()].map(
              ({ intervalSeconds }) => intervalSeconds,
            ),
          ).toEqual([1800, 1800, 1800]);
          expect(
            await requireIntegrations(ctx, "user-b", execute("triggers.list", {})),
          ).toMatchObject({
            subscriptions: [
              {
                eventType: "message.received",
                status: "active",
                initialized: true,
                sharedWith: ["org-1"],
              },
            ],
          });
          // The first share created the organization's switch, on by default and visible.
          const accepts = await ctx.runtime.objects.automations
            .for(organization)
            .commands.listForwardAccepts();
          expect(accepts).toMatchObject([
            { id: "members-connector-events", enabled: true, from: { kind: "members" } },
          ]);
        }),
        then.assert("one email reaches every mailbox, and a retry records nothing", async (ctx) => {
          for (const userId of members) {
            const delivery = await gateway.triggerDelivery(
              ctx.vars.subscriptions[userId]!,
              gmailMessage(userId),
              `evt-${userId}`,
            );
            expect(await deliver(ctx, delivery)).toEqual({
              status: 200,
              body: { recorded: true },
            });
            if (userId === "user-a") {
              expect(await deliver(ctx, delivery)).toEqual({
                status: 200,
                body: { recorded: false },
              });
            }
          }
          const forged = await gateway.triggerDelivery(
            ctx.vars.subscriptions["user-a"]!,
            gmailMessage("user-a"),
            "evt-forged",
          );
          expect(
            await deliver(ctx, { ...forged, body: forged.body.replace("Invoice", "Refund") }),
          ).toMatchObject({ status: 401 });
        }),
        runner.drain(),
        then.automation.event({
          scope: personal("user-a"),
          where: { id: "evt-user-a" },
          expected: {
            source: "gmail",
            eventType: "message.received",
            subject: { userId: "user-a", connectionId, account: "gmail-user@example.test" },
            payload: {
              messageId: "msg-user-a",
              internetMessageId,
              sender: "Customer <Customer@Acme.com>",
              receivedAt: new Date(1798535640000).toISOString(),
            },
          },
        }),
        ...members.map((userId) =>
          then.automation.event({
            scope: organization,
            where: { id: `evt-${userId}` },
            expected: {
              source: "gmail",
              eventType: "message.received",
              subject: { userId, connectionId },
              causation: { kind: "forward" },
            },
          }),
        ),
        then.assert(
          "each copy names its mailbox's owner and the same email, from the same sender",
          async (ctx) => {
            const { events } = await ctx.runtime.objects.automations
              .for(organization)
              .commands.listEventsOfType({
                source: "gmail",
                eventType: "message.received",
                cursor: null,
              });
            const copies = members.map((userId) => {
              const copy = events.find(({ id }) => id === `evt-${userId}`);
              assert(copy);
              return copy;
            });
            expect(copies.map(({ actors }) => actors.principal?.id)).toEqual([...members]);
            expect(new Set(copies.map(({ actors }) => actors.initiator.id))).toEqual(
              new Set(["customer@acme.com"]),
            );
            const emailKeys = new Set(copies.map(({ payload }) => payload.emailKey));
            assert(emailKeys.size === 1);
            expect([...emailKeys][0]).not.toBe(internetMessageId);
          },
        ),
        then.automation.event({
          scope: organization,
          where: { source: "gmail", eventType: "sharing.changed" },
          expected: { payload: { eventType: "message.received", shared: true } },
        }),
        then.assert("a member who leaves stops sharing into the organization", async (ctx) => {
          expect(
            await ctx.runtime.objects.auth
              .singleton()
              .commands.leaveOrganization({ userId: "user-b", organizationId: "org-1" }),
          ).toEqual({ ok: true, value: null });
          const route = await ctx.runtime.objects.automations
            .for(personal("user-b"))
            .commands.getRouteForAuthority({
              id: `connector-share:org-1:gmail:message.received:${connectionId}`,
            });
          expect(route).toMatchObject({ enabled: false });
        }),
        then.assert("pausing, unsharing, and unsubscribing reach the gateway", async (ctx) => {
          const pauseResult = await requireIntegrations(
            ctx,
            "user-c",
            execute("triggers.pause", { eventType: "message.received" }),
          );
          expect(pauseResult).toMatchObject({ status: "paused", pauseReason: "manual" });
          expect(
            await requireIntegrations(
              ctx,
              "user-c",
              execute("triggers.setInterval", {
                eventType: "message.received",
                intervalSeconds: 300,
              }),
            ),
          ).toMatchObject({ intervalSeconds: 300 });
          const tooOften = await runIntegrations(
            ctx,
            "user-c",
            execute("triggers.setInterval", { eventType: "message.received", intervalSeconds: 60 }),
          );
          assert(!tooOften.ok);
          expect(tooOften.error).toContain("at most every 120 seconds");
          expect(
            await requireIntegrations(
              ctx,
              "user-c",
              execute("triggers.unshare", {
                eventType: "message.received",
                organizationId: "org-1",
              }),
            ),
          ).toEqual({ unshared: true });
          expect(
            await requireIntegrations(ctx, "user-c", execute("triggers.list", {})),
          ).toMatchObject({ subscriptions: [{ status: "paused", sharedWith: [] }] });
          expect(
            await requireIntegrations(
              ctx,
              "user-b",
              execute("triggers.unsubscribe", { eventType: "message.received" }),
            ),
          ).toEqual({ deleted: true });
        }),
        runner.drain(),
        then.assert("the gateway lost only the unsubscribed subscription", () => {
          expect(
            [...gateway.triggerSubscriptions.values()].map(({ userId }) => userId).sort(),
          ).toEqual(["user:user-a", "user:user-c"]);
        }),
        then.assert("an administrator's disabled accept refuses new sharing", async (ctx) => {
          await ctx.runtime.objects.automations
            .for(organization)
            .commands.updateForwardAccept({ id: "members-connector-events", enabled: false });
          const refused = await runIntegrations(
            ctx,
            "user-c",
            execute("triggers.share", { eventType: "message.received", organizationId: "org-1" }),
          );
          assert(!refused.ok);
          expect(refused.error).toContain("members-connector-events is disabled");
        }),
      ],
    };
  });
});

test("with the flag off, nobody is offered triggers, and existing subscriptions keep delivering", async () => {
  const owner = personal("user-a");
  await runProjectConnectorScenario<{ subscriptionId: string }>((gateway) => ({
    objects: scenarioObjects,
    name: "Connector triggers behind their flag",
    vars: () => ({ subscriptionId: "" }),
    setup: ({ given }) => [given.auth.user({ id: "user-a" })],
    steps: ({ then, runner }) => [
      then.assert("the actions and events are hidden and refused", async (ctx) => {
        await connectGmail(ctx, gateway, "user-a");
        const actions = (await requireIntegrations(
          ctx,
          "user-a",
          `actions({ connectionId: ${JSON.stringify(connectionId)} })`,
        )) as { id: string }[];
        expect(actions.map(({ id }) => id).filter((id) => id.startsWith("triggers."))).toEqual([]);
        const refused = await runIntegrations(
          ctx,
          "user-a",
          execute("triggers.subscribe", { eventType: "message.received" }),
        );
        assert(!refused.ok);
        expect(refused.error).toContain("not found");
        const catalog = await ctx.runCodemode({
          scope: owner,
          code: `async () => (await events.catalogList()).map((event) => event.source)`,
        });
        expect(catalog.result).not.toContain("gmail");
      }),
      then.assert("a subscription made while it was on still delivers", async (ctx) => {
        await setOverrideInScope(ctx.runtime.services, {
          kind: "feature-flag",
          key: "connector-triggers",
          scope: owner,
          value: true,
        });
        const subscribed = (await requireIntegrations(
          ctx,
          "user-a",
          execute("triggers.subscribe", { eventType: "message.received" }),
        )) as { subscription: { subscriptionId: string } };
        await setOverrideInScope(ctx.runtime.services, {
          kind: "feature-flag",
          key: "connector-triggers",
          scope: owner,
          value: false,
        });
        const delivery = await gateway.triggerDelivery(
          subscribed.subscription.subscriptionId,
          gmailMessage("user-a"),
          "evt-flag-off",
        );
        expect(await deliver(ctx, delivery)).toEqual({ status: 200, body: { recorded: true } });
      }),
      runner.drain(),
      then.automation.event({
        scope: owner,
        where: { id: "evt-flag-off" },
        expected: { source: "gmail", eventType: "message.received" },
      }),
    ],
  }));
});
