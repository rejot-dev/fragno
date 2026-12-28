import { assert, beforeEach, describe, expect, test, vi } from "vitest";

import { instantiate } from "@fragno-dev/core";
import { buildDatabaseFragmentsTest, drainDurableHooks } from "@fragno-dev/test";

import { createApiFragmentClients } from "./client/client";
import { apiFragmentDefinition } from "./definition";
import { apiRoutesFactory } from "./routes";
import { apiSchema } from "./schema";

const oauthRedirectUri = "https://app.test/oauth/callback";
const onConnectionChanged = vi.fn();
const onConnectionDeleted = vi.fn();
const onConnectionReadinessChanged = vi.fn();

type FetchCall = {
  url: string;
  init?: RequestInit;
};

function jsonResponse(body: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      "content-type": "application/json",
      ...Object.fromEntries(new Headers(init?.headers)),
    },
  });
}

function buildFetchRecorder() {
  const calls: FetchCall[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push({ url, init });

    if (url === "https://auth.test/token") {
      const body = new URLSearchParams(init?.body?.toString());
      if (body.get("grant_type") === "client_credentials") {
        return jsonResponse({
          access_token: "client-token",
          token_type: "Bearer",
          expires_in: 3600,
        });
      }
      if (body.get("grant_type") === "authorization_code") {
        return jsonResponse({
          access_token: "oauth-token",
          refresh_token: "oauth-refresh",
          token_type: "Bearer",
          expires_in: 3600,
        });
      }
      if (body.get("grant_type") === "refresh_token") {
        return jsonResponse({
          access_token: "refreshed-oauth-token",
          token_type: "Bearer",
          expires_in: 3600,
        });
      }
    }

    // Like a validation error that quotes the request it rejected.
    if (url.startsWith("https://api.test/echo")) {
      return new Response(
        JSON.stringify({ message: `Invalid request: ${init?.body?.toString()}`, url }),
        {
          status: 422,
          headers: {
            "content-type": "application/json",
            "x-received-key": new Headers(init?.headers).get("x-api-key") ?? "",
          },
        },
      );
    }

    // Like presigned storage URLs: one that is valid, and one that has expired.
    if (url === "https://files.test/invoice.pdf?signature=abc") {
      return new Response("%PDF-1.7 the invoice %%EOF", {
        headers: { "content-type": "application/pdf", "content-length": "26" },
      });
    }
    if (url === "https://files.test/moved.pdf") {
      return new Response(null, {
        status: 302,
        headers: { location: "https://elsewhere.test/invoice.pdf" },
      });
    }
    if (url === "https://files.test/expired.pdf") {
      return new Response("Request has expired", { status: 403 });
    }

    // Like an upload endpoint, it reads the bytes it receives and reports what arrived.
    if (url.startsWith("https://api.test/upload")) {
      const headers = new Headers(init?.headers);
      return jsonResponse({
        received: await new Response(init?.body).text(),
        contentType: headers.get("content-type"),
        contentLength: headers.get("content-length"),
      });
    }

    if (url === "https://api.test/invalid-json") {
      return new Response("{not valid json", { headers: { "content-type": "application/json" } });
    }

    if (url === "https://api.test/large-error") {
      return new Response("x".repeat(2_000), {
        status: 500,
        statusText: "Internal Server Error",
        headers: { "content-type": "text/plain" },
      });
    }

    if (url.startsWith("https://api.test/")) {
      return jsonResponse({
        ok: true,
        authorization: new Headers(init?.headers).get("authorization"),
        url,
      });
    }

    return jsonResponse({ error: "not found" }, { status: 404 });
  };
  return { calls, fetcher };
}

const buildApiTest = async (
  options: {
    allowedBaseUrls?: (url: URL) => boolean;
    allowedOAuthRedirectUris?: (url: URL) => boolean;
  } = {},
) => {
  const fetchRecorder = buildFetchRecorder();
  const allowedOAuthRedirectUris =
    "allowedOAuthRedirectUris" in options
      ? options.allowedOAuthRedirectUris
      : (url: URL) => url.toString() === oauthRedirectUri;
  const setup = await buildDatabaseFragmentsTest()
    .withTestAdapter({ type: "kysely-sqlite" })
    .withDbRoundtripGuard({ maxRoundtrips: 1 })
    .withFragment(
      "api",
      instantiate(apiFragmentDefinition)
        .withConfig({
          webhookDeliveryRetentionMs: 60_000,
          allowedBaseUrls: options.allowedBaseUrls,
          ...(allowedOAuthRedirectUris ? { allowedOAuthRedirectUris } : {}),
          fetch: fetchRecorder.fetcher,
          onConnectionChanged,
          onConnectionDeleted,
          onConnectionReadinessChanged,
        })
        .withRoutes([apiRoutesFactory]),
    )
    .build();
  return { ...setup, fetchRecorder };
};

type ApiTest = Awaited<ReturnType<typeof buildApiTest>>;

async function readAuthSecrets(test: ApiTest, connectionId: string) {
  return await test.fragments.api.db
    .createUnitOfWork("read-auth-secrets")
    .forSchema(apiSchema)
    .find("secret", (b) =>
      b.whereIndex("idx_secret_connection_kind", (eb) =>
        eb.and(eb("connectionId", "=", connectionId), eb("kind", "=", "auth")),
      ),
    )
    .executeRetrieve();
}

describe("api-fragment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("exports fragment client builders", () => {
    expect(createApiFragmentClients).toBeTypeOf("function");

    const clients = createApiFragmentClients();
    expect(clients.useConnections).toBeDefined();
    expect(clients.useConnection).toBeDefined();
    expect(clients.useAuthStatus).toBeDefined();
    expect(clients.usePendingOAuth).toBeDefined();
    expect(clients.createConnection).toBeDefined();
    expect(clients.deleteConnection).toBeDefined();
    expect(clients.setBearerToken).toBeDefined();
    expect(clients.startOAuth).toBeDefined();
    expect(clients.deleteAuth).toBeDefined();
    expect(clients.request).toBeDefined();
  });

  test("creates, lists, reads, and deletes connections", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    const created = await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "example" },
      body: { name: "Example", baseUrl: "https://api.test", auth: { type: "none" } },
    });
    assert(created.type === "json");
    assert(created.status === 201);
    expect(created.data).toMatchObject({ slug: "example", name: "Example", authMode: "none" });

    const list = await fragment.callRoute("GET", "/connections");
    assert(list.type === "json");
    expect(list.data).toEqual({
      connections: [expect.objectContaining({ slug: "example" })],
      cursor: null,
    });

    const read = await fragment.callRoute("GET", "/connections/:slug", {
      pathParams: { slug: "example" },
    });
    assert(read.type === "json");
    expect(read.data).toMatchObject({ slug: "example", baseUrl: "https://api.test" });

    const deleted = await fragment.callRoute("DELETE", "/connections/:slug", {
      pathParams: { slug: "example" },
    });
    assert(deleted.type === "empty");

    await drainDurableHooks(fragment);
    expect(onConnectionChanged).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionId: "example",
        connection: expect.objectContaining({ slug: "example" }),
      }),
      expect.objectContaining({ idempotencyKey: expect.any(String), hookId: expect.any(Object) }),
    );
    expect(onConnectionDeleted).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionId: "example",
        previous: expect.objectContaining({ slug: "example" }),
      }),
      expect.objectContaining({ idempotencyKey: expect.any(String), hookId: expect.any(Object) }),
    );

    await setup.test.cleanup();
  });

  test("rejects duplicate and disallowed connections", async () => {
    const setup = await buildApiTest({ allowedBaseUrls: (url) => url.hostname === "api.test" });
    const fragment = setup.fragments.api.fragment;

    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "duplicate" },
      body: { baseUrl: "https://api.test", auth: { type: "none" } },
    });

    const duplicate = await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "duplicate" },
      body: { baseUrl: "https://api.test", auth: { type: "none" } },
    });
    assert(duplicate.type === "error");
    assert(duplicate.error.code === "CONNECTION_EXISTS");

    const disallowed = await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "blocked" },
      body: { baseUrl: "https://evil.test", auth: { type: "none" } },
    });
    assert(disallowed.type === "error");
    assert(disallowed.error.code === "BASE_URL_NOT_ALLOWED");

    for (const slug of [" padded", "-leading", "has:colon", "has space"]) {
      const invalid = await fragment.callRoute("PUT", "/connections/:slug", {
        pathParams: { slug },
        body: { baseUrl: "https://api.test", auth: { type: "none" } },
      });
      assert(invalid.type === "error");
      assert(invalid.error.code === "INVALID_SLUG");
    }

    await setup.test.cleanup();
  });

  test("lists connections in bounded cursor pages", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;
    const slugs = Array.from(
      { length: 51 },
      (_, index) => `conn-${String(index).padStart(2, "0")}`,
    );
    for (const slug of slugs) {
      await fragment.callRoute("PUT", "/connections/:slug", {
        pathParams: { slug },
        body: { baseUrl: "https://api.test", auth: { type: "none" } },
      });
    }

    const first = await fragment.callRoute("GET", "/connections");
    assert(first.type === "json");
    assert(first.data.cursor !== null);
    const second = await fragment.callRoute("GET", "/connections", {
      query: { cursor: first.data.cursor },
    });
    assert(second.type === "json");
    expect(second.data.cursor).toBeNull();
    expect([...first.data.connections, ...second.data.connections].map(({ slug }) => slug)).toEqual(
      slugs,
    );
    expect(first.data.connections).toHaveLength(50);

    const invalid = await fragment.callRoute("GET", "/connections", {
      query: { cursor: "not-a-cursor" },
    });
    assert(invalid.type === "error");
    assert(invalid.error.code === "INVALID_CURSOR");

    await setup.test.cleanup();
  });

  test("uploads a body read from a URL, with its length, without sending the credentials there", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;
    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "files" },
      body: { baseUrl: "https://api.test", auth: { type: "bearer", token: "secret-token" } },
    });
    const upload = (method: "PUT" | "GET", url: string) =>
      fragment.callRoute("POST", "/connections/:slug/request", {
        pathParams: { slug: "files" },
        body: {
          method,
          path: "/upload/invoice.pdf",
          query: { conflict: "fail" },
          body: { type: "url", url, contentType: "application/pdf" },
        },
      });

    const sent = await upload("PUT", "https://files.test/invoice.pdf?signature=abc");
    assert(sent.type === "json");
    expect(sent.data).toMatchObject({
      ok: true,
      response: {
        body: {
          type: "json",
          value: {
            received: "%PDF-1.7 the invoice %%EOF",
            contentType: "application/pdf",
            contentLength: "26",
          },
        },
      },
    });
    const [read, sentOn] = setup.fetchRecorder.calls.slice(-2);
    // The URL authorizes its own read: the connection's token goes only to the provider.
    assert(read?.url === "https://files.test/invoice.pdf?signature=abc");
    expect(new Headers(read?.init?.headers).get("authorization")).toBeNull();
    assert(sentOn?.url === "https://api.test/upload/invoice.pdf?conflict=fail");
    assert(new Headers(sentOn?.init?.headers).get("authorization") === "Bearer secret-token");

    // An unreadable or redirecting URL, or a method without a body, sends nothing to the provider.
    for (const [method, url, message] of [
      ["PUT", "https://files.test/expired.pdf", "The body's URL could not be read (HTTP 403)"],
      ["PUT", "https://files.test/moved.pdf", "The body's URL could not be read (HTTP 302)"],
      [
        "GET",
        "https://files.test/invoice.pdf",
        "A body read from a URL goes in a POST, PUT, or PATCH request",
      ],
    ] as const) {
      const calls = setup.fetchRecorder.calls.length;
      const refused = await upload(method, url);
      assert(refused.type === "json");
      expect(refused.data).toEqual({
        ok: false,
        response: null,
        error: { code: "REQUEST_ERROR", message },
      });
      assert(
        !setup.fetchRecorder.calls
          .slice(calls)
          .some((call) => call.url.startsWith("https://api.test")),
      );
    }

    await setup.test.cleanup();
  });

  test("sets bearer auth and executes requests with stored authorization", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "bearer" },
      body: { baseUrl: "https://api.test", auth: { type: "none" } },
    });

    const token = await fragment.callRoute("POST", "/connections/:slug/auth/token", {
      pathParams: { slug: "bearer" },
      body: { token: "secret-token" },
    });
    assert(token.type === "json");
    expect(token.data).toEqual({ mode: "bearer", credentials: "present" });

    const secrets = await readAuthSecrets(setup, "bearer");
    expect(secrets).toHaveLength(1);

    const result = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "bearer" },
      body: {
        method: "GET",
        path: "/resource",
        headers: { authorization: "Bearer caller" },
        body: { type: "empty" },
      },
    });
    assert(result.type === "json");
    assert(result.data.ok);
    // The provider's echo hides the credential, so what was sent is read from the request.
    assert(
      new Headers(setup.fetchRecorder.calls.at(-1)?.init?.headers).get("authorization") ===
        "Bearer secret-token",
    );

    await drainDurableHooks(fragment);
    // A connection without auth is ready from creation, and a token keeps it ready, but switches it
    // to bearer auth, which readers of its readiness show.
    expect(onConnectionReadinessChanged.mock.calls.map(([payload]) => payload)).toEqual([
      {
        connectionId: "bearer",
        ready: true,
        // Read when the hook is delivered, so it reports the token added after creation's change.
        connection: expect.objectContaining({ slug: "bearer", authMode: "bearer" }),
      },
      {
        connectionId: "bearer",
        ready: true,
        connection: expect.objectContaining({ slug: "bearer", authMode: "bearer" }),
      },
    ]);

    await setup.test.cleanup();
  });

  test("clearing auth keeps the mode, reports missing credentials, and accepts a new token", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;
    const slug = "cleared";

    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug },
      body: { baseUrl: "https://api.test", auth: { type: "bearer", token: "first-token" } },
    });
    const cleared = await fragment.callRoute("DELETE", "/connections/:slug/auth", {
      pathParams: { slug },
    });
    assert(cleared.type === "json");
    expect(cleared.data).toEqual({ mode: "bearer", credentials: "missing" });

    const connection = await fragment.callRoute("GET", "/connections/:slug", {
      pathParams: { slug },
    });
    assert(connection.type === "json");
    assert(connection.data.authMode === "bearer");
    const status = await fragment.callRoute("GET", "/connections/:slug/auth/status", {
      pathParams: { slug },
    });
    assert(status.type === "json");
    expect(status.data).toEqual({ mode: "bearer", credentials: "missing" });

    await fragment.callRoute("POST", "/connections/:slug/auth/token", {
      pathParams: { slug },
      body: { token: "second-token" },
    });
    const restored = await fragment.callRoute("GET", "/connections/:slug/auth/status", {
      pathParams: { slug },
    });
    assert(restored.type === "json");
    expect(restored.data).toEqual({ mode: "bearer", credentials: "present" });

    await drainDurableHooks(fragment);
    expect(
      onConnectionReadinessChanged.mock.calls.map(([{ connectionId, ready }]) => ({
        connectionId,
        ready,
      })),
    ).toEqual([
      { connectionId: slug, ready: true },
      { connectionId: slug, ready: false },
      { connectionId: slug, ready: true },
    ]);

    await setup.test.cleanup();
  });

  test("replacing configuration swaps credentials and discards OAuth state", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;
    const slug = "replaced";

    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug },
      body: {
        baseUrl: "https://api.test/v1",
        auth: {
          type: "oauth",
          authorizationEndpoint: "https://auth.test/authorize",
          tokenEndpoint: "https://auth.test/token",
          clientId: "client",
          tokenEndpointAuthMethod: "none",
        },
      },
    });
    const start = await fragment.callRoute("POST", "/connections/:slug/auth/oauth/start", {
      pathParams: { slug },
      query: { redirectUri: oauthRedirectUri },
      body: { discardTokens: false },
    });
    assert(start.type === "json");

    const replaced = await fragment.callRoute("PUT", "/connections/:slug/configuration", {
      pathParams: { slug },
      body: {
        name: "Replaced",
        baseUrl: "https://api.test/v2",
        auth: { type: "bearer", token: "replacement-token" },
      },
    });
    assert(replaced.type === "json");
    expect(replaced.data).toMatchObject({
      slug,
      name: "Replaced",
      baseUrl: "https://api.test/v2",
      authMode: "bearer",
    });
    const status = await fragment.callRoute("GET", "/connections/:slug/auth/status", {
      pathParams: { slug },
    });
    assert(status.type === "json");
    expect(status.data).toEqual({ mode: "bearer", credentials: "present" });
    const pending = await fragment.callRoute("GET", "/connections/:slug/auth/oauth/pending", {
      pathParams: { slug },
    });
    assert(pending.type === "json");
    expect(pending.data.pending).toBeNull();
    // The old client's link can no longer complete consent for the replaced configuration.
    const callback = await fragment.callRoute("GET", "/oauth/callback", {
      query: { code: "auth-code", state: start.data.state },
    });
    assert(callback.type === "error");
    assert(callback.error.code === "INVALID_OAUTH_STATE");

    const result = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug },
      body: { method: "GET", path: "/resource", body: { type: "empty" } },
    });
    assert(result.type === "json");
    assert(result.data.ok);
    // The provider's echo hides the credential, so what was sent is read from the request.
    assert(
      new Headers(setup.fetchRecorder.calls.at(-1)?.init?.headers).get("authorization") ===
        "Bearer replacement-token",
    );
    assert(setup.fetchRecorder.calls.at(-1)?.url === "https://api.test/v2/resource");

    const unauthenticated = await fragment.callRoute("PUT", "/connections/:slug/configuration", {
      pathParams: { slug },
      body: { baseUrl: "https://api.test/v2", auth: { type: "none" } },
    });
    assert(unauthenticated.type === "json");
    expect(await readAuthSecrets(setup, slug)).toEqual([[]]);
    const rename = async () => {
      const renamed = await fragment.callRoute("PUT", "/connections/:slug/configuration", {
        pathParams: { slug },
        body: { name: "Renamed", baseUrl: "https://api.test/v2", auth: { type: "none" } },
      });
      assert(renamed.type === "json");
    };
    await rename();
    // Writing the same configuration again changes nothing a reader of readiness shows.
    await rename();
    await drainDurableHooks(fragment);
    // Each write that changes readiness, the name, or the auth mode reports, though the last two
    // leave the connection ready.
    expect(
      onConnectionReadinessChanged.mock.calls.map(([{ connectionId, ready }]) => ({
        connectionId,
        ready,
      })),
    ).toEqual([
      { connectionId: slug, ready: false },
      { connectionId: slug, ready: true },
      { connectionId: slug, ready: true },
      { connectionId: slug, ready: true },
    ]);
    expect(onConnectionReadinessChanged.mock.calls.at(-1)?.[0].connection).toMatchObject({
      name: "Renamed",
      authMode: "none",
    });

    const missing = await fragment.callRoute("PUT", "/connections/:slug/configuration", {
      pathParams: { slug: "missing" },
      body: { baseUrl: "https://api.test", auth: { type: "none" } },
    });
    assert(missing.type === "error");
    assert(missing.error.code === "CONNECTION_NOT_FOUND");

    await setup.test.cleanup();
  });

  test("stores and applies basic authentication", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    const created = await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "jira" },
      body: {
        baseUrl: "https://api.test",
        auth: {
          type: "basic",
          username: "user@example.com",
          password: "api-token",
        },
      },
    });
    assert(created.type === "json");
    expect(created.data).toMatchObject({ authMode: "basic" });

    const status = await fragment.callRoute("GET", "/connections/:slug/auth/status", {
      pathParams: { slug: "jira" },
    });
    assert(status.type === "json");
    expect(status.data).toEqual({ mode: "basic", credentials: "present" });

    const result = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "jira" },
      body: {
        method: "GET",
        path: "/myself",
        headers: { authorization: "Bearer caller-token" },
        body: { type: "empty" },
      },
    });
    assert(result.type === "json");
    assert(result.data.ok);
    // The provider's echo hides the credential, so what was sent is read from the request.
    assert(
      new Headers(setup.fetchRecorder.calls.at(-1)?.init?.headers).get("authorization") ===
        `Basic ${btoa("user@example.com:api-token")}`,
    );

    const [secrets] = await readAuthSecrets(setup, "jira");
    expect(secrets[0]?.payload).toContain('"type":"basic"');
    expect(created.data).not.toHaveProperty("password");

    await setup.test.cleanup();
  });

  test("sends an API key in the header, query parameter, or JSON body field the connection names", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    for (const [slug, location, parameter] of [
      ["anthropic", "header", "x-api-key"],
      ["maps", "query", "key"],
      ["mandrill", "body", "key"],
    ] as const) {
      const created = await fragment.callRoute("PUT", "/connections/:slug", {
        pathParams: { slug },
        body: {
          baseUrl: "https://api.test",
          auth: { type: "apiKey", location, parameter, key: `${slug}-key` },
        },
      });
      assert(created.type === "json");
      expect(created.data).toMatchObject({ authMode: "apiKey" });
      expect(created.data).not.toHaveProperty("key");
    }

    const status = await fragment.callRoute("GET", "/connections/:slug/auth/status", {
      pathParams: { slug: "anthropic" },
    });
    assert(status.type === "json");
    expect(status.data).toEqual({
      mode: "apiKey",
      credentials: "present",
      location: "header",
      parameter: "x-api-key",
    });

    // A caller's own value under the key's name never reaches the provider.
    for (const slug of ["anthropic", "maps"]) {
      const result = await fragment.callRoute("POST", "/connections/:slug/request", {
        pathParams: { slug },
        body: {
          method: "GET",
          path: "/v1/models",
          query: { key: "caller-key", page: "2" },
          headers: { "x-api-key": "caller-key" },
          body: { type: "empty" },
        },
      });
      assert(result.type === "json");
      assert(result.data.ok);
    }
    const [headerCall, queryCall] = setup.fetchRecorder.calls;
    assert(headerCall && queryCall);
    assert(new Headers(headerCall.init?.headers).get("x-api-key") === "anthropic-key");
    assert(new URL(queryCall.url).searchParams.get("key") === "maps-key");
    assert(new URL(queryCall.url).searchParams.get("page") === "2");

    const sent = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "mandrill" },
      body: {
        method: "POST",
        path: "/messages/send",
        body: { type: "json", value: { key: "caller-key", message: { text: "Hi" } } },
      },
    });
    assert(sent.type === "json");
    assert(sent.data.ok);
    const bodyCall = setup.fetchRecorder.calls.at(-1);
    expect(JSON.parse(String(bodyCall?.init?.body))).toEqual({
      key: "mandrill-key",
      message: { text: "Hi" },
    });
    assert(new Headers(bodyCall?.init?.headers).get("content-type") === "application/json");

    // Without a JSON object body the key has nowhere to go, so the provider is never called.
    for (const request of [
      { method: "GET", path: "/users/info", body: { type: "empty" } },
      { method: "POST", path: "/messages/send", body: { type: "text", value: "Hi" } },
      { method: "POST", path: "/messages/send", body: { type: "json", value: ["Hi"] } },
    ] as const) {
      const refused = await fragment.callRoute("POST", "/connections/:slug/request", {
        pathParams: { slug: "mandrill" },
        body: request,
      });
      assert(refused.type === "json");
      expect(refused.data).toMatchObject({ ok: false, error: { code: "REQUEST_ERROR" } });
    }
    expect(setup.fetchRecorder.calls).toHaveLength(3);

    // An upstream echo of the request returns the stored key hidden, wherever it appears.
    for (const slug of ["anthropic", "maps", "mandrill"]) {
      const echoed = await fragment.callRoute("POST", "/connections/:slug/request", {
        pathParams: { slug },
        body: { method: "POST", path: "/echo", body: { type: "json", value: { text: "Hi" } } },
      });
      assert(echoed.type === "json");
      expect(JSON.stringify(echoed.data)).not.toContain(`${slug}-key`);
      expect(echoed.data).toMatchObject({ ok: false, error: { code: "HTTP_ERROR" } });
    }
    // Redirects could replay the key at another origin, so requests carrying it never follow them.
    assert(setup.fetchRecorder.calls.at(-1)?.init?.redirect === "manual");

    await setup.test.cleanup();
  });

  test("basic auth takes the key as username with an empty password, but not two empty values", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    const created = await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "close" },
      body: {
        baseUrl: "https://api.test",
        auth: { type: "basic", username: "close-key", password: "" },
      },
    });
    assert(created.type === "json");
    const result = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "close" },
      body: { method: "GET", path: "/me", body: { type: "empty" } },
    });
    assert(result.type === "json");
    assert(result.data.ok);
    assert(
      new Headers(setup.fetchRecorder.calls.at(-1)?.init?.headers).get("authorization") ===
        `Basic ${btoa("close-key:")}`,
    );

    const empty = await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "nobody" },
      body: { baseUrl: "https://api.test", auth: { type: "basic", username: "", password: "" } },
    });
    assert(empty.type === "error");

    await setup.test.cleanup();
  });

  test("sends every key of a connection that needs several, each where the provider expects it", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    const created = await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "demio" },
      body: {
        baseUrl: "https://api.test",
        auth: {
          type: "apiKeys",
          keys: [
            { location: "header", parameter: "Api-Key", key: "demio-key" },
            { location: "query", parameter: "api_secret", key: "demio-secret" },
          ],
        },
      },
    });
    assert(created.type === "json");
    expect(created.data).toMatchObject({ authMode: "apiKeys" });

    const status = await fragment.callRoute("GET", "/connections/:slug/auth/status", {
      pathParams: { slug: "demio" },
    });
    assert(status.type === "json");
    // Where the keys go is reported; the keys themselves never are.
    expect(status.data).toEqual({
      mode: "apiKeys",
      credentials: "present",
      keys: [
        { location: "header", parameter: "Api-Key" },
        { location: "query", parameter: "api_secret" },
      ],
    });

    const result = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "demio" },
      body: {
        method: "GET",
        path: "/events",
        query: { api_secret: "caller-secret" },
        headers: { "api-key": "caller-key" },
        body: { type: "empty" },
      },
    });
    assert(result.type === "json");
    assert(result.data.ok);
    const call = setup.fetchRecorder.calls.at(-1);
    assert(new Headers(call?.init?.headers).get("api-key") === "demio-key");
    assert(new URL(String(call?.url)).searchParams.get("api_secret") === "demio-secret");

    const echoed = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "demio" },
      body: { method: "POST", path: "/echo", body: { type: "json", value: { text: "Hi" } } },
    });
    assert(echoed.type === "json");
    expect(JSON.stringify(echoed.data)).not.toContain("demio-key");
    expect(JSON.stringify(echoed.data)).not.toContain("demio-secret");

    // Two keys under one name would overwrite each other, and one key is apiKey's job.
    for (const keys of [
      [
        { location: "header", parameter: "x-key", key: "a" },
        { location: "header", parameter: "x-key", key: "b" },
      ],
      [{ location: "header", parameter: "x-key", key: "a" }],
    ] as const) {
      const refused = await fragment.callRoute("PUT", "/connections/:slug", {
        pathParams: { slug: "refused" },
        body: { baseUrl: "https://api.test", auth: { type: "apiKeys", keys: [...keys] } },
      });
      assert(refused.type === "error");
    }

    await setup.test.cleanup();
  });

  test("sends discriminated JSON and text request bodies", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "request-bodies" },
      body: { baseUrl: "https://api.test", auth: { type: "none" } },
    });

    await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "request-bodies" },
      body: {
        method: "POST",
        path: "/json",
        body: { type: "json", value: { issue: "FRAG-1" } },
      },
    });
    await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "request-bodies" },
      body: {
        method: "POST",
        path: "/xml",
        headers: { "content-type": "application/xml" },
        body: { type: "text", value: "<issue>FRAG-1</issue>" },
      },
    });

    const [jsonCall, textCall] = setup.fetchRecorder.calls;
    assert(new Headers(jsonCall?.init?.headers).get("content-type") === "application/json");
    assert(jsonCall?.init?.body === '{"issue":"FRAG-1"}');
    assert(new Headers(textCall?.init?.headers).get("content-type") === "application/xml");
    assert(textCall?.init?.body === "<issue>FRAG-1</issue>");

    await setup.test.cleanup();
  });

  test("rejects absolute request paths", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "absolute" },
      body: { baseUrl: "https://api.test", auth: { type: "none" } },
    });

    const result = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "absolute" },
      body: {
        method: "GET",
        path: "https://evil.test/steal",
        body: { type: "empty" },
      },
    });
    assert(result.type === "json");
    assert(!result.data.ok);
    expect(result.data).toEqual({
      ok: false,
      response: null,
      error: {
        code: "REQUEST_ERROR",
        message: "API request path must be relative",
      },
    });

    await setup.test.cleanup();
  });

  test("reports invalid upstream JSON as a decoding error", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "invalid-json" },
      body: { baseUrl: "https://api.test", auth: { type: "none" } },
    });

    const result = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "invalid-json" },
      body: { method: "GET", path: "/invalid-json", body: { type: "empty" } },
    });
    assert(result.type === "json");
    assert(!result.data.ok);
    expect(result.data).toMatchObject({
      error: {
        code: "RESPONSE_DECODING_ERROR",
        message: "Upstream response declared JSON but could not be decoded",
      },
      response: { body: { type: "text", value: "{not valid json" } },
    });

    await setup.test.cleanup();
  });

  test("bounds HTTP error messages while preserving the response body", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "large-error" },
      body: { baseUrl: "https://api.test", auth: { type: "none" } },
    });

    const result = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "large-error" },
      body: { method: "GET", path: "/large-error", body: { type: "empty" } },
    });
    assert(result.type === "json");
    assert(!result.data.ok);
    assert(result.data.error.code === "HTTP_ERROR");
    expect(result.data.error.message).toHaveLength(501);
    expect(result.data.response?.body).toEqual({ type: "text", value: "x".repeat(2_000) });

    await setup.test.cleanup();
  });

  test("client credentials tokens are acquired, reused, and refreshed", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "machine" },
      body: {
        baseUrl: "https://api.test",
        auth: {
          type: "client_credentials",
          tokenEndpoint: "https://auth.test/token",
          clientId: "client",
          clientSecret: "secret",
          tokenEndpointAuthMethod: "client_secret_basic",
        },
      },
    });

    // Stored client credentials are usable before the first token is acquired.
    const status = await fragment.callRoute("GET", "/connections/:slug/auth/status", {
      pathParams: { slug: "machine" },
    });
    assert(status.type === "json");
    expect(status.data).toEqual({ mode: "client_credentials", credentials: "present" });

    const first = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "machine" },
      body: { method: "GET", path: "/one", body: { type: "empty" } },
    });
    assert(first.type === "json");
    assert(first.data.ok);
    // The provider's echo hides the credential, so what was sent is read from the request.
    assert(
      new Headers(setup.fetchRecorder.calls.at(-1)?.init?.headers).get("authorization") ===
        "Bearer client-token",
    );

    const second = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "machine" },
      body: { method: "GET", path: "/two", body: { type: "empty" } },
    });
    assert(second.type === "json");

    const tokenRequests = setup.fetchRecorder.calls.filter(
      (call) => call.url === "https://auth.test/token",
    );
    expect(tokenRequests).toHaveLength(1);

    const expireToken = setup.fragments.api.db
      .createUnitOfWork("expire-client-token")
      .forSchema(apiSchema);
    expireToken.update("secret", "machine:auth", (b) =>
      b.set({ expiresAt: new Date(Date.now() - 1000) }),
    );
    await expireToken.executeMutations();

    const third = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug: "machine" },
      body: { method: "GET", path: "/three", body: { type: "empty" } },
    });
    assert(third.type === "json");
    expect(
      setup.fetchRecorder.calls.filter((call) => call.url === "https://auth.test/token"),
    ).toHaveLength(2);

    await setup.test.cleanup();
  });

  test("client credentials refresh returns the public service result", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug: "machine-refresh" },
      body: {
        baseUrl: "https://api.test",
        auth: {
          type: "client_credentials",
          tokenEndpoint: "https://auth.test/token",
          clientId: "client",
          clientSecret: "secret",
          tokenEndpointAuthMethod: "client_secret_basic",
        },
      },
    });

    const result = await fragment.callServices(() =>
      setup.fragments.api.services.refreshClientCredentialsToken({
        connectionId: "machine-refresh",
      }),
    );

    expect(result).toEqual({ found: true, tokenPresent: true });

    await setup.test.cleanup();
  });

  test("OAuth start rejects a non-HTTP redirect URI", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    const start = await fragment.callRoute("POST", "/connections/:slug/auth/oauth/start", {
      pathParams: { slug: "oauth-api" },
      query: { redirectUri: "javascript:alert(1)" },
      body: { discardTokens: false },
    });

    assert(start.type === "error");
    assert.equal(start.status, 400);
    assert.equal(start.error.code, "INVALID_OAUTH_REDIRECT_URI");

    await setup.test.cleanup();
  });

  test("OAuth start rejects a redirect URI outside the configured allow-list", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    const start = await fragment.callRoute("POST", "/connections/:slug/auth/oauth/start", {
      pathParams: { slug: "oauth-api" },
      query: { redirectUri: "https://attacker.example/oauth/callback" },
      body: { discardTokens: false },
    });

    assert(start.type === "error");
    assert.equal(start.status, 400);
    assert.equal(start.error.code, "OAUTH_REDIRECT_URI_NOT_ALLOWED");

    await setup.test.cleanup();
  });

  test("OAuth start is denied when no redirect URI policy is configured", async () => {
    const setup = await buildApiTest({ allowedOAuthRedirectUris: undefined });
    const fragment = setup.fragments.api.fragment;

    const start = await fragment.callRoute("POST", "/connections/:slug/auth/oauth/start", {
      pathParams: { slug: "oauth-api" },
      query: { redirectUri: oauthRedirectUri },
      body: { discardTokens: false },
    });

    assert(start.type === "error");
    assert.equal(start.status, 400);
    assert.equal(start.error.code, "OAUTH_REDIRECT_URI_NOT_ALLOWED");

    await setup.test.cleanup();
  });

  test("OAuth start and callback store tokens and make the connection available", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;
    const slug = "oauth-flow";
    const readStatus = async () => {
      const status = await fragment.callRoute("GET", "/connections/:slug/auth/status", {
        pathParams: { slug },
      });
      assert(status.type === "json");
      return status.data;
    };
    const readPending = async () => {
      const pending = await fragment.callRoute("GET", "/connections/:slug/auth/oauth/pending", {
        pathParams: { slug },
      });
      assert(pending.type === "json");
      return pending.data.pending;
    };

    await fragment.callRoute("PUT", "/connections/:slug", {
      pathParams: { slug },
      body: {
        baseUrl: "https://api.test",
        auth: {
          type: "oauth",
          authorizationEndpoint: "https://auth.test/authorize",
          tokenEndpoint: "https://auth.test/token",
          clientId: "client",
          clientSecret: "secret",
          scopes: ["read"],
          tokenEndpointAuthMethod: "client_secret_basic",
        },
      },
    });

    expect(await readStatus()).toEqual({ mode: "oauth", state: "consent-required" });
    expect(await readPending()).toBeNull();

    const start = await fragment.callRoute("POST", "/connections/:slug/auth/oauth/start", {
      pathParams: { slug },
      query: { redirectUri: oauthRedirectUri },
      body: { discardTokens: false },
    });
    assert(start.type === "json");
    const restart = await fragment.callRoute("POST", "/connections/:slug/auth/oauth/start", {
      pathParams: { slug },
      query: { redirectUri: oauthRedirectUri },
      body: { discardTokens: false },
    });
    assert(restart.type === "json");
    // Repeated starts leave several links pending; each one completes the same connection.
    expect(await readStatus()).toEqual({ mode: "oauth", state: "consent-pending" });
    expect([start.data.authorizationUrl, restart.data.authorizationUrl]).toContain(
      (await readPending())?.authorizationUrl,
    );
    const expireRestart = setup.fragments.api.db
      .createUnitOfWork("expire-oauth-state")
      .forSchema(apiSchema);
    expireRestart.update("oauthState", restart.data.state, (b) =>
      b.set({ expiresAt: new Date(Date.now() - 1000) }),
    );
    await expireRestart.executeMutations();
    expect(await readPending()).toMatchObject({ authorizationUrl: start.data.authorizationUrl });
    const authorizationUrl = new URL(start.data.authorizationUrl);
    assert(authorizationUrl.searchParams.get("code_challenge_method") === "S256");
    assert.equal(authorizationUrl.searchParams.get("redirect_uri"), oauthRedirectUri);
    expect(authorizationUrl.searchParams.get("state")).toBe(start.data.state);

    const callback = await fragment.callRoute("GET", "/oauth/callback", {
      query: { code: "auth-code", state: start.data.state },
    });
    assert(callback.type === "json");
    expect(callback.data).toEqual({ authenticated: true, mode: "oauth" });
    expect(await readStatus()).toEqual({ mode: "oauth", state: "authorized" });

    // Re-consent can discard working tokens, so completion is observable through status.
    const reconsent = await fragment.callRoute("POST", "/connections/:slug/auth/oauth/start", {
      pathParams: { slug },
      query: { redirectUri: oauthRedirectUri },
      body: { discardTokens: true },
    });
    assert(reconsent.type === "json");
    expect(await readStatus()).toEqual({ mode: "oauth", state: "consent-pending" });
    const reconsented = await fragment.callRoute("GET", "/oauth/callback", {
      query: { code: "auth-code", state: reconsent.data.state },
    });
    assert(reconsented.type === "json");
    expect(await readStatus()).toEqual({ mode: "oauth", state: "authorized" });

    const request = await fragment.callRoute("POST", "/connections/:slug/request", {
      pathParams: { slug },
      body: { method: "GET", path: "/profile", body: { type: "empty" } },
    });
    assert(request.type === "json");
    assert(request.data.ok);
    // The provider's echo hides the credential, so what was sent is read from the request.
    assert(
      new Headers(setup.fetchRecorder.calls.at(-1)?.init?.headers).get("authorization") ===
        "Bearer oauth-token",
    );

    await drainDurableHooks(fragment);
    // Starting consent without discarding tokens leaves readiness unchanged.
    expect(
      onConnectionReadinessChanged.mock.calls.map(([{ connectionId, ready }]) => ({
        connectionId,
        ready,
      })),
    ).toEqual([
      { connectionId: slug, ready: false },
      { connectionId: slug, ready: true },
      { connectionId: slug, ready: false },
      { connectionId: slug, ready: true },
    ]);

    // Without a refresh token, an expired access token needs fresh consent.
    const [[secret]] = await readAuthSecrets(setup, slug);
    assert(secret);
    const payload = JSON.parse(secret.payload);
    delete payload.tokens.refreshToken;
    const expire = setup.fragments.api.db.createUnitOfWork("expire-oauth").forSchema(apiSchema);
    expire.update("secret", secret.id, (b) =>
      b.set({ payload: JSON.stringify(payload), expiresAt: new Date(Date.now() - 1000) }),
    );
    await expire.executeMutations();
    expect(await readStatus()).toEqual({ mode: "oauth", state: "expired" });

    // A new link outranks unusable tokens, so the restarted consent can be resumed.
    const renewal = await fragment.callRoute("POST", "/connections/:slug/auth/oauth/start", {
      pathParams: { slug },
      query: { redirectUri: oauthRedirectUri },
      body: { discardTokens: false },
    });
    assert(renewal.type === "json");
    expect(await readStatus()).toEqual({ mode: "oauth", state: "consent-pending" });
    expect(await readPending()).toMatchObject({ authorizationUrl: renewal.data.authorizationUrl });

    await setup.test.cleanup();
  });

  test("invalid OAuth callback state fails", async () => {
    const setup = await buildApiTest();
    const fragment = setup.fragments.api.fragment;

    const callback = await fragment.callRoute("GET", "/oauth/callback", {
      query: { code: "auth-code", state: "missing:state" },
    });
    assert(callback.type === "error");
    assert(callback.error.code === "INVALID_OAUTH_STATE");

    await setup.test.cleanup();
  });
});
