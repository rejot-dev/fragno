import { vi } from "vitest";

import { env as workerEnv } from "@fragno-private/fake-cloudflare/cloudflare-workers";
import { FakeDurableObjectNamespace } from "@fragno-private/fake-cloudflare/durable-objects";
import type { RouteConfigEntry } from "@react-router/dev/routes";
import {
  createStaticHandler,
  RouterContextProvider,
  type RouteObject,
  type StaticHandler,
} from "react-router";

import { FakeBackoffice } from "@fragno-private/fake-leyway";

import routeConfig from "../app/routes";
import { Auth } from "../workers/auth/auth";
import { BACKOFFICE_ACTIONS_PATH, handleBackofficeAction } from "../workers/backoffice/actions";
import { AGENT_PACKAGE } from "../workers/backoffice/agent-package";
import {
  AGENT_PACKAGE_LISTING_ID,
  agentPackageRelease,
  type AgentPackage,
} from "../workers/backoffice/agent-package-release";
import { CRM_APP_SLUG, REQUESTED_PERMISSIONS } from "../workers/backoffice/connection";
import { Crm } from "../workers/crm/crm";

const CRM_ORIGIN = "https://crm.test";
const BACKOFFICE_ORIGIN = "https://leyway.test";
const MAX_REDIRECTS = 10;
const PASSWORD = "correct horse battery staple";

type RouteModule = { loader?: RouteObject["loader"]; action?: RouteObject["action"] };

const routeModules = import.meta.glob<RouteModule>(
  ["../app/**/*.{ts,tsx}", "!../app/**/*.test.{ts,tsx}"],
  { eager: true },
);

/** Route IDs are the route's file without its extension, as React Router names them. */
function toRouteObjects(entries: RouteConfigEntry[]): RouteObject[] {
  return entries.map((entry) => {
    const module = routeModules[`../app/${entry.file}`];
    if (!module) {
      throw new Error(`Route module app/${entry.file} was not found.`);
    }
    const route = {
      id: entry.id ?? entry.file.replace(/\.tsx?$/u, ""),
      path: entry.path,
      loader: module.loader,
      action: module.action,
    };
    return entry.index
      ? { ...route, index: true }
      : { ...route, children: toRouteObjects(entry.children ?? []) };
  });
}

/** The CRM's routes under its root, served as React Router's server serves them. */
const routes: StaticHandler = createStaticHandler([
  { id: "root", path: "", children: toRouteObjects(routeConfig) },
]);

/**
 * A page as the browser received it, after following the CRM's redirects. A redirect to another
 * origin, such as Leyway's install page, stops there: `path` is that absolute URL.
 */
export type ScenarioPage = {
  path: string;
  status: number;
  /** Each matched route's loader data, by route ID, e.g. `settings/leyway`. */
  loaderData: Record<string, unknown>;
  /** The submitted route's action data, when the action answered without redirecting. */
  actionData: unknown;
  /** What a route threw, e.g. a 404 response's text. */
  error: string | null;
};

/** One person's browser: cookies, Better Auth through the Auth object, and the CRM's pages. */
export class ScenarioBrowser {
  readonly #scenario: CrmScenario;
  readonly #cookies = new Map<string, string>();

  constructor(scenario: CrmScenario) {
    this.#scenario = scenario;
  }

  get cookie(): string {
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  /** A request to Better Auth's endpoints, as the browser's auth client sends it. */
  async auth(
    path: string,
    init: { method?: "GET" | "POST"; body?: unknown } = {},
  ): Promise<Response> {
    const request = new Request(new URL(path, CRM_ORIGIN), {
      method: init.method ?? "GET",
      headers: {
        cookie: this.cookie,
        origin: CRM_ORIGIN,
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: "manual",
    });
    const response = await this.#scenario.env.AUTH.getByName("auth").fetch(request);
    this.#keepCookies(response);
    return response;
  }

  async navigate(path: string): Promise<ScenarioPage> {
    return await this.#request(
      new Request(new URL(path, CRM_ORIGIN), { headers: { cookie: this.cookie } }),
    );
  }

  /** Submits a form on the page at `path`, as React Router's `<Form method="post">` does. */
  async submit(path: string, form: Record<string, string>): Promise<ScenarioPage> {
    return await this.#request(
      new Request(new URL(path, CRM_ORIGIN), {
        method: "POST",
        headers: { cookie: this.cookie, origin: CRM_ORIGIN },
        body: new URLSearchParams(form),
      }),
    );
  }

  /**
   * The person, signed in to Leyway as `backofficeEmail`, links that account from the Leyway
   * settings page and approves it on Leyway's consent page, or denies it. Returns the settings page
   * they come back to.
   */
  async linkBackofficeAccount(
    backofficeEmail: string,
    decision: "approve" | "deny" = "approve",
  ): Promise<ScenarioPage> {
    const started = await this.auth("/api/auth/link-social", {
      method: "POST",
      body: {
        provider: "backoffice",
        callbackURL: "/settings/leyway",
        errorCallbackURL: "/settings/leyway?link=failed",
      },
    });
    if (!started.ok) {
      throw new Error(`Linking did not start: HTTP ${started.status} ${await started.text()}`);
    }
    const { url } = await started.json<{ url: string }>();
    const callback = new URL(
      decision === "approve"
        ? this.#scenario.backoffice.completeSignIn(url, backofficeEmail)
        : this.#scenario.backoffice.denySignIn(url, backofficeEmail),
    );
    const returned = await this.auth(callback.pathname + callback.search);
    if (returned.status !== 302) {
      throw new Error(`Linking failed: HTTP ${returned.status} ${await returned.text()}`);
    }
    return await this.navigate(returned.headers.get("location")!);
  }

  /**
   * The admin connects the CRM from the Leyway settings page, and Leyway's install page completes
   * as `install` says: `backofficeEmail` installs it in `organization` granting what it requests,
   * or less, or cancels. Returns the settings page they come back to.
   */
  async connect(
    install:
      | {
          backofficeEmail: string;
          organization: string;
          grantedPermissions?: { namespace: string; permission: string }[];
        }
      | "cancel",
  ): Promise<ScenarioPage> {
    const started = await this.submit("/settings/leyway", { intent: "connect" });
    const installUrl = started.path;
    if (!installUrl.startsWith(BACKOFFICE_ORIGIN)) {
      throw new Error(`Connecting did not reach Leyway: ${JSON.stringify(started)}`);
    }
    const returned = new URL(
      install === "cancel"
        ? this.#scenario.backoffice.cancelInstall(installUrl)
        : this.#scenario.backoffice.completeInstall(installUrl, {
            email: install.backofficeEmail,
            organization: install.organization,
            grantedPermissions: install.grantedPermissions ?? REQUESTED_PERMISSIONS,
          }),
    );
    return await this.navigate(returned.pathname + returned.search);
  }

  async #request(request: Request): Promise<ScenarioPage> {
    let current = request;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const result = await routes.query(current, { requestContext: new RouterContextProvider() });
      if (result instanceof Response) {
        this.#keepCookies(result);
        const location = result.headers.get("location");
        if (location === null) {
          throw new Error(`${current.url} answered HTTP ${result.status} without a page.`);
        }
        const next = new URL(location, CRM_ORIGIN);
        if (next.origin !== CRM_ORIGIN) {
          return {
            path: next.toString(),
            status: result.status,
            loaderData: {},
            actionData: undefined,
            error: null,
          };
        }
        current = new Request(next, { headers: { cookie: this.cookie } });
        continue;
      }
      const url = new URL(current.url);
      const [error] = Object.values(result.errors ?? {});
      return {
        path: url.pathname + url.search,
        status: result.statusCode,
        loaderData: result.loaderData,
        actionData: result.actionData === null ? undefined : Object.values(result.actionData)[0],
        error:
          error === undefined
            ? null
            : typeof error === "object" && error !== null && "data" in error
              ? String(error.data)
              : String(error),
      };
    }
    throw new Error(`${request.url} redirected more than ${MAX_REDIRECTS} times.`);
  }

  #keepCookies(response: Response): void {
    for (const header of response.headers.getSetCookie()) {
      const [pair, ...attributes] = header.split(";");
      const separator = pair.indexOf("=");
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      const expired = attributes.some((attribute) => /^\s*max-age=0\s*$/iu.test(attribute));
      if (expired || value === "") {
        this.#cookies.delete(name);
      } else {
        this.#cookies.set(name, value);
      }
    }
  }
}

/** What the CRM answered an action: its JSON body, or `{ message }` when it refused. */
export type ActionAnswer = { status: number; body: unknown };

/** Someone's Leyway agent, or an automation, calling the CRM's actions in an organization. */
export class ScenarioAgent {
  readonly #scenario: CrmScenario;
  readonly #caller: { actor: { email: string } | "installation"; organization: string };

  constructor(
    scenario: CrmScenario,
    caller: { actor: { email: string } | "installation"; organization: string },
  ) {
    this.#scenario = scenario;
    this.#caller = caller;
  }

  async call(actionId: string, input: unknown): Promise<ActionAnswer> {
    return await this.send(await this.request(actionId, input));
  }

  /** The signed request for an action, to send later or tamper with. */
  async request(actionId: string, input: unknown): Promise<Request> {
    return await this.#scenario.backoffice.actionRequest({
      ...this.#caller,
      project: null,
      endpointUrl: new URL(BACKOFFICE_ACTIONS_PATH, CRM_ORIGIN).toString(),
      body: { type: "action", actionId, input },
    });
  }

  async send(request: Request): Promise<ActionAnswer> {
    const response = await handleBackofficeAction(request, this.#scenario.env);
    return { status: response.status, body: await response.json() };
  }
}

/** The CRM's bindings and a third-party Leyway, all in this process. */
export class CrmScenario {
  readonly backoffice = new FakeBackoffice({
    origin: BACKOFFICE_ORIGIN,
    app: {
      slug: CRM_APP_SLUG,
      origin: CRM_ORIGIN,
      callbackPath: "/api/auth/callback/backoffice",
      trust: { kind: "third-party", requestedPermissions: REQUESTED_PERMISSIONS },
    },
  });
  readonly env: CloudflareEnv;
  readonly #bindings: Record<"AUTH" | "CRM", FakeDurableObjectNamespace<object, CloudflareEnv>>;
  /** The package the CRM shipped before the scenario deployed another, restored when it ends. */
  #shippedAgentPackage: AgentPackage | null = null;

  constructor() {
    const vars = {
      BETTER_AUTH_SECRET: "scenario-secret-at-least-thirty-two-characters",
      CRM_BASE_URL: CRM_ORIGIN,
      BACKOFFICE_BASE_URL: BACKOFFICE_ORIGIN,
      BACKOFFICE_OAUTH_CLIENT_ID: this.backoffice.client.id,
      BACKOFFICE_OAUTH_CLIENT_SECRET: this.backoffice.client.secret,
    };
    const env = { ...vars } as unknown as CloudflareEnv;
    const bindings = {
      AUTH: new FakeDurableObjectNamespace(Auth, env),
      // The CRM delivers its outbox from its alarm, which Cloudflare runs as soon as it is due.
      CRM: new FakeDurableObjectNamespace(Crm, env, { runDueAlarmsAfterCalls: true }),
    };
    this.#bindings = bindings;
    // The fakes serve the same calls as Cloudflare's namespaces; their types differ.
    this.env = Object.assign(
      env,
      bindings as unknown as Pick<CloudflareEnv, keyof typeof bindings>,
    );
    this.#publish(AGENT_PACKAGE);
  }

  /** Leyway's administrator publishes the CRM's agent package, as `backoffice:connect` does. */
  #publish(agentPackage: AgentPackage): void {
    const release = agentPackageRelease(agentPackage, this.backoffice.appId);
    this.backoffice.admin.publishAppPackage({
      listingId: AGENT_PACKAGE_LISTING_ID,
      version: release.version,
      files: release.files,
    });
  }

  /**
   * The CRM deploys a release shipping this agent package: `backoffice:connect` publishes it, then
   * the `Crm` object starts again with the release's code. The package the CRM shipped before
   * returns when the scenario ends.
   */
  deploy(agentPackage: AgentPackage): void {
    this.#publish(agentPackage);
    this.#shippedAgentPackage ??= { ...AGENT_PACKAGE };
    Object.assign(AGENT_PACKAGE, agentPackage);
    this.#bindings.CRM.restart();
  }

  browser(): ScenarioBrowser {
    return new ScenarioBrowser(this);
  }

  /** Someone creates a CRM account; the first one administers the CRM. Returns their browser. */
  async signUp(email: string, name: string): Promise<ScenarioBrowser> {
    const browser = this.browser();
    const response = await browser.auth("/api/auth/sign-up/email", {
      method: "POST",
      body: { email, name, password: PASSWORD },
    });
    if (!response.ok) {
      throw new Error(
        `${email} could not sign up: HTTP ${response.status} ${await response.text()}`,
      );
    }
    return browser;
  }

  /**
   * A Leyway organization, `acme`, owned by Grace, who also has a Leyway account of her own, as do
   * the other people the scenario names. Grace administers the CRM, which nobody connected yet.
   */
  async company(): Promise<{ grace: ScenarioBrowser }> {
    this.backoffice.addUser({ email: "grace@leyway.test", name: "Grace Hopper" });
    this.backoffice.admin.createOrganization("Acme", ["grace@leyway.test"]);
    const grace = await this.signUp("grace@acme.test", "Grace Hopper");
    return { grace };
  }

  /** Someone's Leyway agent, or an automation, in the organization at `organization`. */
  agent(actor: { email: string } | "installation", organization: string): ScenarioAgent {
    return new ScenarioAgent(this, { actor, organization });
  }

  /** Fires every object's alarm that is due by now, as the runtime does once time has passed. */
  async runDueAlarms(): Promise<void> {
    for (const namespace of Object.values(this.#bindings)) {
      // oxlint-disable-next-line no-await-in-loop
      await namespace.runDueAlarms(Date.now());
    }
  }

  /** Moves every clock forward: sessions, tokens, and retries. */
  advanceTime(ms: number): void {
    vi.setSystemTime(Date.now() + ms);
  }

  /** Requests leaving the CRM: Leyway's origin reaches the fake, anything else fails. */
  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    if (new URL(request.url).origin === BACKOFFICE_ORIGIN) {
      return await this.backoffice.fetch(request);
    }
    throw new Error(`Scenario blocked a request to ${request.url}.`);
  };

  close(): void {
    for (const namespace of Object.values(this.#bindings)) {
      namespace.close();
    }
    if (this.#shippedAgentPackage) {
      Object.assign(AGENT_PACKAGE, this.#shippedAgentPackage);
    }
  }
}

/**
 * Runs `steps` against a fresh CRM and Leyway. The CRM's code reads the bindings from
 * `cloudflare:workers`, calls Leyway with the global `fetch`, and reads the time from `Date`, so all
 * three belong to this scenario until it ends.
 */
export async function runCrmScenario(
  steps: (scenario: CrmScenario) => Promise<void>,
): Promise<void> {
  const scenario = new CrmScenario();
  const originalFetch = globalThis.fetch;
  Object.assign(workerEnv, scenario.env);
  globalThis.fetch = scenario.fetch;
  // Only the date is faked; it stands still unless the scenario advances it. Timers stay real.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  try {
    await steps(scenario);
  } finally {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(workerEnv)) {
      delete workerEnv[key];
    }
    scenario.close();
  }
}
