import type { IntegrationOverview } from "@leyway/api/v0/integrations";
import { IconButton } from "@leyway/design-system/controls/button";
import { IntegrationCatalog } from "@leyway/design-system/controls/integration-catalog";
import type { IntegrationCatalogIcon } from "@leyway/design-system/controls/integration-icon";
import { InlineAlert } from "@leyway/design-system/feedback/inline-alert";
import { PaneMessage, PaneSpinner } from "@leyway/design-system/feedback/pane-message";
import { Icon, type IconName } from "@leyway/design-system/icon";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import { useEffect, useRef, useState } from "react";
import {
  data,
  Form,
  Outlet,
  redirect,
  useNavigation,
  useParams,
  useRevalidator,
  type RouterContextProvider,
  type ShouldRevalidateFunctionArgs,
} from "react-router";

import {
  backofficePageBleedClassName,
  backofficePageBodyClassName,
} from "@/components/backoffice/page-body";
import { SECTION_ICONS } from "@/components/backoffice/section-icons";
import { useAutomationRead, useCurrentAutomationReplica } from "@/fragno/automation/lofi/replica";
import { MAIN_PI_AGENT_NAME } from "@/fragno/pi/agent/pi-agent-name";
import {
  integrationConnectionKind,
  presentedConnectionName,
  type IntegrationConnectionKind,
  type IntegrationConnectionRecord,
} from "@/fragno/runtime-tools/families/integrations/integration-connections";
import {
  getBackofficeShellRequest,
  requireRouteScope,
  requireScopeSelection,
} from "@/layouts/backoffice-shell-request.server";
import { requestAppOrigin } from "@/worker-runtime/request-app-origin.server";

import { assistantRequest } from "../agents/assistant-request";
import { submitPiManagerPrompt } from "../agents/data";
import { shouldRevalidateWithinScope } from "../scope-revalidation";
import type { Route } from "./+types/connect";
import {
  connectionMethodLabels,
  type ConnectSourceContext,
  type SourceConnection,
} from "./connect-source";
import {
  catalogProviderAddress,
  connectIntegrations,
  listConnectionStates,
  listConnectorProviders,
} from "./connect.server";
import { ProviderReturnNotice } from "./connection-display";
import { integrationsConnectPath } from "./connection-paths";
import { integrationIconUrl } from "./integration-icon";
import { NativeServices } from "./native-services";
import { WORKING_CATALOG_PROVIDERS } from "./working-catalog-providers";

/** Built-in services publish no logo, so each gets a symbol for what it is. */
const BUILT_IN_SYMBOLS: Record<string, IconName> = {
  api: "globe",
  app: "grid",
  github: "github",
  mcp: "cpu",
  resend: "mail",
  telegram: "send",
  webhook: "zap",
};

/**
 * Leads the catalog with every source the scope has a connection to, ready or not. The scope's
 * connection events name them, so they show before the sources and the Connector's catalog
 * answer, and keep their places once those do.
 */
const CONFIGURED = { id: "configured", label: "Configured" };

/**
 * Follows Configured with every service Leyway connects natively, built in or configured in the
 * Connector, ahead of the catalog's providers it cannot connect yet.
 */
const POPULAR = { id: "popular", label: "Popular" };

/** Configured sources whose address names no service the catalog lists, such as an internal API. */
const CUSTOM = { id: "custom", label: "Custom" };

const LEADING_CATEGORY_IDS = [CONFIGURED.id, POPULAR.id];

/** Kinds whose addresses are chosen by whoever sets them up, so they name no service of their own. */
const ADDRESSED_KINDS: readonly IntegrationConnectionKind[] = ["api", "mcp", "webhook"];

/**
 * A source the scope has connections to, which Configured lists, and the API connection the agent
 * set it up at, which it opens on unless it signs in through the Connector, or null.
 */
type ConfiguredSource = {
  id: string;
  connections: SourceConnection[];
  apiConnectionId: string | null;
};

/**
 * The sources the scope has connections to, by ID, from each connection's latest event: a
 * disconnected connection is gone, and any other is configured, ready or not, such as a Connector
 * name waiting on its sign-in. API, MCP, and webhook connections report their mechanism as their
 * service, so their address's slug names the source instead: `mcp#linear` and `api#linear` both
 * belong to Linear.
 */
function configuredSources(records: readonly IntegrationConnectionRecord[]): ConfiguredSource[] {
  const byId = new Map<string, SourceConnection[]>();
  for (const record of records) {
    if (record.state === "disconnected") {
      continue;
    }
    const id = ADDRESSED_KINDS.includes(record.kind)
      ? record.connectionId.slice(record.connectionId.indexOf("#") + 1)
      : record.service;
    byId.set(id, [
      ...(byId.get(id) ?? []),
      {
        connectionId: record.connectionId,
        // Events recorded before they carried labels name no connection.
        name: record.name ?? record.displayName,
        kind: record.kind,
        ready: record.state === "ready",
        profile: record.profile,
      },
    ]);
  }
  return [...byId]
    .map(([id, connections]) => {
      const address = catalogProviderAddress(id);
      const apiConnectionId = connections.some((connection) => connection.connectionId === address)
        ? address
        : null;
      return { id, connections, apiConnectionId };
    })
    .sort((left, right) => left.id.localeCompare(right.id));
}

/** The address a Connector service signs in under, or null for a service the agent sets up. */
function connectorSetupTarget(service: IntegrationOverview): string | null {
  const [target] = service.setupTargets;
  return target && integrationConnectionKind(target.connectionId) === "connector"
    ? target.connectionId
    : null;
}

/**
 * Where a source opens in the catalog, on its target. Not `?connection=`: that marks a provider's
 * return, which this page's loader redirects here from.
 */
function connectSourcePath(
  connectPath: string,
  source: { id: string; target: string | null },
): string {
  const path = `${connectPath}/${encodeURIComponent(source.id)}`;
  return source.target === null
    ? path
    : `${path}?${new URLSearchParams({ target: source.target })}`;
}

/**
 * The page renders at once with the sources the scope has configured, which its Automations
 * object knows, and streams the catalog, which the sources and the Connector's gateway can hold up.
 * The catalog is read once: opening and closing a source only loads the open source's route.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const selectedScope = requireScopeSelection(context);

  // A provider's return names the connection it confirmed; its service opens again. A redirect
  // cannot follow a streamed page, so only a return waits for discovery.
  const returned = new URL(request.url).searchParams.get("connection");
  if (returned !== null) {
    const services = await connectIntegrations(context).discover();
    const owner = services.find((candidate) =>
      candidate.setupTargets.some((target) => target.connectionId === returned),
    );
    const connectPath = integrationsConnectPath(selectedScope);
    throw redirect(
      owner
        ? connectSourcePath(connectPath, { id: owner.id, target: connectorSetupTarget(owner) })
        : connectPath,
    );
  }

  const states = await listConnectionStates(context);
  const configured = configuredSources(states);
  return {
    selectedScope,
    configured,
    connectionsVersion: connectionsVersion(states),
    catalog: readCatalog(context, configured),
  };
}

/**
 * What the sources and the Connector's catalog say of every source the scope can connect: the
 * services the sources discover, and the catalog's providers the agent sets up with an API key or
 * the scope configured. Discovery already lists the providers configured in the Connector, and
 * built-in services such as GitHub win.
 */
async function readCatalog(
  context: Readonly<RouterContextProvider>,
  configured: readonly ConfiguredSource[],
) {
  const [services, providers] = await Promise.all([
    connectIntegrations(context).discover(),
    listConnectorProviders(context),
  ]);
  const discovered = new Set(services.map((service) => service.id));
  const configuredIds = new Set(configured.map((source) => source.id));
  return {
    services: services.map((service) => ({
      ...service,
      iconUrl: service.iconUrl === null ? null : integrationIconUrl(service.iconUrl),
      target: connectorSetupTarget(service),
    })),
    providers: providers
      .filter(
        (provider) =>
          !discovered.has(provider.service) &&
          (setsUpAsApiIntegration(provider) || configuredIds.has(provider.service)),
      )
      .map((provider) => ({
        id: provider.service,
        label: provider.displayName,
        // Catalog descriptions are phrases without a closing period.
        description: provider.description ? provider.description.replace(/\.?$/, ".") : "",
        iconUrl: provider.iconUrl === null ? null : integrationIconUrl(provider.iconUrl),
        categories: provider.categories.map(({ id, displayName }) => ({
          id,
          label: displayName,
        })),
      })),
  };
}

type Catalog = Awaited<ReturnType<typeof readCatalog>>;

/** A source as the page lists it, with its card and where it opens. */
type ListedSource = {
  id: string;
  label: string;
  /**
   * What the catalog calls it, or null for a custom source. Requests to the agent use no other
   * name: a custom source's label can be its server's own words, which the agent would read as the
   * person's.
   */
  catalogName: string | null;
  description: string;
  icon: IntegrationCatalogIcon;
  categories: readonly { id: string; label: string }[];
  connections: readonly SourceConnection[];
  /** Where the source opens: a Connector service's sign-in address, or its API connection. */
  target: string | null;
  /** The API connection the agent set the source up at, or null. */
  apiConnectionId: string | null;
};

/** Names start with a capital, also those a source or a person gave in lower case, like `gmail`. */
function capitalized(name: string): string {
  return name.charAt(0).toLocaleUpperCase() + name.slice(1);
}

/**
 * Every source the page lists: the configured ones first, by ID, then the catalog's others, by
 * name. A configured source the catalog does not list is a custom one, named by its first
 * connection. Until the catalog arrives, each configured source is named by its ID; once it does,
 * its card takes the catalog's name, logo, and description in place, as Configured sorts by ID. Only
 * a custom source shows how its service presents itself: any server can be set up at an address
 * that names a source the catalog lists, and must not change how that source looks.
 */
function listSources(
  configured: readonly ConfiguredSource[],
  catalog: Catalog | null,
): ListedSource[] {
  const configuredById = new Map(configured.map((source) => [source.id, source]));
  const catalogued = new Map<string, ListedSource>();
  for (const service of catalog?.services ?? []) {
    // Built-in sources are discovered before the Connector's, and win a shared ID.
    if (catalogued.has(service.id)) {
      continue;
    }
    catalogued.set(service.id, {
      id: service.id,
      label: capitalized(service.label),
      catalogName: capitalized(service.label),
      description: service.description,
      icon: service.iconUrl
        ? { kind: "image", url: service.iconUrl }
        : { kind: "symbol", name: BUILT_IN_SYMBOLS[service.id] ?? "box" },
      categories: [POPULAR, ...service.categories],
      connections: configuredById.get(service.id)?.connections ?? [],
      target: service.target,
      apiConnectionId: configuredById.get(service.id)?.apiConnectionId ?? null,
    });
  }
  for (const provider of catalog?.providers ?? []) {
    const configuredProvider = configuredById.get(provider.id);
    catalogued.set(provider.id, {
      id: provider.id,
      label: capitalized(provider.label),
      catalogName: capitalized(provider.label),
      description: provider.description,
      icon: provider.iconUrl
        ? { kind: "image", url: provider.iconUrl }
        : { kind: "symbol", name: "box" },
      categories: provider.categories,
      connections: configuredProvider?.connections ?? [],
      target: configuredProvider?.apiConnectionId ?? null,
      apiConnectionId: configuredProvider?.apiConnectionId ?? null,
    });
  }
  const configuredListed = configured.map(({ id, connections, apiConnectionId }): ListedSource => {
    const listed = catalogued.get(id);
    if (listed) {
      return { ...listed, categories: [CONFIGURED, ...listed.categories] };
    }
    const [first] = connections;
    // Until the catalog arrives, whether it lists the source is unknown.
    const profile = catalog === null ? null : first.profile;
    return {
      id,
      label: capitalized(
        catalog === null ? id : presentedConnectionName(first, profile?.title ?? null),
      ),
      catalogName: null,
      // The addresses stay, so a search finds the source by them.
      description: [profile?.description?.replace(/\.?$/, "."), describeConnections(connections)]
        .filter(Boolean)
        .join(" "),
      icon: profile?.icon
        ? { kind: "published", ...profile.icon, fallback: "tool" }
        : { kind: "symbol", name: "tool" },
      categories: catalog === null ? [CONFIGURED] : [CONFIGURED, CUSTOM],
      connections,
      target: apiConnectionId,
      apiConnectionId,
    };
  });
  const others = [...catalogued.values()]
    .filter((source) => !configuredById.has(source.id))
    .sort((left, right) => left.label.localeCompare(right.label));
  return [...configuredListed, ...others];
}

type ConnectRead = Awaited<ReturnType<typeof loader>>;

/** A read whose catalog arrived. */
type LastRead = Omit<ConnectRead, "catalog"> & { catalog: Catalog };

/**
 * Each scope's last read whose catalog arrived, by the scope's key, so returning to Connect from
 * another section shows it at once instead of waiting again on discovery and the Connector's
 * gateway.
 */
const lastReads = new Map<string, LastRead>();

/** The key of the scope whose Connect is showing, or null. */
let showingScopeKey: string | null = null;

function scopeKey(params: { scopeKind?: string; scopeId?: string }): string {
  return `${params.scopeKind}/${params.scopeId}`;
}

function useShowing(key: string) {
  useEffect(() => {
    showingScopeKey = key;
    return () => {
      if (showingScopeKey === key) {
        showingScopeKey = null;
      }
    };
  }, [key]);
}

/**
 * Returning to a scope's Connect shows its last read and reads nothing: discovery and the
 * Connector's gateway are slow, and their catalog rarely changes. A connection that changed
 * meanwhile reaches the scope's replica, whose check then reads the page again. Once the page
 * shows, every read goes to the server, as does a provider's return, which the loader redirects.
 */
export async function clientLoader({ request, params, serverLoader }: Route.ClientLoaderArgs) {
  const key = scopeKey(params);
  const last = lastReads.get(key);
  if (
    last === undefined ||
    showingScopeKey === key ||
    new URL(request.url).searchParams.has("connection")
  ) {
    return serverLoader();
  }
  return { ...last, catalog: Promise.resolve(last.catalog) };
}

/**
 * Opening a source keeps the catalog. Closing one, or submitting a form, reads it again for its
 * statuses: the agent may have connected the source meanwhile, in the drawer beside it.
 */
export function shouldRevalidate(args: ShouldRevalidateFunctionArgs): boolean {
  // A sign-in check reads the page again only once it confirmed the account.
  if (args.formData?.get("intent") === "check") {
    return (
      typeof args.actionResult === "object" &&
      args.actionResult !== null &&
      "signIn" in args.actionResult &&
      args.actionResult.signIn === "ready"
    );
  }
  const closesSource =
    args.currentParams.source !== undefined && args.nextParams.source === undefined;
  // Reading the page again where it is, as when a connection changes, reads the catalog too.
  const readsAgain = args.currentUrl.href === args.nextUrl.href;
  return closesSource || readsAgain
    ? args.defaultShouldRevalidate
    : shouldRevalidateWithinScope(args);
}

/**
 * Which state of the scope's connections a catalog was read in. Each change is a new event, so the
 * latest event of every connection marks it; the replica's connections fold the same events.
 */
function connectionsVersion(
  records: readonly Pick<IntegrationConnectionRecord, "connectionId" | "eventId" | "profile">[],
) {
  return records
    .map(({ connectionId, eventId, profile }) => `${connectionId} ${eventId} ${profile?.eventId}`)
    .sort()
    .join("\n");
}

/**
 * Reads the page again whenever the scope's connections differ from those the catalog was read in,
 * such as one the agent sets up in the drawer beside it. Connection events reach the scope's
 * replica; the catalog itself comes from the sources, which the replica cannot read.
 */
function useReadAgainOnConnectionChange(readIn: string) {
  const { replica, caughtUp } = useCurrentAutomationReplica();
  const connections = useAutomationRead(replica, "integrationConnections", undefined);
  const revalidator = useRevalidator();
  // A replica still catching up has not reached the state the catalog was read in.
  const latest =
    caughtUp && connections.status === "ready" ? connectionsVersion(connections.data) : null;
  // The replica follows the server, so the catalog can be read in a state the replica has not
  // reached yet; each state the replica reaches asks for the catalog once.
  const requested = useRef<string | null>(null);
  useEffect(() => {
    if (latest === null || latest === readIn || latest === requested.current) {
      return;
    }
    requested.current = latest;
    void revalidator.revalidate();
  }, [latest, readIn, revalidator]);
}

/**
 * Whether the agent can set up a catalog provider the project has not configured, as Leyway's own
 * API integration holding its key or credentials. A provider that only signs in with OAuth needs
 * its OAuth configured in Oomol first, after which discovery lists it, so until then it is hidden.
 * So is one whose auth the API integration cannot express yet, such as per-request signing.
 */
function setsUpAsApiIntegration(provider: {
  service: string;
  authTypes: readonly string[];
}): boolean {
  return (
    WORKING_CATALOG_PROVIDERS.has(provider.service) &&
    provider.authTypes.some((type) => ["api_key", "custom_credential", "no_auth"].includes(type))
  );
}

/**
 * Asks the agent to look into a source that is already connected, named by its integration or, for
 * a catalog provider, by its API connection. It only reports, because the person may just be
 * curious; fixing waits for their go-ahead.
 */
function investigatePrompt(source: ListedSource): string {
  return `Investigate my ${connectionSubject(source)} in this scope. Follow the configuring-integrations skill: inspect its configuration and authorization with integrations.get, prove it still has access with integrations.verify or one read-only request, and tell me what works and what I should fix. Change nothing without asking me.`;
}

/**
 * Asks the agent to show a connected source's settings as a block in its reply and ask whether any
 * should change. The person reads this message in the conversation, so how to show them, and the
 * question, are left to the configuring-integrations skill.
 */
function settingsPrompt(source: ListedSource): string {
  return `Show me the settings of my ${connectionSubject(source)}.`;
}

/**
 * Asks the agent to connect a catalog provider the project has not set up, choosing how. Each way
 * names the address Connect finds it at, so whichever the agent chooses lands on the provider's
 * card. The catalog cannot say whether a provider runs an MCP server, so the agent finds out.
 */
function connectPrompt(provider: { service: string; displayName: string }): string {
  const label = provider.displayName;
  return [
    `Help me connect ${label} in this scope. Follow the configuring-integrations skill and choose the most appropriate way to connect it, then tell me which you chose and why. The ways it can connect:`,
    `- As an API integration (integration api) at ${catalogProviderAddress(provider.service)}: find in ${label}'s API documentation how it authenticates, its base URL, and where I create its key or token, then ask me for the key with a setup form that says where to find it.`,
    `- Through ${label}'s remote MCP server (integration mcp) at mcp#${provider.service}, if it offers one: find its endpoint URL and how it authenticates, then ask me for any token with a setup form that says where to find it.`,
  ].join("\n");
}

// The agent asks what the workflow should do before building it, so the page only says which
// connection it starts from. Connector apps and API connections cannot push events, so it runs on
// a schedule.
function workflowPrompt({
  catalogName,
  connectionId,
  timeZone,
}: {
  catalogName: string | null;
  connectionId: string;
  timeZone: string;
}): string {
  return [
    `I just connected ${catalogName === null ? connectionId : `${catalogName} (connection ${connectionId})`} and want to build a workflow with it.`,
    "",
    `Before building anything, ask me what it should do and how often it should run. ${catalogName ?? "It"} cannot notify Backoffice of new activity, so the workflow runs on a schedule; suggest one that fits. My time zone is ${timeZone}.`,
    "",
    "Then follow the building-automations skill: save the workflow under /workspace/automations and route a schedule to it. Scheduled routes need explicit delegated-user grants, so grant only what the workflow uses. Tell me what you built.",
  ].join("\n");
}

/** What a prompt names a source by: `Airtable connection (api#airtable)`, or its addresses alone. */
function connectionSubject({ catalogName, connections }: ListedSource): string {
  const addresses = connections.map((connection) => connection.connectionId).join(", ");
  return catalogName === null
    ? `connection ${addresses}`
    : `${catalogName} connection (${addresses})`;
}

export async function action({ request, context }: Route.ActionArgs) {
  const form = await request.formData();
  const intent = form.get("intent");
  const integrations = connectIntegrations(context);
  // The open card asks while a sign-in it started is pending: the gateway reports consent only when
  // asked, and asking confirms it, whose state the page then reads. It needs no catalog.
  if (intent === "check") {
    const connectionId = form.get("connectionId");
    if (
      typeof connectionId !== "string" ||
      integrationConnectionKind(connectionId) !== "connector"
    ) {
      return data({ error: "Choose a Connector account to check." }, { status: 400 });
    }
    const progress = await integrations.setup({ kind: "check", connectionId });
    return { error: null, signIn: progress.status };
  }
  const configured = configuredSources(await listConnectionStates(context));
  const catalog = await readCatalog(context, configured);
  const { services } = catalog;
  const sources = listSources(configured, catalog);
  const selectedScope = requireScopeSelection(context);

  // Paths are built from the scope rather than the request, whose URL is React Router's data
  // endpoint. The conversation continues in the agent drawer beside the source, which opens on that
  // redirect; the page never leaves for the agent's own page.
  let content: string;
  let continueAt: string;
  // Both are named by their connection, so a connection's own page acts on it without choosing its
  // source.
  if (intent === "start") {
    const connectionId = form.get("connectionId");
    const service = services.find((candidate) =>
      candidate.setupTargets.some(
        (target) =>
          target.connectionId === connectionId &&
          integrationConnectionKind(target.connectionId) === "connector",
      ),
    );
    if (!service || typeof connectionId !== "string") {
      return data({ error: "Choose a Connector account to sign in." }, { status: 400 });
    }
    // The provider returns the browser to this page, which then finds the account connected. A
    // sign-in left open continues at its own link, and one that finished meanwhile is ready. It
    // returns to this origin, where the person is signed in, when the app is served on it; on
    // another, such as a local tunnel's, it returns to the public origin.
    const progress = await integrations.setup({
      kind: "input",
      connectionId,
      input: { start: true, returnTo: "connect", returnOrigin: requestAppOrigin(request, context) },
    });
    switch (progress.status) {
      case "needs-authorization":
        throw redirect(progress.authorizationUrl);
      case "ready":
        return { error: null };
      case "pending":
        return data({ error: progress.message }, { status: 409 });
      case "needs-input":
        return data({ error: progress.instructions }, { status: 409 });
      case "blocked":
      case "expired":
        return data({ error: progress.reason }, { status: 409 });
    }
    progress satisfies never;
    throw new Error("Connect received an unsupported setup status.");
  }
  if (intent === "create-workflow") {
    const connectionId = form.get("connectionId");
    const source = sources.find((candidate) =>
      candidate.connections.some((connection) => connection.connectionId === connectionId),
    );
    if (!source || typeof connectionId !== "string") {
      return data({ error: "Choose a connected account." }, { status: 400 });
    }
    const timeZone = form.get("timeZone");
    content = workflowPrompt({
      catalogName: source.catalogName,
      connectionId,
      timeZone: typeof timeZone === "string" && timeZone !== "" ? timeZone : "UTC",
    });
    // The source opens again on its connected account, which `target` names.
    const search = new URLSearchParams({ agent: "opened" });
    if (source.target !== null) {
      search.set("target", source.target);
    }
    continueAt = `${integrationsConnectPath(selectedScope)}/${encodeURIComponent(source.id)}?${search}`;
  } else if (intent === "investigate" || intent === "settings") {
    const source = form.get("source");
    const investigated = sources.find((candidate) => candidate.id === source);
    if (!investigated || investigated.connections.length === 0) {
      return data({ error: "Choose a connected source." }, { status: 400 });
    }
    content = (intent === "investigate" ? investigatePrompt : settingsPrompt)(investigated);
    // The source opens again on the account it was showing, which `target` names.
    const search = new URLSearchParams({ agent: "opened" });
    if (investigated.target !== null) {
      search.set("target", investigated.target);
    }
    continueAt = `${integrationsConnectPath(selectedScope)}/${encodeURIComponent(investigated.id)}?${search}`;
  } else {
    if (intent !== "ask-agent") {
      return data({ error: "Unsupported action." }, { status: 400 });
    }
    const source = form.get("source");
    const service = services.find((candidate) => candidate.id === source);
    // A catalog provider the project has not set up has no integration, so the agent finds a way in.
    const provider = service
      ? null
      : (await listConnectorProviders(context)).find(
          (candidate) => candidate.service === source && setsUpAsApiIntegration(candidate),
        );
    let sourceId: string;
    if (service) {
      sourceId = service.id;
      content = `Help me connect ${service.label} (integration ${service.id}) in this scope.`;
    } else if (provider) {
      sourceId = provider.service;
      content = connectPrompt(provider);
    } else {
      return data({ error: "Choose a source to connect." }, { status: 400 });
    }
    const search = new URLSearchParams({ agent: "opened" });
    continueAt = `${integrationsConnectPath(selectedScope)}/${encodeURIComponent(sourceId)}?${search}`;
  }

  // The person's own assistant takes the conversation, as the drawer holds it on every page.
  const { personalScope } = getBackofficeShellRequest(context);
  const result = await submitPiManagerPrompt(request, context, personalScope, MAIN_PI_AGENT_NAME, {
    requestId: crypto.randomUUID(),
    content: assistantRequest({
      personalScope,
      pageScope: requireRouteScope(context).execution.scope,
      pageLabel: selectedScope.label,
      request: content,
    }),
    whenBusy: "steer",
    whenPaused: "resume",
    model: null,
  });
  if (result.error !== null) {
    return data({ error: result.error }, { status: 502 });
  }
  throw redirect(continueAt);
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Connect · ${loaderData?.selectedScope.label ?? "scope"}` }];
}

/**
 * Connects a new source: a catalog to choose from, where the chosen source opens in its card to
 * connect it and, once connected, hand its first workflow to the agent.
 */
export default function BackofficeIntegrationsConnect({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { selectedScope, configured, connectionsVersion, catalog } = loaderData;
  // The page fills the window and the catalog's list scrolls inside it, so the window's scrollbar
  // never appears as sources arrive.
  return (
    <div className="flex h-[var(--bo-page-height)] min-h-0 flex-col overflow-hidden">
      <BackofficeTabHeader
        trail={[]}
        items={[
          {
            id: "integrations",
            label: "Integrations",
            icon: SECTION_ICONS.integrations,
            siblings: null,
          },
        ]}
        ariaLabel="Breadcrumb"
        trailing={null}
        options={null}
      />
      <div className={`${backofficePageBodyClassName} flex min-h-0 flex-1 flex-col gap-space-200`}>
        <h1 className="sr-only">Connect a source in {selectedScope.label}</h1>
        <ProviderReturnNotice />
        {/* Actions post to the page itself, which closes the source that sent them, so a refusal is
          shown here rather than inside it. */}
        {actionData?.error ? <InlineAlert>{actionData.error}</InlineAlert> : null}
        <NativeServices selectedScope={selectedScope} />
        {/* Keyed by the scope, so a catalog read in another scope is never shown in this one. */}
        <ConnectCatalog
          key={integrationsConnectPath(selectedScope)}
          configured={configured}
          connectionsVersion={connectionsVersion}
          catalog={catalog}
          selectedScope={selectedScope}
        />
      </div>
    </div>
  );
}

/** The catalog the page last read, or stale: the last one, kept after a read again failed. */
type CatalogRead =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; catalog: Catalog }
  | { status: "stale"; catalog: Catalog };

/**
 * The catalog the page last read. A read again, such as after a connection changes, keeps the last
 * one in place until it arrives, so the cards keep their names and logos meanwhile; it does not
 * suspend, which would replace the configured sources already shown. A read again that fails keeps
 * them too, but says so. Its caller is keyed by the scope, so a catalog never outlives its scope.
 */
function useLatestCatalog(
  { selectedScope, configured, connectionsVersion, catalog }: ConnectRead,
  key: string,
): CatalogRead {
  const [read, setRead] = useState<CatalogRead>(() => {
    const last = lastReads.get(key);
    return last ? { status: "ready", catalog: last.catalog } : { status: "loading" };
  });
  useEffect(() => {
    let current = true;
    catalog.then(
      (resolved) => {
        lastReads.set(key, {
          selectedScope,
          configured,
          connectionsVersion,
          catalog: resolved,
        });
        if (current) {
          setRead({ status: "ready", catalog: resolved });
        }
      },
      () => {
        if (current) {
          setRead((last) =>
            last.status === "ready" || last.status === "stale"
              ? { status: "stale", catalog: last.catalog }
              : { status: "failed" },
          );
        }
      },
    );
    return () => {
      current = false;
    };
  }, [selectedScope, configured, connectionsVersion, catalog, key]);
  return read;
}

/** A source is connected once one of its connections works; a saved one may still wait on consent. */
function isConnected(connections: readonly SourceConnection[]): boolean {
  return connections.some((connection) => connection.ready);
}

/** A custom source's card names its connections, so a search for an address finds it. */
function describeConnections(connections: readonly SourceConnection[]): string {
  return connections
    .map((connection) => `${connectionMethodLabels[connection.kind]} · ${connection.connectionId}`)
    .join(", ");
}

/**
 * The configured sources at once, and the catalog's others below them once it arrives. The
 * configured ones keep their places as it does: which they are and their order do not change, only
 * their cards' names, logos, and descriptions. Meanwhile the category row shows the snapshot's
 * categories, so it does not change either, but for its counts.
 */
function ConnectCatalog({ configured, connectionsVersion, catalog, selectedScope }: ConnectRead) {
  const connectPath = integrationsConnectPath(selectedScope);
  const params = useParams();
  const key = scopeKey(params);
  // Before the replica's check below, whose read again must find the page showing.
  useShowing(key);
  const read = useLatestCatalog({ selectedScope, configured, connectionsVersion, catalog }, key);
  const { source } = params;
  const navigation = useNavigation();
  useReadAgainOnConnectionChange(connectionsVersion);
  const sources = listSources(
    configured,
    read.status === "ready" || read.status === "stale" ? read.catalog : null,
  );
  const open = sources.find((candidate) => candidate.id === source) ?? null;
  // Choosing the open source again closes it.
  const linkTo = (candidate: { id: string; target: string | null }) =>
    candidate.id === open?.id ? connectPath : connectSourcePath(connectPath, candidate);

  return (
    <IntegrationCatalog
      empty={null}
      label="Integrations to connect"
      itemNoun={{ one: "integration", other: "integrations" }}
      searchExamples="like Gmail or Linear"
      items={sources.map((listed) => ({
        id: listed.id,
        label: listed.label,
        description: listed.description,
        icon: listed.icon,
        categories: listed.categories,
        // Under Configured, working is what a source is expected to do, so only one with no
        // working connection is marked.
        attention:
          listed.connections.length > 0 && !isConnected(listed.connections) ? "Not ready" : null,
        to: linkTo(listed),
      }))}
      leadingCategoryIds={LEADING_CATEGORY_IDS}
      setApartCategoryId={CONFIGURED.id}
      toolbarBleed={backofficePageBleedClassName}
      complete={read.status === "ready" || read.status === "stale"}
      scrollsToExpanded
      expanded={
        open === null
          ? null
          : {
              id: open.id,
              content: (
                <Outlet
                  context={
                    {
                      service: open,
                      connectPath,
                      selectedScope,
                    } satisfies ConnectSourceContext
                  }
                />
              ),
              action:
                open.connections.length > 0 ? (
                  <Form method="post" action={connectPath}>
                    <input type="hidden" name="source" value={open.id} />
                    <IconButton
                      type="submit"
                      name="intent"
                      value="settings"
                      label={`${open.label} settings`}
                      disabled={navigation.state !== "idle"}
                    >
                      <Icon name="settings" className="size-4" />
                    </IconButton>
                  </Form>
                ) : null,
            }
      }
      footer={
        read.status === "loading" ? (
          <PaneSpinner label="Loading integrations" />
        ) : read.status === "failed" ? (
          <PaneMessage tone="failed">
            Sources could not be loaded. Reload the page to try again.
          </PaneMessage>
        ) : read.status === "stale" ? (
          <PaneMessage tone="failed">
            Sources could not be refreshed, so some may be out of date. Reload the page to try
            again.
          </PaneMessage>
        ) : null
      }
    />
  );
}
