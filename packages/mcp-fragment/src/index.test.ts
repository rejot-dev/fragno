import { afterAll, assert, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { instantiate } from "@fragno-dev/core";
import { buildDatabaseFragmentsTest, drainDurableHooks } from "@fragno-dev/test";

import { mcpFragmentDefinition } from "./definition";
import { createMcpFragmentClients } from "./index";
import { parseSecretPayload, stringifySecretPayload } from "./mcp-api";
import { mcpOAuthClientMetadataDocument } from "./mcp-types";
import { mcpRoutesFactory } from "./routes";
import { mcpSchema } from "./schema";
import {
  startStreamableHttpTestMcpServer,
  type TestMcpServerHandle,
} from "./testing/streamable-http-mcp-server";

const bearerToken = "secret";
const oauthRedirectUri = "https://app.test/oauth/callback";
const oauthClientMetadataUrl = "https://app.test/oauth/client-metadata.json";
const onServerConfigurationChanged = vi.fn();
const onServerInfoChanged = vi.fn();
const onServerConfigurationDeleted = vi.fn();
const onServerReadinessChanged = vi.fn();

/** Serves the app's Client ID Metadata Document, as an integrator would at its URL. */
async function serveMetadataDocument(clientId: string) {
  return clientId === oauthClientMetadataUrl
    ? Response.json(
        mcpOAuthClientMetadataDocument({
          clientId: new URL(clientId),
          clientName: "Test app",
          redirectUri: new URL(oauthRedirectUri),
        }),
      )
    : new Response("Not found", { status: 404 });
}

async function readinessChanges(fragment: McpTestFragmentResult["fragment"]) {
  await drainDurableHooks(fragment);
  return onServerReadinessChanged.mock.calls.map(([{ serverId, ready }]) => ({ serverId, ready }));
}

const buildMcpTest = async (options: { allowedOAuthRedirectUris?: (url: URL) => boolean } = {}) => {
  const allowedOAuthRedirectUris =
    "allowedOAuthRedirectUris" in options
      ? options.allowedOAuthRedirectUris
      : (url: URL) => url.toString() === oauthRedirectUri;
  return await buildDatabaseFragmentsTest()
    .withTestAdapter({ type: "kysely-sqlite" })
    .withDbRoundtripGuard({ maxRoundtrips: 1 })
    .withFragment(
      "mcp",
      instantiate(mcpFragmentDefinition)
        .withConfig({
          ...(allowedOAuthRedirectUris ? { allowedOAuthRedirectUris } : {}),
          oauthClientMetadataUrl: () => new URL(oauthClientMetadataUrl),
          onServerConfigurationChanged,
          onServerInfoChanged,
          onServerConfigurationDeleted,
          onServerReadinessChanged,
        })
        .withRoutes([mcpRoutesFactory]),
    )
    .build();
};

type McpTestFragmentResult = Awaited<ReturnType<typeof buildMcpTest>>["fragments"]["mcp"];

async function createServer(
  fragment: McpTestFragmentResult["fragment"],
  input: {
    slug: string;
    endpointUrl: string;
    name?: string;
    auth?:
      | { type: "none" }
      | { type: "bearer"; token: string }
      | { type: "oauth"; clientId?: string; clientSecret?: string; scopes?: string[] }
      | { type: "client_credentials"; clientId: string; clientSecret: string; scopes?: string[] };
  },
) {
  return await fragment.callRoute("POST", "/servers", {
    body: {
      name: "Test MCP server",
      auth: { type: "none" },
      ...input,
    },
  });
}

async function readConnectionCache(fragmentResult: McpTestFragmentResult, serverId: string) {
  return (
    await fragmentResult.db
      .createUnitOfWork("read-connection-cache")
      .forSchema(mcpSchema)
      .findFirst("server_connection_cache", (b) =>
        b.whereIndex("primary", (eb) => eb("id", "=", serverId)),
      )
      .executeRetrieve()
  )[0];
}

async function readAuthSecret(fragmentResult: McpTestFragmentResult, serverId: string) {
  return (
    await fragmentResult.db
      .createUnitOfWork("read-auth-secret")
      .forSchema(mcpSchema)
      .findFirst("secret", (b) =>
        b.whereIndex("idx_secret_server_kind", (eb) =>
          eb.and(eb("serverId", "=", serverId), eb("kind", "=", "auth")),
        ),
      )
      .executeRetrieve()
  )[0];
}

/** Starts consent for a server and returns its authorization link. */
async function startConsent(fragment: McpTestFragmentResult["fragment"], slug: string) {
  const started = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
    pathParams: { slug },
    query: { redirectUri: oauthRedirectUri },
    body: { discardTokens: false },
  });
  assert(started.type === "json");
  return started.data.authorizationUrl;
}

/** Consents at the provider and returns to the callback, as the browser would. */
async function finishConsent(
  fragment: McpTestFragmentResult["fragment"],
  authorizationUrl: string,
) {
  const authorize = await fetch(authorizationUrl, { redirect: "manual" });
  const location = authorize.headers.get("location");
  assert(location, `authorization failed with ${authorize.status}`);
  const callback = await fragment.callRoute("GET", "/oauth/callback", {
    query: Object.fromEntries(new URL(location).searchParams),
  });
  assert(callback.type === "json", JSON.stringify(callback));
}

function clientIdOf(authorizationUrl: string) {
  return new URL(authorizationUrl).searchParams.get("client_id");
}

/** Replaces the stored access token with an expired one the server rejects, forcing a refresh. */
async function expireAccessToken(fragmentResult: McpTestFragmentResult, slug: string) {
  const authSecret = await readAuthSecret(fragmentResult, slug);
  assert(authSecret);
  const payload = parseSecretPayload<{ tokens: { access_token: string } }>(authSecret.payload);
  payload.tokens.access_token = "stale-access-token";
  const expire = fragmentResult.db.createUnitOfWork("expire").forSchema(mcpSchema);
  expire.update("secret", authSecret.id, (b) =>
    b.set({ payload: stringifySecretPayload(payload), expiresAt: new Date(Date.now() - 1_000) }),
  );
  await expire.executeMutations();
}

async function completeOAuthFlow(
  fragment: McpTestFragmentResult["fragment"],
  input: {
    slug: string;
    clientId: string;
    clientSecret: string;
    scope?: string;
  },
) {
  const start = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
    pathParams: { slug: input.slug },
    query: { redirectUri: oauthRedirectUri },
    body: {
      discardTokens: false,
      clientId: input.clientId,
      clientSecret: input.clientSecret,
      scope: input.scope,
    },
  });
  assert(start.type === "json");

  const authorizeResponse = await fetch(start.data.authorizationUrl, { redirect: "manual" });
  const location = authorizeResponse.headers.get("location");
  assert(location);

  const callbackUrl = new URL(location);
  const callback = await fragment.callRoute("GET", "/oauth/callback", {
    query: Object.fromEntries(callbackUrl.searchParams),
  });
  assert(callback.type === "json");
  expect(callback.data).toEqual({ authenticated: true, mode: "oauth" });

  return callback;
}

async function replaceStoredOAuthTokenWithExpiredAccessToken(
  fragmentResult: McpTestFragmentResult,
  serverId: string,
) {
  const uow = fragmentResult.db.createUnitOfWork("expire-oauth-token").forSchema(mcpSchema);
  uow.update("secret", `${serverId}:auth`, (b) =>
    b.set({
      payload: stringifySecretPayload({
        type: "oauth",
        redirectUri: "https://app.test/oauth/callback",
        tokens: {
          access_token: "expired-oauth-access-token",
          refresh_token: "oauth-refresh-token",
          token_type: "Bearer",
          expires_in: 3600,
          scope: "tools",
        },
      }),
      expiresAt: new Date(Date.now() - 1_000),
      updatedAt: b.now(),
    }),
  );
  const { success } = await uow.executeMutations();
  if (!success) {
    throw new Error("Failed to replace stored OAuth token");
  }
}

describe("mcp-fragment", () => {
  let setup: Awaited<ReturnType<typeof buildMcpTest>>;
  let fragment: Awaited<ReturnType<typeof buildMcpTest>>["fragments"]["mcp"]["fragment"];
  let sseMcpServer: TestMcpServerHandle;
  let jsonMcpServer: TestMcpServerHandle;
  let noToolsMcpServer: TestMcpServerHandle;
  let staticOAuthMcpServer: TestMcpServerHandle;
  let rotatingOAuthMcpServer: TestMcpServerHandle;
  let failingRotatingOAuthMcpServer: TestMcpServerHandle;
  let clientCredentialsMcpServer: TestMcpServerHandle;
  let failingClientCredentialsMcpServer: TestMcpServerHandle;

  beforeAll(async () => {
    sseMcpServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2025-11-25",
      requiredBearerToken: bearerToken,
    });
    jsonMcpServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2025-11-25",
      enableJsonResponse: true,
    });
    noToolsMcpServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      enableJsonResponse: true,
      tools: [],
    });
    staticOAuthMcpServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "static-oauth-access-token",
      disableDynamicRegistration: true,
      requiredClientId: "static-client",
      requiredClientSecret: "static-secret",
    });
    rotatingOAuthMcpServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "rotating-oauth-access-token",
      disableDynamicRegistration: true,
      requiredClientId: "rotating-client",
      requiredClientSecret: "rotating-secret",
      refreshedRefreshToken: "rotated-refresh-token",
    });
    failingRotatingOAuthMcpServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "failing-rotating-oauth-access-token",
      disableDynamicRegistration: true,
      requiredClientId: "failing-rotating-client",
      requiredClientSecret: "failing-rotating-secret",
      refreshedRefreshToken: "failing-rotated-refresh-token",
      failAuthorizedMcpRequests: true,
    });
    clientCredentialsMcpServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "client-credentials-access-token",
      requiredClientId: "machine-client",
      requiredClientSecret: "machine-secret",
    });
    failingClientCredentialsMcpServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "failing-client-credentials-access-token",
      requiredClientId: "failing-machine-client",
      requiredClientSecret: "failing-machine-secret",
      failAuthorizedMcpRequests: true,
    });
    setup = await buildMcpTest();
    fragment = setup.fragments.mcp.fragment;
  });

  beforeEach(async () => {
    await setup.test.resetDatabase();
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await setup.test.cleanup();
    await sseMcpServer.close();
    await jsonMcpServer.close();
    await noToolsMcpServer.close();
    await staticOAuthMcpServer.close();
    await rotatingOAuthMcpServer.close();
    await failingRotatingOAuthMcpServer.close();
    await clientCredentialsMcpServer.close();
    await failingClientCredentialsMcpServer.close();
  });

  test("exports client builders", () => {
    expect(createMcpFragmentClients).toBeTypeOf("function");
    const clients = createMcpFragmentClients();
    expect(clients.createServer).toBeDefined();
    expect(clients.useServers).toBeDefined();
    expect(clients.useServer).toBeDefined();
    expect(clients.refreshServer).toBeDefined();
    expect(clients.callTool).toBeDefined();
    expect(clients.setToken).toBeDefined();
  });

  test("uses non-provider auth for bearer and no-auth MCP servers", async () => {
    const tokenRequestsBefore = staticOAuthMcpServer.getTokenRequestCount();
    await createServer(fragment, {
      slug: "bearer-without-provider",
      endpointUrl: staticOAuthMcpServer.endpointUrl,
      auth: { type: "bearer", token: "static-oauth-access-token" },
    });
    await createServer(fragment, {
      slug: "no-auth-without-provider",
      endpointUrl: jsonMcpServer.endpointUrl,
    });

    const bearerTools = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "bearer-without-provider" },
    });
    assert(bearerTools.type === "json");
    expect(bearerTools.data.tools).toEqual([expect.objectContaining({ name: "echo" })]);
    expect(staticOAuthMcpServer.getTokenRequestCount()).toBe(tokenRequestsBefore);

    const noAuthTools = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "no-auth-without-provider" },
    });
    assert(noAuthTools.type === "json");
    expect(noAuthTools.data.tools).toEqual([expect.objectContaining({ name: "echo" })]);
  });

  test("stores, reads, lists, and reports auth status for bearer MCP servers", async () => {
    const created = await createServer(fragment, {
      slug: "local-tools",
      name: "Local tools",
      endpointUrl: sseMcpServer.endpointUrl,
      auth: { type: "bearer", token: bearerToken },
    });

    assert(created.type === "json");

    assert(created.status === 201);
    expect(created.data).toMatchObject({
      slug: "local-tools",
      name: "Local tools",
      endpointUrl: sseMcpServer.endpointUrl,
      authMode: "bearer",
    });

    const read = await fragment.callRoute("GET", "/servers/:slug", {
      pathParams: { slug: "local-tools" },
    });
    assert(read.type === "json");

    expect(read.data).toMatchObject(created.data);

    const list = await fragment.callRoute("GET", "/servers");
    assert(list.type === "json");

    expect(list.data.servers).toEqual([expect.objectContaining({ slug: "local-tools" })]);

    const status = await fragment.callRoute("GET", "/servers/:slug/auth/status", {
      pathParams: { slug: "local-tools" },
    });
    assert(status.type === "json");

    expect(status.data).toEqual({ mode: "bearer", credentials: "present" });
  });

  test("rejects duplicate server slugs", async () => {
    await createServer(fragment, { slug: "duplicate", endpointUrl: jsonMcpServer.endpointUrl });

    const duplicate = await createServer(fragment, {
      slug: "duplicate",
      endpointUrl: sseMcpServer.endpointUrl,
      auth: { type: "bearer", token: bearerToken },
    });

    assert(duplicate.type === "error");
    if (duplicate.type !== "error") {
      return;
    }
    assert(duplicate.status === 409);
    assert(duplicate.error.code === "SERVER_EXISTS");
  });

  test("sets and updates bearer tokens without duplicating auth records", async () => {
    await createServer(fragment, { slug: "token-upsert", endpointUrl: sseMcpServer.endpointUrl });

    const first = await fragment.callRoute("POST", "/servers/:slug/auth/token", {
      pathParams: { slug: "token-upsert" },
      body: { token: "wrong" },
    });
    assert(first.type === "json");

    const denied = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug: "token-upsert" },
      body: { name: "echo", arguments: { text: "hello" } },
    });
    assert(denied.type === "error");
    if (denied.type !== "error") {
      return;
    }
    assert(denied.status === 502);
    assert(denied.error.code === "MCP_ERROR");

    const second = await fragment.callRoute("POST", "/servers/:slug/auth/token", {
      pathParams: { slug: "token-upsert" },
      body: { token: bearerToken },
    });
    assert(second.type === "json");

    expect(second.data).toEqual({ mode: "bearer", credentials: "present" });

    const allowed = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug: "token-upsert" },
      body: { name: "echo", arguments: { text: "hello" } },
    });
    assert(allowed.type === "json");

    expect(allowed.data.structuredContent).toEqual({ echoed: "hello" });
  });

  test("lists tools and calls tools against a real SSE streamable HTTP MCP server", async () => {
    await createServer(fragment, {
      slug: "sse-tools",
      endpointUrl: sseMcpServer.endpointUrl,
      auth: { type: "bearer", token: bearerToken },
    });

    const tools = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "sse-tools" },
    });

    assert(tools.type === "json");

    expect(tools.data.tools).toEqual([
      expect.objectContaining({
        name: "echo",
        title: "Echo",
      }),
    ]);

    const result = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug: "sse-tools" },
      body: { name: "echo", arguments: { text: "hello" } },
    });

    assert(result.type === "json");

    expect(result.data).toEqual({
      isError: false,
      content: [{ type: "text", text: "hello" }],
      structuredContent: { echoed: "hello" },
    });
  });

  test.each([false, true])(
    "negotiates MCP 2026-07-28, caches tools, and executes them (JSON response: %s)",
    async (enableJsonResponse) => {
      const server = await startStreamableHttpTestMcpServer({
        protocolVersion: "2026-07-28",
        enableJsonResponse,
        requiredBearerToken: bearerToken,
        instructions: "Call echo first.",
      });
      try {
        await createServer(fragment, {
          slug: "modern-tools",
          endpointUrl: server.endpointUrl,
          auth: { type: "bearer", token: bearerToken },
        });
        const refreshed = await fragment.callRoute("POST", "/servers/:slug/refresh", {
          pathParams: { slug: "modern-tools" },
        });
        assert(refreshed.type === "json");
        expect(refreshed.data).toMatchObject({
          ok: true,
          live: { protocolVersion: "2026-07-28" },
          tools: [expect.objectContaining({ name: "echo", outputSchema: expect.any(Object) })],
        });
        const result = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
          pathParams: { slug: "modern-tools" },
          body: { name: "echo", arguments: { text: "modern" } },
        });
        assert(result.type === "json");
        expect(result.data).toMatchObject({
          content: [{ type: "text", text: "modern" }],
          structuredContent: { echoed: "modern" },
        });
        expect(result.data).not.toHaveProperty("resultType");
        const cache = await readConnectionCache(setup.fragments.mcp, "modern-tools");
        expect(cache).toMatchObject({
          protocolVersion: "2026-07-28",
          serverInfo: { name: "fragno-test-mcp-server" },
          instructions: "Call echo first.",
          capabilities: { tools: {} },
          tools: refreshed.data.tools,
        });
        const read = await fragment.callRoute("GET", "/servers/:slug", {
          pathParams: { slug: "modern-tools" },
        });
        assert(read.type === "json");
        expect(read.data.cache).toMatchObject({
          protocolVersion: "2026-07-28",
          instructions: "Call echo first.",
          tools: refreshed.data.tools,
        });
      } finally {
        await server.close();
      }
    },
  );

  test("caches listed tools and connection metadata", async () => {
    await createServer(fragment, { slug: "cache-tools", endpointUrl: jsonMcpServer.endpointUrl });

    const before = jsonMcpServer.getMcpRequestCount();
    const tools = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "cache-tools" },
    });
    assert(tools.type === "json");
    expect(tools.data.tools).toEqual([expect.objectContaining({ name: "echo" })]);
    expect(jsonMcpServer.getMcpRequestCount()).toBeGreaterThan(before);

    const cache = await readConnectionCache(setup.fragments.mcp, "cache-tools");
    expect(cache).toEqual(
      expect.objectContaining({
        protocolVersion: "2025-11-25",
        tools: [expect.objectContaining({ name: "echo" })],
      }),
    );
    expect(cache?.serverInfo).toEqual(expect.objectContaining({ name: "fragno-test-mcp-server" }));
    expect(cache?.capabilities).toEqual(expect.objectContaining({ tools: expect.any(Object) }));
  });

  test("returns cached connection data from server read routes", async () => {
    await createServer(fragment, { slug: "read-cache", endpointUrl: jsonMcpServer.endpointUrl });

    const tools = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "read-cache" },
    });
    assert(tools.type === "json");

    const list = await fragment.callRoute("GET", "/servers");
    assert(list.type === "json");
    expect(list.data.servers.find((item) => item.slug === "read-cache")?.cache).toEqual(
      expect.objectContaining({
        protocolVersion: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        tools: [expect.objectContaining({ name: "echo" })],
      }),
    );

    const server = await fragment.callRoute("GET", "/servers/:slug", {
      pathParams: { slug: "read-cache" },
    });
    assert(server.type === "json");

    expect(server.data.cache).toEqual(
      expect.objectContaining({
        protocolVersion: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        tools: [expect.objectContaining({ name: "echo" })],
      }),
    );
  });

  test("checks live diagnostics and refreshes the server connection cache", async () => {
    await createServer(fragment, {
      slug: "diagnostics-refresh-cache",
      endpointUrl: jsonMcpServer.endpointUrl,
      auth: { type: "oauth" },
    });

    const diagnostics = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "diagnostics-refresh-cache" },
    });
    assert(diagnostics.type === "json");

    expect(diagnostics.data).toMatchObject({
      ok: true,
      stage: null,
      server: {
        slug: "diagnostics-refresh-cache",
        endpointUrl: jsonMcpServer.endpointUrl,
        authMode: "oauth",
      },
      auth: {
        authenticated: false,
        mode: "oauth",
        tokenPresent: false,
      },
      live: {
        reachable: true,
        listToolsOk: true,
        toolCount: 1,
      },
      cache: {
        presentBeforeCheck: false,
        previousToolCount: null,
        updatedToolCount: 1,
      },
      error: null,
    });

    const cache = await readConnectionCache(setup.fragments.mcp, "diagnostics-refresh-cache");
    expect(cache).toEqual(
      expect.objectContaining({
        tools: [expect.objectContaining({ name: "echo" })],
      }),
    );

    await drainDurableHooks(fragment);
    expect(onServerConfigurationChanged).toHaveBeenCalledWith(
      {
        serverId: "diagnostics-refresh-cache",
        current: { tools: [expect.objectContaining({ name: "echo" })] },
      },
      expect.objectContaining({ idempotencyKey: expect.any(String), hookId: expect.any(Object) }),
    );
  });

  test("returns diagnostics for live MCP failures", async () => {
    await createServer(fragment, {
      slug: "diagnostics-live-failure",
      endpointUrl: staticOAuthMcpServer.endpointUrl,
      auth: { type: "oauth" },
    });

    const diagnostics = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "diagnostics-live-failure" },
    });
    assert(diagnostics.type === "json");

    expect(diagnostics.data).toMatchObject({
      ok: false,
      stage: "list_tools",
      server: {
        slug: "diagnostics-live-failure",
        endpointUrl: staticOAuthMcpServer.endpointUrl,
        authMode: "oauth",
      },
      auth: {
        authenticated: false,
        mode: "oauth",
        tokenPresent: false,
      },
      live: {
        reachable: false,
        listToolsOk: false,
        toolCount: null,
      },
      cache: {
        presentBeforeCheck: false,
        previousToolCount: null,
        updatedToolCount: null,
      },
      error: { code: "MCP_ERROR" },
    });
    expect(await readConnectionCache(setup.fragments.mcp, "diagnostics-live-failure")).toBeNull();
  });

  test("refreshes tools instead of serving cached tool lists", async () => {
    await createServer(fragment, { slug: "refresh-tools", endpointUrl: jsonMcpServer.endpointUrl });

    const first = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "refresh-tools" },
    });
    assert(first.type === "json");

    const afterFirst = jsonMcpServer.getMcpRequestCount();
    const refreshed = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "refresh-tools" },
    });
    assert(refreshed.type === "json");

    expect(refreshed.data.tools).toEqual(first.data.tools);
    expect(jsonMcpServer.getMcpRequestCount()).toBeGreaterThan(afterFirst);
  });

  test("refreshes server configuration from durable hook after creating a server", async () => {
    await createServer(fragment, {
      slug: "auto-refresh-tools",
      endpointUrl: jsonMcpServer.endpointUrl,
    });

    await drainDurableHooks(fragment);

    const cache = await readConnectionCache(setup.fragments.mcp, "auto-refresh-tools");
    expect(cache).toEqual(
      expect.objectContaining({
        tools: [expect.objectContaining({ name: "echo" })],
      }),
    );
    expect(onServerConfigurationChanged).toHaveBeenCalledTimes(1);
    expect(onServerConfigurationChanged).toHaveBeenCalledWith(
      {
        serverId: "auto-refresh-tools",
        current: { tools: [expect.objectContaining({ name: "echo" })] },
      },
      expect.objectContaining({ idempotencyKey: expect.any(String), hookId: expect.any(Object) }),
    );

    // Refreshing again finds the server saying the same about itself, so it reports it once.
    await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "auto-refresh-tools" },
    });
    await drainDurableHooks(fragment);
    expect(onServerInfoChanged.mock.calls.map(([payload]) => payload)).toEqual([
      {
        serverId: "auto-refresh-tools",
        server: {
          endpointUrl: jsonMcpServer.endpointUrl,
          info: expect.objectContaining({ name: "fragno-test-mcp-server" }),
        },
      },
    ]);
  });

  test("refreshes a server cached before its info was reported once, on the next use", async () => {
    const slug = "cached-before-upgrade";
    await createServer(fragment, { slug, endpointUrl: jsonMcpServer.endpointUrl });
    await drainDurableHooks(fragment);
    const cache = await readConnectionCache(setup.fragments.mcp, slug);
    assert(cache);
    // As a row the upgrade added the column to: the info is there, and nobody was told. A tool list
    // from back then can be outdated too.
    const uow = setup.fragments.mcp.db.createUnitOfWork("seed-old-cache").forSchema(mcpSchema);
    uow.update("server_connection_cache", cache.id, (b) =>
      b.set({ serverInfoReported: false, tools: [{ name: "outdated" }] }),
    );
    const { success } = await uow.executeMutations();
    assert(success);
    onServerInfoChanged.mockClear();
    onServerReadinessChanged.mockClear();

    const use = async () => {
      const called = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
        pathParams: { slug },
        body: { name: "echo", arguments: { text: "used" } },
      });
      assert(called.type === "json");
      await drainDurableHooks(fragment);
    };
    await use();
    await use();
    await fragment.callRoute("POST", "/servers/:slug/refresh", { pathParams: { slug } });
    await drainDurableHooks(fragment);

    expect(onServerInfoChanged.mock.calls.map(([payload]) => payload)).toEqual([
      {
        serverId: slug,
        server: {
          endpointUrl: jsonMcpServer.endpointUrl,
          info: expect.objectContaining({ name: "fragno-test-mcp-server" }),
        },
      },
    ]);
    // Learning it is no change of state, which would run what waits for a connection again.
    expect(onServerReadinessChanged).not.toHaveBeenCalled();
    expect(await readConnectionCache(setup.fragments.mcp, slug)).toMatchObject({
      tools: [{ name: "echo" }],
    });
  });

  test.for([
    { name: "with nothing cached", isCached: false },
    { name: "with other info cached", isCached: true },
  ])("refreshes that overlap report a server once, $name", async ({ isCached }) => {
    const slug = isCached ? "overlap-cached" : "overlap-uncached";
    await createServer(fragment, { slug, endpointUrl: jsonMcpServer.endpointUrl });
    if (isCached) {
      const uow = setup.fragments.mcp.db.createUnitOfWork("seed-old-cache").forSchema(mcpSchema);
      uow.create("server_connection_cache", {
        id: slug,
        serverId: slug,
        protocolVersion: null,
        serverInfo: null,
        capabilities: null,
        tools: null,
      });
      const { success } = await uow.executeMutations();
      assert(success);
    }
    // More refreshes than a conflict retries, so those that lose must have nothing left to write.
    const refreshes = await Promise.all(
      Array.from({ length: 10 }, () =>
        fragment.callRoute("POST", "/servers/:slug/refresh", { pathParams: { slug } }),
      ),
    );
    for (const refreshed of refreshes) {
      assert(refreshed.type === "json" && refreshed.data.ok);
    }
    // Runs the refresh that creating the server queued, too.
    await drainDurableHooks(fragment);
    expect(onServerInfoChanged).toHaveBeenCalledTimes(1);
    expect(onServerConfigurationChanged).toHaveBeenCalledTimes(1);
  });

  test.for([
    { name: "that need no credentials", credentials: null },
    // Each call finds no token, gets one, and saves it, so all but the first conflict.
    { name: "that each acquire a token", credentials: "shared-access-token" },
  ])("runs tools called in parallel once each, $name", async ({ credentials }) => {
    const slug = credentials === null ? "parallel-calls" : "parallel-token-calls";
    const ran: string[] = [];
    let answer = () => {};
    const allRan = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const orders = ["a", "b", "c"];
    const server = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      enableJsonResponse: true,
      ...(credentials === null
        ? {}
        : {
            oauth: true,
            requiredBearerToken: credentials,
            requiredClientId: "machine-client",
            requiredClientSecret: "machine-secret",
          }),
      tools: [
        {
          name: "order",
          inputSchema: { type: "object", properties: { id: { type: "string" } } },
          call: async ({ id }) => {
            ran.push(String(id));
            // Every call is under way before any is answered, so none sees what another saved.
            if (ran.length >= orders.length) {
              answer();
            }
            await allRan;
            return { content: [{ type: "text", text: String(id) }] };
          },
        },
      ],
    });
    try {
      await createServer(fragment, {
        slug,
        endpointUrl: server.endpointUrl,
        auth:
          credentials === null
            ? { type: "none" }
            : {
                type: "client_credentials",
                clientId: "machine-client",
                clientSecret: "machine-secret",
              },
      });
      const answers = await Promise.all(
        orders.map(async (id) => {
          const called = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
            pathParams: { slug },
            body: { name: "order", arguments: { id } },
          });
          assert(called.type === "json", JSON.stringify(called));
          return called.data.content;
        }),
      );
      expect(answers).toEqual(orders.map((id) => [{ type: "text", text: id }]));
      expect(ran.toSorted((left, right) => left.localeCompare(right))).toEqual(orders);
    } finally {
      await server.close();
    }
  });

  test("does not refresh OAuth server configuration before OAuth completes", async () => {
    await createServer(fragment, {
      slug: "oauth-waits-for-callback",
      endpointUrl: staticOAuthMcpServer.endpointUrl,
      auth: { type: "oauth" },
    });

    await drainDurableHooks(fragment);

    expect(await readConnectionCache(setup.fragments.mcp, "oauth-waits-for-callback")).toBeNull();
    expect(onServerConfigurationChanged).not.toHaveBeenCalled();
  });

  test("rejects a non-HTTP OAuth redirect URI", async () => {
    const result = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
      pathParams: { slug: "oauth-server" },
      query: { redirectUri: "javascript:alert(1)" },
      body: { discardTokens: false },
    });

    assert(result.type === "error");
    assert.equal(result.status, 400);
    assert.equal(result.error.code, "INVALID_OAUTH_REDIRECT_URI");
  });

  test("rejects an OAuth redirect URI outside the configured allow-list", async () => {
    const result = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
      pathParams: { slug: "oauth-server" },
      query: { redirectUri: "https://attacker.example/oauth/callback" },
      body: { discardTokens: false },
    });

    assert(result.type === "error");
    assert.equal(result.status, 400);
    assert.equal(result.error.code, "OAUTH_REDIRECT_URI_NOT_ALLOWED");
  });

  test("denies OAuth start when no redirect URI policy is configured", async () => {
    const noPolicySetup = await buildMcpTest({ allowedOAuthRedirectUris: undefined });
    const noPolicyFragment = noPolicySetup.fragments.mcp.fragment;

    const result = await noPolicyFragment.callRoute("POST", "/servers/:slug/auth/start", {
      pathParams: { slug: "oauth-server" },
      query: { redirectUri: oauthRedirectUri },
      body: { discardTokens: false },
    });

    assert(result.type === "error");
    assert.equal(result.status, 400);
    assert.equal(result.error.code, "OAUTH_REDIRECT_URI_NOT_ALLOWED");
    await noPolicySetup.test.cleanup();
  });

  test("refreshes OAuth server configuration from durable hook after OAuth callback", async () => {
    await createServer(fragment, {
      slug: "oauth-refresh-after-callback",
      endpointUrl: staticOAuthMcpServer.endpointUrl,
      auth: { type: "oauth" },
    });

    const start = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
      pathParams: { slug: "oauth-refresh-after-callback" },
      query: { redirectUri: oauthRedirectUri },
      body: {
        discardTokens: false,
        clientId: "static-client",
        clientSecret: "static-secret",
        scope: "tools",
      },
    });
    assert(start.type === "json");

    const authorizeResponse = await fetch(start.data.authorizationUrl, { redirect: "manual" });
    const location = authorizeResponse.headers.get("location");
    assert(location);
    const callbackUrl = new URL(location);

    const callback = await fragment.callRoute("GET", "/oauth/callback", {
      query: Object.fromEntries(callbackUrl.searchParams),
    });
    assert(callback.type === "json");
    expect(callback.data).toEqual({ authenticated: true, mode: "oauth" });

    await drainDurableHooks(fragment);

    const cache = await readConnectionCache(setup.fragments.mcp, "oauth-refresh-after-callback");
    expect(cache).toEqual(
      expect.objectContaining({
        tools: [expect.objectContaining({ name: "echo" })],
      }),
    );
    expect(onServerConfigurationChanged).toHaveBeenCalledTimes(1);
    expect(onServerConfigurationChanged).toHaveBeenCalledWith(
      {
        serverId: "oauth-refresh-after-callback",
        current: { tools: [expect.objectContaining({ name: "echo" })] },
      },
      expect.objectContaining({ idempotencyKey: expect.any(String), hookId: expect.any(Object) }),
    );
  });

  test("refreshes OAuth server configuration again after re-authenticating a cached server", async () => {
    const slug = "oauth-refresh-after-reauth";
    await createServer(fragment, {
      slug,
      endpointUrl: staticOAuthMcpServer.endpointUrl,
      auth: { type: "oauth" },
    });

    await completeOAuthFlow(fragment, {
      slug,
      clientId: "static-client",
      clientSecret: "static-secret",
      scope: "tools",
    });
    await drainDurableHooks(fragment);

    expect(await readConnectionCache(setup.fragments.mcp, slug)).toEqual(
      expect.objectContaining({
        tools: [expect.objectContaining({ name: "echo" })],
      }),
    );

    vi.clearAllMocks();

    await completeOAuthFlow(fragment, {
      slug,
      clientId: "static-client",
      clientSecret: "static-secret",
      scope: "tools",
    });

    expect(await readConnectionCache(setup.fragments.mcp, slug)).toBeNull();

    await drainDurableHooks(fragment);

    const refreshedCache = await readConnectionCache(setup.fragments.mcp, slug);
    expect(refreshedCache).toEqual(
      expect.objectContaining({
        tools: [expect.objectContaining({ name: "echo" })],
      }),
    );
    expect(onServerConfigurationChanged).toHaveBeenCalledTimes(1);
    expect(onServerConfigurationChanged).toHaveBeenCalledWith(
      {
        serverId: slug,
        current: { tools: [expect.objectContaining({ name: "echo" })] },
      },
      expect.objectContaining({ idempotencyKey: expect.any(String), hookId: expect.any(Object) }),
    );
  });

  test("triggers durable hook when tools are first cached", async () => {
    await createServer(fragment, { slug: "new-tools", endpointUrl: jsonMcpServer.endpointUrl });

    const refreshed = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "new-tools" },
    });
    assert(refreshed.type === "json");

    await drainDurableHooks(fragment);

    expect(onServerConfigurationChanged).toHaveBeenCalledTimes(1);
    expect(onServerConfigurationChanged).toHaveBeenCalledWith(
      {
        serverId: "new-tools",
        current: { tools: refreshed.data.tools },
      },
      expect.objectContaining({ idempotencyKey: expect.any(String), hookId: expect.any(Object) }),
    );
  });

  test("triggers durable hook when refreshed tools differ from cached tools", async () => {
    await createServer(fragment, { slug: "changed-tools", endpointUrl: jsonMcpServer.endpointUrl });

    const uow = setup.fragments.mcp.db
      .createUnitOfWork("seed-stale-tools-cache")
      .forSchema(mcpSchema);
    uow.create("server_connection_cache", {
      id: "changed-tools",
      serverId: "changed-tools",
      protocolVersion: null,
      serverInfo: null,
      capabilities: null,
      tools: [{ name: "stale" }],
    });
    const { success } = await uow.executeMutations();
    if (!success) {
      throw new Error("Failed to seed stale tools cache");
    }

    const refreshed = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "changed-tools" },
    });
    assert(refreshed.type === "json");

    await drainDurableHooks(fragment);

    expect(onServerConfigurationChanged).toHaveBeenCalledTimes(1);
    expect(onServerConfigurationChanged).toHaveBeenCalledWith(
      {
        serverId: "changed-tools",
        current: { tools: refreshed.data.tools },
      },
      expect.objectContaining({ idempotencyKey: expect.any(String), hookId: expect.any(Object) }),
    );
  });

  test("does not serve stale cached tools after deleting a server", async () => {
    await createServer(fragment, { slug: "delete-cache", endpointUrl: jsonMcpServer.endpointUrl });
    const tools = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "delete-cache" },
    });
    assert(tools.type === "json");
    expect(await readConnectionCache(setup.fragments.mcp, "delete-cache")).toBeTruthy();

    const deleted = await fragment.callRoute("DELETE", "/servers/:slug", {
      pathParams: { slug: "delete-cache" },
    });
    assert(deleted.type === "empty");

    expect(await readConnectionCache(setup.fragments.mcp, "delete-cache")).toBeNull();
    const cached = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "delete-cache" },
    });
    assert(cached.type === "error");
    if (cached.type === "error") {
      assert(cached.status === 404);
      assert(cached.error.code === "SERVER_NOT_FOUND");
    }
  });

  test("calls tools against a real JSON-response streamable HTTP MCP server", async () => {
    await createServer(fragment, { slug: "json-tools", endpointUrl: jsonMcpServer.endpointUrl });

    const result = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug: "json-tools" },
      body: { name: "echo", arguments: { text: "from-json" } },
    });

    assert(result.type === "json");

    expect(result.data).toMatchObject({
      content: [{ type: "text", text: "from-json" }],
      structuredContent: { echoed: "from-json" },
    });
  });

  test("returns tool errors as results instead of route errors", async () => {
    await createServer(fragment, { slug: "unknown-tool", endpointUrl: jsonMcpServer.endpointUrl });

    const result = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug: "unknown-tool" },
      body: { name: "missing-tool", arguments: {} },
    });

    assert(result.type === "json");
    expect(result.data).toEqual({
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("missing-tool") }],
      structuredContent: null,
    });
  });

  test.each([undefined, "https://wrong-issuer.test"])(
    "rejects OAuth callback issuer %s before exchanging the code, then accepts the authentic callback",
    async (iss) => {
      await createServer(fragment, {
        slug: "issuer-validation",
        endpointUrl: staticOAuthMcpServer.endpointUrl,
        auth: { type: "oauth" },
      });
      const start = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
        pathParams: { slug: "issuer-validation" },
        query: { redirectUri: oauthRedirectUri },
        body: {
          clientId: "static-client",
          clientSecret: "static-secret",
          scope: "tools",
          discardTokens: false,
        },
      });
      assert(start.type === "json");
      const authorized = await fetch(start.data.authorizationUrl, { redirect: "manual" });
      const location = authorized.headers.get("location");
      assert(location);
      const callbackParams = Object.fromEntries(new URL(location).searchParams);
      const invalidParams = { ...callbackParams };
      if (iss === undefined) {
        delete invalidParams["iss"];
      } else {
        invalidParams["iss"] = iss;
      }
      const tokenRequestsBefore = staticOAuthMcpServer.getTokenRequestCount();
      const rejected = await fragment.callRoute("GET", "/oauth/callback", {
        query: invalidParams,
      });
      assert(rejected.type === "error");
      assert(rejected.error.code === "OAUTH_ERROR");
      expect(staticOAuthMcpServer.getTokenRequestCount()).toBe(tokenRequestsBefore);
      const unchanged = await readAuthSecret(setup.fragments.mcp, "issuer-validation");
      assert(unchanged);
      expect(parseSecretPayload(unchanged.payload)).toEqual({ type: "oauth" });

      const accepted = await fragment.callRoute("GET", "/oauth/callback", {
        query: callbackParams,
      });
      assert(accepted.type === "json");
      expect(accepted.data).toEqual({ authenticated: true, mode: "oauth" });
      expect(staticOAuthMcpServer.getTokenRequestCount()).toBe(tokenRequestsBefore + 1);
      const secret = await readAuthSecret(setup.fragments.mcp, "issuer-validation");
      assert(secret);
      expect(parseSecretPayload(secret.payload)).toMatchObject({
        tokens: { issuer: new URL(staticOAuthMcpServer.endpointUrl).origin },
      });
      const replayed = await fragment.callRoute("GET", "/oauth/callback", {
        query: callbackParams,
      });
      assert(replayed.type === "error");
      assert(replayed.error.code === "INVALID_OAUTH_STATE");
      const refreshed = await fragment.callRoute("POST", "/servers/:slug/refresh", {
        pathParams: { slug: "issuer-validation" },
      });
      assert(refreshed.type === "json");
      expect(refreshed.data).toMatchObject({ ok: true, live: { protocolVersion: "2026-07-28" } });
    },
  );

  test("persists explicit OAuth client credentials across the auth callback", async () => {
    const tokenRequestsBefore = staticOAuthMcpServer.getTokenRequestCount();

    await createServer(fragment, {
      slug: "static-oauth-tools",
      endpointUrl: staticOAuthMcpServer.endpointUrl,
      auth: { type: "oauth" },
    });

    const start = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
      pathParams: { slug: "static-oauth-tools" },
      query: { redirectUri: oauthRedirectUri },
      body: {
        discardTokens: false,
        clientId: "static-client",
        clientSecret: "static-secret",
        scope: "tools",
      },
    });
    assert(start.type === "json");

    const authorizeResponse = await fetch(start.data.authorizationUrl, { redirect: "manual" });
    const location = authorizeResponse.headers.get("location");
    assert(location);
    const callbackUrl = new URL(location);

    const callback = await fragment.callRoute("GET", "/oauth/callback", {
      query: Object.fromEntries(callbackUrl.searchParams),
    });
    assert(callback.type === "json");
    expect(callback.data).toEqual({ authenticated: true, mode: "oauth" });

    await replaceStoredOAuthTokenWithExpiredAccessToken(setup.fragments.mcp, "static-oauth-tools");

    const result = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug: "static-oauth-tools" },
      body: { name: "echo", arguments: { text: "from-static-oauth" } },
    });
    assert(result.type === "json");
    expect(result.data.structuredContent).toEqual({ echoed: "from-static-oauth" });
    assert(staticOAuthMcpServer.getTokenRequestCount() === tokenRequestsBefore + 2);
  });

  test("OAuth consent uses the configured client, resumes pending links, and survives clearing", async () => {
    const slug = "configured-oauth-client";
    const readStatus = async () => {
      const status = await fragment.callRoute("GET", "/servers/:slug/auth/status", {
        pathParams: { slug },
      });
      assert(status.type === "json");
      return status.data;
    };
    const readPending = async () => {
      const pending = await fragment.callRoute("GET", "/servers/:slug/auth/pending", {
        pathParams: { slug },
      });
      assert(pending.type === "json");
      return pending.data.pending;
    };
    // Start requests carry no client: the server has no dynamic registration, so only the
    // configuration stored at creation can satisfy its token endpoint.
    const start = async () => {
      const started = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
        pathParams: { slug },
        query: { redirectUri: oauthRedirectUri },
        body: { discardTokens: false },
      });
      assert(started.type === "json");
      return started.data.authorizationUrl;
    };
    const consent = async (authorizationUrl: string) => {
      const authorize = await fetch(authorizationUrl, { redirect: "manual" });
      const location = authorize.headers.get("location");
      assert(location);
      const callback = await fragment.callRoute("GET", "/oauth/callback", {
        query: Object.fromEntries(new URL(location).searchParams),
      });
      assert(callback.type === "json");
    };

    await createServer(fragment, {
      slug,
      endpointUrl: staticOAuthMcpServer.endpointUrl,
      auth: {
        type: "oauth",
        clientId: "static-client",
        clientSecret: "static-secret",
        scopes: ["tools"],
      },
    });
    expect(await readStatus()).toEqual({ mode: "oauth", state: "consent-required" });
    expect(await readPending()).toBeNull();

    const first = await start();
    const second = await start();
    assert(new URL(first).searchParams.get("scope") === "tools");
    // Repeated starts leave several links pending; each one completes the same server.
    expect(await readStatus()).toEqual({ mode: "oauth", state: "consent-pending" });
    expect([first, second]).toContain((await readPending())?.authorizationUrl);

    await consent(first);
    expect(await readStatus()).toEqual({ mode: "oauth", state: "authorized" });
    const called = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug },
      body: { name: "echo", arguments: { text: "configured" } },
    });
    assert(called.type === "json");
    expect(called.data.structuredContent).toEqual({ echoed: "configured" });

    const cleared = await fragment.callRoute("DELETE", "/servers/:slug/auth", {
      pathParams: { slug },
    });
    assert(cleared.type === "json");
    expect(cleared.data).toEqual({ mode: "oauth", state: "consent-required" });
    const server = await fragment.callRoute("GET", "/servers/:slug", { pathParams: { slug } });
    assert(server.type === "json");
    assert(server.data.authMode === "oauth");
    expect(await readPending()).toBeNull();

    await consent(await start());
    expect(await readStatus()).toEqual({ mode: "oauth", state: "authorized" });
    expect(await readinessChanges(fragment)).toEqual([
      { serverId: slug, ready: false },
      { serverId: slug, ready: true },
      { serverId: slug, ready: false },
      { serverId: slug, ready: true },
    ]);
    expect(onServerReadinessChanged.mock.calls.at(-1)?.[0].server).toMatchObject({
      authMode: "oauth",
    });

    // Without a refresh token, an expired access token needs fresh consent.
    const authSecret = await readAuthSecret(setup.fragments.mcp, slug);
    assert(authSecret);
    const payload = parseSecretPayload<{ tokens: { refresh_token?: string } }>(authSecret.payload);
    delete payload.tokens.refresh_token;
    const expire = setup.fragments.mcp.db.createUnitOfWork("expire-oauth").forSchema(mcpSchema);
    expire.update("secret", authSecret.id, (b) =>
      b.set({ payload: stringifySecretPayload(payload), expiresAt: new Date(Date.now() - 1_000) }),
    );
    await expire.executeMutations();
    expect(await readStatus()).toEqual({ mode: "oauth", state: "expired" });
  });

  test("replacing configuration swaps endpoint and credentials and reauthorization discards tokens", async () => {
    const slug = "replaced-server";
    const readStatus = async () => {
      const status = await fragment.callRoute("GET", "/servers/:slug/auth/status", {
        pathParams: { slug },
      });
      assert(status.type === "json");
      return status.data;
    };
    const consent = async (discardTokens: boolean) => {
      const started = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
        pathParams: { slug },
        query: { redirectUri: oauthRedirectUri },
        body: { discardTokens },
      });
      assert(started.type === "json");
      return started.data.authorizationUrl;
    };
    const complete = async (authorizationUrl: string) => {
      const authorize = await fetch(authorizationUrl, { redirect: "manual" });
      const location = authorize.headers.get("location");
      assert(location);
      const callback = await fragment.callRoute("GET", "/oauth/callback", {
        query: Object.fromEntries(new URL(location).searchParams),
      });
      assert(callback.type === "json");
    };

    await createServer(fragment, {
      slug,
      endpointUrl: sseMcpServer.endpointUrl,
      auth: { type: "bearer", token: "wrong" },
    });
    await drainDurableHooks(fragment);
    onServerInfoChanged.mockClear();
    const replaced = await fragment.callRoute("PUT", "/servers/:slug/configuration", {
      pathParams: { slug },
      body: {
        name: "Replaced",
        endpointUrl: staticOAuthMcpServer.endpointUrl,
        auth: {
          type: "oauth",
          clientId: "static-client",
          clientSecret: "static-secret",
          scopes: ["tools"],
        },
      },
    });
    assert(replaced.type === "json");
    expect(replaced.data).toMatchObject({
      slug,
      name: "Replaced",
      endpointUrl: staticOAuthMcpServer.endpointUrl,
      authMode: "oauth",
    });
    expect(await readConnectionCache(setup.fragments.mcp, slug)).toBeNull();
    expect(await readStatus()).toEqual({ mode: "oauth", state: "consent-required" });
    // The new server is unreached until consent, and the old one's info does not describe it.
    await drainDurableHooks(fragment);
    expect(onServerInfoChanged.mock.calls.map(([payload]) => payload)).toEqual([
      { serverId: slug, server: { endpointUrl: staticOAuthMcpServer.endpointUrl, info: null } },
    ]);

    await complete(await consent(false));
    expect(await readStatus()).toEqual({ mode: "oauth", state: "authorized" });

    // Reauthorization keeps the client but makes completion observable until the callback.
    const reauthorization = await consent(true);
    expect(await readStatus()).toEqual({ mode: "oauth", state: "consent-pending" });
    await complete(reauthorization);
    expect(await readStatus()).toEqual({ mode: "oauth", state: "authorized" });
    const called = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug },
      body: { name: "echo", arguments: { text: "replaced" } },
    });
    assert(called.type === "json");
    expect(called.data.structuredContent).toEqual({ echoed: "replaced" });

    const missing = await fragment.callRoute("PUT", "/servers/:slug/configuration", {
      pathParams: { slug: "missing-server" },
      body: { endpointUrl: jsonMcpServer.endpointUrl, auth: { type: "none" } },
    });
    assert(missing.type === "error");
    assert(missing.error.code === "SERVER_NOT_FOUND");
  });

  test("a write that renames a server or switches its auth reports its readiness again", async () => {
    const slug = "renamed-server";
    await createServer(fragment, {
      slug,
      endpointUrl: sseMcpServer.endpointUrl,
      auth: { type: "none" },
    });
    const rename = async (name: string) => {
      const renamed = await fragment.callRoute("PUT", "/servers/:slug/configuration", {
        pathParams: { slug },
        body: { name, endpointUrl: sseMcpServer.endpointUrl, auth: { type: "none" } },
      });
      assert(renamed.type === "json");
    };
    await rename("Renamed");
    // Writing the same configuration again changes nothing a reader of readiness shows.
    await rename("Renamed");
    // A token keeps the server ready, but switches it to bearer auth.
    await fragment.callRoute("POST", "/servers/:slug/auth/token", {
      pathParams: { slug },
      body: { token: bearerToken },
    });
    expect(await readinessChanges(fragment)).toEqual([
      { serverId: slug, ready: true },
      { serverId: slug, ready: true },
      { serverId: slug, ready: true },
    ]);
    // Each delivery reads the server, so the last reports where it ended up.
    expect(onServerReadinessChanged.mock.calls.at(-1)?.[0].server).toEqual({
      name: "Renamed",
      authMode: "bearer",
    });
  });

  test("clearing bearer auth keeps the mode and reports missing credentials", async () => {
    const slug = "cleared-bearer";
    await createServer(fragment, {
      slug,
      endpointUrl: sseMcpServer.endpointUrl,
      auth: { type: "bearer", token: bearerToken },
    });

    const cleared = await fragment.callRoute("DELETE", "/servers/:slug/auth", {
      pathParams: { slug },
    });
    assert(cleared.type === "json");
    expect(cleared.data).toEqual({ mode: "bearer", credentials: "missing" });
    const server = await fragment.callRoute("GET", "/servers/:slug", { pathParams: { slug } });
    assert(server.type === "json");
    assert(server.data.authMode === "bearer");
    const denied = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug },
      body: { name: "echo", arguments: { text: "hello" } },
    });
    assert(denied.type === "error");
    assert(denied.error.code === "MCP_ERROR");

    await fragment.callRoute("POST", "/servers/:slug/auth/token", {
      pathParams: { slug },
      body: { token: bearerToken },
    });
    const restored = await fragment.callRoute("GET", "/servers/:slug/auth/status", {
      pathParams: { slug },
    });
    assert(restored.type === "json");
    expect(restored.data).toEqual({ mode: "bearer", credentials: "present" });
    expect(await readinessChanges(fragment)).toEqual([
      { serverId: slug, ready: true },
      { serverId: slug, ready: false },
      { serverId: slug, ready: true },
    ]);
  });

  test("a refresh token the server rejects leaves the server not ready", async () => {
    const slug = "revoked-refresh";
    await createServer(fragment, {
      slug,
      endpointUrl: staticOAuthMcpServer.endpointUrl,
      auth: {
        type: "oauth",
        clientId: "static-client",
        clientSecret: "static-secret",
        scopes: ["tools"],
      },
    });
    const started = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
      pathParams: { slug },
      query: { redirectUri: oauthRedirectUri },
      body: { discardTokens: false },
    });
    assert(started.type === "json");
    const authorize = await fetch(started.data.authorizationUrl, { redirect: "manual" });
    const location = authorize.headers.get("location");
    assert(location);
    await fragment.callRoute("GET", "/oauth/callback", {
      query: Object.fromEntries(new URL(location).searchParams),
    });

    const authSecret = await readAuthSecret(setup.fragments.mcp, slug);
    assert(authSecret);
    const payload = parseSecretPayload<{
      tokens: { access_token: string; refresh_token: string };
    }>(authSecret.payload);
    payload.tokens.access_token = "revoked-access-token";
    payload.tokens.refresh_token = "revoked-refresh-token";
    const revoke = setup.fragments.mcp.db.createUnitOfWork("revoke").forSchema(mcpSchema);
    revoke.update("secret", authSecret.id, (b) =>
      b.set({ payload: stringifySecretPayload(payload), expiresAt: new Date(Date.now() - 1_000) }),
    );
    await revoke.executeMutations();

    const called = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug },
      body: { name: "echo", arguments: { text: "after revocation" } },
    });
    assert(called.type === "error");
    const status = await fragment.callRoute("GET", "/servers/:slug/auth/status", {
      pathParams: { slug },
    });
    assert(status.type === "json");
    expect(status.data).toEqual({ mode: "oauth", state: "consent-required" });
    expect(await readinessChanges(fragment)).toEqual([
      { serverId: slug, ready: false },
      { serverId: slug, ready: true },
      { serverId: slug, ready: false },
    ]);
  });

  test("a registered client the server forgets is replaced on the next consent", async () => {
    const oauthServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "registered-client-access-token",
    });
    const slug = "forgotten-client";
    const consent = async () => {
      const started = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
        pathParams: { slug },
        query: { redirectUri: oauthRedirectUri },
        body: { discardTokens: false },
      });
      assert(started.type === "json");
      const authorize = await fetch(started.data.authorizationUrl, { redirect: "manual" });
      const location = authorize.headers.get("location");
      assert(location, `authorization failed with ${authorize.status}`);
      await fragment.callRoute("GET", "/oauth/callback", {
        query: Object.fromEntries(new URL(location).searchParams),
      });
    };
    try {
      await createServer(fragment, {
        slug,
        endpointUrl: oauthServer.endpointUrl,
        auth: { type: "oauth" },
      });
      await consent();

      // A stale access token makes the next operation refresh with the forgotten client.
      oauthServer.forgetRegisteredClients();
      await expireAccessToken(setup.fragments.mcp, slug);
      const rejected = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
        pathParams: { slug },
        body: { name: "echo", arguments: { text: "with a forgotten client" } },
      });
      assert(rejected.type === "error");

      await consent();
      const status = await fragment.callRoute("GET", "/servers/:slug/auth/status", {
        pathParams: { slug },
      });
      assert(status.type === "json");
      expect(status.data).toEqual({ mode: "oauth", state: "authorized" });
      const called = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
        pathParams: { slug },
        body: { name: "echo", arguments: { text: "with a new client" } },
      });
      assert(called.type === "json");
      expect(called.data).toMatchObject({ structuredContent: { echoed: "with a new client" } });
    } finally {
      await oauthServer.close();
    }
  });

  test("a server that stops registering clients accepts the metadata document URL on the next consent", async () => {
    const oauthServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "documented-client-access-token",
    });
    const slug = "documented-client";
    try {
      await createServer(fragment, {
        slug,
        endpointUrl: oauthServer.endpointUrl,
        auth: { type: "oauth" },
      });
      const registered = await startConsent(fragment, slug);
      assert(clientIdOf(registered) === "test-client-1");
      await finishConsent(fragment, registered);

      oauthServer.identifyClients({
        registration: false,
        metadataDocuments: serveMetadataDocument,
      });
      const documented = await startConsent(fragment, slug);
      expect(clientIdOf(documented)).toBe(oauthClientMetadataUrl);
      await finishConsent(fragment, documented);

      // A stale access token makes the next operation refresh, presenting the document URL too.
      await expireAccessToken(setup.fragments.mcp, slug);
      const tokenRequests = oauthServer.getTokenRequestCount();
      const called = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
        pathParams: { slug },
        body: { name: "echo", arguments: { text: "with a documented client" } },
      });
      assert(called.type === "json");
      expect(called.data).toMatchObject({
        structuredContent: { echoed: "with a documented client" },
      });
      expect(oauthServer.getTokenRequestCount()).toBe(tokenRequests + 1);
    } finally {
      await oauthServer.close();
    }
  });

  test("a pending consent keeps its own client until it completes", async () => {
    const oauthServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "pending-client-access-token",
    });
    const slug = "pending-client";
    const echo = async (text: string) => {
      const called = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
        pathParams: { slug },
        body: { name: "echo", arguments: { text } },
      });
      assert(called.type === "json", JSON.stringify(called));
      expect(called.data).toMatchObject({ structuredContent: { echoed: text } });
    };
    try {
      await createServer(fragment, {
        slug,
        endpointUrl: oauthServer.endpointUrl,
        auth: { type: "oauth" },
      });
      await finishConsent(fragment, await startConsent(fragment, slug));
      const registered = await startConsent(fragment, slug);
      oauthServer.identifyClients({ registration: true, metadataDocuments: serveMetadataDocument });
      const documented = await startConsent(fragment, slug);
      expect([clientIdOf(registered), clientIdOf(documented)]).toEqual([
        "test-client-1",
        oauthClientMetadataUrl,
      ]);

      // The server binds refresh tokens to their client, so this refresh needs the registered one.
      await expireAccessToken(setup.fragments.mcp, slug);
      await echo("while a consent with another client is pending");

      // Each link completes with the client it was made with, whichever started last.
      await finishConsent(fragment, registered);
      await finishConsent(fragment, documented);
      await expireAccessToken(setup.fragments.mcp, slug);
      await echo("with the client of the consent that completed last");
    } finally {
      await oauthServer.close();
    }
  });

  test("a server that stops accepting metadata documents gets a registered client on the next consent", async () => {
    const oauthServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "registered-again-access-token",
    });
    oauthServer.identifyClients({ registration: false, metadataDocuments: serveMetadataDocument });
    const slug = "registered-again";
    try {
      await createServer(fragment, {
        slug,
        endpointUrl: oauthServer.endpointUrl,
        auth: { type: "oauth" },
      });
      const documented = await startConsent(fragment, slug);
      expect(clientIdOf(documented)).toBe(oauthClientMetadataUrl);
      await finishConsent(fragment, documented);

      oauthServer.identifyClients({ registration: true, metadataDocuments: null });
      const registered = await startConsent(fragment, slug);
      assert(clientIdOf(registered) === "test-client-1");
      await finishConsent(fragment, registered);
      const called = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
        pathParams: { slug },
        body: { name: "echo", arguments: { text: "registered again" } },
      });
      assert(called.type === "json");
    } finally {
      await oauthServer.close();
    }
  });

  test("a registered client with a URL client ID is kept across consents", async () => {
    const oauthServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "url-client-access-token",
      registeredClientIdPrefix: "https://clients.example/",
    });
    const slug = "url-client";
    try {
      await createServer(fragment, {
        slug,
        endpointUrl: oauthServer.endpointUrl,
        auth: { type: "oauth" },
      });
      const first = await startConsent(fragment, slug);
      await finishConsent(fragment, first);
      const second = await startConsent(fragment, slug);
      expect([clientIdOf(first), clientIdOf(second)]).toEqual([
        "https://clients.example/1",
        "https://clients.example/1",
      ]);
    } finally {
      await oauthServer.close();
    }
  });

  test("a configured client secret is not offered to a different authorization server", async () => {
    const client = {
      requiredClientId: "configured-client",
      requiredClientSecret: "configured-secret",
    };
    const oauthServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "configured-access-token",
      disableDynamicRegistration: true,
      ...client,
    });
    const otherServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      disableDynamicRegistration: true,
      ...client,
    });
    const slug = "configured-client";
    const auth = {
      type: "oauth" as const,
      clientId: client.requiredClientId,
      clientSecret: client.requiredClientSecret,
    };
    try {
      await createServer(fragment, { slug, endpointUrl: oauthServer.endpointUrl, auth });
      // The first consent stays pending, so the server has no discovery of its own yet.
      await startConsent(fragment, slug);

      const otherOrigin = new URL(otherServer.endpointUrl).origin;
      oauthServer.setAuthorizationServer(otherOrigin);
      const refused = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
        pathParams: { slug },
        query: { redirectUri: oauthRedirectUri },
        body: { discardTokens: false },
      });
      assert(refused.type === "error");
      expect(refused.error).toMatchObject({
        code: "OAUTH_ERROR",
        message: expect.stringContaining("reconfigure the client"),
      });

      // Reconfiguring confirms the client for whichever server the endpoint names now.
      const replaced = await fragment.callRoute("PUT", "/servers/:slug/configuration", {
        pathParams: { slug },
        body: { endpointUrl: oauthServer.endpointUrl, auth },
      });
      assert(replaced.type === "json");
      expect(new URL(await startConsent(fragment, slug)).origin).toBe(otherOrigin);
    } finally {
      await oauthServer.close();
      await otherServer.close();
    }
  });

  test("retains existing OAuth refresh token when the refresh response omits one", async () => {
    const oauthServer = await startStreamableHttpTestMcpServer({
      protocolVersion: "2026-07-28",
      oauth: true,
      enableJsonResponse: true,
      requiredBearerToken: "refresh-without-new-refresh-token",
      disableDynamicRegistration: true,
      requiredClientId: "no-rotate-client",
      requiredClientSecret: "no-rotate-secret",
      omitRefreshTokenOnRefresh: true,
    });

    try {
      await createServer(fragment, {
        slug: "refresh-token-not-rotated",
        endpointUrl: oauthServer.endpointUrl,
        auth: { type: "oauth" },
      });

      const start = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
        pathParams: { slug: "refresh-token-not-rotated" },
        query: { redirectUri: oauthRedirectUri },
        body: {
          discardTokens: false,
          clientId: "no-rotate-client",
          clientSecret: "no-rotate-secret",
          scope: "tools",
        },
      });
      assert(start.type === "json");

      const authorizeResponse = await fetch(start.data.authorizationUrl, { redirect: "manual" });
      const location = authorizeResponse.headers.get("location");
      assert(location);
      const callbackUrl = new URL(location);

      const callback = await fragment.callRoute("GET", "/oauth/callback", {
        query: Object.fromEntries(callbackUrl.searchParams),
      });
      assert(callback.type === "json");

      await replaceStoredOAuthTokenWithExpiredAccessToken(
        setup.fragments.mcp,
        "refresh-token-not-rotated",
      );

      const result = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
        pathParams: { slug: "refresh-token-not-rotated" },
        body: { name: "echo", arguments: { text: "from-refreshed-oauth" } },
      });
      assert(result.type === "json");

      const authSecret = await readAuthSecret(setup.fragments.mcp, "refresh-token-not-rotated");
      assert(authSecret);
      expect(
        parseSecretPayload<{ tokens: { access_token?: string; refresh_token?: string } }>(
          authSecret.payload,
        ),
      ).toEqual(
        expect.objectContaining({
          tokens: expect.objectContaining({
            access_token: "refresh-without-new-refresh-token",
            refresh_token: "oauth-refresh-token",
          }),
        }),
      );
    } finally {
      await oauthServer.close();
    }
  });

  test("persists rotated OAuth tokens when the MCP tool operation fails", async () => {
    await createServer(fragment, {
      slug: "rotating-oauth-tools",
      endpointUrl: rotatingOAuthMcpServer.endpointUrl,
      auth: { type: "oauth" },
    });

    const start = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
      pathParams: { slug: "rotating-oauth-tools" },
      query: { redirectUri: oauthRedirectUri },
      body: {
        discardTokens: false,
        clientId: "rotating-client",
        clientSecret: "rotating-secret",
        scope: "tools",
      },
    });
    assert(start.type === "json");

    const authorizeResponse = await fetch(start.data.authorizationUrl, { redirect: "manual" });
    const location = authorizeResponse.headers.get("location");
    assert(location);
    const callbackUrl = new URL(location);

    const callback = await fragment.callRoute("GET", "/oauth/callback", {
      query: Object.fromEntries(callbackUrl.searchParams),
    });
    assert(callback.type === "json");

    await replaceStoredOAuthTokenWithExpiredAccessToken(
      setup.fragments.mcp,
      "rotating-oauth-tools",
    );

    const result = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug: "rotating-oauth-tools" },
      body: { name: "missing-tool", arguments: {} },
    });

    assert(result.type === "json");
    assert(result.data.isError);
    const authSecret = await readAuthSecret(setup.fragments.mcp, "rotating-oauth-tools");
    assert(authSecret);
    expect(parseSecretPayload<{ tokens: { refresh_token?: string } }>(authSecret.payload)).toEqual(
      expect.objectContaining({
        tokens: expect.objectContaining({ refresh_token: "rotated-refresh-token" }),
      }),
    );
  });

  test("persists rotated OAuth tokens when MCP tool listing fails", async () => {
    await createServer(fragment, {
      slug: "rotating-oauth-list-tools",
      endpointUrl: failingRotatingOAuthMcpServer.endpointUrl,
      auth: { type: "oauth" },
    });

    const start = await fragment.callRoute("POST", "/servers/:slug/auth/start", {
      pathParams: { slug: "rotating-oauth-list-tools" },
      query: { redirectUri: oauthRedirectUri },
      body: {
        discardTokens: false,
        clientId: "failing-rotating-client",
        clientSecret: "failing-rotating-secret",
        scope: "tools",
      },
    });
    assert(start.type === "json");

    const authorizeResponse = await fetch(start.data.authorizationUrl, { redirect: "manual" });
    const location = authorizeResponse.headers.get("location");
    assert(location);
    const callbackUrl = new URL(location);

    const callback = await fragment.callRoute("GET", "/oauth/callback", {
      query: Object.fromEntries(callbackUrl.searchParams),
    });
    assert(callback.type === "json");

    await replaceStoredOAuthTokenWithExpiredAccessToken(
      setup.fragments.mcp,
      "rotating-oauth-list-tools",
    );

    const result = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "rotating-oauth-list-tools" },
    });

    assert(result.type === "json");
    expect(result.data).toMatchObject({ ok: false, error: { code: "MCP_ERROR" }, tools: [] });
    const authSecret = await readAuthSecret(setup.fragments.mcp, "rotating-oauth-list-tools");
    assert(authSecret);
    expect(parseSecretPayload<{ tokens: { refresh_token?: string } }>(authSecret.payload)).toEqual(
      expect.objectContaining({
        tokens: expect.objectContaining({ refresh_token: "failing-rotated-refresh-token" }),
      }),
    );
  });

  test("persists client-credentials tokens when the MCP operation fails", async () => {
    await createServer(fragment, {
      slug: "failed-client-credentials-tools",
      endpointUrl: failingClientCredentialsMcpServer.endpointUrl,
      auth: {
        type: "client_credentials",
        clientId: "failing-machine-client",
        clientSecret: "failing-machine-secret",
        scopes: ["tools"],
      },
    });

    const result = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "failed-client-credentials-tools" },
    });

    assert(result.type === "json");
    expect(result.data).toMatchObject({ ok: false, error: { code: "MCP_ERROR" }, tools: [] });
    const authSecret = await readAuthSecret(setup.fragments.mcp, "failed-client-credentials-tools");
    assert(authSecret);
    expect(parseSecretPayload<{ tokens?: { access_token?: string } }>(authSecret.payload)).toEqual(
      expect.objectContaining({
        tokens: expect.objectContaining({
          access_token: "failing-client-credentials-access-token",
        }),
      }),
    );
  });

  test("acquires and reuses client-credentials tokens for MCP tool operations", async () => {
    const tokenRequestsBefore = clientCredentialsMcpServer.getTokenRequestCount();
    await createServer(fragment, {
      slug: "client-credentials-tools",
      endpointUrl: clientCredentialsMcpServer.endpointUrl,
      auth: {
        type: "client_credentials",
        clientId: "machine-client",
        clientSecret: "machine-secret",
        scopes: ["tools"],
      },
    });

    const result = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug: "client-credentials-tools" },
      body: { name: "echo", arguments: { text: "from-client-credentials" } },
    });
    assert(result.type === "json");
    expect(result.data.structuredContent).toEqual({ echoed: "from-client-credentials" });
    expect(clientCredentialsMcpServer.getTokenRequestCount()).toBe(tokenRequestsBefore + 1);

    const tools = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "client-credentials-tools" },
    });
    assert(tools.type === "json");
    expect(tools.data.tools).toEqual([expect.objectContaining({ name: "echo" })]);
    expect(clientCredentialsMcpServer.getTokenRequestCount()).toBe(tokenRequestsBefore + 1);
  });

  test("surfaces upstream authorization failures as MCP errors", async () => {
    await createServer(fragment, {
      slug: "bad-auth",
      endpointUrl: sseMcpServer.endpointUrl,
      auth: { type: "bearer", token: "wrong" },
    });

    const result = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "bad-auth" },
    });

    assert(result.type === "json");
    expect(result.data).toMatchObject({ ok: false, error: { code: "MCP_ERROR" }, tools: [] });
    expect(result.data.error?.message).toContain("HTTP 401");
  });

  test("returns and caches an empty tool list for MCP servers that do not advertise tools", async () => {
    await createServer(fragment, { slug: "no-tools", endpointUrl: noToolsMcpServer.endpointUrl });

    const result = await fragment.callRoute("POST", "/servers/:slug/refresh", {
      pathParams: { slug: "no-tools" },
    });
    assert(result.type === "json");
    expect(result.data.tools).toEqual([]);

    const cache = await readConnectionCache(setup.fragments.mcp, "no-tools");
    expect(cache).toEqual(
      expect.objectContaining({
        capabilities: expect.not.objectContaining({ tools: expect.anything() }),
        tools: [],
      }),
    );
  });

  test("returns not found errors for unknown servers", async () => {
    const read = await fragment.callRoute("GET", "/servers/:slug", {
      pathParams: { slug: "missing" },
    });
    assert(read.type === "error");
    if (read.type !== "error") {
      return;
    }
    assert(read.status === 404);
    assert(read.error.code === "SERVER_NOT_FOUND");

    const call = await fragment.callRoute("POST", "/servers/:slug/tools/execute", {
      pathParams: { slug: "missing" },
      body: { name: "echo", arguments: { text: "hello" } },
    });
    assert(call.type === "error");
    if (call.type !== "error") {
      return;
    }
    assert(call.status === 404);
    assert(call.error.code === "SERVER_NOT_FOUND");
  });

  test("deletes servers and stored auth data", async () => {
    await createServer(fragment, {
      slug: "delete-me",
      endpointUrl: sseMcpServer.endpointUrl,
      auth: { type: "bearer", token: bearerToken },
    });

    const deleted = await fragment.callRoute("DELETE", "/servers/:slug", {
      pathParams: { slug: "delete-me" },
    });
    assert(deleted.type === "empty");
    if (deleted.type !== "empty") {
      return;
    }
    assert(deleted.status === 204);

    await drainDurableHooks(fragment);

    expect(onServerConfigurationDeleted).toHaveBeenCalledTimes(1);
    expect(onServerConfigurationDeleted).toHaveBeenCalledWith(
      { serverId: "delete-me" },
      expect.objectContaining({ idempotencyKey: expect.any(String), hookId: expect.any(Object) }),
    );

    const read = await fragment.callRoute("GET", "/servers/:slug", {
      pathParams: { slug: "delete-me" },
    });
    assert(read.type === "error");
    if (read.type !== "error") {
      return;
    }
    assert(read.status === 404);
  });

  test("honors endpoint allow-list configuration", async () => {
    const restricted = await buildDatabaseFragmentsTest()
      .withTestAdapter({ type: "in-memory" })
      .withFragment(
        "mcp",
        instantiate(mcpFragmentDefinition)
          .withConfig({
            allowedEndpointUrls: () => false,
            oauthClientMetadataUrl: () => null,
          })
          .withRoutes([mcpRoutesFactory]),
      )
      .build();

    try {
      const result = await restricted.fragments.mcp.fragment.callRoute("POST", "/servers", {
        body: {
          slug: "blocked",
          endpointUrl: jsonMcpServer.endpointUrl,
          auth: { type: "none" },
        },
      });

      assert(result.type === "error");
      if (result.type !== "error") {
        return;
      }
      assert(result.status === 400);
      assert(result.error.code === "ENDPOINT_NOT_ALLOWED");
    } finally {
      await restricted.test.cleanup();
    }
  });
});
