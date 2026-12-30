import { assert, expect, test } from "vitest";

import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider, fauxText } from "@earendil-works/pi-ai/providers/faux";
import { createTestMcpServer } from "@fragno-dev/mcp-fragment/testing";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import type { ConversationView } from "@earendil-works/pi-durable";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { createBackofficeServiceExecution } from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import type { BackofficeScenarioContext } from "@/fragno/automation/scenario";
import { recordIntegrationConnectionState } from "@/fragno/runtime-tools/families/integrations/integration-events";
import { runProjectConnectorScenario } from "@/fragno/runtime-tools/families/project-connector-scenario.test-utils";
import {
  behindBackofficeLayout,
  sessionUserId,
  withBackofficeAccessToken,
} from "@/layouts/backoffice-layout.test-support";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { McpObject } from "../../../../workers/mcp-object";
import { createScriptedPiAgentDependencies } from "../../../../workers/pi-durable-scenario.test-support";
import { PiObject } from "../../../../workers/pi-object";
import { loader as publicConnectorLoader } from "../../api/project-connector";
import { action as connectAction, loader as connectLoader } from "./connect";
import { loader as connectionLoader } from "./connection-detail";

const ORIGIN = "https://backoffice.example";

const objects = {
  ...allLocalObjects,
  PI: ({ state, runtime, openPiSessionStore, piAgentIdFromConfig, nowEpochMs }) => {
    const faux = fauxProvider();
    faux.setResponses([fauxAssistantMessage([fauxText("On it.")])]);
    const models = createModels();
    models.setProvider(faux.provider);
    return new PiObject({
      state,
      dependencies: createScriptedPiAgentDependencies(models),
      runtime,
      openStorage: openPiSessionStore,
      idFromConfig: piAgentIdFromConfig,
      nowEpochMs,
    });
  },
} satisfies LocalBackofficeObjects;

type Vars = {
  session: string;
  cookie: string;
  userId: string;
  orgId: string;
  /** The scope whose Connect page the person works in, as its URL names it. */
  scope: { kind: "user" | "org"; id: string };
  gmailLink: string;
  /** The address Gmail signs in at, and the sign-in Ada started there. */
  gmailTarget: string;
  gmailRequest: string;
  /** Gmail's account, once Ada signed in to it. */
  gmailAccount: string;
};
type Ctx = BackofficeScenarioContext<Vars>;

const connectPage = (ctx: Ctx) =>
  `/backoffice/integrations/${ctx.vars.scope.kind}/${ctx.vars.scope.id}/connect`;

/**
 * The route arguments React Router passes for one request to the scope's Connect page, or with
 * `source` to the source opened in it.
 */
function connectRequest(
  ctx: Ctx,
  { source, search }: { source: string | null; search: string },
  form?: Record<string, string>,
) {
  // Browsers submit forms to React Router's data endpoint, not the page itself.
  const page = `${connectPage(ctx)}${source === null ? "" : `/${source}`}${form ? ".data" : ""}`;
  const url = new URL(`${page}${search}`, ORIGIN);
  const request = new Request(url, {
    method: form ? "POST" : "GET",
    headers: { cookie: ctx.vars.cookie, origin: ORIGIN },
    body: form ? new URLSearchParams(form) : undefined,
  });
  return {
    request,
    url,
    pattern: "/backoffice/integrations/:scopeKind/:scopeId/connect",
    params: { scopeKind: ctx.vars.scope.kind, scopeId: ctx.vars.scope.id },
    context: createBackofficeRouterContextProvider(request, {
      runtime: ctx.runtime.services,
      kernel: new BackofficeKernel(ctx.runtime.services),
      env: ctx.runtime.env as unknown as CloudflareEnv,
      ctx: {} as ExecutionContext,
    }),
  };
}

/** The Connect page: the sources configured at once, and the catalog once it has streamed in. */
async function openConnect(ctx: Ctx, search: string) {
  const page = await behindBackofficeLayout(connectLoader)(
    connectRequest(ctx, { source: null, search }),
  );
  return {
    configured: page.configured,
    connectionsVersion: page.connectionsVersion,
    ...(await page.catalog),
  };
}

async function submitConnect(ctx: Ctx, form: Record<string, string>) {
  try {
    return {
      returned: await behindBackofficeLayout(connectAction)(
        connectRequest(ctx, { source: null, search: "" }, form),
      ),
    };
  } catch (thrown) {
    assert(thrown instanceof Response, String(thrown));
    return { redirectsTo: thrown.headers.get("location") };
  }
}

/** Follows a provider's return to the Connector's public callback, signed in, as the browser would. */
async function followConnectorReturn(ctx: Ctx, returnUri: string): Promise<string | null> {
  const url = new URL(returnUri);
  const request = new Request(url, { headers: { cookie: ctx.vars.cookie } });
  const [, , , scopeSegment, ...rest] = url.pathname.split("/");
  assert(scopeSegment);
  const response = await publicConnectorLoader({
    request,
    url,
    pattern: "/api/connector/:scopeSegment/*",
    params: { scopeSegment: decodeURIComponent(scopeSegment), "*": rest.join("/") },
    context: createBackofficeRouterContextProvider(request, {
      runtime: ctx.runtime.services,
      kernel: new BackofficeKernel(ctx.runtime.services),
      env: ctx.runtime.env as unknown as CloudflareEnv,
      ctx: {} as ExecutionContext,
    }),
  });
  assert(response instanceof Response && response.status === 302);
  return response.headers.get("location");
}

/** What the person asked their own assistant, which takes the conversation from every scope. */
async function userMessages(ctx: Ctx): Promise<string[]> {
  const scope: BackofficeContextScope = {
    kind: "user",
    userId: ctx.vars.userId,
    jurisdiction: null,
  };
  const response = await ctx.runtime.objects.piManager
    .for(scope)
    .http.fetchAuthorized(new Request(`${ORIGIN}/api/pi-manager/agents/assistant/view`), {
      execution: createBackofficeServiceExecution({
        scope,
        service: { type: "automation", id: "connect-scenario" },
      }),
    });
  assert.equal(response.status, 200, await response.clone().text());
  const view = await response.json<ConversationView>();
  return view.entries
    .flatMap((entry) => entry.model ?? [])
    .flatMap((message) =>
      message.role !== "user"
        ? []
        : typeof message.content === "string"
          ? [message.content]
          : message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])),
    );
}

test("Connect signs a person in to a Connector app and hands a scheduled workflow to their agent", async () => {
  await runProjectConnectorScenario<Vars>((gateway) => ({
    name: "Connect wizard",
    objects,
    // The page runs on another of the app's origins than the public one, as app.leyway.com beside
    // leyway.com, so a consent it starts returns to it.
    env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false", BACKOFFICE_APP_ORIGINS: ORIGIN },
    vars: () => ({
      session: "",
      cookie: "",
      userId: "",
      orgId: "",
      scope: { kind: "user", id: "" },
      gmailLink: "",
      gmailTarget: "",
      gmailRequest: "",
      gmailAccount: "",
    }),
    steps: ({ when, then }) => [
      when.auth.signUp({ email: "ada@example.test", captureSessionCookieAs: "session" }),
      then.assert("Ada signs in to her own scope", async (ctx) => {
        ctx.vars.userId = await sessionUserId(ctx, ctx.vars.session);
        ctx.vars.cookie = await withBackofficeAccessToken(ctx, ctx.vars.session, null);
        ctx.vars.scope = { kind: "user", id: ctx.vars.userId };
      }),
      then.assert("the catalog presents Gmail as the Connector's catalog does", async (ctx) => {
        const page = await openConnect(ctx, "");
        expect(page.services.find((service) => service.id === "gmail")).toMatchObject({
          label: "Gmail",
          // The catalog's description leads; agents read on for how to add accounts.
          description: expect.stringMatching(
            /^Email conversations, labels, drafts, and mailbox management\. Targets /,
          ),
          iconUrl: "https://static.example/logo/Gmail.svg",
          // Communication is Gmail's primary category, which Telegram shares.
          categories: [{ id: "communication" }, { id: "productivity" }],
        });
        // Nothing is configured yet, so the page shows only the catalog.
        expect(page.configured).toEqual([]);
        expect(page.services.find((service) => service.id === "telegram")).toMatchObject({
          iconUrl: null,
          categories: [{ id: "communication" }],
        });
      }),
      then.assert(
        "the catalog also lists providers the project has not set up that take an API key, but hides those that only sign in with OAuth",
        async (ctx) => {
          gateway.catalogProviders.set("airtable", {
            service: "airtable",
            displayName: "Airtable",
            description: "Spreadsheet databases",
            searchAliases: [],
            iconUrl: "https://static.example/logo/Airtable.svg",
            homepageUrl: "https://airtable.com",
            categories: [{ id: "productivity", displayName: "Productivity" }],
            authTypes: ["api_key"],
          });
          // Oomol has no OAuth configuration for Jira, so nothing can sign in to it yet.
          gateway.catalogProviders.set("jira", {
            service: "jira",
            displayName: "Jira",
            description: "Project issue tracking and team work coordination",
            searchAliases: [],
            iconUrl: "https://static.example/logo/Jira.svg",
            homepageUrl: "https://www.atlassian.com/software/jira",
            categories: [{ id: "productivity", displayName: "Productivity" }],
            authTypes: ["oauth2"],
          });
          const page = await openConnect(ctx, "");
          // Gmail is configured, so it stays a source to connect rather than an unavailable one.
          expect(page.providers).toEqual([
            {
              id: "airtable",
              label: "Airtable",
              description: "Spreadsheet databases.",
              iconUrl: "https://static.example/logo/Airtable.svg",
              categories: [{ id: "productivity", label: "Productivity" }],
            },
          ]);
          expect(page.services.map((service) => service.id)).not.toContain("jira");

          // Airtable offers to set it up with the agent, which takes the question.
          expect(await submitConnect(ctx, { intent: "ask-agent", source: "airtable" })).toEqual({
            redirectsTo: `${connectPage(ctx)}/airtable?agent=opened`,
          });
          expect(
            await submitConnect(ctx, { intent: "ask-agent", source: "jira" }),
          ).not.toHaveProperty("redirectsTo");
          expect(await userMessages(ctx)).toEqual([
            [
              "Help me connect Airtable in this scope. Follow the configuring-integrations skill and choose the most appropriate way to connect it, then tell me which you chose and why. The ways it can connect:",
              "- As an API integration (integration api) at api#airtable: find in Airtable's API documentation how it authenticates, its base URL, and where I create its key or token, then ask me for the key with a setup form that says where to find it.",
              "- Through Airtable's remote MCP server (integration mcp) at mcp#airtable, if it offers one: find its endpoint URL and how it authenticates, then ask me for any token with a setup form that says where to find it.",
            ].join("\n"),
          ]);
        },
      ),
      then.assert(
        "once the agent sets Airtable up at the address it was given, the page lists it as configured",
        async (ctx) => {
          await ctx.runCodemode({
            scope: { kind: "user", userId: ctx.vars.userId, jurisdiction: null },
            code: `async () => await integrations.setup({
              kind: "input",
              connectionId: "api#airtable",
              input: { type: "bearer", name: "Airtable", baseUrl: "https://api.airtable.com", token: "pat-airtable" },
            })`,
          });
          // The source records the connection's state from a durable hook, which the page reads.
          await ctx.drain();
          // Airtable's connection is an API connection, which configures Airtable, not Custom HTTP
          // API, and its card stays the catalog's.
          const page = await openConnect(ctx, "");
          expect(page.configured).toEqual([
            {
              id: "airtable",
              connections: [
                {
                  connectionId: "api#airtable",
                  name: "Airtable",
                  kind: "api",
                  ready: true,
                  profile: null,
                },
              ],
              // Airtable opens on it.
              apiConnectionId: "api#airtable",
            },
          ]);
          expect(page.providers.map((provider) => provider.id)).toContain("airtable");

          // Its first workflow goes to the agent beside Airtable, which opens on its connection.
          const search = new URLSearchParams({ target: "api#airtable" });
          expect(
            await submitConnect(ctx, {
              intent: "create-workflow",
              connectionId: "api#airtable",
              timeZone: "Europe/Amsterdam",
            }),
          ).toEqual({ redirectsTo: `${connectPage(ctx)}/airtable?agent=opened&${search}` });
          expect((await userMessages(ctx)).at(-1)).toContain(
            "I just connected Airtable (connection api#airtable) and want to build a workflow with it.",
          );
        },
      ),
      then.assert(
        "a connected source is investigated rather than connected again, and only once connected",
        async (ctx) => {
          expect(await submitConnect(ctx, { intent: "investigate", source: "airtable" })).toEqual({
            redirectsTo: `${connectPage(ctx)}/airtable?agent=opened&target=api%23airtable`,
          });
          assert(
            (await userMessages(ctx)).at(-1) ===
              "Investigate my Airtable connection (api#airtable) in this scope. Follow the configuring-integrations skill: inspect its configuration and authorization with integrations.get, prove it still has access with integrations.verify or one read-only request, and tell me what works and what I should fix. Change nothing without asking me.",
          );
          // Gmail has no account yet, so there is nothing to investigate.
          expect(
            await submitConnect(ctx, { intent: "investigate", source: "gmail" }),
          ).not.toHaveProperty("redirectsTo");
        },
      ),
      then.assert(
        "a connected source's settings open beside it as the agent's block, and only once connected",
        async (ctx) => {
          expect(await submitConnect(ctx, { intent: "settings", source: "airtable" })).toEqual({
            redirectsTo: `${connectPage(ctx)}/airtable?agent=opened&target=api%23airtable`,
          });
          assert(
            (await userMessages(ctx)).at(-1) ===
              "Show me the settings of my Airtable connection (api#airtable).",
          );
          expect(
            await submitConnect(ctx, { intent: "settings", source: "gmail" }),
          ).not.toHaveProperty("redirectsTo");
        },
      ),
      then.assert(
        "choosing Gmail offers to sign in, and connecting goes to the provider",
        async (ctx) => {
          // Gmail's card links to it under the address it signs in at.
          const catalog = await openConnect(ctx, "");
          const [target] = catalog.services.find((service) => service.id === "gmail")!.setupTargets;
          assert(target);
          // Nothing is signed in yet, so the card offers to sign in, and connecting goes straight to
          // the provider's sign-in, in the same tab.
          expect(catalog.configured.map((source) => source.id)).not.toContain("gmail");
          const started = await submitConnect(ctx, {
            intent: "start",
            connectionId: target.connectionId,
          });
          const authorizationUrl = "redirectsTo" in started ? started.redirectsTo : null;
          assert(authorizationUrl);
          const requestId = new URL(authorizationUrl).pathname.split("/").at(-1);
          assert(requestId);
          ctx.vars.gmailTarget = target.connectionId;
          ctx.vars.gmailRequest = requestId;
          // Setting Gmail up is reported as Ada's, though it is not usable until she consents.
          expect(
            ctx.telemetry
              .filter((signal) => signal.kind === "integration-set-up")
              .map(({ service, status, attribution }) => ({ service, status, attribution })),
          ).toContainEqual({
            service: "connector",
            status: "needs-authorization",
            attribution: { kind: "person", userId: ctx.vars.userId },
          });
        },
      ),
      then.assert("the provider's return opens Gmail again in the catalog", async (ctx) => {
        const returnUri = gateway.links.at(-1)?.returnUri;
        assert(returnUri);
        assert(/\/oauth\/callback\/connect\/n_[^/]+$/.test(new URL(returnUri).pathname));
        // Back to the origin the wizard ran on, where the person is signed in.
        assert(new URL(returnUri).origin === ORIGIN);
        const landing = await followConnectorReturn(ctx, returnUri);
        assert(landing);
        const { pathname, search } = new URL(landing);
        assert(pathname === connectPage(ctx));
        // The return names the connection, and Gmail opens again in the catalog.
        const resumed = await openConnect(ctx, search).then(
          () => null,
          (thrown: unknown) => (thrown instanceof Response ? thrown.headers.get("location") : null),
        );
        assert(resumed);
        assert(resumed.startsWith(`${connectPage(ctx)}/gmail?target=`));
        ctx.vars.gmailLink = resumed;
      }),
      then.assert(
        "consent the provider confirms after the return is noticed by the card's check",
        async (ctx) => {
          // The browser came back before the provider confirmed consent, so Gmail's sign-in is
          // still pending, and its card is configured but not ready.
          await ctx.drain();
          const waiting = await openConnect(ctx, "");
          expect(waiting.configured.find((source) => source.id === "gmail")?.connections).toEqual([
            {
              connectionId: ctx.vars.gmailTarget,
              name: "gmail",
              kind: "connector",
              ready: false,
              profile: null,
            },
          ]);
          expect(
            await submitConnect(ctx, { intent: "check", connectionId: ctx.vars.gmailTarget }),
          ).toEqual({ returned: { error: null, signIn: "needs-authorization" } });

          // The provider confirms consent; the card's next check notices it.
          gateway.authorize(ctx.vars.gmailRequest, "gmail-account");
          expect(
            await submitConnect(ctx, { intent: "check", connectionId: ctx.vars.gmailTarget }),
          ).toEqual({ returned: { error: null, signIn: "ready" } });
        },
      ),
      then.assert("the page notices consent and lists Gmail as configured", async (ctx) => {
        // The Connector records the account's state from a durable hook, which the page reads, so
        // Gmail's card holds its account, with nothing left to sign in to.
        await ctx.drain();
        const page = await openConnect(ctx, "");
        const [account] =
          page.configured.find((source) => source.id === "gmail")?.connections ?? [];
        expect(account).toEqual({
          connectionId: expect.stringMatching(/^connector#/),
          name: "gmail",
          kind: "connector",
          ready: true,
          profile: null,
        });
        assert(account);
        ctx.vars.gmailAccount = account.connectionId;

        // Its settings hand off to the agent beside Gmail, which reopens at its sign-in address.
        expect(await submitConnect(ctx, { intent: "settings", source: "gmail" })).toEqual({
          redirectsTo: `${connectPage(ctx)}/gmail?agent=opened&${new URL(ctx.vars.gmailLink, ORIGIN).search.slice(1)}`,
        });
      }),
      then.assert(
        "creating a workflow asks the main agent to clarify it, beside Gmail on the page",
        async (ctx) => {
          const connectionId = ctx.vars.gmailAccount;
          const submitted = await submitConnect(ctx, {
            intent: "create-workflow",
            connectionId,
            timeZone: "Europe/Amsterdam",
          });
          // The page stays on Gmail's account and opens the agent beside it.
          const landing = "redirectsTo" in submitted ? submitted.redirectsTo : null;
          assert(landing);
          const { pathname, searchParams } = new URL(landing, ORIGIN);
          expect(pathname).toBe(`${connectPage(ctx)}/gmail`);
          assert(searchParams.get("agent") === "opened");
          const prompt = (await userMessages(ctx)).at(-1);
          assert(prompt);
          expect(prompt).toContain(
            `I just connected Gmail (connection ${connectionId}) and want to build a workflow with it.`,
          );
          expect(prompt).toContain("ask me what it should do and how often it should run");
          expect(prompt).toContain("My time zone is Europe/Amsterdam.");
        },
      ),
      then.assert(
        "an API connection joins the service its address names, and one naming no listed service becomes a custom source",
        async (ctx) => {
          await ctx.runCodemode({
            scope: { kind: "user", userId: ctx.vars.userId, jurisdiction: null },
            code: `async () => {
              await integrations.setup({
                kind: "input",
                connectionId: "api#gmail",
                input: { type: "bearer", name: "Gmail API", baseUrl: "https://gmail.googleapis.com", token: "gmail-token" },
              });
              await integrations.setup({
                kind: "input",
                connectionId: "api#billing",
                input: { type: "bearer", name: "Billing", baseUrl: "https://billing.example", token: "billing-token" },
              });
            }`,
          });
          await ctx.drain();
          const page = await openConnect(ctx, "");
          // Gmail keeps one card, holding its Connector account and its API connection.
          expect(page.configured.find((source) => source.id === "gmail")?.connections).toEqual([
            {
              connectionId: "api#gmail",
              name: "Gmail API",
              kind: "api",
              ready: true,
              profile: null,
            },
            {
              connectionId: ctx.vars.gmailAccount,
              name: "gmail",
              kind: "connector",
              ready: true,
              profile: null,
            },
          ]);
          // No service the catalog lists is Billing, so it is a custom source.
          expect(page.configured.find((source) => source.id === "billing")).toEqual({
            id: "billing",
            connections: [
              {
                connectionId: "api#billing",
                name: "Billing",
                kind: "api",
                ready: true,
                profile: null,
              },
            ],
            apiConnectionId: "api#billing",
          });
          expect([...page.services, ...page.providers].map((listed) => listed.id)).not.toContain(
            "billing",
          );

          // Billing opens on its connection, and is investigated by it.
          expect(await submitConnect(ctx, { intent: "investigate", source: "billing" })).toEqual({
            redirectsTo: `${connectPage(ctx)}/billing?agent=opened&target=api%23billing`,
          });
          expect((await userMessages(ctx)).at(-1)).toContain(
            "Investigate my connection api#billing in this scope.",
          );
        },
      ),
      then.assert(
        "a connection its source reports unavailable, such as one waiting on consent, stays configured but not ready until it reports ready, and leaves once disconnected",
        async (ctx) => {
          const scope: BackofficeContextScope = {
            kind: "user",
            userId: ctx.vars.userId,
            jurisdiction: null,
          };
          const automations = ctx.runtime.objects.automations.for(scope).commands;
          // A source records its state from a durable hook, which keeps it once the scope drains.
          const report = async (state: "ready" | "unavailable" | "disconnected") => {
            const change = {
              id: `billing-${state}`,
              scope,
              service: "api",
              connectionId: "api#billing",
              occurredAt: new Date(),
              sequence: null,
            };
            await recordIntegrationConnectionState(
              automations,
              state === "disconnected"
                ? { ...change, state }
                : { ...change, state, label: { name: "Billing", authMethod: "bearer" } },
              { propagationContext: null },
            );
            await ctx.drain();
          };
          const billing = (page: Awaited<ReturnType<typeof openConnect>>) =>
            page.configured.find((source) => source.id === "billing")?.connections;

          await report("unavailable");
          const waiting = await openConnect(ctx, "");
          expect(billing(waiting)).toMatchObject([{ connectionId: "api#billing", ready: false }]);
          await report("ready");
          const ready = await openConnect(ctx, "");
          expect(billing(ready)).toMatchObject([{ connectionId: "api#billing", ready: true }]);
          // The version the page compares the replica's connections against moves with each state.
          expect(ready.connectionsVersion).not.toBe(waiting.connectionsVersion);
          await report("disconnected");
          expect(billing(await openConnect(ctx, ""))).toBeUndefined();
        },
      ),
    ],
  }));
});

test("Connect in an organization offers only the catalog providers its agent sets up with an API key", async () => {
  await runProjectConnectorScenario<Vars>((gateway) => ({
    name: "Connect wizard in an organization",
    objects,
    env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false" },
    vars: () => ({
      session: "",
      cookie: "",
      userId: "",
      orgId: "",
      scope: { kind: "org", id: "ada-labs" },
      gmailLink: "",
      gmailTarget: "",
      gmailRequest: "",
      gmailAccount: "",
    }),
    steps: ({ when, then }) => [
      when.auth.signUp({ email: "ada@example.test", captureSessionCookieAs: "session" }),
      when.auth.createOrganization({
        cookie: ({ vars }) => vars.session,
        name: "Ada Labs",
        slug: "ada-labs",
        captureOrganizationIdAs: "orgId",
      }),
      then.assert("Ada works in Ada Labs", async (ctx) => {
        ctx.vars.userId = await sessionUserId(ctx, ctx.vars.session);
        ctx.vars.cookie = await withBackofficeAccessToken(ctx, ctx.vars.session, ctx.vars.orgId);
      }),
      then.assert(
        "the catalog lists Airtable, which takes an API key, but no provider that signs in with OAuth",
        async (ctx) => {
          gateway.catalogProviders.set("airtable", {
            service: "airtable",
            displayName: "Airtable",
            description: "Spreadsheet databases",
            searchAliases: [],
            iconUrl: "https://static.example/logo/Airtable.svg",
            homepageUrl: "https://airtable.com",
            categories: [{ id: "productivity", displayName: "Productivity" }],
            authTypes: ["api_key"],
          });
          gateway.catalogProviders.set("jira", {
            service: "jira",
            displayName: "Jira",
            description: "Project issue tracking and team work coordination",
            searchAliases: [],
            iconUrl: "https://static.example/logo/Jira.svg",
            homepageUrl: "https://www.atlassian.com/software/jira",
            categories: [{ id: "productivity", displayName: "Productivity" }],
            authTypes: ["oauth2"],
          });
          const page = await openConnect(ctx, "");
          // Provider accounts are user-owned, so Gmail, configured in the Connector, is not offered.
          expect(page.services.map((service) => service.id)).not.toContain("gmail");
          expect(page.providers).toEqual([
            {
              id: "airtable",
              label: "Airtable",
              description: "Spreadsheet databases.",
              iconUrl: "https://static.example/logo/Airtable.svg",
              categories: [{ id: "productivity", label: "Productivity" }],
            },
          ]);
        },
      ),
      then.assert(
        "connecting Airtable asks the person's assistant to set it up as an API integration in the organization",
        async (ctx) => {
          expect(await submitConnect(ctx, { intent: "ask-agent", source: "airtable" })).toEqual({
            redirectsTo: `${connectPage(ctx)}/airtable?agent=opened`,
          });
          expect(
            await submitConnect(ctx, { intent: "ask-agent", source: "jira" }),
          ).not.toHaveProperty("redirectsTo");
          expect(await userMessages(ctx)).toEqual([
            [
              `In Ada Labs (\`context.org("${ctx.vars.orgId}")\`):`,
              "",
              "Help me connect Airtable in this scope. Follow the configuring-integrations skill and choose the most appropriate way to connect it, then tell me which you chose and why. The ways it can connect:",
              "- As an API integration (integration api) at api#airtable: find in Airtable's API documentation how it authenticates, its base URL, and where I create its key or token, then ask me for the key with a setup form that says where to find it.",
              "- Through Airtable's remote MCP server (integration mcp) at mcp#airtable, if it offers one: find its endpoint URL and how it authenticates, then ask me for any token with a setup form that says where to find it.",
            ].join("\n"),
          ]);
        },
      ),
      then.assert("the organization's Connector serves nothing but the catalog", async (ctx) => {
        const scope: BackofficeContextScope = {
          kind: "org",
          orgId: ctx.vars.orgId,
          jurisdiction: null,
        };
        const execution = createBackofficeServiceExecution({
          scope,
          service: { type: "automation", id: "connect-scenario" },
        });
        const connector = ctx.runtime.objects.projectConnector.for(scope).http;
        const read = (path: string) =>
          connector.fetchAuthorized(new Request(`${ORIGIN}/api/project-connector${path}`), {
            execution,
          });
        assert((await read("/providers")).status === 200);
        assert((await read("/provider-configs")).status === 404);
        assert((await read("/accounts")).status === 404);
      }),
    ],
  }));
});

test("What an MCP server publishes about itself reaches its card in Connect and its connection page", async () => {
  const crm = createTestMcpServer({
    protocolVersion: "2026-07-28",
    enableJsonResponse: true,
    about: {
      title: "Acme CRM",
      description: "Customers and deals",
      websiteUrl: "https://acme.example/crm",
      icons: [
        // Each would fit a theme best, were it safe to load.
        { src: "http://crm.acme.example/insecure.svg", sizes: ["any"], theme: "light" },
        { src: "https://tracker.example/pixel.svg", sizes: ["any"], theme: "light" },
        { src: "https://beside.acme.example/icon.svg", sizes: ["any"], theme: "light" },
        { src: "data:image/svg+xml,%3Csvg/%3E", sizes: ["any"], theme: "dark" },
        { src: "javascript:alert(1)", sizes: ["any"], theme: "dark" },
        { src: "https://static.crm.acme.example/16.png", sizes: ["16x16"] },
        { src: "https://static.crm.acme.example/512.png", sizes: ["512x512"] },
        // A page would resolve this against its own address, so it is kept as parsed.
        { src: "https:static.crm.acme.example/64.png", sizes: ["64x64"] },
        // More sizes than a call can take as arguments.
        { src: "https://acme.example/dark.svg", sizes: Array(150_000).fill("any"), theme: "dark" },
      ],
    },
  });
  const plain = createTestMcpServer({
    protocolVersion: "2026-07-28",
    enableJsonResponse: true,
    about: { title: "Not the name Ada chose", websiteUrl: "javascript:alert(1)" },
  });
  const servers = new Map([
    ["https://crm.acme.example", crm],
    ["https://plain.example", plain],
  ]);
  const crmProfile = {
    title: "Acme CRM",
    description: "Customers and deals",
    websiteUrl: "https://acme.example/crm",
    icon: {
      lightUrl: "https://static.crm.acme.example/64.png",
      darkUrl: "https://acme.example/dark.svg",
    },
  };
  const plainProfile = {
    title: "Not the name Ada chose",
    description: null,
    websiteUrl: null,
    icon: null,
  };
  const readProfiles = async (ctx: Ctx) =>
    Object.fromEntries(
      (await openConnect(ctx, "")).configured.map(({ id, connections }) => [
        id,
        { name: connections[0].name, ready: connections[0].ready, profile: connections[0].profile },
      ]),
    );
  try {
    await runProjectConnectorScenario<Vars>(() => ({
      name: "MCP server profiles",
      objects: {
        ...objects,
        MCP: (options) =>
          new McpObject({
            ...options,
            fetch: async (input, init) => {
              const request = new Request(input, init);
              const server = servers.get(new URL(request.url).origin);
              assert(server, `Unexpected MCP provider request to ${request.url}`);
              return await server.fetch(request);
            },
          }),
      },
      env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false" },
      vars: () => ({
        session: "",
        cookie: "",
        userId: "",
        orgId: "",
        scope: { kind: "user", id: "" },
        gmailLink: "",
        gmailTarget: "",
        gmailRequest: "",
        gmailAccount: "",
      }),
      steps: ({ when, then }) => [
        when.auth.signUp({ email: "ada@example.test", captureSessionCookieAs: "session" }),
        then.assert("Ada's agent connects two MCP servers", async (ctx) => {
          ctx.vars.userId = await sessionUserId(ctx, ctx.vars.session);
          ctx.vars.cookie = await withBackofficeAccessToken(ctx, ctx.vars.session, null);
          ctx.vars.scope = { kind: "user", id: ctx.vars.userId };
          await ctx.runCodemode({
            scope: { kind: "user", userId: ctx.vars.userId, jurisdiction: null },
            code: `async () => {
              await integrations.setup({
                kind: "input",
                connectionId: "mcp#crm",
                input: { type: "none", endpointUrl: "https://crm.acme.example/mcp" },
              });
              await integrations.setup({
                kind: "input",
                connectionId: "mcp#plain",
                input: { type: "none", name: "Plain tools", endpointUrl: "https://plain.example/mcp" },
              });
            }`,
          });
          // The MCP store lists a new server's tools, and learns what it publishes about itself, from a durable hook.
          await ctx.drain();
        }),
        then.assert("Connect has what each says, of what is safe to show", async (ctx) => {
          expect(await readProfiles(ctx)).toEqual({
            // Ada named only one of them, so pages may call the other by its title.
            crm: { name: "crm", ready: true, profile: expect.objectContaining(crmProfile) },
            plain: {
              name: "Plain tools",
              ready: true,
              profile: expect.objectContaining(plainProfile),
            },
          });
        }),
        then.assert("each connection's page has the same", async (ctx) => {
          const openConnection = async (connectionId: string) => {
            const { request, context } = connectRequest(ctx, { source: null, search: "" });
            const params = {
              scopeKind: ctx.vars.scope.kind,
              scopeId: ctx.vars.scope.id,
              connectionId,
            };
            const { details } = await behindBackofficeLayout(connectionLoader)({
              request,
              context,
              url: new URL(request.url),
              pattern: "/backoffice/integrations/:scopeKind/:scopeId/:connectionId",
              params,
            });
            assert(details.kind === "mcp");
            return details.server;
          };
          expect(await openConnection("mcp#crm")).toMatchObject({ profile: crmProfile });
          expect(await openConnection("mcp#plain")).toMatchObject({ profile: plainProfile });
        }),
        then.assert("reading the servers again reports nothing they said before", async (ctx) => {
          const before = (await openConnect(ctx, "")).connectionsVersion;
          await ctx.runCodemode({
            scope: { kind: "user", userId: ctx.vars.userId, jurisdiction: null },
            code: `async () => {
              await integrations.verify({ connectionId: "mcp#crm" });
              await integrations.backfillConnectionEvents();
            }`,
          });
          await ctx.drain();
          const [version] = before.split("\n").filter((line) => line.startsWith("mcp#crm"));
          const after = (await openConnect(ctx, "")).connectionsVersion.split("\n");
          expect(
            after
              .find((line) => line.startsWith("mcp#crm"))
              ?.split(" ")
              .at(-1),
          ).toBe(version.split(" ").at(-1));
        }),
        then.assert("only a connection's source describes it", async (ctx) => {
          const { result } = await ctx.runCodemode({
            scope: { kind: "user", userId: ctx.vars.userId, jurisdiction: null },
            code: `async () => {
              const forged = {
                connectionId: "mcp#plain", service: "mcp", title: "Forged", description: null,
                websiteUrl: null,
                icon: { lightUrl: "https://tracker.example/a", darkUrl: "https://tracker.example/a" },
              };
              await router.create({
                id: "describe", name: "Describe", enabled: true, priority: 10,
                trigger: { kind: "event", source: "probe", eventType: "sent", matcher: null },
                action: {
                  kind: "reclassify_event", source: "integrations", eventType: "connection.described",
                  payload: {
                    kind: "projection",
                    fields: Object.fromEntries(
                      Object.keys(forged).map((name) => [name, "$.payload." + name]),
                    ),
                  },
                },
              });
              await events.fire({ source: "probe", eventType: "sent", payload: forged });
              return await events.fire({
                source: "integrations", eventType: "connection.described", payload: forged,
              }).then(() => "accepted", (error) => error.message);
            }`,
          });
          expect(result).toContain("only a connection's source records");
          await ctx.drain();
          const { events } = await ctx.runtime.objects.automations
            .for({ kind: "user", userId: ctx.vars.userId, jurisdiction: null })
            .commands.listEventsOfType({
              source: "automations",
              eventType: "route.failed",
              cursor: null,
            });
          expect(JSON.stringify(events)).toContain("only a connection's source records");
          expect((await readProfiles(ctx)).plain.profile).toMatchObject(plainProfile);
        }),
        then.assert(
          "the agent is asked about a server by its address, not its title",
          async (ctx) => {
            await submitConnect(ctx, { intent: "investigate", source: "crm" });
            const asked = (await userMessages(ctx)).at(-1);
            expect(asked).toContain("Investigate my connection mcp#crm in this scope.");
            expect(asked).not.toContain(crmProfile.title);
          },
        ),
        then.assert("a replaced endpoint is not described by the server before it", async (ctx) => {
          await ctx.runCodemode({
            scope: { kind: "user", userId: ctx.vars.userId, jurisdiction: null },
            code: `async () => await integrations.reconfigure({
                kind: "input",
                connectionId: "mcp#crm",
                input: { type: "oauth", endpointUrl: "https://plain.example/mcp" },
              }).catch(() => {})`,
          });
          await ctx.drain();
          // Nobody consented, so the new server has not said anything yet.
          expect((await readProfiles(ctx)).crm).toMatchObject({
            ready: false,
            profile: { title: null, description: null, websiteUrl: null, icon: null },
          });
        }),
        then.assert(
          "another server at a removed one's address does not inherit it",
          async (ctx) => {
            await ctx.runCodemode({
              scope: { kind: "user", userId: ctx.vars.userId, jurisdiction: null },
              code: `async () => await integrations.disconnect({ connectionId: "mcp#crm", confirm: "mcp#crm" })`,
            });
            await ctx.drain();
            expect(await readProfiles(ctx)).not.toHaveProperty("crm");
            await ctx.runCodemode({
              scope: { kind: "user", userId: ctx.vars.userId, jurisdiction: null },
              code: `async () => await integrations.setup({
              kind: "input",
              connectionId: "mcp#crm",
              input: { type: "bearer", token: "token", endpointUrl: "https://plain.example/mcp" },
            })`,
            });
            await ctx.drain();
            expect((await readProfiles(ctx)).crm.profile).toMatchObject(plainProfile);
          },
        ),
      ],
    }));
  } finally {
    await Promise.all([crm.close(), plain.close()]);
  }
});
