import { assert, expect, test } from "vitest";

import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider, fauxText } from "@earendil-works/pi-ai/providers/faux";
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

import { createScriptedPiAgentDependencies } from "../../../../workers/pi-durable-scenario.test-support";
import { PiObject } from "../../../../workers/pi-object";
import { loader as publicConnectorLoader } from "../../api/project-connector";
import { action as connectAction, loader as connectLoader } from "./connect";
import { loader as sourceLoader } from "./connect-source";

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

/** The Connect page's catalog, once it has streamed in. */
async function openConnect(ctx: Ctx, search: string) {
  const page = await behindBackofficeLayout(connectLoader)(
    connectRequest(ctx, { source: null, search }),
  );
  return await page.catalog;
}

/**
 * Opens a source from a link into it, such as a catalog card's or a provider's return. The browser
 * loads the Connect page and the open source together, so both loaders read the link.
 */
async function openSource(ctx: Ctx, link: string) {
  const url = new URL(link, ORIGIN);
  const source = url.pathname.slice(`${connectPage(ctx)}/`.length);
  const request = connectRequest(ctx, { source, search: url.search });
  const args = {
    ...request,
    pattern: `${request.pattern}/:source`,
    params: { ...request.params, source },
  };
  await (
    await behindBackofficeLayout(connectLoader)(args)
  ).catalog;
  return behindBackofficeLayout(sourceLoader)(args);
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
    env: { AUTH_EMAIL_VERIFICATION_ENABLED: "false" },
    vars: () => ({
      session: "",
      cookie: "",
      userId: "",
      orgId: "",
      scope: { kind: "user", id: "" },
      gmailLink: "",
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
          connections: [],
        });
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
              connections: [],
              target: null,
            },
          ]);
          expect(page.services.map((service) => service.id)).not.toContain("jira");

          // Airtable opens on the offer to set it up with the agent, which takes the question.
          const opened = await openSource(ctx, `${connectPage(ctx)}/airtable`);
          expect(opened.method).toEqual({ kind: "agent" });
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
        "once the agent sets Airtable up at the address it was given, the catalog lists it as connected",
        async (ctx) => {
          await ctx.runCodemode({
            scope: { kind: "user", userId: ctx.vars.userId, jurisdiction: null },
            code: `async () => await integrations.setup({
              kind: "input",
              connectionId: "api#airtable",
              input: { type: "bearer", name: "Airtable", baseUrl: "https://api.airtable.com", token: "pat-airtable" },
            })`,
          });
          const catalog = await openConnect(ctx, "");
          expect(catalog.providers.find((provider) => provider.id === "airtable")).toMatchObject({
            connections: [{ connectionId: "api#airtable", name: "Airtable", kind: "api" }],
            target: "api#airtable",
          });
          // Airtable's connection is an API connection, which does not connect Custom HTTP API.
          expect(catalog.services.find((service) => service.id === "api")).toMatchObject({
            connections: [],
          });

          // Airtable opens on its connection, and its first workflow goes to the agent from there.
          const search = new URLSearchParams({ target: "api#airtable" });
          const opened = await openSource(ctx, `${connectPage(ctx)}/airtable?${search}`);
          expect(opened.method).toEqual({ kind: "connected", connectionId: "api#airtable" });
          // A card linked before the agent set Airtable up names no connection; it opens on it too.
          expect((await openSource(ctx, `${connectPage(ctx)}/airtable`)).method).toEqual({
            kind: "connected",
            connectionId: "api#airtable",
          });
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
        "choosing Gmail offers to sign in, and connecting waits for consent",
        async (ctx) => {
          // Gmail's card links to it under the address it signs in at.
          const catalog = await openConnect(ctx, "");
          const [target] = catalog.services.find((service) => service.id === "gmail")!.setupTargets;
          assert(target);
          const search = new URLSearchParams({ target: target.connectionId });
          const chosen = await openSource(ctx, `${connectPage(ctx)}/gmail?${search}`);
          assert(chosen.method.kind === "authorization");
          assert(chosen.method.progress.status === "needs-input");

          // Connecting goes straight to the provider's sign-in, in the same tab.
          const started = await submitConnect(ctx, {
            intent: "start",
            connectionId: chosen.method.connectionId,
          });
          const authorizationUrl = "redirectsTo" in started ? started.redirectsTo : null;
          assert(authorizationUrl);
          const requestId = new URL(authorizationUrl).pathname.split("/").at(-1);
          assert(requestId);
          gateway.authorize(requestId, "gmail-account");
        },
      ),
      then.assert("the provider's return opens Gmail again in the catalog", async (ctx) => {
        const returnUri = gateway.links.at(-1)?.returnUri;
        assert(returnUri);
        assert(/\/oauth\/callback\/connect\/n_[^/]+$/.test(new URL(returnUri).pathname));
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
      then.assert("the page notices consent and lists Gmail as connected", async (ctx) => {
        // Gmail now opens on its account, with nothing left to sign in to.
        const connected = await openSource(ctx, ctx.vars.gmailLink);
        assert(connected.method.kind === "connected");
        const catalog = await openConnect(ctx, "");
        expect(catalog.services.find((service) => service.id === "gmail")?.connections).toEqual([
          {
            connectionId: connected.method.connectionId,
            name: "gmail",
            kind: "connector",
            ready: true,
          },
        ]);

        // Its settings hand off to the agent beside Gmail, which reopens on the same account.
        const settings = await submitConnect(ctx, { intent: "settings", source: "gmail" });
        const landing = "redirectsTo" in settings ? settings.redirectsTo : null;
        assert(landing);
        const reopened = await openSource(ctx, landing);
        expect(reopened.method).toEqual(connected.method);
      }),
      then.assert(
        "creating a workflow asks the main agent to clarify it, beside Gmail on the page",
        async (ctx) => {
          const connected = await openSource(ctx, ctx.vars.gmailLink);
          assert(connected.method.kind === "connected");
          const { connectionId } = connected.method;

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
          expect((await openSource(ctx, landing)).method).toEqual({
            kind: "connected",
            connectionId,
          });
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
          const connected = await openSource(ctx, ctx.vars.gmailLink);
          assert(connected.method.kind === "connected");
          const catalog = await openConnect(ctx, "");
          // Gmail keeps one card, holding its Connector account and its API connection.
          expect(catalog.services.find((service) => service.id === "gmail")?.connections).toEqual([
            { connectionId: "api#gmail", name: "Gmail API", kind: "api", ready: true },
            {
              connectionId: connected.method.connectionId,
              name: "gmail",
              kind: "connector",
              ready: true,
            },
          ]);
          expect(catalog.custom).toEqual([
            {
              id: "billing",
              label: "Billing",
              connections: [
                { connectionId: "api#billing", name: "Billing", kind: "api", ready: true },
              ],
              target: "api#billing",
            },
          ]);

          // Billing opens on its connection, and is investigated by it.
          expect((await openSource(ctx, `${connectPage(ctx)}/billing`)).method).toEqual({
            kind: "connected",
            connectionId: "api#billing",
          });
          expect(await submitConnect(ctx, { intent: "investigate", source: "billing" })).toEqual({
            redirectsTo: `${connectPage(ctx)}/billing?agent=opened&target=api%23billing`,
          });
          expect((await userMessages(ctx)).at(-1)).toContain(
            "Investigate my Billing connection (api#billing) in this scope.",
          );
        },
      ),
      then.assert(
        "a saved connection its source reports unavailable, such as one waiting on consent, is not ready until it reports ready",
        async (ctx) => {
          const scope: BackofficeContextScope = {
            kind: "user",
            userId: ctx.vars.userId,
            jurisdiction: null,
          };
          const automations = ctx.runtime.objects.automations.for(scope).commands;
          // A source records its state from a durable hook, which keeps it once the scope drains.
          const report = async (state: "ready" | "unavailable") => {
            await recordIntegrationConnectionState(
              automations,
              {
                id: `billing-${state}`,
                scope,
                service: "api",
                connectionId: "api#billing",
                state,
                label: { name: "Billing", authMethod: "bearer" },
                occurredAt: new Date(),
                sequence: null,
              },
              { propagationContext: null },
            );
            await ctx.drain();
          };
          const billing = (catalog: Awaited<ReturnType<typeof openConnect>>) =>
            catalog.custom.find((source) => source.id === "billing")?.connections;

          await report("unavailable");
          const waiting = await openConnect(ctx, "");
          expect(billing(waiting)).toMatchObject([{ connectionId: "api#billing", ready: false }]);
          await report("ready");
          const ready = await openConnect(ctx, "");
          expect(billing(ready)).toMatchObject([{ connectionId: "api#billing", ready: true }]);
          // The version the page compares the replica's connections against moves with each state.
          expect(ready.connectionsVersion).not.toBe(waiting.connectionsVersion);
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
              connections: [],
              target: null,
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
