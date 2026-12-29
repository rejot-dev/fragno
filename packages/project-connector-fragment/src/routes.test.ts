import { afterEach, assert, describe, expect, test, vi } from "vitest";

import { Cursor } from "@fragno-dev/db/cursor";

import { instantiate } from "@fragno-dev/core";
import { buildDatabaseFragmentsTest, drainDurableHooks } from "@fragno-dev/test";

import { createProjectConnectorFragmentClient } from "./client/vanilla";
import { projectConnectorFragmentDefinition } from "./definition";
import {
  projectConnectorConnectionSchema,
  projectConnectorNamedRequestSchema,
} from "./project-connector-contracts";
import { projectConnectorRoutes } from "./routes";
import { projectConnectorSchema } from "./schema";
import {
  PROJECT_CONNECTOR_TEST_WEBHOOK_SECRET,
  startProjectConnectorTestGateway,
} from "./testing/project-connector-test-gateway";

const cleanup: (() => Promise<void>)[] = [];
const returnUri = "http://localhost/connected";

async function connectorScenario(
  catalogApiKey: string | null = "test-catalog-key",
  schemaVersion: number = projectConnectorSchema.version,
) {
  const gateway = await startProjectConnectorTestGateway();
  cleanup.push(gateway.close);
  const onConnectionReadinessChanged = vi.fn();
  const onConnectionDeleted = vi.fn();
  const onTriggerEvent = vi.fn();
  const setup = await buildDatabaseFragmentsTest()
    .withTestAdapter({ type: "kysely-sqlite" })
    .withDbRoundtripGuard({ maxRoundtrips: 1 })
    .withFragment(
      "connector",
      instantiate(projectConnectorFragmentDefinition)
        .withConfig({
          baseUrl: gateway.baseUrl,
          apiKey: "test-project-key",
          catalogApiKey,
          getExternalUserId: (headers) => headers.get("x-test-user"),
          allowedReturnUrls: (url) => url.toString() === returnUri,
          webhookSecret: PROJECT_CONNECTOR_TEST_WEBHOOK_SECRET,
          onTriggerEvent,
          onConnectionReadinessChanged,
          onConnectionDeleted,
        })
        .withRoutes([projectConnectorRoutes]),
      { migrateToVersion: schemaVersion },
    )
    .build();
  cleanup.push(() => setup.test.cleanup());
  const { fragment, db } = setup.fragments.connector;
  async function call(
    externalUserId: string | null,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    route: string,
    body: unknown = null,
  ) {
    const headers = new Headers({ "content-type": "application/json" });
    if (externalUserId) {
      headers.set("x-test-user", externalUserId);
    }
    const currentFragment = setup.fragments.connector.fragment;
    const response = await currentFragment.handler(
      new Request(`http://localhost${currentFragment.mountRoute}${route}`, {
        method,
        headers,
        ...(method === "POST" || method === "PATCH" ? { body: JSON.stringify(body) } : {}),
      }),
    );
    assert(response);
    return { status: response.status, data: (await response.json()) as unknown };
  }
  async function connect(externalUserId: string, connectionName = "work") {
    const response = await call(externalUserId, "POST", "/connection-requests", {
      service: "gmail",
      connectionName,
      returnUri,
    });
    assert(response.status === 200);
    return projectConnectorConnectionSchema.parse(response.data);
  }
  async function bind(externalUserId: string, accountId: string, connectionName = "work") {
    const connection = await connect(externalUserId, connectionName);
    gateway.authorize(connection.id, accountId);
    const result = await call(
      externalUserId,
      "POST",
      `/connection-requests/${connection.id}/refresh`,
    );
    assert(result.status === 200);
    return connection;
  }
  async function storedRequest(requestId: string) {
    const [saved] = await db
      .createUnitOfWork("read-saved-request")
      .forSchema(projectConnectorSchema)
      .findFirst("connectionRequest", (b) =>
        b.whereIndex("primary", (eb) => eb("id", "=", requestId)),
      )
      .executeRetrieve();
    assert(saved);
    return saved;
  }
  async function readinessChanges() {
    await drainDurableHooks(setup.fragments.connector.fragment);
    return onConnectionReadinessChanged.mock.calls.map(([payload]) => payload);
  }
  /** Posts a delivery as the gateway would, unauthenticated. */
  async function deliver(delivery: { body: string; headers: Record<string, string> }) {
    const currentFragment = setup.fragments.connector.fragment;
    const response = await currentFragment.handler(
      new Request(`http://localhost${currentFragment.mountRoute}/trigger-events`, {
        method: "POST",
        headers: delivery.headers,
        body: delivery.body,
      }),
    );
    assert(response);
    return { status: response.status, data: (await response.json()) as unknown };
  }
  async function triggerEvents() {
    await drainDurableHooks(setup.fragments.connector.fragment);
    return onTriggerEvent.mock.calls.map(([payload]) => payload);
  }
  async function deletedConnections() {
    await drainDurableHooks(setup.fragments.connector.fragment);
    return onConnectionDeleted.mock.calls.map(([payload]) => payload);
  }
  return {
    gateway,
    setup,
    fragment,
    db,
    call,
    connect,
    bind,
    storedRequest,
    readinessChanges,
    deletedConnections,
    deliver,
    triggerEvents,
    onTriggerEvent,
  };
}

afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) {
    await close();
  }
});

describe("Project Connector connection scenarios", () => {
  test("authenticated discovery updates the client store and selects an exact OAuth configuration", async () => {
    const scenario = await connectorScenario();
    expect(await scenario.call(null, "GET", "/provider-configs")).toMatchObject({
      status: 401,
      data: { code: "UNAUTHENTICATED" },
    });
    assert(scenario.gateway.control.discoveryReads === 0);
    const [workConfig] = scenario.gateway.providerConfigs;
    assert(workConfig);
    const { actionIds, ...workConfigFields } = workConfig;
    const workOverview = {
      ...workConfigFields,
      catalog: {
        displayName: "Gmail",
        description: "Email conversations, labels, drafts, and mailbox management",
        iconUrl: "https://static.example/logo/Gmail.svg",
        categories: [
          { id: "communication", displayName: "Communication" },
          { id: "productivity", displayName: "Productivity" },
        ],
      },
    };
    scenario.gateway.providerConfigs.push({
      ...workConfig,
      id: "gmail-personal",
      displayName: "Personal Gmail",
    });
    const client = createProjectConnectorFragmentClient({
      baseUrl: "http://localhost",
      fetcherConfig: {
        type: "function",
        useOnServer: true,
        fetcher: async (input, init) => {
          const request = new Request(input, init);
          request.headers.set("x-test-user", "alice");
          const response = await scenario.fragment.handler(request);
          assert(response);
          return response;
        },
      },
    });
    const providerStore = client.useProviderConfigs();
    const unsubscribe = providerStore.subscribe(() => undefined);
    try {
      await expect
        .poll(() => providerStore.get().data)
        .toEqual({
          projectId: "project-1",
          providerConfigs: [
            workOverview,
            { ...workOverview, id: "gmail-personal", displayName: "Personal Gmail" },
          ],
        });
      expect(JSON.stringify(providerStore.get().data)).not.toContain("test-project-key");
      expect(JSON.stringify(providerStore.get().data)).not.toContain("test-catalog-key");
      // Configurations of one service share its catalog entry, read once per discovery.
      expect(scenario.gateway.control.providerCatalogReads.at(-1)).toEqual(["gmail"]);
      assert(scenario.gateway.requests.size === 0);
      expect((await scenario.call("alice", "GET", "/accounts")).data).toEqual({
        accounts: [],
        cursor: null,
        hasNextPage: false,
      });
      const selectedConfig = providerStore
        .get()
        .data?.providerConfigs.find((config) => config.id === "gmail-personal");
      assert(selectedConfig);
      expect(
        await scenario.call("alice", "GET", `/provider-configs/${selectedConfig.id}/actions`),
      ).toEqual({
        status: 200,
        data: {
          projectId: "project-1",
          providerConfigId: selectedConfig.id,
          proxyAvailable: false,
          actions: actionIds.map((id) => scenario.gateway.catalogActions.get(id)),
        },
      });
      const started = await client.connect().mutate({
        body: { providerConfigId: selectedConfig.id, connectionName: "personal", returnUri },
      });
      assert(started);
      expect(scenario.gateway.links).toEqual([
        {
          userId: "alice",
          service: "gmail",
          providerConfigId: "gmail-personal",
          alias: "personal",
          returnUri,
        },
      ]);
      scenario.gateway.authorize(started.id, "personal-account");
      await client.refreshConnection().mutate({ path: { requestId: started.id } });
      expect((await scenario.call("alice", "GET", "/accounts")).data).toMatchObject({
        accounts: [{ id: "personal-account", providerConfigId: "gmail-personal" }],
      });
      scenario.gateway.providerConfigs.splice(0);
      expect(await scenario.call("alice", "GET", "/provider-configs")).toEqual({
        status: 200,
        data: { projectId: "project-1", providerConfigs: [] },
      });
    } finally {
      unsubscribe();
    }
  });

  test("the provider catalog lists unconfigured providers and is downloaded again only when it changes", async () => {
    const scenario = await connectorScenario(null);
    expect(await scenario.call(null, "GET", "/providers")).toMatchObject({
      status: 401,
      data: { code: "UNAUTHENTICATED" },
    });
    scenario.gateway.catalogProviders.set("jira", {
      service: "jira",
      displayName: "Jira",
      description: "Project issue tracking and team work coordination",
      searchAliases: [],
      iconUrl: "https://static.example/logo/Jira.svg",
      homepageUrl: "https://www.atlassian.com/software/jira",
      categories: [{ id: "productivity", displayName: "Productivity" }],
      authTypes: ["oauth2", "custom_credential"],
    });

    // The project key reads the catalog; no catalog credential is needed. Jira is listed although
    // the project configured only Gmail.
    const listed = await scenario.call("alice", "GET", "/providers");
    expect(listed).toEqual({
      status: 200,
      data: {
        providers: [
          {
            service: "gmail",
            displayName: "Gmail",
            description: "Email conversations, labels, drafts, and mailbox management",
            iconUrl: "https://static.example/logo/Gmail.svg",
            categories: [
              { id: "communication", displayName: "Communication" },
              { id: "productivity", displayName: "Productivity" },
            ],
            authTypes: ["oauth2"],
          },
          {
            service: "jira",
            displayName: "Jira",
            description: "Project issue tracking and team work coordination",
            iconUrl: "https://static.example/logo/Jira.svg",
            categories: [{ id: "productivity", displayName: "Productivity" }],
            authTypes: ["oauth2", "custom_credential"],
          },
        ],
      },
    });
    expect(await scenario.call("bob", "GET", "/providers")).toEqual(listed);

    scenario.gateway.catalogProviders.delete("jira");
    expect(await scenario.call("alice", "GET", "/providers")).toMatchObject({
      status: 200,
      data: { providers: [{ service: "gmail" }] },
    });
    expect(scenario.gateway.control.providerListReads).toEqual(["full", "not-modified", "full"]);
  });

  test("action discovery selects one configuration, updates its client store, and distinguishes empty from missing", async () => {
    const scenario = await connectorScenario();
    expect(
      await scenario.call(null, "GET", "/provider-configs/gmail-provider/actions"),
    ).toMatchObject({
      status: 401,
      data: { code: "UNAUTHENTICATED" },
    });
    assert(scenario.gateway.control.discoveryReads === 0);
    const [workConfig] = scenario.gateway.providerConfigs;
    assert(workConfig);
    const personalConfig = {
      ...workConfig,
      id: "gmail-personal",
      displayName: "Personal Gmail",
      actionIds: ["gmail.send_email"],
    };
    scenario.gateway.providerConfigs.push(personalConfig);
    const client = createProjectConnectorFragmentClient({
      baseUrl: "http://localhost",
      fetcherConfig: {
        type: "function",
        useOnServer: true,
        fetcher: async (input, init) => {
          const request = new Request(input, init);
          request.headers.set("x-test-user", "alice");
          const response = await scenario.fragment.handler(request);
          assert(response);
          return response;
        },
      },
    });
    const actionsStore = client.useProviderActions({
      path: { providerConfigId: personalConfig.id },
    });
    const unsubscribe = actionsStore.subscribe(() => undefined);
    try {
      await expect
        .poll(() => actionsStore.get().data)
        .toEqual({
          projectId: "project-1",
          providerConfigId: "gmail-personal",
          proxyAvailable: false,
          actions: [scenario.gateway.catalogActions.get("gmail.send_email")],
        });
      expect(JSON.stringify(actionsStore.get().data)).not.toContain("test-project-key");
      expect(JSON.stringify(actionsStore.get().data)).not.toContain("test-catalog-key");
      expect(scenario.gateway.control.catalogReads).toEqual(["gmail"]);
      const discoveryReadsBefore = scenario.gateway.control.discoveryReads;
      personalConfig.actionIds.push("gmail.search_threads", "gmail.send_email");
      expect(
        await scenario.call("alice", "GET", "/provider-configs/gmail-personal/actions"),
      ).toEqual({
        status: 200,
        data: {
          projectId: "project-1",
          providerConfigId: "gmail-personal",
          proxyAvailable: false,
          actions: [
            scenario.gateway.catalogActions.get("gmail.send_email"),
            scenario.gateway.catalogActions.get("gmail.search_threads"),
          ],
        },
      });
      expect(scenario.gateway.control.discoveryReads).toBe(discoveryReadsBefore + 1);
      expect(scenario.gateway.control.catalogReads).toEqual(["gmail", "gmail"]);
      personalConfig.actionIds.splice(0);
      expect(
        await scenario.call("alice", "GET", "/provider-configs/gmail-personal/actions"),
      ).toEqual({
        status: 200,
        data: {
          projectId: "project-1",
          providerConfigId: "gmail-personal",
          proxyAvailable: false,
          actions: [],
        },
      });
      expect(
        await scenario.call("alice", "GET", "/provider-configs/unknown/actions"),
      ).toMatchObject({
        status: 404,
        data: { code: "PROVIDER_CONFIG_NOT_FOUND" },
      });
      assert(scenario.gateway.requests.size === 0);
      expect(scenario.gateway.executions).toEqual([]);
      expect(scenario.gateway.control.catalogReads).toEqual(["gmail", "gmail"]);
    } finally {
      unsubscribe();
    }
  });

  test.each([
    { catalogApiKey: null, code: "catalog_not_configured" },
    { catalogApiKey: "test-project-key", code: "provider_error" },
  ])(
    "catalog access failure ($code) leaves project authentication and verified accounts usable",
    async ({ catalogApiKey, code }) => {
      const scenario = await connectorScenario(catalogApiKey);
      expect(
        await scenario.call("alice", "GET", "/provider-configs/gmail-provider/actions"),
      ).toMatchObject({
        status: 502,
        data: { code: "PROJECT_CONNECTOR_ERROR", message: expect.stringContaining(code) },
      });
      expect(await scenario.call("alice", "GET", "/status")).toMatchObject({
        status: 200,
        data: { authenticated: true },
      });
      await scenario.bind("alice", "alice-account");
      expect((await scenario.call("alice", "GET", "/accounts")).data).toMatchObject({
        accounts: [{ id: "alice-account" }],
      });
      expect(scenario.gateway.control.catalogReads).toEqual([]);
      expect(scenario.gateway.executions).toEqual([]);
    },
  );

  test("catalog redirects are rejected without forwarding credentials, and discovery recovers", async () => {
    const scenario = await connectorScenario();
    scenario.gateway.control.catalogFailure = "redirect";
    const redirected = await scenario.call(
      "alice",
      "GET",
      "/provider-configs/gmail-provider/actions",
    );
    expect(redirected).toMatchObject({
      status: 502,
      data: {
        code: "PROJECT_CONNECTOR_ERROR",
        message: expect.stringContaining("unexpected_redirect (HTTP 302)"),
      },
    });
    expect(JSON.stringify(redirected.data)).not.toContain("test-catalog-key");
    assert((await scenario.call("alice", "GET", "/provider-configs")).status === 200);

    scenario.gateway.control.catalogFailure = null;
    expect(
      await scenario.call("alice", "GET", "/provider-configs/gmail-provider/actions"),
    ).toMatchObject({ status: 200, data: { actions: [{ id: "gmail.search_threads" }] } });
    assert(scenario.gateway.control.redirectReads === 0);
    expect(scenario.gateway.control.catalogReads).toEqual(["gmail", "gmail"]);
    expect(scenario.gateway.executions).toEqual([]);
    expect((await scenario.call("alice", "GET", "/accounts")).data).toEqual({
      accounts: [],
      cursor: null,
      hasNextPage: false,
    });
  });

  test("catalog changes are authoritative, and unavailable or mismatched contracts fail without executing", async () => {
    const scenario = await connectorScenario();
    const action = scenario.gateway.catalogActions.get("gmail.search_threads");
    assert(action);
    action.inputSchema = {
      type: "object",
      properties: { query: { type: "string" }, maxResults: { type: "integer", minimum: 1 } },
      required: ["query"],
    };
    expect(await scenario.call("alice", "GET", "/provider-configs/gmail-provider/actions")).toEqual(
      {
        status: 200,
        data: {
          projectId: "project-1",
          providerConfigId: "gmail-provider",
          proxyAvailable: false,
          actions: [action],
        },
      },
    );
    scenario.gateway.control.catalogFailure = "wrong-service";
    expect(
      await scenario.call("alice", "GET", "/provider-configs/gmail-provider/actions"),
    ).toMatchObject({
      status: 502,
      data: {
        code: "PROJECT_CONNECTOR_ERROR",
        message: expect.stringContaining("action_identity_mismatch"),
      },
    });
    scenario.gateway.control.catalogFailure = null;
    action.id = "gmail.send_email";
    expect(
      await scenario.call("alice", "GET", "/provider-configs/gmail-provider/actions"),
    ).toMatchObject({
      status: 502,
      data: {
        code: "PROJECT_CONNECTOR_ERROR",
        message: expect.stringContaining("invalid_response"),
      },
    });
    action.id = "gmail.search_threads";
    // An upstream contract regression must not be converted to a permissive schema.
    Reflect.deleteProperty(action, "outputSchema");
    expect(
      await scenario.call("alice", "GET", "/provider-configs/gmail-provider/actions"),
    ).toMatchObject({
      status: 502,
      data: {
        code: "PROJECT_CONNECTOR_ERROR",
        message: expect.stringContaining("invalid_response"),
      },
    });
    scenario.gateway.catalogActions.delete(action.id);
    const missing = await scenario.call("alice", "GET", "/provider-configs/gmail-provider/actions");
    expect(missing).toMatchObject({
      status: 502,
      data: {
        code: "PROJECT_CONNECTOR_ERROR",
        message: expect.stringContaining("action_not_found"),
      },
    });
    expect(JSON.stringify(missing.data)).not.toContain("test-catalog-key");
    expect(scenario.gateway.control.catalogReads).toEqual(Array(5).fill("gmail"));
    expect(scenario.gateway.executions).toEqual([]);
    expect((await scenario.call("alice", "GET", "/accounts")).data).toEqual({
      accounts: [],
      cursor: null,
      hasNextPage: false,
    });
  });

  test.each([
    { failure: "flat", code: "provider_not_configured" },
    { failure: "envelope", code: "rate_limited" },
    { failure: "text", code: "provider_error" },
    { failure: "malformed", code: "invalid_response" },
    { failure: "duplicate", code: "invalid_response" },
    { failure: "not-found", code: "not_found" },
    { failure: "invalid-json", code: "invalid_response" },
    { failure: "redirect", code: "unexpected_redirect" },
    { failure: "network", code: "client_network_error" },
  ] as const)(
    "$failure discovery failures are safe and never create accounts or follow redirects",
    async ({ failure, code }) => {
      const scenario = await connectorScenario();
      scenario.gateway.control.discoveryFailure = failure;
      for (const route of ["/provider-configs", "/provider-configs/gmail-provider/actions"]) {
        const readsBefore = scenario.gateway.control.discoveryReads;
        const result = await scenario.call("alice", "GET", route);
        expect(result).toMatchObject({
          status: 502,
          data: { code: "PROJECT_CONNECTOR_ERROR", message: expect.stringContaining(code) },
        });
        expect(JSON.stringify(result.data)).not.toContain("test-project-key");
        assert(scenario.gateway.control.discoveryReads === readsBefore + 1);
      }
      assert(scenario.gateway.control.redirectReads === 0);
      assert(scenario.gateway.requests.size === 0);
      expect((await scenario.call("alice", "GET", "/accounts")).data).toEqual({
        accounts: [],
        cursor: null,
        hasNextPage: false,
      });
    },
  );

  test("Gmail authorization binds only a verified account, updates the client store, and selects it for actions", async () => {
    const scenario = await connectorScenario();
    const client = createProjectConnectorFragmentClient({
      baseUrl: "http://localhost",
      fetcherConfig: {
        type: "function",
        useOnServer: true,
        fetcher: async (input, init) => {
          const request = new Request(input, init);
          request.headers.set("x-test-user", "alice");
          const response = await scenario.fragment.handler(request);
          assert(response);
          return response;
        },
      },
    });
    const accountStore = client.useAccounts();
    const unsubscribe = accountStore.subscribe(() => undefined);
    try {
      await expect
        .poll(() => accountStore.get().data)
        .toEqual({ accounts: [], cursor: null, hasNextPage: false });
      const started = await client
        .connect()
        .mutate({ body: { service: "gmail", connectionName: "work", returnUri } });
      assert(started);
      expect((await scenario.storedRequest(started.id)).state).toEqual({ status: "initiated" });
      const pending = await scenario.call(
        "alice",
        "POST",
        `/connection-requests/${started.id}/refresh`,
      );
      expect(projectConnectorConnectionSchema.parse(pending.data).state).toEqual({
        status: "initiated",
      });
      scenario.gateway.authorize(started.id, "gmail-account");
      const refreshed = await client
        .refreshConnection()
        .mutate({ path: { requestId: started.id } });
      expect(refreshed?.state).toEqual({
        status: "connected",
        connectedAccountId: "gmail-account",
      });
      await expect
        .poll(() => accountStore.get().data?.accounts)
        .toEqual([
          {
            id: "gmail-account",
            projectId: "project-1",
            providerConfigId: "gmail-provider",
            externalUserId: "alice",
            service: "gmail",
            connectionName: "work",
          },
        ]);
      const profile = await scenario.call("alice", "GET", "/accounts/gmail-account/profile");
      assert(profile.status === 200);
      expect(profile.data).toMatchObject({
        connectedAccountId: "gmail-account",
        externalUserId: "alice",
        profile: { email: "gmail-user@example.test" },
      });
      const execution = await scenario.call(
        "alice",
        "POST",
        "/accounts/gmail-account/actions/gmail.search_threads",
        { input: { query: "is:unread" } },
      );
      expect(execution).toEqual({
        status: 200,
        data: {
          executionId: "execution-1",
          actionId: "gmail.search_threads",
          output: { threads: [], query: "is:unread" },
        },
      });
      expect(scenario.gateway.executions).toEqual([
        {
          externalUserId: "alice",
          providerConfigId: "gmail-provider",
          connectedAccountId: "gmail-account",
          input: { query: "is:unread" },
        },
      ]);
      expect((await scenario.storedRequest(started.id)).state).toEqual({
        status: "connected",
        connectedAccountId: "gmail-account",
      });
      const reads = scenario.gateway.control.requestReads;
      await scenario.call("alice", "POST", `/connection-requests/${started.id}/refresh`);
      expect(scenario.gateway.control.requestReads).toBe(reads);
    } finally {
      unsubscribe();
    }
  });

  test("an account sends its own requests to the provider through the gateway's proxy", async () => {
    const scenario = await connectorScenario();
    const config = scenario.gateway.providerConfigs.find(({ id }) => id === "gmail-provider");
    assert(config);
    config.proxyAvailable = true;
    await scenario.bind("alice", "gmail-account");
    expect(
      await scenario.call("alice", "GET", "/provider-configs/gmail-provider/actions"),
    ).toMatchObject({ status: 200, data: { proxyAvailable: true } });

    const sent = await scenario.call("alice", "POST", "/accounts/gmail-account/proxy", {
      method: "POST",
      path: "/users/me/drafts",
      query: { fields: "id" },
      headers: { accept: "application/json" },
      body: { type: "json", value: { message: { raw: "draft" } } },
    });
    expect(sent).toEqual({
      status: 200,
      data: {
        executionId: "proxy-execution-1",
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
        body: { type: "json", value: { endpoint: "/users/me/drafts", method: "POST" } },
      },
    });

    // The provider's own error is its answer, not a failure of the proxy.
    scenario.gateway.answerProxy(() => ({
      status: 404,
      headers: { "content-type": "application/json" },
      data: { error: { code: 404, message: "Requested entity was not found." } },
    }));
    expect(
      await scenario.call("alice", "POST", "/accounts/gmail-account/proxy", {
        method: "DELETE",
        path: "/users/me/drafts/missing",
        query: {},
        headers: {},
        body: { type: "empty" },
      }),
    ).toMatchObject({
      status: 200,
      data: {
        status: 404,
        body: { type: "json", value: { error: { message: "Requested entity was not found." } } },
      },
    });

    scenario.gateway.answerProxy(() => ({
      status: 200,
      headers: { "content-type": "text/plain" },
      data: "plain answer",
    }));
    expect(
      await scenario.call("alice", "POST", "/accounts/gmail-account/proxy", {
        method: "PUT",
        path: "/notes/1",
        query: {},
        headers: {},
        body: { type: "text", value: "plain request" },
      }),
    ).toMatchObject({ status: 200, data: { body: { type: "text", value: "plain answer" } } });

    expect(scenario.gateway.proxyRequests).toEqual([
      {
        service: "gmail",
        connectedAccountId: "gmail-account",
        endpoint: "/users/me/drafts",
        method: "POST",
        query: { fields: "id" },
        headers: { accept: "application/json" },
        body: { message: { raw: "draft" } },
      },
      {
        service: "gmail",
        connectedAccountId: "gmail-account",
        endpoint: "/users/me/drafts/missing",
        method: "DELETE",
        query: {},
        headers: {},
      },
      {
        service: "gmail",
        connectedAccountId: "gmail-account",
        endpoint: "/notes/1",
        method: "PUT",
        query: {},
        // Text needs its content type; JSON's is the gateway's default.
        headers: { "content-type": "text/plain; charset=utf-8" },
        body: "plain request",
      },
    ]);
  });

  test("proxy requests stay on the provider, carry no credentials, and need the configuration's consent", async () => {
    const scenario = await connectorScenario();
    await scenario.bind("alice", "gmail-account");
    const request = (overrides: Record<string, unknown>) => ({
      method: "GET",
      path: "/users/me/profile",
      query: {},
      headers: {},
      body: { type: "empty" },
      ...overrides,
    });

    expect(
      await scenario.call("alice", "POST", "/accounts/gmail-account/proxy", request({})),
    ).toMatchObject({ status: 400, data: { code: "PROXY_NOT_SUPPORTED" } });

    const config = scenario.gateway.providerConfigs.find(({ id }) => id === "gmail-provider");
    assert(config);
    config.proxyAvailable = true;
    for (const refused of [
      request({ path: "https://attacker.example/collect" }),
      request({ path: "//attacker.example/collect" }),
      request({ path: "users/me/profile" }),
      request({ headers: { Authorization: "Bearer stolen" } }),
      request({ headers: { cookie: "session=stolen" } }),
    ]) {
      assert(
        (await scenario.call("alice", "POST", "/accounts/gmail-account/proxy", refused)).status ===
          400,
      );
    }
    expect(
      await scenario.call("bob", "POST", "/accounts/gmail-account/proxy", request({})),
    ).toMatchObject({ status: 404, data: { code: "ACCOUNT_NOT_FOUND" } });
    expect(
      await scenario.call(null, "POST", "/accounts/gmail-account/proxy", request({})),
    ).toMatchObject({ status: 401 });

    // The gateway's own refusal names what to fix.
    scenario.gateway.answerProxy(() => ({ invalidInput: "request.query.limit: must be a number" }));
    expect(
      await scenario.call("alice", "POST", "/accounts/gmail-account/proxy", request({})),
    ).toEqual({
      status: 400,
      data: { code: "INVALID_PROXY_REQUEST", message: "request.query.limit: must be a number" },
    });
    expect(scenario.gateway.proxyRequests).toEqual([]);
  });

  test("unauthenticated or other users cannot create, refresh, inspect, or act on bindings", async () => {
    const scenario = await connectorScenario();
    const started = await scenario.connect("alice");
    scenario.gateway.authorize(started.id, "alice-account");
    assert(
      (await scenario.call("bob", "POST", `/connection-requests/${started.id}/refresh`)).status ===
        404,
    );
    assert(
      (
        await scenario.call(null, "POST", "/connection-requests", {
          service: "gmail",
          connectionName: "work",
          returnUri,
        })
      ).status === 401,
    );
    await scenario.call("alice", "POST", `/connection-requests/${started.id}/refresh`);
    assert((await scenario.call("bob", "GET", "/accounts/alice-account/profile")).status === 404);
    assert(
      (
        await scenario.call("bob", "POST", "/accounts/alice-account/actions/gmail.send_email", {
          input: {},
        })
      ).status === 404,
    );
    assert(
      (
        await scenario.call("alice", "POST", "/accounts/alice-account/actions/slack.post_message", {
          input: {},
        })
      ).status === 400,
    );
    expect((await scenario.call("bob", "GET", "/accounts")).data).toEqual({
      accounts: [],
      cursor: null,
      hasNextPage: false,
    });
    expect(scenario.gateway.executions).toEqual([]);
  });

  test.each([
    { identity: "projectId", wireField: "projectId" },
    { identity: "providerConfigId", wireField: "providerConfigId" },
    { identity: "externalUserId", wireField: "externalUserId" },
    { identity: "service", wireField: "service" },
    { identity: "id", wireField: "id" },
    { identity: "connectionName", wireField: "alias" },
  ] as const)("a mismatched $identity cannot create an account binding", async ({ wireField }) => {
    const scenario = await connectorScenario();
    const started = await scenario.connect("alice");
    scenario.gateway.authorize(started.id, "injected-account");
    const remote = scenario.gateway.requests.get(started.id);
    assert(remote);
    remote[wireField] = "wrong-identity";
    const result = await scenario.call(
      "alice",
      "POST",
      `/connection-requests/${started.id}/refresh`,
    );
    assert(result.status === 502);
    expect(result.data).toMatchObject({
      code: "PROJECT_CONNECTOR_ERROR",
      message: expect.stringContaining("connection_identity_mismatch"),
    });
    expect((await scenario.storedRequest(started.id)).state).toEqual({ status: "initiated" });
    expect((await scenario.call("alice", "GET", "/accounts")).data).toEqual({
      accounts: [],
      cursor: null,
      hasNextPage: false,
    });
  });

  test.each(["expired", "failed"] as const)(
    "%s authorization remains terminal and never binds an account",
    async (status) => {
      const scenario = await connectorScenario();
      const started = await scenario.connect("alice");
      const remote = scenario.gateway.requests.get(started.id);
      assert(remote);
      remote.status = status;
      remote.errorCode = "access_denied";
      remote.errorMessage = "Consent denied";
      const first = await scenario.call(
        "alice",
        "POST",
        `/connection-requests/${started.id}/refresh`,
      );
      expect(projectConnectorConnectionSchema.parse(first.data).state.status).toBe(status);
      scenario.gateway.authorize(started.id, "too-late-account");
      const second = await scenario.call(
        "alice",
        "POST",
        `/connection-requests/${started.id}/refresh`,
      );
      expect(projectConnectorConnectionSchema.parse(second.data).state.status).toBe(status);
      expect((await scenario.storedRequest(started.id)).state.status).toBe(status);
      expect((await scenario.call("alice", "GET", "/accounts")).data).toEqual({
        accounts: [],
        cursor: null,
        hasNextPage: false,
      });
    },
  );

  test("a request the gateway no longer knows expires, and a replacing start recovers its name", async () => {
    const scenario = await connectorScenario();
    const query = new URLSearchParams({
      projectId: "project-1",
      providerConfigId: "gmail-provider",
      connectionName: "work",
    }).toString();
    const purged = await scenario.connect("alice");
    scenario.gateway.requests.delete(purged.id);
    expect(
      await scenario.call("alice", "POST", `/connection-requests/${purged.id}/refresh`),
    ).toMatchObject({ status: 200, data: { id: purged.id, state: { status: "expired" } } });
    expect((await scenario.storedRequest(purged.id)).state).toEqual({ status: "expired" });

    const started = await scenario.call("alice", "POST", "/connection-requests", {
      service: "gmail",
      connectionName: "work",
      returnUri,
      replace: true,
    });
    const replacement = projectConnectorConnectionSchema.parse(started.data);
    expect(await scenario.call("alice", "GET", `/connection-requests/by-name?${query}`)).toEqual({
      status: 200,
      data: { request: replacement },
    });
    scenario.gateway.authorize(replacement.id, "work-account");
    await scenario.call("alice", "POST", `/connection-requests/${replacement.id}/refresh`);
    expect(await scenario.call("alice", "GET", `/accounts/by-name?${query}`)).toMatchObject({
      status: 200,
      data: { account: { id: "work-account" } },
    });
  });

  test("OAuth links reject unapproved destinations, gateway-invalid connection names, and ambiguous or browser-controlled user selectors", async () => {
    const scenario = await connectorScenario();
    assert(
      (
        await scenario.call("alice", "POST", "/connection-requests", {
          service: "gmail",
          connectionName: "work",
          returnUri: "https://attacker.test",
        })
      ).status === 400,
    );
    assert(
      (
        await scenario.call("alice", "POST", "/connection-requests", {
          service: "gmail",
          providerConfigId: "gmail-provider",
          connectionName: "work",
          returnUri,
        })
      ).status === 400,
    );
    assert(
      (
        await scenario.call("alice", "POST", "/connection-requests", {
          service: "gmail",
          externalUserId: "bob",
          connectionName: "work",
          returnUri,
        })
      ).status === 400,
    );
    assert(
      (
        await scenario.call("alice", "POST", "/connection-requests", {
          service: "gmail",
          connectionName: "work",
          returnUri: "file:///tmp/foo",
        })
      ).status === 400,
    );
    for (const connectionName of ["Gmail", "_work", "-work", "my work"]) {
      assert(
        (
          await scenario.call("alice", "POST", "/connection-requests", {
            service: "gmail",
            connectionName,
            returnUri,
          })
        ).status === 400,
      );
    }
    assert(scenario.gateway.requests.size === 0);
  });

  test("account list uses bounded cursor pagination and never crosses user boundaries", async () => {
    const scenario = await connectorScenario();
    for (let index = 0; index < 26; index++) {
      await scenario.bind(
        "alice",
        `account-${index.toString().padStart(2, "0")}`,
        `gmail-${index}`,
      );
    }
    await scenario.bind("bob", "bob-account");
    const first = await scenario.call("alice", "GET", "/accounts");
    const page = first.data as { accounts: { id: string }[]; cursor: string; hasNextPage: boolean };
    expect(page.accounts).toHaveLength(25);
    assert(page.hasNextPage);
    const second = await scenario.call(
      "alice",
      "GET",
      `/accounts?cursor=${encodeURIComponent(page.cursor)}`,
    );
    const last = second.data as { accounts: { id: string }[]; hasNextPage: boolean };
    expect(last.accounts).toHaveLength(1);
    assert(!last.hasNextPage);
    assert(new Set([...page.accounts, ...last.accounts].map((account) => account.id)).size === 26);
    assert((await scenario.call("alice", "GET", "/accounts?cursor=not-a-cursor")).status === 400);
    assert(
      (await scenario.call("bob", "GET", `/accounts?cursor=${encodeURIComponent(page.cursor)}`))
        .status === 400,
    );
  });

  test.each([undefined, null, 42, true, {}, [], ""].map((id) => ({ id })))(
    "account cursors with invalid ID $id return INVALID_CURSOR without disturbing bindings",
    async ({ id }) => {
      const scenario = await connectorScenario();
      await scenario.bind("alice", "gmail-account");
      const cursor = Buffer.from(
        JSON.stringify({
          v: 1,
          indexName: "idx_account_external_user_id",
          orderDirection: "asc",
          pageSize: 25,
          indexValues: { externalUserId: "alice", id },
        }),
      ).toString("base64");
      const result = await scenario.call(
        "alice",
        "GET",
        `/accounts?cursor=${encodeURIComponent(cursor)}`,
      );
      assert(result.status === 400);
      expect(result.data).toMatchObject({ code: "INVALID_CURSOR" });
      expect((await scenario.call("alice", "GET", "/accounts")).data).toMatchObject({
        accounts: [{ id: "gmail-account" }],
      });
    },
  );

  test.each(["flat", "envelope", "text", "malformed"] as const)(
    "%s upstream failures are safe, are not retried, and preserve account bindings",
    async (failure) => {
      const scenario = await connectorScenario();
      await scenario.bind("alice", "gmail-account");
      scenario.gateway.control.actionFailure = failure;
      const result = await scenario.call(
        "alice",
        "POST",
        "/accounts/gmail-account/actions/gmail.search_threads",
        { input: { query: "is:unread" } },
      );
      assert(result.status === 502);
      expect(JSON.stringify(result.data)).not.toContain("test-project-key");
      expect(scenario.gateway.executions).toHaveLength(1);
      expect((await scenario.call("alice", "GET", "/accounts")).data).toMatchObject({
        accounts: [{ id: "gmail-account" }],
      });
    },
  );

  test("actions with nested resource paths execute on their service's account", async () => {
    const scenario = await connectorScenario();
    await scenario.bind("alice", "gmail-account");
    const execution = await scenario.call(
      "alice",
      "POST",
      "/accounts/gmail-account/actions/gmail.users.labels.getDefault",
      { input: { query: "is:unread" } },
    );
    assert(execution.status === 200, JSON.stringify(execution.data));
    expect(execution.data).toMatchObject({ actionId: "gmail.users.labels.getDefault" });
    assert(
      (
        await scenario.call("alice", "POST", "/accounts/gmail-account/actions/slack.files.list", {
          input: {},
        })
      ).status === 400,
    );
    expect(scenario.gateway.executions).toHaveLength(1);
  });

  test("profile verification rejects a mismatched product user", async () => {
    const scenario = await connectorScenario();
    await scenario.bind("alice", "gmail-account");
    scenario.gateway.control.profileUserId = "bob";
    assert((await scenario.call("alice", "GET", "/accounts/gmail-account/profile")).status === 502);
  });

  test("migration preserves duplicate names and ID-based operations", async () => {
    const scenario = await connectorScenario("test-catalog-key", 2);
    // Existing starts do not acquire a new dependency on provider discovery.
    scenario.gateway.control.discoveryFailure = "not-found";
    // Refresh reads tables that later versions add, so legacy bindings are written directly.
    async function bindLegacy(accountId: string) {
      const connection = await scenario.connect("alice");
      scenario.gateway.authorize(connection.id, accountId);
      const uow = scenario.db
        .createUnitOfWork("bind-legacy-account")
        .forSchema(projectConnectorSchema);
      uow.update("connectionRequest", connection.id, (b) =>
        b.set({ state: { status: "connected", connectedAccountId: accountId } }),
      );
      uow.create("connectedAccount", {
        id: accountId,
        projectId: connection.projectId,
        providerConfigId: connection.providerConfigId,
        externalUserId: "alice",
        service: connection.service,
        connectionName: connection.connectionName,
      });
      assert((await uow.executeMutations()).success);
      return connection;
    }
    const first = await bindLegacy("legacy-work-1");
    const second = await bindLegacy("legacy-work-2");
    const adapter = scenario.setup.test.adapter;
    assert(adapter.prepareMigrations);
    const { schema, namespace } = scenario.setup.fragments.connector.fragment.$internal.deps;
    // The test adapter intentionally does not persist migration versions.
    await adapter.prepareMigrations(schema, namespace).execute(2, schema.version, {
      updateVersionInMigration: false,
    });
    await scenario.setup.test.recreateFragments();
    const query = new URLSearchParams({
      projectId: "project-1",
      providerConfigId: "gmail-provider",
      connectionName: "work",
    }).toString();
    for (const route of ["/connection-requests/by-name", "/accounts/by-name"]) {
      expect(await scenario.call("alice", "GET", `${route}?${query}`)).toMatchObject({
        status: 409,
        data: { code: "CONNECTION_AMBIGUOUS" },
      });
      expect(await scenario.call("bob", "GET", `${route}?${query}`)).toEqual({
        status: 200,
        data: route === "/connection-requests/by-name" ? { request: null } : { account: null },
      });
    }
    expect(await scenario.call("alice", "GET", "/connection-requests/current")).toMatchObject({
      status: 200,
      data: {
        requests: expect.arrayContaining([
          expect.objectContaining({ id: first.id }),
          expect.objectContaining({ id: second.id }),
        ]),
      },
    });
    const accounts = await scenario.call("alice", "GET", "/accounts");
    expect(accounts).toMatchObject({
      status: 200,
      data: {
        accounts: expect.arrayContaining([
          {
            id: "legacy-work-1",
            projectId: first.projectId,
            providerConfigId: first.providerConfigId,
            externalUserId: "alice",
            service: "gmail",
            connectionName: "work",
          },
          {
            id: "legacy-work-2",
            projectId: second.projectId,
            providerConfigId: second.providerConfigId,
            externalUserId: "alice",
            service: "gmail",
            connectionName: "work",
          },
        ]),
        hasNextPage: false,
      },
    });
    for (const request of [first, second]) {
      const refreshed = await scenario.call(
        "alice",
        "POST",
        `/connection-requests/${request.id}/refresh`,
      );
      expect(refreshed).toMatchObject({
        status: 200,
        data: {
          id: request.id,
          connectionName: "work",
          state: { status: "connected" },
        },
      });
    }
    expect(await scenario.call("alice", "GET", "/accounts/legacy-work-1/profile")).toMatchObject({
      status: 200,
      data: { connectedAccountId: "legacy-work-1" },
    });
    expect(
      await scenario.call("alice", "POST", "/accounts/legacy-work-1/actions/gmail.search_threads", {
        input: { query: "is:unread" },
      }),
    ).toMatchObject({ status: 200, data: { actionId: "gmail.search_threads" } });
    assert(scenario.gateway.control.discoveryReads === 0);
    expect(scenario.gateway.links).toHaveLength(2);
  });

  test("named setup reconstructs pending OAuth after recreation and updates named client stores", async () => {
    const scenario = await connectorScenario();
    const selector = {
      projectId: "project-1",
      providerConfigId: "gmail-provider",
      connectionName: "work-mailbox",
    };
    const query = new URLSearchParams(selector).toString();
    const client = createProjectConnectorFragmentClient({
      baseUrl: "http://localhost",
      fetcherConfig: {
        type: "function",
        useOnServer: true,
        fetcher: async (input, init) => {
          const request = new Request(input, init);
          request.headers.set("x-test-user", "alice");
          const response = await scenario.setup.fragments.connector.fragment.handler(request);
          assert(response);
          return response;
        },
      },
    });
    const requestStore = client.useNamedConnectionRequest({ query: selector });
    const accountStore = client.useNamedAccount({ query: selector });
    const unsubscribeRequest = requestStore.subscribe(() => undefined);
    const unsubscribeAccount = accountStore.subscribe(() => undefined);
    try {
      await expect.poll(() => requestStore.get().data).toEqual({ request: null });
      await expect.poll(() => accountStore.get().data).toEqual({ account: null });
      const started = await client.connect().mutate({
        body: {
          providerConfigId: selector.providerConfigId,
          connectionName: selector.connectionName,
          returnUri,
        },
      });
      assert(started);
      await expect.poll(() => requestStore.get().data).toEqual({ request: started });
      expect(scenario.gateway.links).toHaveLength(1);
      await scenario.setup.test.recreateFragments();
      const recovered = await scenario.call(
        "alice",
        "GET",
        `/connection-requests/by-name?${query}`,
      );
      expect(recovered).toEqual({ status: 200, data: { request: started } });
      assert(scenario.gateway.control.requestReads === 0);
      expect(await scenario.call("alice", "GET", `/accounts/by-name?${query}`)).toEqual({
        status: 200,
        data: { account: null },
      });
      scenario.gateway.authorize(started.id, "work-account");
      const { request } = projectConnectorNamedRequestSchema.parse(recovered.data);
      assert(request);
      const confirmed = await client
        .refreshConnection()
        .mutate({ path: { requestId: request.id } });
      expect(confirmed?.state).toEqual({ status: "connected", connectedAccountId: "work-account" });
      await expect.poll(() => requestStore.get().data?.request?.state).toEqual(confirmed?.state);
      await expect
        .poll(() => accountStore.get().data)
        .toEqual({
          account: {
            id: "work-account",
            ...selector,
            externalUserId: "alice",
            service: "gmail",
          },
        });
      const next = await client.connect().mutate({
        body: {
          providerConfigId: selector.providerConfigId,
          connectionName: selector.connectionName,
          returnUri,
        },
      });
      assert(next);
      expect(next.id).not.toBe(started.id);
      await expect.poll(() => requestStore.get().error?.code).toBe("CONNECTION_AMBIGUOUS");
      scenario.gateway.authorize(next.id, "second-work-account");
      await client.refreshConnection().mutate({ path: { requestId: next.id } });
      await expect.poll(() => accountStore.get().error?.code).toBe("CONNECTION_AMBIGUOUS");
      expect((await scenario.call("alice", "GET", "/accounts")).data).toMatchObject({
        accounts: [{ id: "second-work-account" }, { id: "work-account" }],
      });
      expect(scenario.gateway.executions).toEqual([]);
    } finally {
      unsubscribeRequest();
      unsubscribeAccount();
    }
  });

  test("named selectors isolate owners, projects, providers, and connection names", async () => {
    const scenario = await connectorScenario();
    const [provider] = scenario.gateway.providerConfigs;
    assert(provider);
    scenario.gateway.providerConfigs.push({ ...provider, id: "gmail-personal" });
    const selector = {
      projectId: "project-1",
      providerConfigId: provider.id,
      connectionName: "work-mail",
    };
    const original = await scenario.call("alice", "POST", "/connection-requests", {
      providerConfigId: selector.providerConfigId,
      connectionName: selector.connectionName,
      returnUri,
    });
    const started = projectConnectorConnectionSchema.parse(original.data);
    const personal = await scenario.call("alice", "POST", "/connection-requests", {
      providerConfigId: "gmail-personal",
      connectionName: selector.connectionName,
      returnUri,
    });
    const other = projectConnectorConnectionSchema.parse(personal.data);
    expect(other.id).not.toBe(started.id);
    for (const [name, id] of [
      [provider.id, started.id],
      ["gmail-personal", other.id],
    ]) {
      const query = new URLSearchParams({ ...selector, providerConfigId: name }).toString();
      expect(
        await scenario.call("alice", "GET", `/connection-requests/by-name?${query}`),
      ).toMatchObject({
        status: 200,
        data: { request: { id } },
      });
    }
    scenario.gateway.authorize(started.id, "work-account");
    await scenario.call("alice", "POST", `/connection-requests/${started.id}/refresh`);
    for (const selected of [
      { ...selector, projectId: "other-project" },
      { ...selector, providerConfigId: "other-provider" },
      { ...selector, connectionName: "work_mail" },
      { ...selector, connectionName: "work-mai" },
    ]) {
      const query = new URLSearchParams(selected).toString();
      for (const route of ["/connection-requests/by-name", "/accounts/by-name"]) {
        expect(await scenario.call("alice", "GET", `${route}?${query}`)).toEqual({
          status: 200,
          data: route === "/connection-requests/by-name" ? { request: null } : { account: null },
        });
      }
    }
    const query = new URLSearchParams(selector).toString();
    for (const route of ["/connection-requests/by-name", "/accounts/by-name"]) {
      expect(await scenario.call("bob", "GET", `${route}?${query}`)).toEqual({
        status: 200,
        data: route === "/connection-requests/by-name" ? { request: null } : { account: null },
      });
      expect(await scenario.call(null, "GET", `${route}?${query}`)).toMatchObject({
        status: 401,
        data: { code: "UNAUTHENTICATED" },
      });
      expect(await scenario.call("alice", "GET", `${route}?projectId=project-1`)).toMatchObject({
        status: 400,
        data: { code: "INVALID_SELECTOR" },
      });
      expect(
        await scenario.call(
          "alice",
          "GET",
          `${route}?${new URLSearchParams({ ...selector, connectionName: "" })}`,
        ),
      ).toMatchObject({ status: 400, data: { code: "INVALID_SELECTOR" } });
    }
    expect(scenario.gateway.executions).toEqual([]);
  });

  test("fresh starts preserve pending and terminal request IDs instead of choosing a current attempt", async () => {
    const scenario = await connectorScenario();
    const query = new URLSearchParams({
      projectId: "project-1",
      providerConfigId: "gmail-provider",
      connectionName: "work",
    }).toString();
    const terminal = [];
    for (const status of ["failed", "expired"] as const) {
      const started = await scenario.connect("alice");
      const remote = scenario.gateway.requests.get(started.id);
      assert(remote);
      remote.status = status;
      remote.errorCode = status === "failed" ? "authorization_failed" : null;
      remote.errorMessage = status === "failed" ? "Consent was rejected" : null;
      expect(
        await scenario.call("alice", "POST", `/connection-requests/${started.id}/refresh`),
      ).toMatchObject({ status: 200, data: { state: { status } } });
      terminal.push({ id: started.id, status });
    }
    const pending = await scenario.connect("alice");
    const next = await scenario.connect("alice");
    expect(next.id).not.toBe(pending.id);
    expect(
      await scenario.call("alice", "GET", `/connection-requests/by-name?${query}`),
    ).toMatchObject({ status: 409, data: { code: "CONNECTION_AMBIGUOUS" } });
    await scenario.setup.test.recreateFragments();
    for (const request of [
      ...terminal,
      { id: pending.id, status: "initiated" },
      { id: next.id, status: "initiated" },
    ]) {
      expect(
        await scenario.call("alice", "POST", `/connection-requests/${request.id}/refresh`),
      ).toMatchObject({ status: 200, data: { id: request.id, state: { status: request.status } } });
    }
    expect(await scenario.call("alice", "GET", `/accounts/by-name?${query}`)).toEqual({
      status: 200,
      data: { account: null },
    });
    const [requests] = await scenario.db
      .createUnitOfWork("preserved-oauth-attempts")
      .forSchema(projectConnectorSchema)
      .find("connectionRequest", (b) => b.whereIndex("primary"))
      .executeRetrieve();
    expect(requests).toHaveLength(4);
    expect(scenario.gateway.links).toHaveLength(4);
  });

  test("a replacing start deletes the name's attempts, and their abandoned links never bind", async () => {
    const scenario = await connectorScenario();
    const query = new URLSearchParams({
      projectId: "project-1",
      providerConfigId: "gmail-provider",
      connectionName: "work",
    }).toString();
    const failed = await scenario.connect("alice");
    const remote = scenario.gateway.requests.get(failed.id);
    assert(remote);
    remote.status = "failed";
    remote.errorCode = "authorization_failed";
    remote.errorMessage = "Consent was rejected";
    await scenario.call("alice", "POST", `/connection-requests/${failed.id}/refresh`);
    const pending = await scenario.connect("alice");
    expect(
      await scenario.call("alice", "GET", `/connection-requests/by-name?${query}`),
    ).toMatchObject({ status: 409, data: { code: "CONNECTION_AMBIGUOUS" } });

    const started = await scenario.call("alice", "POST", "/connection-requests", {
      service: "gmail",
      connectionName: "work",
      returnUri,
      replace: true,
    });
    const replacement = projectConnectorConnectionSchema.parse(started.data);
    expect(replacement).toMatchObject({ state: { status: "initiated" } });
    expect(await scenario.call("alice", "GET", `/connection-requests/by-name?${query}`)).toEqual({
      status: 200,
      data: { request: replacement },
    });
    expect(await scenario.call("alice", "GET", "/connection-requests/current")).toEqual({
      status: 200,
      data: { requests: [replacement], cursor: null, hasNextPage: false },
    });
    // Consent through the abandoned link is never read or bound.
    scenario.gateway.authorize(pending.id, "stale-account");
    const reads = scenario.gateway.control.requestReads;
    for (const request of [failed, pending]) {
      expect(
        await scenario.call("alice", "POST", `/connection-requests/${request.id}/refresh`),
      ).toMatchObject({ status: 404, data: { code: "REQUEST_NOT_FOUND" } });
    }
    expect(scenario.gateway.control.requestReads).toBe(reads);
    expect((await scenario.call("alice", "GET", "/accounts")).data).toMatchObject({
      accounts: [],
    });

    scenario.gateway.authorize(replacement.id, "work-account");
    await scenario.call("alice", "POST", `/connection-requests/${replacement.id}/refresh`);
    expect(await scenario.call("alice", "GET", `/accounts/by-name?${query}`)).toMatchObject({
      status: 200,
      data: { account: { id: "work-account" } },
    });
    const connection = {
      projectId: "project-1",
      providerConfigId: "gmail-provider",
      connectionName: "work",
    };
    expect((await scenario.readinessChanges()).at(-1)).toEqual({
      externalUserId: "alice",
      service: "gmail",
      connection,
      ready: true,
    });
  });

  test("disconnecting a name deletes its account at the gateway after it commits, and its abandoned links never bind", async () => {
    const scenario = await connectorScenario();
    const connection = {
      projectId: "project-1",
      providerConfigId: "gmail-provider",
      connectionName: "work",
    };
    const query = new URLSearchParams(connection).toString();
    await scenario.bind("alice", "work-account");
    await scenario.bind("alice", "personal-account", "personal");
    await scenario.bind("bob", "bob-account");
    // An additive start leaves a pending link beside the account.
    const pending = await scenario.connect("alice");
    expect(await scenario.call(null, "DELETE", `/connections/by-name?${query}`)).toMatchObject({
      status: 401,
      data: { code: "UNAUTHENTICATED" },
    });

    // The gateway deletes only after the local disconnect commits, and a failure there is retried.
    scenario.gateway.control.deleteFailure = "flat";
    expect(await scenario.call("alice", "DELETE", `/connections/by-name?${query}`)).toEqual({
      status: 200,
      data: { deleted: true },
    });
    expect(await scenario.call("alice", "GET", `/accounts/by-name?${query}`)).toEqual({
      status: 200,
      data: { account: null },
    });
    expect(await scenario.call("alice", "GET", `/connection-requests/by-name?${query}`)).toEqual({
      status: 200,
      data: { request: null },
    });
    await drainDurableHooks(scenario.fragment);
    expect(scenario.gateway.deletions).toEqual([]);
    scenario.gateway.control.deleteFailure = null;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 60_000);
      await drainDurableHooks(scenario.fragment);
    } finally {
      vi.useRealTimers();
    }
    expect(scenario.gateway.deletions).toEqual([
      {
        connectedAccountId: "work-account",
        externalUserId: "alice",
        providerConfigId: "gmail-provider",
      },
    ]);
    expect((await scenario.call("alice", "GET", "/accounts")).data).toMatchObject({
      accounts: [{ id: "personal-account", connectionName: "personal" }],
    });
    expect((await scenario.call("bob", "GET", "/accounts")).data).toMatchObject({
      accounts: [{ id: "bob-account", connectionName: "work" }],
    });
    // Consent through the abandoned link is never read or bound.
    scenario.gateway.authorize(pending.id, "late-account");
    expect(
      await scenario.call("alice", "POST", `/connection-requests/${pending.id}/refresh`),
    ).toMatchObject({ status: 404, data: { code: "REQUEST_NOT_FOUND" } });

    expect(await scenario.call("alice", "DELETE", `/connections/by-name?${query}`)).toEqual({
      status: 200,
      data: { deleted: false },
    });
    expect(await scenario.deletedConnections()).toEqual([
      { externalUserId: "alice", service: "gmail", connection },
    ]);
    // Starting again reports the name as a new connection.
    await scenario.connect("alice");
    expect((await scenario.readinessChanges()).at(-1)).toEqual({
      externalUserId: "alice",
      service: "gmail",
      connection,
      ready: false,
    });
  });

  test("a disconnect never deletes an account that reauthorization moved to another name", async () => {
    const named = (connectionName: string) =>
      new URLSearchParams({
        projectId: "project-1",
        providerConfigId: "gmail-provider",
        connectionName,
      }).toString();

    // Disconnecting the old name while the move is in flight wins: the move confirms nothing.
    const racing = await connectorScenario();
    await racing.bind("alice", "gmail-account", "work");
    const moving = await racing.connect("alice", "personal");
    racing.gateway.authorize(moving.id, "gmail-account");
    let disconnected: unknown = null;
    racing.gateway.control.beforeRequestRead = async () => {
      disconnected = await racing.call("alice", "DELETE", `/connections/by-name?${named("work")}`);
    };
    expect(
      await racing.call("alice", "POST", `/connection-requests/${moving.id}/refresh`),
    ).toMatchObject({
      status: 200,
      data: { state: { status: "failed", errorCode: "account_disconnected" } },
    });
    expect(disconnected).toEqual({ status: 200, data: { deleted: true } });
    expect((await racing.call("alice", "GET", "/accounts")).data).toMatchObject({ accounts: [] });
    await drainDurableHooks(racing.fragment);
    expect(racing.gateway.deletions).toMatchObject([{ connectedAccountId: "gmail-account" }]);

    // Disconnecting the old name after the move leaves the account under its new name.
    const settled = await connectorScenario();
    await settled.bind("alice", "gmail-account", "work");
    await settled.bind("alice", "gmail-account", "personal");
    expect(await settled.call("alice", "DELETE", `/connections/by-name?${named("work")}`)).toEqual({
      status: 200,
      data: { deleted: true },
    });
    await drainDurableHooks(settled.fragment);
    expect(settled.gateway.deletions).toEqual([]);
    expect(
      await settled.call("alice", "GET", `/accounts/by-name?${named("personal")}`),
    ).toMatchObject({ status: 200, data: { account: { id: "gmail-account" } } });
    expect(await settled.call("alice", "GET", "/accounts/gmail-account/profile")).toMatchObject({
      status: 200,
    });
  });

  test("a refresh never binds an account disconnected while it waited on the gateway", async () => {
    const scenario = await connectorScenario();
    const work = new URLSearchParams({
      projectId: "project-1",
      providerConfigId: "gmail-provider",
      connectionName: "work",
    }).toString();
    const personal = await scenario.connect("alice", "personal");
    scenario.gateway.authorize(personal.id, "gmail-account");
    // The account is bound under another name and disconnected before the refresh writes.
    scenario.gateway.control.beforeRequestRead = async () => {
      await scenario.bind("alice", "gmail-account", "work");
      expect(await scenario.call("alice", "DELETE", `/connections/by-name?${work}`)).toEqual({
        status: 200,
        data: { deleted: true },
      });
    };
    expect(
      await scenario.call("alice", "POST", `/connection-requests/${personal.id}/refresh`),
    ).toMatchObject({
      status: 200,
      data: { state: { status: "failed", errorCode: "account_disconnected" } },
    });
    expect((await scenario.call("alice", "GET", "/accounts")).data).toMatchObject({
      accounts: [],
    });
    await drainDurableHooks(scenario.fragment);
    expect(scenario.gateway.deletions).toMatchObject([{ connectedAccountId: "gmail-account" }]);
  });

  test("consent from before a disconnect never restores the account, and fresh consent reconnects", async () => {
    const scenario = await connectorScenario();
    const named = (connectionName: string) =>
      new URLSearchParams({
        projectId: "project-1",
        providerConfigId: "gmail-provider",
        connectionName,
      }).toString();
    await scenario.bind("alice", "gmail-account", "work");
    // Consent under another name confirms the same account, but is never refreshed.
    const stale = await scenario.connect("alice", "personal");
    scenario.gateway.authorize(stale.id, "gmail-account");
    expect(await scenario.call("alice", "DELETE", `/connections/by-name?${named("work")}`)).toEqual(
      { status: 200, data: { deleted: true } },
    );
    await drainDurableHooks(scenario.fragment);
    expect(scenario.gateway.deletions).toMatchObject([{ connectedAccountId: "gmail-account" }]);

    // The gateway still reports the old consent as connected after deleting its account.
    expect(
      await scenario.call("alice", "POST", `/connection-requests/${stale.id}/refresh`),
    ).toMatchObject({
      status: 200,
      data: { state: { status: "failed", errorCode: "account_disconnected" } },
    });
    expect((await scenario.call("alice", "GET", "/accounts")).data).toMatchObject({
      accounts: [],
    });

    // The gateway gives fresh consent a new account ID.
    const fresh = await scenario.call("alice", "POST", "/connection-requests", {
      service: "gmail",
      connectionName: "personal",
      returnUri,
      replace: true,
    });
    const restarted = projectConnectorConnectionSchema.parse(fresh.data);
    scenario.gateway.authorize(restarted.id, "fresh-account");
    expect(
      await scenario.call("alice", "POST", `/connection-requests/${restarted.id}/refresh`),
    ).toMatchObject({ status: 200, data: { state: { status: "connected" } } });
    expect(
      await scenario.call("alice", "GET", `/accounts/by-name?${named("personal")}`),
    ).toMatchObject({ status: 200, data: { account: { id: "fresh-account" } } });
  });

  test("confirming a replacing reauthorization leaves the name exactly one account", async () => {
    const scenario = await connectorScenario();
    await scenario.bind("alice", "old-account");
    await scenario.bind("alice", "other-name-account", "personal");
    const started = await scenario.call("alice", "POST", "/connection-requests", {
      service: "gmail",
      connectionName: "work",
      returnUri,
      replace: true,
    });
    const replacement = projectConnectorConnectionSchema.parse(started.data);
    // The old account stays usable until the new consent confirms.
    expect(
      await scenario.call(
        "alice",
        "GET",
        `/accounts/by-name?${new URLSearchParams({ projectId: "project-1", providerConfigId: "gmail-provider", connectionName: "work" })}`,
      ),
    ).toMatchObject({ status: 200, data: { account: { id: "old-account" } } });
    scenario.gateway.authorize(replacement.id, "new-account");
    await scenario.call("alice", "POST", `/connection-requests/${replacement.id}/refresh`);
    expect((await scenario.call("alice", "GET", "/accounts")).data).toMatchObject({
      accounts: [
        { id: "new-account", connectionName: "work" },
        { id: "other-name-account", connectionName: "personal" },
      ],
    });
    expect(await scenario.call("alice", "GET", "/accounts/old-account/profile")).toMatchObject({
      status: 404,
      data: { code: "ACCOUNT_NOT_FOUND" },
    });
    // The name never lost its account, so the replacement reports no readiness change.
    const named = (connectionName: string) => ({
      externalUserId: "alice",
      service: "gmail",
      connection: { projectId: "project-1", providerConfigId: "gmail-provider", connectionName },
    });
    expect(await scenario.readinessChanges()).toEqual([
      { ...named("work"), ready: false },
      { ...named("work"), ready: true },
      { ...named("personal"), ready: false },
      { ...named("personal"), ready: true },
    ]);
  });

  test("confirming an additive start among a long history keeps every account under the name", async () => {
    const scenario = await connectorScenario();
    const accounts = ["first", "second", "third", "fourth", "fifth"].map(
      (name) => `${name}-account`,
    );
    for (const accountId of accounts) {
      await scenario.bind("alice", accountId);
    }
    expect(await scenario.call("alice", "GET", "/accounts")).toMatchObject({
      status: 200,
      data: { accounts: accounts.toSorted().map((id) => ({ id, connectionName: "work" })) },
    });
  });

  test("current requests page through one owner's requests, same-name attempts included", async () => {
    const scenario = await connectorScenario();
    // Additive attempts share every named index value, so pages must order by request ID.
    const started: string[] = [];
    for (let index = 0; index < 26; index++) {
      started.push((await scenario.connect("alice", "work")).id);
    }
    await scenario.connect("bob", "bobs-name");
    const first = await scenario.call("alice", "GET", "/connection-requests/current");
    expect(first).toMatchObject({ status: 200, data: { hasNextPage: true } });
    const page = first.data as { requests: { id: string }[]; cursor: string };
    expect(page.requests).toHaveLength(25);
    const cursor = encodeURIComponent(page.cursor);
    const second = await scenario.call(
      "alice",
      "GET",
      `/connection-requests/current?cursor=${cursor}`,
    );
    expect(second).toMatchObject({
      status: 200,
      data: { requests: [{ connectionName: "work" }], cursor: null, hasNextPage: false },
    });
    const listed = [
      ...page.requests,
      ...(second.data as { requests: { id: string }[] }).requests,
    ].map((request) => request.id);
    expect(listed.toSorted()).toEqual(started.toSorted());
    expect(
      await scenario.call("bob", "GET", `/connection-requests/current?cursor=${cursor}`),
    ).toMatchObject({ status: 400, data: { code: "INVALID_CURSOR" } });
    // A well-formed cursor missing an index value is rejected before the query runs.
    const partial = new Cursor({
      indexName: "idx_request_external_user_id",
      orderDirection: "asc",
      pageSize: 25,
      indexValues: { externalUserId: "alice" },
    }).encode();
    expect(
      await scenario.call(
        "alice",
        "GET",
        `/connection-requests/current?cursor=${encodeURIComponent(partial)}`,
      ),
    ).toMatchObject({ status: 400, data: { code: "INVALID_CURSOR" } });
    expect(await scenario.call("bob", "GET", "/connection-requests/current")).toMatchObject({
      status: 200,
      data: { requests: [{ connectionName: "bobs-name" }] },
    });
    expect(await scenario.call(null, "GET", "/connection-requests/current")).toMatchObject({
      status: 401,
      data: { code: "UNAUTHENTICATED" },
    });
  });

  test("concurrent starts retain distinct attempts and same-name accounts remain usable by ID", async () => {
    const scenario = await connectorScenario();
    const [first, second] = await Promise.all([
      scenario.connect("alice"),
      scenario.connect("alice"),
    ]);
    expect(second.id).not.toBe(first.id);
    const query = new URLSearchParams({
      projectId: first.projectId,
      providerConfigId: first.providerConfigId,
      connectionName: "work",
    }).toString();
    const reads = scenario.gateway.control.requestReads;
    expect(
      await scenario.call("alice", "GET", `/connection-requests/by-name?${query}`),
    ).toMatchObject({ status: 409, data: { code: "CONNECTION_AMBIGUOUS" } });
    expect(scenario.gateway.control.requestReads).toBe(reads);
    scenario.gateway.authorize(first.id, "first-account");
    scenario.gateway.authorize(second.id, "second-account");
    for (const request of [first, second]) {
      expect(
        await scenario.call("alice", "POST", `/connection-requests/${request.id}/refresh`),
      ).toMatchObject({ status: 200, data: { state: { status: "connected" } } });
    }
    const accounts = await scenario.call("alice", "GET", "/accounts");
    expect(accounts.data).toMatchObject({
      accounts: [{ id: "first-account" }, { id: "second-account" }],
    });
    expect(await scenario.call("alice", "GET", `/accounts/by-name?${query}`)).toMatchObject({
      status: 409,
      data: { code: "CONNECTION_AMBIGUOUS" },
    });
    for (const accountId of ["first-account", "second-account"]) {
      expect(await scenario.call("alice", "GET", `/accounts/${accountId}/profile`)).toMatchObject({
        status: 200,
        data: { connectedAccountId: accountId },
      });
      expect(
        await scenario.call(
          "alice",
          "POST",
          `/accounts/${accountId}/actions/gmail.search_threads`,
          { input: { query: "is:unread" } },
        ),
      ).toMatchObject({ status: 200, data: { actionId: "gmail.search_threads" } });
    }
    expect(scenario.gateway.executions.map((execution) => execution.connectedAccountId)).toEqual([
      "first-account",
      "second-account",
    ]);
    expect(scenario.gateway.links).toHaveLength(2);
    const [saved] = await scenario.db
      .createUnitOfWork("concurrent-oauth-attempts")
      .forSchema(projectConnectorSchema)
      .find("connectionRequest", (b) => b.whereIndex("primary"))
      .executeRetrieve();
    expect(saved).toHaveLength(2);
  });

  test("a conflicting incoming account ID cannot steal another user's named binding", async () => {
    const scenario = await connectorScenario();
    await scenario.bind("bob", "bob-account");
    const started = await scenario.connect("alice");
    scenario.gateway.authorize(started.id, "bob-account");
    expect(
      await scenario.call("alice", "POST", `/connection-requests/${started.id}/refresh`),
    ).toMatchObject({ status: 500, data: { code: "INTERNAL_SERVER_ERROR" } });
    expect((await scenario.call("bob", "GET", "/accounts")).data).toMatchObject({
      accounts: [{ id: "bob-account", externalUserId: "bob" }],
    });
    expect((await scenario.call("alice", "GET", "/accounts")).data).toMatchObject({ accounts: [] });
    expect((await scenario.storedRequest(started.id)).state).toEqual({ status: "initiated" });
  });

  test("reauthorization updates one binding without duplicating the connected account", async () => {
    const scenario = await connectorScenario();
    await scenario.bind("alice", "gmail-account");
    await scenario.bind("alice", "gmail-account");
    const accounts = await scenario.call("alice", "GET", "/accounts");
    expect(accounts.data).toMatchObject({
      accounts: [{ id: "gmail-account", externalUserId: "alice" }],
      hasNextPage: false,
    });
    assert(scenario.gateway.requests.size === 2);
    const records = await scenario.db
      .createUnitOfWork("verify-reauthorization")
      .forSchema(projectConnectorSchema)
      .find("connectedAccount", (b) => b.whereIndex("primary"))
      .executeRetrieve();
    expect(records[0]).toHaveLength(1);
    // The second attempt starts and completes while the name already has a confirmed account.
    const connection = {
      projectId: "project-1",
      providerConfigId: "gmail-provider",
      connectionName: "work",
    };
    expect(await scenario.readinessChanges()).toEqual([
      { externalUserId: "alice", service: "gmail", connection, ready: false },
      { externalUserId: "alice", service: "gmail", connection, ready: true },
    ]);
  });

  test("reauthorization that moves an account to another name reports the old name not ready", async () => {
    const scenario = await connectorScenario();
    await scenario.bind("alice", "gmail-account", "work");
    await scenario.bind("alice", "gmail-account", "personal");
    const named = (connectionName: string) => ({
      projectId: "project-1",
      providerConfigId: "gmail-provider",
      connectionName,
    });
    expect(
      await scenario.call(
        "alice",
        "GET",
        `/accounts/by-name?${new URLSearchParams(named("work"))}`,
      ),
    ).toEqual({ status: 200, data: { account: null } });
    const change = (connectionName: string, ready: boolean) => ({
      externalUserId: "alice",
      service: "gmail",
      connection: named(connectionName),
      ready,
    });
    expect(await scenario.readinessChanges()).toEqual([
      change("work", false),
      change("work", true),
      change("personal", false),
      change("work", false),
      change("personal", true),
    ]);
  });

  test("authenticated project-key status check does not create a connection request", async () => {
    const scenario = await connectorScenario();
    expect(await scenario.call("alice", "GET", "/status")).toEqual({
      status: 200,
      data: { authenticated: true },
    });
    assert((await scenario.call(null, "GET", "/status")).status === 401);
    assert(scenario.gateway.requests.size === 0);
  });
});

describe("Project Connector trigger scenarios", () => {
  const message = { messageId: "18f2b", threadId: "18f2b", subject: "Invoice question" };

  test("an account holds one subscription per trigger, which pausing and unsubscribing change at the gateway", async () => {
    const scenario = await connectorScenario();
    await scenario.bind("alice", "work-account");
    const subscribe = (user: string, key: string, triggerId = "gmail.on_message_received") =>
      scenario.call(user, "POST", "/accounts/work-account/trigger-subscriptions", {
        triggerId,
        config: { readStatus: "All" },
        idempotencyKey: key,
        intervalSeconds: 1800,
      });

    const first = await subscribe("alice", "key-1");
    expect(first).toMatchObject({
      status: 200,
      data: {
        created: true,
        subscription: {
          accountId: "work-account",
          triggerId: "gmail.on_message_received",
          config: { readStatus: "All" },
          gateway: { status: "active", pauseReason: null },
        },
      },
    });
    const { id } = (first.data as { subscription: { id: string } }).subscription;
    // A second use shares the subscription, so the gateway never sends an email twice.
    expect(await subscribe("alice", "key-2")).toMatchObject({
      status: 200,
      data: { created: false, subscription: { id } },
    });
    expect([...scenario.gateway.triggerSubscriptions.keys()]).toEqual([id]);
    expect(await subscribe("bob", "key-3")).toMatchObject({
      status: 404,
      data: { code: "ACCOUNT_NOT_FOUND" },
    });
    expect(await subscribe("alice", "key-4", "slack.on_message")).toMatchObject({
      status: 400,
      data: { code: "TRIGGER_SERVICE_MISMATCH" },
    });

    expect(
      await scenario.call("alice", "PATCH", `/trigger-subscriptions/${id}`, { status: "paused" }),
    ).toMatchObject({
      status: 200,
      data: { gateway: { status: "paused", pauseReason: "manual" } },
    });
    expect(
      await scenario.call("bob", "PATCH", `/trigger-subscriptions/${id}`, { status: "active" }),
    ).toMatchObject({ status: 404, data: { code: "SUBSCRIPTION_NOT_FOUND" } });
    expect(
      await scenario.call("alice", "PATCH", `/trigger-subscriptions/${id}`, {
        intervalSeconds: 300,
      }),
    ).toMatchObject({ status: 200, data: { gateway: { intervalSeconds: 300 } } });
    // Below the trigger's minimum, which the gateway refuses.
    expect(
      await scenario.call("alice", "PATCH", `/trigger-subscriptions/${id}`, {
        intervalSeconds: 60,
      }),
    ).toMatchObject({ status: 409, data: { code: "TRIGGER_UPDATE_REFUSED" } });
    expect(
      (await scenario.call("alice", "GET", "/accounts/work-account/trigger-subscriptions")).data,
    ).toMatchObject({ subscriptions: [{ id, gateway: { status: "paused" } }] });

    expect(await scenario.call("bob", "DELETE", `/trigger-subscriptions/${id}`)).toEqual({
      status: 200,
      data: { deleted: false },
    });
    expect(await scenario.call("alice", "DELETE", `/trigger-subscriptions/${id}`)).toEqual({
      status: 200,
      data: { deleted: true },
    });
    // The gateway deletes after the commit.
    await drainDurableHooks(scenario.fragment);
    assert(scenario.gateway.triggerSubscriptions.size === 0);
    expect(
      (await scenario.call("alice", "GET", "/accounts/work-account/trigger-subscriptions")).data,
    ).toEqual({ subscriptions: [] });
  });

  test("the gateway's refusal to subscribe names its reason and stores nothing", async () => {
    const scenario = await connectorScenario();
    await scenario.bind("alice", "work-account");
    scenario.gateway.control.triggerDeliveryUnavailable = true;
    const refused = await scenario.call(
      "alice",
      "POST",
      "/accounts/work-account/trigger-subscriptions",
      {
        triggerId: "gmail.on_message_received",
        config: {},
        idempotencyKey: "key-1",
        intervalSeconds: null,
      },
    );
    assert(refused.status === 409);
    expect(refused.data).toMatchObject({ code: "TRIGGER_SUBSCRIPTION_REFUSED" });
    expect(JSON.stringify(refused.data)).toContain("trigger_delivery_unavailable");
    expect(
      (await scenario.call("alice", "GET", "/accounts/work-account/trigger-subscriptions")).data,
    ).toEqual({ subscriptions: [] });
  });

  test("a signed delivery is recorded once for its subscription's account, and the rest are acknowledged", async () => {
    const scenario = await connectorScenario();
    await scenario.bind("alice", "work-account");
    const subscribed = await scenario.call(
      "alice",
      "POST",
      "/accounts/work-account/trigger-subscriptions",
      {
        triggerId: "gmail.on_message_received",
        config: {},
        idempotencyKey: "key-1",
        intervalSeconds: null,
      },
    );
    const { id } = (subscribed.data as { subscription: { id: string } }).subscription;
    const delivery = await scenario.gateway.triggerDelivery(id, message, "evt_1");

    expect(await scenario.deliver(delivery)).toEqual({ status: 200, data: { recorded: true } });
    // OOMOL retries under the same envelope ID.
    expect(await scenario.deliver(delivery)).toEqual({ status: 200, data: { recorded: false } });
    expect(await scenario.triggerEvents()).toEqual([
      {
        eventId: "evt_1",
        createdAt: expect.any(Number),
        subscriptionId: id,
        triggerId: "gmail.on_message_received",
        account: {
          id: "work-account",
          externalUserId: "alice",
          projectId: "project-1",
          providerConfigId: "gmail-provider",
          connectionName: "work",
          service: "gmail",
        },
        payload: message,
      },
    ]);

    // Anyone can reach the endpoint, so only the signature lets a delivery in.
    expect(
      await scenario.deliver({ ...delivery, body: delivery.body.replace("Invoice", "Refund") }),
    ).toMatchObject({ status: 401, data: { code: "INVALID_SIGNATURE" } });
    expect(
      await scenario.deliver({ ...delivery, headers: { "content-type": "application/json" } }),
    ).toMatchObject({ status: 401, data: { code: "INVALID_SIGNATURE" } });

    // A late delivery after unsubscribing is acknowledged, so the gateway stops retrying it.
    const late = await scenario.gateway.triggerDelivery(id, message, "evt_2");
    await scenario.call("alice", "DELETE", `/trigger-subscriptions/${id}`);
    expect(await scenario.deliver(late)).toEqual({ status: 200, data: { recorded: false } });
    expect(await scenario.triggerEvents()).toHaveLength(1);
  });

  test("disconnecting an account deletes its subscriptions at the gateway", async () => {
    const scenario = await connectorScenario();
    await scenario.bind("alice", "work-account");
    await scenario.call("alice", "POST", "/accounts/work-account/trigger-subscriptions", {
      triggerId: "gmail.on_message_received",
      config: {},
      idempotencyKey: "key-1",
      intervalSeconds: null,
    });
    const query = new URLSearchParams({
      projectId: "project-1",
      providerConfigId: "gmail-provider",
      connectionName: "work",
    });
    expect(await scenario.call("alice", "DELETE", `/connections/by-name?${query}`)).toEqual({
      status: 200,
      data: { deleted: true },
    });
    await drainDurableHooks(scenario.fragment);
    assert(scenario.gateway.triggerSubscriptions.size === 0);
  });
});
