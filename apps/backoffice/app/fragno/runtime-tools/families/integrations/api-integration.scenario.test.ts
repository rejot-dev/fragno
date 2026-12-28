import { assert, expect, test } from "vitest";

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { API_OAUTH_REDIRECT_URI_QUERY_PARAMETER } from "@fragno-dev/api-fragment/types";
import { automationEventListResultSchema } from "@leyway/api/v0/events";
import { integrationSetupProgressSchema } from "@leyway/api/v0/integrations";
import {
  BACKOFFICE_PERMISSION,
  type BackofficePermissionRequirement,
} from "@leyway/api/v0/shared/permissions";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import { withBackofficeActorCapabilityGrants } from "@/backoffice-runtime/authority-resolver";
import {
  createBackofficeSystemExecution,
  type BackofficeExecutionContext,
} from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
  type BackofficeScenarioDefinitionInput,
} from "@/fragno/automation/scenario";
import { blobsR2BucketsFromEnv } from "@/fragno/blobs-r2-buckets";
import { createFakeR2 } from "@/fragno/blobs-r2.test-utils";
import { forwardPublicFragmentRequest } from "@/fragno/public-fragment-route.server";
import { createInteractiveBashHost } from "@/fragno/runtime-tools/automation-host";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";
import { apiPublicRoute } from "@/routes/api/api-route.server";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { ApiObject } from "../../../../../workers/api-object";
import { AppInstallationsObject } from "../../../../../workers/app-installations-object";
import { AppsObject } from "../../../../../workers/apps-object";
import { AuthObject } from "../../../../../workers/auth-object";
import { AutomationsObject } from "../../../../../workers/automations-object";
import { BillingObject } from "../../../../../workers/billing-object";
import { BlobsObject } from "../../../../../workers/blobs-object";
import { CodemodeObject } from "../../../../../workers/codemode-object";
import { GitHubObject } from "../../../../../workers/github-object";
import { GitHubWebhookRouterObject } from "../../../../../workers/github-webhook-router-object";
import { McpObject } from "../../../../../workers/mcp-object";
import { OtpObject } from "../../../../../workers/otp-object";
import { ProjectConnectorObject } from "../../../../../workers/project-connector-object";
import { ResendObject } from "../../../../../workers/resend-object";
import { TelegramObject } from "../../../../../workers/telegram-object";
import { UploadObject } from "../../../../../workers/upload-object";
import { createApiIntegration } from "./api-integration";
const blobBuckets = blobsR2BucketsFromEnv(
  {
    BLOBS_R2_BUCKET: "backoffice-blobs",
    BLOBS_R2_ACCESS_KEY_ID: "access-key-1",
    BLOBS_R2_SECRET_ACCESS_KEY: "secret-key-1",
    BLOBS_R2_ENDPOINT: "https://account-1.r2.cloudflarestorage.com",
    DOCS_PUBLIC_BASE_URL: "https://backoffice.example/",
  },
  "enforced",
);
assert(blobBuckets);
const blobStorage = createFakeR2(blobBuckets);

const scenarioObjects = {
  APPS: (input) => new AppsObject(input),
  APP_INSTALLATIONS: (input) => new AppInstallationsObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  BLOBS: (input) =>
    new BlobsObject({ ...input, storage: { buckets: blobBuckets, fetch: blobStorage.fetch } }),
  BILLING: (input) => new BillingObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  MCP: (input) => new McpObject(input),
  PROJECT_CONNECTOR: (input) => new ProjectConnectorObject(input),
  RESEND: (input) => new ResendObject(input),
  TELEGRAM: (input) => new TelegramObject(input),
  UPLOAD: (input) => new UploadObject(input),
  GITHUB: (input) => new GitHubObject(input),
  GITHUB_WEBHOOK_ROUTER: (input) => new GitHubWebhookRouterObject(input),
  OTP: (input) => new OtpObject(input),
} satisfies LocalBackofficeObjects;

const orgScope = { kind: "org", orgId: "api-org", jurisdiction: null } as const;
const providerOrigin = "https://billing.provider.test";
const oauthAuth = {
  type: "oauth",
  authorizationEndpoint: "https://auth.provider.test/authorize",
  tokenEndpoint: "https://auth.provider.test/token",
  clientId: "backoffice-client",
  clientSecret: "oauth-client-secret",
  scopes: ["invoices.read"],
};

const delegatedActor = {
  scope: "internal",
  type: "agent",
  id: "api-integration-agent",
  role: "assistant",
} as const;

type ApiProvider = {
  requests: { method: string; path: string; authorization: string | null }[];
  /** What arrived at the provider's upload endpoint, as it arrived. */
  uploads: { contentType: string | null; contentLength: string | null; body: string }[];
  codeExchanges: string[];
  control: { expiresIn: number; refreshToken: boolean };
  /** Grants the delegated actor holds at both the caller and the receiving API object. */
  delegatedGrants: BackofficePermissionRequirement[];
};

/** In-memory storage follows the scenario clock; SQLite's `now` is the real one. */
async function runApiIntegrationScenario<TVars extends Record<string, unknown>>(
  storage: "sqlite" | "memory",
  defineScenario: (
    provider: ApiProvider,
  ) => Omit<BackofficeScenarioDefinitionInput<TVars>, "objects">,
) {
  const provider: ApiProvider = {
    requests: [],
    uploads: [],
    codeExchanges: [],
    control: { expiresIn: 3600, refreshToken: true },
    delegatedGrants: [],
  };
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.href === oauthAuth.tokenEndpoint) {
      const body = new URLSearchParams(await request.text());
      assert(body.get("grant_type") === "authorization_code", "Unexpected OAuth grant");
      const code = body.get("code");
      assert(code, "OAuth exchange requires a code");
      provider.codeExchanges.push(code);
      return Response.json({
        access_token: `access-${code}`,
        token_type: "Bearer",
        expires_in: provider.control.expiresIn,
        ...(provider.control.refreshToken ? { refresh_token: `refresh-${code}` } : {}),
      });
    }
    // A blob body is read through its presigned storage URL, which the API object fetches.
    if (url.hostname.endsWith(".r2.cloudflarestorage.com")) {
      const storageFetch = blobStorage.fetch;
      return await storageFetch(request);
    }
    assert(url.origin === providerOrigin, `Unexpected provider request to ${url.origin}`);
    provider.requests.push({
      method: request.method,
      path: `${url.pathname}${url.search}`,
      authorization: request.headers.get("authorization"),
    });
    if (url.pathname.startsWith("/upload/")) {
      provider.uploads.push({
        contentType: request.headers.get("content-type"),
        contentLength: request.headers.get("content-length"),
        body: await request.text(),
      });
      return Response.json({ id: "file_1" }, { status: 201 });
    }
    return url.pathname === "/missing"
      ? Response.json({ message: "No such invoice" }, { status: 404 })
      : Response.json({ invoices: [{ id: "inv_1" }] });
  };
  const directory = await mkdtemp(path.join(tmpdir(), "backoffice-api-integration-"));
  try {
    const scenario = defineScenario(provider);
    await runBackofficeScenario(
      defineBackofficeScenario({
        ...scenario,
        options: {
          ...scenario.options,
          sqliteDataDirectory: storage === "sqlite" ? directory : undefined,
        },
        objects: {
          ...scenarioObjects,
          API: (options) =>
            new ApiObject({
              ...options,
              runtime: {
                ...options.runtime,
                authorityResolver: withBackofficeActorCapabilityGrants({
                  resolver: options.runtime.authorityResolver,
                  actor: delegatedActor,
                  grants: provider.delegatedGrants,
                }),
              },
              fetch: providerFetch,
            }),
        },
      }),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function createIntegrationScenarioTerminal(
  runtime: BackofficeRuntimeServices,
  execution: BackofficeExecutionContext,
  kernel: BackofficeKernel,
) {
  const context = createRouteBackedRuntimeContext({
    emitter: { kind: "caller" },
    runtime,
    execution,
    kernel,
  });
  assert(context.stateBackend);
  return (
    await createInteractiveBashHost({ context: { ...context, stateBackend: context.stateBackend } })
  ).bash;
}

function createDelegatedExecution(
  ctx: BackofficeScenarioContext,
  scope: BackofficeContextScope,
  provider: ApiProvider,
  grants: readonly BackofficePermissionRequirement[],
) {
  provider.delegatedGrants.splice(0, provider.delegatedGrants.length, ...grants);
  const system = createBackofficeSystemExecution(scope);
  return {
    execution: { ...system, actors: { ...system.actors, delegation: [delegatedActor] } },
    kernel: new BackofficeKernel({
      ...ctx.runtime.services,
      authorityResolver: withBackofficeActorCapabilityGrants({
        resolver: ctx.runtime.services.authorityResolver,
        actor: delegatedActor,
        grants: provider.delegatedGrants,
      }),
    }),
  };
}

/** Every connection event recorded for one address, sorted so repeated states can be counted. */
async function connectionEventTypes(
  ctx: BackofficeScenarioContext,
  scope: BackofficeContextScope,
  connectionId: string,
) {
  const response = await ctx.runtime.objects.automations
    .for(scope)
    .http.fetch(new Request("https://automations.test/api/automations/events?limit=500"));
  assert(response.ok, await response.clone().text());
  return automationEventListResultSchema
    .parse(await response.json())
    .events.filter(
      (event) => event.source === "integrations" && event.subject?.connectionId === connectionId,
    )
    .map((event) => event.eventType)
    .sort();
}

/** Calls the API Fragment directly, as the Backoffice API page does outside the facade. */
async function callApiFragment(
  ctx: BackofficeScenarioContext,
  scope: BackofficeContextScope,
  method: "PUT" | "POST" | "DELETE",
  path: string,
  body: unknown,
) {
  const response = await ctx.runtime.objects.api.for(scope).http.fetchAuthorized(
    new Request(`https://api.do/api/api${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === null ? null : JSON.stringify(body),
    }),
    { execution: createBackofficeSystemExecution(scope) },
  );
  assert(response.ok, await response.clone().text());
  return response;
}

/** The provider sends the browser to the public callback; returns where Backoffice sends it next. */
async function returnFromProvider(
  ctx: BackofficeScenarioContext,
  scope: { kind: "user"; userId: string },
  query: string,
) {
  const request = new Request(
    `https://example.com/api/http/${encodeURIComponent(`user:${scope.userId}`)}/oauth/callback?${query}`,
  );
  const response = await forwardPublicFragmentRequest({
    request,
    context: createBackofficeRouterContextProvider(request, {
      runtime: ctx.runtime.services,
      kernel: new BackofficeKernel(ctx.runtime.services),
      env: ctx.runtime.env as unknown as CloudflareEnv,
      ctx: {} as ExecutionContext,
    }),
    scopePathSegment: `user:${scope.userId}`,
    route: apiPublicRoute,
  });
  assert(response.status === 302, await response.clone().text());
  const location = response.headers.get("location");
  assert(location);
  return new URL(location);
}

/** Consent happens in the provider's browser flow; the callback is the only signal setup sees. */
async function completeConsent(
  ctx: BackofficeScenarioContext,
  scope: { kind: "user"; userId: string },
  authorizationUrl: string,
  code: string,
) {
  const state = new URL(authorizationUrl).searchParams.get("state");
  assert(state, "Authorization link must carry OAuth state");
  const landing = await returnFromProvider(
    ctx,
    scope,
    `code=${code}&state=${encodeURIComponent(state)}`,
  );
  const slug = state.slice(0, state.indexOf(":"));
  expect(`${landing.pathname}${landing.search}`).toBe(
    `/backoffice/integrations/user/${scope.userId}/${encodeURIComponent(`api#${slug}`)}?oauth=success`,
  );
}

test("Codemode creates a custom API through setup and keeps one address across restart, credential reset, and deletion", async () => {
  await runApiIntegrationScenario("sqlite", (provider) => ({
    name: "API bearer setup and execution through the registered facade",
    setup: ({ given }) => [
      given.organization.exists({ id: orgScope.orgId, slug: "api-org", name: "API Org" }),
    ],
    steps: ({ then, runner }) => [
      then.assert(
        "an empty scope still advertises the service and setup checks create nothing",
        async (ctx) => {
          const run = await ctx.runCodemode({
            scope: orgScope,
            code: `async () => {
              const services = await integrations.discover();
              const check = await integrations.setup({ kind: "check", connectionId: "api#billing" });
              const invalid = await integrations.setup({ kind: "check", connectionId: "api#has space" });
              let nullInput = "accepted";
              try { await integrations.setup({ kind: "input", connectionId: "api#billing", input: null }); }
              catch { nullInput = "rejected"; }
              return { services, check, invalid, nullInput, page: await integrations.list({ cursor: null }) };
            }`,
            assertToolCalls: ["integrations.discover", "integrations.setup", "integrations.list"],
          });
          expect(run.result).toMatchObject({
            services: expect.arrayContaining([
              {
                id: "api",
                label: "Custom HTTP API",
                description: expect.stringContaining("api#<slug>"),
                iconUrl: null,
                categories: [{ id: "developer_tools", label: "Developer Tools" }],
                connectionCardinality: "multiple",
                availability: { status: "available" },
                setupTargets: [],
                // Inbound webhooks are their own service.
                automationEvents: [],
              },
            ]),
            check: {
              status: "needs-input",
              connectionId: "api#billing",
              // The callback is known before any OAuth app or credentials exist.
              instructions: expect.stringContaining(
                "https://example.com/api/http/org%3Aapi-org/oauth/callback",
              ),
              secretFields: [
                "token",
                "username",
                "password",
                "clientSecret",
                "key",
                "keys.0.key",
                "keys.1.key",
                "keys.2.key",
              ],
            },
            invalid: { status: "blocked", connectionId: "api#has space" },
            nullInput: "rejected",
            page: { connections: [], cursor: null },
          });
          const requirements = integrationSetupProgressSchema.parse(
            (run.result as { check: unknown }).check,
          );
          assert(requirements.status === "needs-input");
          // Input chooses neither the slug, the owner scope, nor the OAuth callback.
          expect(JSON.stringify(requirements.inputSchema)).not.toMatch(
            /"(slug|scope|redirectUri)"/,
          );
          expect(provider.requests).toEqual([]);
        },
      ),
      then.assert(
        "setup saves credentials once in the source store and execution uses them",
        async (ctx) => {
          const run = await ctx.runCodemode({
            scope: orgScope,
            code: `async () => {
              const target = { connectionId: "api#billing" };
              const ready = await integrations.setup({ ...target, kind: "input", input: {
                type: "bearer", name: "Billing", baseUrl: ${JSON.stringify(providerOrigin)}, token: "first-token",
              } });
              const repeated = await integrations.setup({ ...target, kind: "input", input: {
                type: "bearer", baseUrl: ${JSON.stringify(providerOrigin)}, token: "must-not-replace",
              } });
              const actions = await integrations.actions(target);
              const invoices = await integrations.execute({ ...target, actionId: "request", input: {
                method: "GET", path: "/invoices", body: { type: "empty" },
              } });
              const missing = await integrations.execute({ ...target, actionId: "request", input: {
                method: "GET", path: "/missing", body: { type: "empty" },
              } });
              let slugInput = "accepted";
              try {
                await integrations.execute({ ...target, actionId: "request", input: {
                  slug: "other", method: "GET", path: "/invoices", body: { type: "empty" },
                } });
              } catch { slugInput = "rejected"; }
              return {
                ready, repeated, actions, invoices, missing, slugInput,
                page: await integrations.list({ cursor: null }),
                inspected: await integrations.get(target),
              };
            }`,
          });
          expect(run.result).toMatchObject({
            ready: { status: "ready", connectionId: "api#billing" },
            repeated: { status: "ready", connectionId: "api#billing" },
            actions: [
              {
                id: "request",
                inputSchema: { type: "object", additionalProperties: false },
                outputSchema: { oneOf: expect.any(Array) },
              },
              {
                id: "connection.describe",
                inputSchema: { type: "object", additionalProperties: false },
                outputSchema: { type: "object" },
              },
            ],
            invoices: {
              ok: true,
              response: {
                status: 200,
                body: { type: "json", value: { invoices: [{ id: "inv_1" }] } },
              },
              error: null,
            },
            // Upstream failures are results of an executed request, never thrown or retried.
            missing: {
              ok: false,
              response: { status: 404 },
              error: { code: "HTTP_ERROR", message: "No such invoice" },
            },
            slugInput: "rejected",
            page: {
              connections: [
                {
                  connectionId: "api#billing",
                  integrationId: "api",
                  name: "Billing",
                  configuration: { status: "configured" },
                  authorization: { status: "not-checked" },
                  checks: [],
                },
              ],
            },
            inspected: {
              connectionId: "api#billing",
              integrationId: "api",
              name: "Billing",
              authorization: { status: "available" },
              checks: [],
            },
          });
          expect(JSON.stringify(run.result)).not.toContain("first-token");
          expect(provider.requests).toEqual([
            { method: "GET", path: "/invoices", authorization: "Bearer first-token" },
            { method: "GET", path: "/missing", authorization: "Bearer first-token" },
          ]);
        },
      ),
      runner.drain(),
      then.automation.event({
        scope: orgScope,
        where: { source: "integrations", eventType: "connection.ready" },
        expected: { subject: { service: "api", connectionId: "api#billing" } },
      }),
      runner.restartObject({ binding: "API", scope: orgScope }),
      then.assert(
        "verification after restart reports stored state without contacting the provider",
        async (ctx) => {
          const run = await ctx.runCodemode({
            scope: orgScope,
            code: `async () => await integrations.verify({ connectionId: "api#billing" })`,
          });
          expect(run.result).toMatchObject({
            connectionId: "api#billing",
            authorization: { status: "available" },
            checks: [],
          });
          expect(provider.requests).toHaveLength(2);
        },
      ),
      then.assert(
        "a native credential reset asks for a new token instead of becoming unauthenticated",
        async (ctx) => {
          await callApiFragment(ctx, orgScope, "DELETE", "/connections/billing/auth", null);
          const run = await ctx.runCodemode({
            scope: orgScope,
            code: `async () => {
              const target = { connectionId: "api#billing" };
              const inspected = await integrations.get(target);
              const check = await integrations.setup({ ...target, kind: "check" });
              const ready = await integrations.setup({ ...target, kind: "input", input: { token: "second-token" } });
              await integrations.execute({ ...target, actionId: "request", input: {
                method: "GET", path: "/invoices", body: { type: "empty" },
              } });
              return { inspected, check, ready };
            }`,
          });
          expect(run.result).toMatchObject({
            inspected: {
              authorization: { status: "missing" },
              nextSteps: ["Run setup to provide a bearer token."],
            },
            check: { status: "needs-input", secretFields: ["token"] },
            ready: { status: "ready" },
          });
          expect(provider.requests.at(-1)).toEqual({
            method: "GET",
            path: "/invoices",
            authorization: "Bearer second-token",
          });
        },
      ),
      runner.drain(),
      then.automation.event({
        scope: orgScope,
        where: { source: "integrations", eventType: "connection.unavailable" },
        expected: { subject: { service: "api", connectionId: "api#billing" } },
      }),
      then.assert(
        "reconfiguration replaces the base URL and credentials in place and describe reports them",
        async (ctx) => {
          const run = await ctx.runCodemode({
            scope: orgScope,
            code: `async () => {
              const target = { connectionId: "api#billing" };
              const before = await integrations.execute({ ...target, actionId: "connection.describe", input: {} });
              const check = await integrations.reconfigure({ ...target, kind: "check" });
              let reauthorize = "accepted";
              try { await integrations.reconfigure({ ...target, kind: "input", input: { reauthorize: true } }); }
              catch { reauthorize = "rejected"; }
              const replaced = await integrations.reconfigure({ ...target, kind: "input", input: {
                type: "basic", name: "Billing v2", baseUrl: ${JSON.stringify(`${providerOrigin}/v2`)},
                username: "billing", password: "basic-secret",
              } });
              await integrations.execute({ ...target, actionId: "request", input: {
                method: "GET", path: "/invoices", body: { type: "empty" },
              } });
              return {
                before, check, reauthorize, replaced,
                after: await integrations.execute({ ...target, actionId: "connection.describe", input: {} }),
                setup: await integrations.setup({ ...target, kind: "check" }),
              };
            }`,
            assertToolCalls: [
              "integrations.execute",
              "integrations.reconfigure",
              "integrations.setup",
            ],
          });
          expect(run.result).toEqual({
            before: {
              slug: "billing",
              name: "Billing",
              baseUrl: providerOrigin,
              authMode: "bearer",
              status: "active",
              auth: { mode: "bearer", credentials: "present" },
            },
            check: expect.objectContaining({
              status: "needs-input",
              secretFields: [
                "token",
                "username",
                "password",
                "clientSecret",
                "key",
                "keys.0.key",
                "keys.1.key",
                "keys.2.key",
              ],
              // Only OAuth connections can consent again without a full replacement.
              instructions: expect.not.stringContaining("reauthorize"),
            }),
            reauthorize: "rejected",
            replaced: { status: "ready", connectionId: "api#billing" },
            after: {
              slug: "billing",
              name: "Billing v2",
              baseUrl: `${providerOrigin}/v2`,
              authMode: "basic",
              status: "active",
              auth: { mode: "basic", credentials: "present" },
            },
            setup: { status: "ready", connectionId: "api#billing" },
          });
          expect(JSON.stringify(run.result)).not.toContain("basic-secret");
          expect(provider.requests.at(-1)).toEqual({
            method: "GET",
            path: "/v2/invoices",
            authorization: `Basic ${btoa("billing:basic-secret")}`,
          });
        },
      ),
      then.assert(
        "disconnecting requires confirmation and leaves the address resolvable but unconfigured",
        async (ctx) => {
          const run = await ctx.runCodemode({
            scope: orgScope,
            code: `async () => {
              const target = { connectionId: "api#billing" };
              let unconfirmed = "accepted";
              try { await integrations.disconnect({ ...target, confirm: "api#other" }); }
              catch { unconfirmed = "rejected"; }
              const kept = await integrations.get(target);
              const disconnected = await integrations.disconnect({ ...target, confirm: "api#billing" });
              const repeated = await integrations.disconnect({ ...target, confirm: "api#billing" });
              return {
                unconfirmed, kept, disconnected, repeated,
                reconfigure: await integrations.reconfigure({ ...target, kind: "check" }),
                inspected: await integrations.get(target),
                check: await integrations.setup({ ...target, kind: "check" }),
                result: await integrations.execute({ ...target, actionId: "request", input: {
                  method: "GET", path: "/invoices", body: { type: "empty" },
                } }),
              };
            }`,
          });
          expect(run.result).toMatchObject({
            unconfirmed: "rejected",
            kept: { configuration: { status: "configured" } },
            disconnected: { connectionId: "api#billing", status: "disconnected" },
            repeated: { connectionId: "api#billing", status: "not-configured" },
            reconfigure: { status: "blocked", reason: expect.stringContaining("Run setup") },
            inspected: {
              name: "billing",
              configuration: { status: "missing", missingFields: ["baseUrl", "type"] },
            },
            check: {
              status: "needs-input",
              secretFields: [
                "token",
                "username",
                "password",
                "clientSecret",
                "key",
                "keys.0.key",
                "keys.1.key",
                "keys.2.key",
              ],
            },
            result: { ok: false, response: null, error: { code: "CONNECTION_NOT_FOUND" } },
          });
          expect(provider.requests).toHaveLength(4);
        },
      ),
      runner.drain(),
      then.automation.event({
        scope: orgScope,
        where: { source: "integrations", eventType: "connection.disconnected" },
        expected: { subject: { service: "api", connectionId: "api#billing" } },
      }),
      then.assert(
        "an API key set up for a query parameter rides on every request in place of the caller's",
        async (ctx) => {
          const run = await ctx.runCodemode({
            scope: orgScope,
            code: `async () => {
              const target = { connectionId: "api#gifs" };
              const ready = await integrations.setup({ ...target, kind: "input", input: {
                type: "apiKey", baseUrl: ${JSON.stringify(providerOrigin)},
                location: "query", parameter: "api_key", key: "gifs-key",
              } });
              const search = await integrations.execute({ ...target, actionId: "request", input: {
                method: "GET", path: "/v1/gifs/search", query: { q: "cat", api_key: "caller-key" },
                body: { type: "empty" },
              } });
              return { ready, search: search.ok, described: await integrations.execute({
                ...target, actionId: "connection.describe", input: {},
              }) };
            }`,
          });
          expect(run.result).toMatchObject({
            ready: { status: "ready", connectionId: "api#gifs" },
            search: true,
            described: { authMode: "apiKey", auth: { mode: "apiKey", credentials: "present" } },
          });
          expect(JSON.stringify(run.result)).not.toContain("gifs-key");
          expect(provider.requests.at(-1)).toEqual({
            method: "GET",
            path: "/v1/gifs/search?q=cat&api_key=gifs-key",
            authorization: null,
          });
        },
      ),
    ],
  }));
});

test("OAuth setup resumes source-owned consent across restarts, native restarts, and expiry", async () => {
  const scope = { kind: "user", userId: "api-user", jurisdiction: null } as const;
  await runApiIntegrationScenario<{ authorizationUrl: string }>("sqlite", (provider) => ({
    name: "API OAuth setup through the registered facade",
    setup: ({ given }) => [given.auth.user({ id: scope.userId, email: "api@example.test" })],
    vars: () => ({ authorizationUrl: "" }),
    steps: ({ then, runner }) => [
      then.assert(
        "submitting an OAuth configuration creates the connection and starts consent",
        async (ctx) => {
          const run = await ctx.runCodemode({
            scope,
            code: `async () => {
              const target = { connectionId: "api#invoices" };
              const announced = await integrations.setup({ ...target, kind: "check" });
              const started = await integrations.setup({ ...target, kind: "input", input: {
                name: "Invoices", baseUrl: ${JSON.stringify(providerOrigin)}, ...${JSON.stringify(oauthAuth)},
              } });
              return { announced, started, inspected: await integrations.get(target) };
            }`,
          });
          const { announced, started, inspected } = run.result as {
            announced: { instructions: string };
            started: unknown;
            inspected: unknown;
          };
          const progress = integrationSetupProgressSchema.parse(started);
          assert(progress.status === "needs-authorization");
          const link = new URL(progress.authorizationUrl);
          expect(link.origin + link.pathname).toBe(oauthAuth.authorizationEndpoint);
          const callbackUrl = `https://example.com/api/http/${encodeURIComponent(`user:${scope.userId}`)}/oauth/callback`;
          expect(link.searchParams.get("redirect_uri")).toBe(callbackUrl);
          // The callback announced before credentials exist is the one consent uses.
          expect(announced.instructions).toContain(callbackUrl);
          expect(progress.instructions).toContain(callbackUrl);
          expect(inspected).toMatchObject({
            authorization: { status: "missing" },
            nextSteps: ["Complete the pending OAuth consent; setup returns its link."],
          });
          expect(JSON.stringify(run.result)).not.toContain(oauthAuth.clientSecret);
          ctx.vars.authorizationUrl = progress.authorizationUrl;
        },
      ),
      runner.drain(),
      then.automation.event({
        scope: scope,
        where: { source: "integrations", eventType: "connection.unavailable" },
        expected: { subject: { service: "api", connectionId: "api#invoices" } },
      }),
      runner.restartObject({ binding: "API", scope }),
      then.assert(
        "checking after restart resumes the persisted link instead of starting another flow",
        async (ctx) => {
          const run = await ctx.runCodemode({
            scope,
            code: `async () => ({
              checked: await integrations.setup({ kind: "check", connectionId: "api#invoices" }),
              resubmitted: await integrations.setup({ kind: "input", connectionId: "api#invoices", input: { start: true } }),
            })`,
          });
          expect(run.result).toEqual({
            checked: {
              status: "needs-authorization",
              connectionId: "api#invoices",
              instructions: expect.any(String),
              authorizationUrl: ctx.vars.authorizationUrl,
            },
            resubmitted: {
              status: "needs-authorization",
              connectionId: "api#invoices",
              instructions: expect.any(String),
              authorizationUrl: ctx.vars.authorizationUrl,
            },
          });
        },
      ),
      then.assert(
        "a native restart leaves several pending links and any of them completes setup",
        async (ctx) => {
          const callbackUrl = `https://example.com/api/http/${encodeURIComponent(`user:${scope.userId}`)}/oauth/callback`;
          const native = (await (
            await callApiFragment(
              ctx,
              scope,
              "POST",
              `/connections/invoices/auth/oauth/start?${API_OAUTH_REDIRECT_URI_QUERY_PARAMETER}=${encodeURIComponent(callbackUrl)}`,
              { discardTokens: false },
            )
          ).json()) as { authorizationUrl: string };
          const run = await ctx.runCodemode({
            scope,
            code: `async () => await integrations.setup({ kind: "check", connectionId: "api#invoices" })`,
          });
          const checked = run.result as { status: string; authorizationUrl: string };
          assert(checked.status === "needs-authorization");
          expect([ctx.vars.authorizationUrl, native.authorizationUrl]).toContain(
            checked.authorizationUrl,
          );
          // A forged return for the connection lands on its detail with the rejection, and the
          // pending consent survives it.
          const forged = await returnFromProvider(
            ctx,
            scope,
            "code=forged&state=invoices%3Aforged",
          );
          expect(forged.pathname).toBe(
            `/backoffice/integrations/user/${scope.userId}/${encodeURIComponent("api#invoices")}`,
          );
          assert(forged.searchParams.get("oauth") === "error");
          expect(forged.searchParams.get("message")).toEqual(expect.any(String));
          // The integration's original link remains valid after the native restart.
          await completeConsent(ctx, scope, ctx.vars.authorizationUrl, "first-consent");
          const ready = await ctx.runCodemode({
            scope,
            code: `async () => ({
              checked: await integrations.setup({ kind: "check", connectionId: "api#invoices" }),
              inspected: await integrations.get({ connectionId: "api#invoices" }),
              result: await integrations.execute({ connectionId: "api#invoices", actionId: "request", input: {
                method: "GET", path: "/invoices", body: { type: "empty" },
              } }),
            })`,
          });
          expect(ready.result).toMatchObject({
            checked: { status: "ready", connectionId: "api#invoices" },
            inspected: { authorization: { status: "available" }, nextSteps: [] },
            result: { ok: true },
          });
          expect(provider.codeExchanges).toEqual(["first-consent"]);
          expect(provider.requests).toEqual([
            { method: "GET", path: "/invoices", authorization: "Bearer access-first-consent" },
          ]);
        },
      ),
      runner.drain(),
      then.automation.event({
        scope: scope,
        where: { source: "integrations", eventType: "connection.ready" },
        expected: { subject: { service: "api", connectionId: "api#invoices" } },
      }),
      then.assert(
        "reauthorizing discards working tokens until the new consent completes",
        async (ctx) => {
          const run = await ctx.runCodemode({
            scope,
            code: `async () => {
              const target = { connectionId: "api#invoices" };
              const check = await integrations.reconfigure({ ...target, kind: "check" });
              const restarted = await integrations.reconfigure({ ...target, kind: "input", input: { reauthorize: true } });
              return {
                check, restarted,
                inspected: await integrations.get(target),
                resumed: await integrations.setup({ ...target, kind: "check" }),
              };
            }`,
          });
          const { check, restarted, resumed } = run.result as {
            check: { instructions: string; inputSchema: unknown };
            restarted: { status: string; authorizationUrl: string };
            resumed: { authorizationUrl: string };
          };
          expect(check.instructions).toContain("reauthorize");
          expect(JSON.stringify(check.inputSchema)).toContain('"reauthorize"');
          assert(restarted.status === "needs-authorization");
          expect(restarted.authorizationUrl).not.toBe(ctx.vars.authorizationUrl);
          expect(run.result).toMatchObject({ inspected: { authorization: { status: "missing" } } });
          expect(resumed.authorizationUrl).toBe(restarted.authorizationUrl);

          await completeConsent(ctx, scope, restarted.authorizationUrl, "second-consent");
          const ready = await ctx.runCodemode({
            scope,
            code: `async () => ({
              checked: await integrations.setup({ kind: "check", connectionId: "api#invoices" }),
              result: await integrations.execute({ connectionId: "api#invoices", actionId: "request", input: {
                method: "GET", path: "/invoices", body: { type: "empty" },
              } }),
            })`,
          });
          expect(ready.result).toMatchObject({
            checked: { status: "ready" },
            result: { ok: true },
          });
          expect(provider.requests.at(-1)).toEqual({
            method: "GET",
            path: "/invoices",
            authorization: "Bearer access-second-consent",
          });
        },
      ),
      then.assert(
        "an expired token without a refresh token requires explicit consent again",
        async (ctx) => {
          provider.control.expiresIn = 1;
          provider.control.refreshToken = false;
          const started = await ctx.runCodemode({
            scope,
            code: `async () => await integrations.setup({ kind: "input", connectionId: "api#short-lived", input: {
              baseUrl: ${JSON.stringify(providerOrigin)}, ...${JSON.stringify(oauthAuth)},
            } })`,
          });
          const progress = integrationSetupProgressSchema.parse(started.result);
          assert(progress.status === "needs-authorization");
          await completeConsent(ctx, scope, progress.authorizationUrl, "short-consent");
          const run = await ctx.runCodemode({
            scope,
            code: `async () => {
              const target = { connectionId: "api#short-lived" };
              const inspected = await integrations.get(target);
              const check = await integrations.setup({ ...target, kind: "check" });
              const restarted = await integrations.setup({ ...target, kind: "input", input: { start: true } });
              return { inspected, check, restarted };
            }`,
          });
          expect(run.result).toMatchObject({
            inspected: {
              authorization: { status: "expired" },
              nextSteps: ["Run setup to start OAuth consent again."],
            },
            check: {
              status: "needs-input",
              instructions: expect.stringMatching(
                /expired.*\/api\/http\/user%3Aapi-user\/oauth\/callback/,
              ),
              secretFields: [],
            },
            restarted: { status: "needs-authorization" },
          });
          const { restarted } = run.result as { restarted: { authorizationUrl: string } };
          expect(restarted.authorizationUrl).not.toBe(progress.authorizationUrl);
          expect(provider.codeExchanges).toEqual([
            "first-consent",
            "second-consent",
            "short-consent",
          ]);
          ctx.vars.authorizationUrl = restarted.authorizationUrl;
        },
      ),
      runner.restartObject({ binding: "API", scope }),
      then.assert(
        "renewed consent outranks the expired token and resumes after restart",
        async (ctx) => {
          const run = await ctx.runCodemode({
            scope,
            code: `async () => {
              const target = { connectionId: "api#short-lived" };
              return {
                inspected: await integrations.get(target),
                checked: await integrations.setup({ ...target, kind: "check" }),
                resubmitted: await integrations.setup({ ...target, kind: "input", input: { start: true } }),
              };
            }`,
          });
          expect(run.result).toMatchObject({
            inspected: {
              authorization: { status: "missing" },
              nextSteps: ["Complete the pending OAuth consent; setup returns its link."],
            },
            checked: { status: "needs-authorization", authorizationUrl: ctx.vars.authorizationUrl },
            resubmitted: {
              status: "needs-authorization",
              authorizationUrl: ctx.vars.authorizationUrl,
            },
          });

          provider.control.expiresIn = 3600;
          await completeConsent(ctx, scope, ctx.vars.authorizationUrl, "renewed-consent");
          const ready = await ctx.runCodemode({
            scope,
            code: `async () => ({
              checked: await integrations.setup({ kind: "check", connectionId: "api#short-lived" }),
              result: await integrations.execute({ connectionId: "api#short-lived", actionId: "request", input: {
                method: "GET", path: "/invoices", body: { type: "empty" },
              } }),
            })`,
          });
          expect(ready.result).toMatchObject({
            checked: { status: "ready" },
            result: { ok: true },
          });
          expect(provider.requests.at(-1)).toEqual({
            method: "GET",
            path: "/invoices",
            authorization: "Bearer access-renewed-consent",
          });
          expect(provider.codeExchanges).toHaveLength(4);
        },
      ),
    ],
  }));
});

test("a request sends a blob as its body, byte for byte, read by the API object from a presigned URL", async () => {
  const scope = { kind: "user", userId: "api-files-user", jurisdiction: null } as const;
  const invoice = "%PDF-1.7 the invoice %%EOF";
  await runApiIntegrationScenario("memory", (provider) => ({
    name: "API request with a blob body",
    setup: ({ given }) => [given.auth.user({ id: scope.userId, email: "files@example.test" })],
    steps: ({ then }) => [
      then.assert("a stored PDF uploads with its content type and length", async (ctx) => {
        const run = await ctx.runCodemode({
          scope,
          code: `async () => {
            const target = { connectionId: "api#files" };
            await integrations.setup({ ...target, kind: "input", input: {
              type: "bearer", baseUrl: ${JSON.stringify(providerOrigin)}, token: "files-token",
            } });
            await blobs.write({ key: "mail/invoice.pdf", contentType: "application/pdf",
              content: new TextEncoder().encode(${JSON.stringify(invoice)}) });
            const upload = (body, method = "PUT") => integrations.execute({ ...target, actionId: "request", input: {
              method, path: "/upload/invoice.pdf", query: { conflict: "fail" }, body,
            } }).catch((error) => error.message);
            return {
              sent: await upload({ type: "blob", key: "mail/invoice.pdf" }),
              missing: await upload({ type: "blob", key: "mail/none.pdf" }),
              get: await upload({ type: "blob", key: "mail/invoice.pdf" }, "GET"),
            };
          }`,
        });
        expect(run.result).toEqual({
          sent: {
            ok: true,
            response: expect.objectContaining({
              status: 201,
              body: { type: "json", value: { id: "file_1" } },
            }),
            error: null,
          },
          missing: expect.stringContaining("blob mail/none.pdf does not exist"),
          get: {
            ok: false,
            response: null,
            error: {
              code: "REQUEST_ERROR",
              message: "A body read from a URL goes in a POST, PUT, or PATCH request",
            },
          },
        });
        expect(provider.uploads).toEqual([
          {
            contentType: "application/pdf",
            contentLength: String(new TextEncoder().encode(invoice).byteLength),
            body: invoice,
          },
        ]);
        expect(provider.requests).toEqual([
          {
            method: "PUT",
            path: "/upload/invoice.pdf?conflict=fail",
            authorization: "Bearer files-token",
          },
        ]);
      }),
    ],
  }));
});

test("an access token without a refresh token reports unavailable when it expires", async () => {
  const scope = { kind: "user", userId: "api-user", jurisdiction: null } as const;
  const connectionId = "api#expiring";
  await runApiIntegrationScenario("memory", (provider) => ({
    name: "API OAuth expiry without a refresh token",
    setup: ({ given }) => [given.auth.user({ id: scope.userId, email: "api@example.test" })],
    steps: ({ then, when, runner }) => [
      then.assert("consent grants an hour-long token without a refresh token", async (ctx) => {
        provider.control.refreshToken = false;
        const started = await ctx.runCodemode({
          scope,
          code: `async () => await integrations.setup({ kind: "input", connectionId: ${JSON.stringify(connectionId)}, input: {
            baseUrl: ${JSON.stringify(providerOrigin)}, ...${JSON.stringify(oauthAuth)},
          } })`,
        });
        const progress = integrationSetupProgressSchema.parse(started.result);
        assert(progress.status === "needs-authorization");
        await completeConsent(ctx, scope, progress.authorizationUrl, "first-hour");
      }),
      runner.drain(),
      then.assert("setup reports the pending consent, then the token", async (ctx) => {
        expect(await connectionEventTypes(ctx, scope, connectionId)).toEqual([
          "connection.ready",
          "connection.unavailable",
        ]);
      }),
      when.time.advance("30 minutes"),
      then.assert("reauthorizing replaces the token with another hour-long one", async (ctx) => {
        // Token expiry is stamped from the real clock, which the scenario's advance does not move.
        provider.control.expiresIn = 90 * 60;
        const run = await ctx.runCodemode({
          scope,
          code: `async () => await integrations.reconfigure({ kind: "input", connectionId: ${JSON.stringify(connectionId)}, input: { reauthorize: true } })`,
        });
        const progress = integrationSetupProgressSchema.parse(run.result);
        assert(progress.status === "needs-authorization");
        await completeConsent(ctx, scope, progress.authorizationUrl, "second-hour");
      }),
      when.time.advance("40 minutes"),
      runner.drain(),
      then.assert("the replaced token's expiry reports nothing", async (ctx) => {
        expect(await connectionEventTypes(ctx, scope, connectionId)).toEqual([
          "connection.ready",
          "connection.ready",
          "connection.unavailable",
          "connection.unavailable",
        ]);
      }),
      when.time.advance("30 minutes"),
      runner.drain(),
      then.assert("the current token's expiry reports the connection unavailable", async (ctx) => {
        expect(await connectionEventTypes(ctx, scope, connectionId)).toEqual([
          "connection.ready",
          "connection.ready",
          "connection.unavailable",
          "connection.unavailable",
          "connection.unavailable",
        ]);
      }),
    ],
  }));
});

test("api addresses resolve only in their own scope, page natively, and require both authority layers", async () => {
  const projectScope = {
    kind: "project",
    owner: { kind: "org", orgId: orgScope.orgId, jurisdiction: null },
    projectId: "api-project",
  } as const;
  const userScope = { kind: "user", userId: "api-member", jurisdiction: null } as const;
  await runApiIntegrationScenario("sqlite", (provider) => ({
    name: "API integration scope isolation, pagination, and authorization",
    setup: ({ given }) => [
      given.organization.exists({ id: orgScope.orgId, slug: "api-org", name: "API Org" }),
      given.auth.user({ id: userScope.userId, email: "member@example.test" }),
    ],
    steps: ({ then }) => [
      then.assert(
        "the same address is independent in organization, project, user, and system scopes",
        async (ctx) => {
          const create = `async () => await integrations.setup({ kind: "input", connectionId: "api#shared", input: {
            type: "none", baseUrl: ${JSON.stringify(providerOrigin)},
          } })`;
          const created = await ctx.runCodemode({ scope: orgScope, code: create });
          expect(created.result).toEqual({ status: "ready", connectionId: "api#shared" });
          for (const scope of [projectScope, userScope]) {
            const run = await ctx.runCodemode({
              scope,
              code: `async () => await integrations.get({ connectionId: "api#shared" })`,
            });
            expect(run.result).toMatchObject({ configuration: { status: "missing" } });
          }
          const listed = await ctx.runCodemode({
            scope: orgScope,
            code: `async () => await integrations.list({ cursor: null })`,
          });
          expect(listed.result).toMatchObject({
            connections: [
              { connectionId: "api#shared", authorization: { status: "not-required" } },
            ],
          });

          const system = await createIntegrationScenarioTerminal(
            ctx.runtime.services,
            createBackofficeSystemExecution({ kind: "system" }),
            new BackofficeKernel(ctx.runtime.services),
          );
          const discovered = await system.exec("integrations.discover --json");
          expect(discovered.exitCode, discovered.stderr).toBe(0);
          expect(JSON.parse(discovered.stdout)).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                id: "api",
                availability: expect.objectContaining({ status: "unavailable" }),
              }),
            ]),
          );
          const setup = await system.exec("integrations.setup --connection-id 'api#shared' --json");
          expect(setup.exitCode, setup.stderr).toBe(0);
          expect(JSON.parse(setup.stdout)).toMatchObject({ status: "blocked" });
          expect(await system.exec("integrations.get --connection-id 'api#shared'")).toMatchObject({
            exitCode: 1,
          });
        },
      ),
      then.assert(
        "listing forwards native cursor pages without loading every connection",
        async (ctx) => {
          for (let index = 0; index < 51; index++) {
            await callApiFragment(
              ctx,
              projectScope,
              "PUT",
              `/connections/conn-${String(index).padStart(2, "0")}`,
              { baseUrl: providerOrigin, auth: { type: "none" } },
            );
          }
          const run = await ctx.runCodemode({
            scope: projectScope,
            code: `async () => {
              const pages = [];
              let cursor = null;
              do {
                const page = await integrations.list({ cursor });
                pages.push(page.connections.map((connection) => connection.connectionId));
                cursor = page.cursor;
              } while (cursor !== null);
              return pages;
            }`,
          });
          const pages = run.result as string[][];
          expect(pages[0]).toHaveLength(50);
          expect(pages.flat()).toEqual(
            Array.from({ length: 51 }, (_, index) => `api#conn-${String(index).padStart(2, "0")}`),
          );
        },
      ),
      then.assert(
        "integration grants also need connection grants at the receiving object",
        async (ctx) => {
          const setupOnly = createDelegatedExecution(ctx, orgScope, provider, [
            BACKOFFICE_PERMISSION.integrations.manage,
            BACKOFFICE_PERMISSION.connections.read,
            BACKOFFICE_PERMISSION.upload.read,
          ]);
          const setupTerminal = await createIntegrationScenarioTerminal(
            ctx.runtime.services,
            setupOnly.execution,
            setupOnly.kernel,
          );
          const denied = await setupTerminal.exec(
            `integrations.setup --connection-id 'api#denied' --input-json '${JSON.stringify({ type: "none", baseUrl: providerOrigin })}'`,
          );
          expect(denied).toMatchObject({
            exitCode: 1,
            stderr: expect.stringContaining("is not granted"),
          });
          // Integration management does not carry connection management at the object.
          expect(
            await setupTerminal.exec(
              "integrations.disconnect --connection-id 'api#shared' --confirm 'api#shared'",
            ),
          ).toMatchObject({
            exitCode: 1,
            stderr: expect.stringContaining("is not granted"),
          });

          const command = `integrations.execute --connection-id 'api#shared' --action-id request --input-json '${JSON.stringify({ method: "GET", path: "/invoices", body: { type: "empty" } })}'`;
          const executeOnly = createDelegatedExecution(ctx, orgScope, provider, [
            BACKOFFICE_PERMISSION.integrations.execute,
            BACKOFFICE_PERMISSION.upload.read,
          ]);
          // Resolution reads the connection name, so execution also needs connection-read authority.
          expect(
            await (
              await createIntegrationScenarioTerminal(
                ctx.runtime.services,
                executeOnly.execution,
                executeOnly.kernel,
              )
            ).exec(command),
          ).toMatchObject({
            exitCode: 1,
            stderr: expect.stringContaining("is not granted"),
          });

          const delegated = createDelegatedExecution(ctx, orgScope, provider, [
            BACKOFFICE_PERMISSION.integrations.execute,
            BACKOFFICE_PERMISSION.connections.read,
            BACKOFFICE_PERMISSION.upload.read,
          ]);
          const executed = await (
            await createIntegrationScenarioTerminal(
              ctx.runtime.services,
              delegated.execution,
              delegated.kernel,
            )
          ).exec(`${command} --print ok`);
          expect(executed.exitCode, executed.stderr).toBe(0);
          assert(executed.stdout === "true\n");
          expect(provider.requests).toHaveLength(1);

          // A resolved connection does not retain authority revoked before the action runs.
          const resolved = await createApiIntegration({ runtime: ctx.runtime.services }).resolve(
            { kernel: delegated.kernel, execution: delegated.execution },
            "shared",
          );
          const [action] = await resolved.actions();
          assert(action);
          provider.delegatedGrants.splice(
            provider.delegatedGrants.indexOf(BACKOFFICE_PERMISSION.integrations.execute),
            1,
          );
          await expect(
            action.invoke({ method: "GET", path: "/invoices", body: { type: "empty" } }),
          ).rejects.toMatchObject({ name: "BackofficeForbiddenError" });
          expect(provider.requests).toHaveLength(1);
          assert(
            (await ctx.runtime.objects.api
              .for(orgScope)
              .http.fetchAuthorized(new Request("https://api.do/api/api/connections/denied"), {
                execution: createBackofficeSystemExecution(orgScope),
              })
              .then((response) => response.status)) === 404,
          );
        },
      ),
    ],
  }));
});
