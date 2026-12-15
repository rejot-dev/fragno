import type { IntegrationConnection, IntegrationOverview } from "@leyway/api/v0/integrations";
import { IconButton } from "@leyway/design-system/controls/button";
import {
  SourceCatalog,
  type SourceCatalogItem,
} from "@leyway/design-system/controls/source-catalog";
import { InlineAlert } from "@leyway/design-system/feedback/inline-alert";
import { PaneMessage, PaneSpinner } from "@leyway/design-system/feedback/pane-message";
import { Icon, type IconName } from "@leyway/design-system/icon";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import { Suspense, useEffect, useRef } from "react";
import {
  Await,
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

import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { useAutomationRead, useCurrentAutomationReplica } from "@/fragno/automation/lofi/replica";
import { MAIN_PI_AGENT_NAME } from "@/fragno/pi/agent/pi-agent-name";
import {
  integrationConnectionKind,
  type IntegrationConnectionKind,
} from "@/fragno/runtime-tools/families/integrations/integration-connections";
import {
  getBackofficeShellRequest,
  requireRouteScope,
  requireScopeSelection,
} from "@/layouts/backoffice-shell-request.server";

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
  isConnectedConnectorAccount,
  listConnections,
  listConnectionStates,
  listConnectorProviders,
} from "./connect.server";
import { ProviderReturnNotice } from "./connection-display";
import { integrationsConnectPath } from "./connection-paths";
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
 * Leads the catalog with every service Leyway connects natively, built in or configured in the
 * Connector, ahead of the catalog's providers it cannot connect yet.
 */
const POPULAR = { id: "popular", label: "Popular" };

/** Leads the catalog, ahead of Popular, with every source the scope has connected. */
const CONNECTED = { id: "connected", label: "Connected" };

/** Connections whose address names no service the catalog lists, such as an internal API. */
const CUSTOM = { id: "custom", label: "Custom" };

const LEADING_CATEGORY_IDS = [CONNECTED.id, CUSTOM.id, POPULAR.id];

/** Kinds whose addresses are chosen by whoever sets them up, so they name no service of their own. */
const ADDRESSED_KINDS: readonly IntegrationConnectionKind[] = ["api", "mcp", "webhook"];

/**
 * The service a connection belongs to. API, MCP, and webhook connections report their mechanism as
 * their integration, so their address's slug names the service instead: `mcp#linear` and
 * `api#linear` both belong to Linear.
 */
function connectionService(connection: IntegrationConnection, kind: IntegrationConnectionKind) {
  return ADDRESSED_KINDS.includes(kind)
    ? connection.connectionId.slice(connection.connectionId.indexOf("#") + 1)
    : connection.integrationId;
}

/**
 * The scope's connections by the service they belong to, each ready by the state its source last
 * recorded. A Connector name still waiting on its sign-in is a setup target, not a connection.
 */
function connectionsByService(
  connections: readonly IntegrationConnection[],
  states: readonly { connectionId: string; state: string }[],
): Map<string, SourceConnection[]> {
  const stateOf = new Map(states.map(({ connectionId, state }) => [connectionId, state]));
  const byService = new Map<string, SourceConnection[]>();
  for (const connection of connections) {
    const kind = integrationConnectionKind(connection.connectionId);
    // Sources only list addresses in namespaces they own, so every listed connection has a kind.
    if (kind === null || (kind === "connector" && !isConnectedConnectorAccount(connection))) {
      continue;
    }
    const service = connectionService(connection, kind);
    byService.set(service, [
      ...(byService.get(service) ?? []),
      {
        connectionId: connection.connectionId,
        name: connection.name,
        kind,
        // A source records a new connection's state from a hook just after saving it, and the page
        // reads the catalog again once it has, so until then the saved connection counts as ready.
        ready: (stateOf.get(connection.connectionId) ?? "ready") === "ready",
      },
    ]);
  }
  return byService;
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
 * The page renders at once and streams its catalog, which the Connector's gateway can hold up.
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

  return { selectedScope, catalog: readCatalog(context) };
}

/**
 * Every source the scope can connect, each with the connections it has. A connection whose service
 * the catalog does not list becomes a custom source of its own, so no connection goes unlisted.
 */
async function readCatalog(context: Readonly<RouterContextProvider>) {
  const integrations = connectIntegrations(context);
  const [services, connections, states, providers] = await Promise.all([
    integrations.discover(),
    listConnections(integrations),
    listConnectionStates(context),
    listConnectorProviders(context),
  ]);
  const byService = connectionsByService(connections, states);
  const discovered = new Set(services.map((service) => service.id));
  const catalogued = new Set([...discovered, ...providers.map((provider) => provider.service)]);
  // A Connector service opens on its sign-in address, any other source on the API connection the
  // agent set it up at, while it has one.
  function apiTarget(service: string): string | null {
    const address = catalogProviderAddress(service);
    return byService.get(service)?.some((connection) => connection.connectionId === address)
      ? address
      : null;
  }
  return {
    connectionsVersion: connectionsVersion(states),
    services: services.map((service) => ({
      ...service,
      connections: byService.get(service.id) ?? [],
      target: connectorSetupTarget(service),
    })),
    // Catalog providers the project has not configured, which the agent sets up with an API key,
    // or which already have a connection. Discovery already lists the configured ones, and built-in
    // services such as GitHub win.
    providers: providers
      .filter(
        (provider) =>
          !discovered.has(provider.service) &&
          (setsUpAsApiIntegration(provider) || byService.has(provider.service)),
      )
      .map((provider) => ({
        id: provider.service,
        label: provider.displayName,
        // Catalog descriptions are phrases without a closing period.
        description: provider.description ? provider.description.replace(/\.?$/, ".") : "",
        iconUrl: provider.iconUrl,
        categories: provider.categories.map(({ id, displayName }) => ({
          id,
          label: displayName,
        })),
        connections: byService.get(provider.service) ?? [],
        target: apiTarget(provider.service),
      })),
    custom: [...byService]
      .filter(([service]) => !catalogued.has(service))
      .map(([service, sourceConnections]) => ({
        id: service,
        // The service has no name but what its connections were given.
        label: sourceConnections[0].name,
        connections: sourceConnections,
        target: apiTarget(service),
      })),
  };
}

type Catalog = Awaited<ReturnType<typeof readCatalog>>;

/** Every source of the catalog, whichever list it comes from. */
function catalogSources(catalog: Catalog) {
  return [...catalog.services, ...catalog.providers, ...catalog.custom].map(
    ({ id, label, connections, target }) => ({ id, label, connections, target }),
  );
}

/**
 * Opening a source keeps the catalog. Closing one, or submitting a form, reads it again for its
 * statuses: the agent may have connected the source meanwhile, in the drawer beside it.
 */
export function shouldRevalidate(args: ShouldRevalidateFunctionArgs): boolean {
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
function connectionsVersion(records: readonly { connectionId: string; eventId: string }[]) {
  return records
    .map(({ connectionId, eventId }) => `${connectionId} ${eventId}`)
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
function investigatePrompt(label: string, subject: string): string {
  return `Investigate my ${label} connection (${subject}) in this scope. Follow the configuring-integrations skill: inspect its configuration and authorization with integrations.get, prove it still has access with integrations.verify or one read-only request, and tell me what works and what I should fix. Change nothing without asking me.`;
}

/**
 * Asks the agent to show a connected source's settings as a block in its reply and ask whether any
 * should change. The person reads this message in the conversation, so how to show them, and the
 * question, are left to the configuring-integrations skill.
 */
function settingsPrompt(label: string, subject: string): string {
  return `Show me the settings of my ${label} connection (${subject}).`;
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
  service,
  connectionId,
  timeZone,
}: {
  service: string;
  connectionId: string;
  timeZone: string;
}): string {
  return [
    `I just connected ${service} (connection ${connectionId}) and want to build a workflow with it.`,
    "",
    `Before building anything, ask me what it should do and how often it should run. ${service} cannot notify Backoffice of new activity, so the workflow runs on a schedule; suggest one that fits. My time zone is ${timeZone}.`,
    "",
    "Then follow the building-automations skill: save the workflow under /workspace/automations and route a schedule to it. Scheduled routes need explicit delegated-user grants, so grant only what the workflow uses. Tell me what you built.",
  ].join("\n");
}

/** The connections a prompt names its source by: `api#airtable`, or several. */
function connectionSubject(connections: readonly SourceConnection[]): string {
  return connections.map((connection) => connection.connectionId).join(", ");
}

export async function action({ request, context }: Route.ActionArgs) {
  const form = await request.formData();
  const intent = form.get("intent");
  const integrations = connectIntegrations(context);
  const catalog = await readCatalog(context);
  const { services } = catalog;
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
    // The provider returns the browser to this page, which then finds the account connected.
    const progress = await integrations.setup({
      kind: "input",
      connectionId,
      input: { start: true, returnTo: "connect" },
    });
    if (progress.status === "needs-authorization") {
      throw redirect(progress.authorizationUrl);
    }
    return { error: null };
  }
  if (intent === "create-workflow") {
    const connectionId = form.get("connectionId");
    const source = catalogSources(catalog).find((candidate) =>
      candidate.connections.some((connection) => connection.connectionId === connectionId),
    );
    if (!source || typeof connectionId !== "string") {
      return data({ error: "Choose a connected account." }, { status: 400 });
    }
    const timeZone = form.get("timeZone");
    content = workflowPrompt({
      service: source.label,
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
    const investigated = catalogSources(catalog).find((candidate) => candidate.id === source);
    if (!investigated || investigated.connections.length === 0) {
      return data({ error: "Choose a connected source." }, { status: 400 });
    }
    content = (intent === "investigate" ? investigatePrompt : settingsPrompt)(
      investigated.label,
      connectionSubject(investigated.connections),
    );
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
  const { selectedScope, catalog } = loaderData;
  return (
    <>
      <BackofficeTabHeader
        trail={[]}
        items={[{ id: "integrations", label: "Integrations", icon: null, siblings: null }]}
        ariaLabel="Breadcrumb"
        trailing={null}
        options={null}
      />
      <div className={`${backofficePageBodyClassName} flex flex-col gap-space-200`}>
        <h1 className="sr-only">Connect a source in {selectedScope.label}</h1>
        <ProviderReturnNotice />
        {/* Actions post to the page itself, which closes the source that sent them, so a refusal is
          shown here rather than inside it. */}
        {actionData?.error ? <InlineAlert>{actionData.error}</InlineAlert> : null}
        <NativeServices selectedScope={selectedScope} />
        <Suspense fallback={<PaneSpinner label="Loading sources" />}>
          <Await
            resolve={catalog}
            errorElement={
              <PaneMessage tone="failed">
                Sources could not be loaded. Reload the page to try again.
              </PaneMessage>
            }
          >
            {(resolved) => <ConnectCatalog catalog={resolved} selectedScope={selectedScope} />}
          </Await>
        </Suspense>
      </div>
    </>
  );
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

function ConnectCatalog({
  catalog,
  selectedScope,
}: {
  catalog: Catalog;
  selectedScope: Route.ComponentProps["loaderData"]["selectedScope"];
}) {
  const { source } = useParams();
  const connectPath = integrationsConnectPath(selectedScope);
  const navigation = useNavigation();
  useReadAgainOnConnectionChange(catalog.connectionsVersion);
  const open = catalogSources(catalog).find((candidate) => candidate.id === source) ?? null;
  // Choosing the open source again closes it.
  const linkTo = (candidate: { id: string; target: string | null }) =>
    candidate.id === open?.id ? connectPath : connectSourcePath(connectPath, candidate);

  const items: SourceCatalogItem[] = [
    ...catalog.services.map((service) => {
      const connected = isConnected(service.connections);
      return {
        id: service.id,
        label: service.label,
        description: service.description,
        icon: service.iconUrl
          ? { kind: "image" as const, url: service.iconUrl }
          : { kind: "symbol" as const, name: BUILT_IN_SYMBOLS[service.id] ?? "box" },
        categories: connected
          ? [CONNECTED, POPULAR, ...service.categories]
          : [POPULAR, ...service.categories],
        status: connected ? CONNECTED.label : null,
        to: linkTo(service),
      };
    }),
    ...catalog.providers.map((provider) => {
      const connected = isConnected(provider.connections);
      return {
        id: provider.id,
        label: provider.label,
        description: provider.description,
        icon: provider.iconUrl
          ? { kind: "image" as const, url: provider.iconUrl }
          : { kind: "symbol" as const, name: "box" as const },
        categories: connected ? [CONNECTED, ...provider.categories] : provider.categories,
        status: connected ? CONNECTED.label : null,
        to: linkTo(provider),
      };
    }),
    // Listed under Custom rather than Connected, so Custom has a group of its own to choose.
    ...catalog.custom.map((custom) => {
      const connected = isConnected(custom.connections);
      return {
        id: custom.id,
        label: custom.label,
        description: describeConnections(custom.connections),
        icon: { kind: "symbol" as const, name: "tool" as const },
        categories: connected ? [CUSTOM, CONNECTED] : [CUSTOM],
        status: connected ? CONNECTED.label : null,
        to: linkTo(custom),
      };
    }),
  ];

  return (
    <SourceCatalog
      label="Sources to connect"
      items={items}
      leadingCategoryIds={LEADING_CATEGORY_IDS}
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
    />
  );
}
