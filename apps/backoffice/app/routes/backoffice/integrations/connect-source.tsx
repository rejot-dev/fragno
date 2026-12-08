import type {
  IntegrationOverview,
  IntegrationSetupProgress,
} from "@fragno-dev/backoffice-api/v0/integrations";
import { ActionItem, ActionItemLink } from "@fragno-private/design-system/controls/action-item";
import { InlineAlert } from "@fragno-private/design-system/feedback/inline-alert";
import { useEffect } from "react";
import {
  Form,
  Link,
  useNavigation,
  useOutletContext,
  useRevalidator,
  useSearchParams,
} from "react-router";

import type { BackofficeScopeSelection } from "@/backoffice-runtime/resolved-scope";
import { useOpenAgentDrawer } from "@/components/backoffice/open-agent-drawer";
import { MAIN_PI_AGENT_NAME } from "@/fragno/pi/agent/pi-agent-name";
import {
  integrationConnectionKind,
  type IntegrationConnectionKind,
} from "@/fragno/runtime-tools/families/integrations/integration-connections";

import type { Route } from "./+types/connect-source";
import {
  catalogProviderAddress,
  connectIntegrations,
  isConnectedConnectorAccount,
  listConnections,
} from "./connect.server";
import { integrationConnectionPath } from "./connection-paths";
import { ConnectorActionForm } from "./connector-action-form";

/** What the Connect page hands the source it opened. */
export type ConnectSourceContext = {
  /**
   * A discovered service, a catalog provider the agent sets up because Connector cannot yet, or a
   * custom source named only by its connections.
   */
  service: ConnectSource;
  connectPath: string;
  selectedScope: BackofficeScopeSelection;
};

/** One of a source's connections; a source may hold several, of different kinds. */
export type SourceConnection = {
  connectionId: string;
  name: string;
  kind: IntegrationConnectionKind;
  /** Whether it works yet; one waiting on a sign-in or a key is saved, but not ready. */
  ready: boolean;
};

/** What people call each way a source is connected. */
export const connectionMethodLabels = {
  connector: "OAuth",
  api: "API",
  mcp: "MCP server",
  webhook: "Webhook",
  native: "Built in",
} as const satisfies Record<IntegrationConnectionKind, string>;

const METHOD_ORDER: readonly IntegrationConnectionKind[] = [
  "connector",
  "api",
  "mcp",
  "webhook",
  "native",
];

type ConnectSource = Pick<IntegrationOverview, "id" | "label"> & {
  /** The source's connections; with any, the agent investigates it rather than connecting it. */
  connections: readonly SourceConnection[];
  /** Where the source opens: a Connector service's sign-in address, or its API connection. */
  target: string | null;
};

/**
 * How a chosen service connects. A Connector service with an account already connected, or a
 * catalog provider the agent set up, goes straight to building on it; a Connector service without
 * one signs in with its provider here; every other service is set up by the agent, which knows each
 * one's configuration.
 */
type ConnectMethod =
  | { kind: "connected"; connectionId: string }
  | { kind: "authorization"; connectionId: string; progress: IntegrationSetupProgress }
  | { kind: "agent" };

/**
 * Reads only what the open source needs. The catalog, which names the source and its sign-in
 * address (`?target=`), stays with the Connect page, so opening a source never reads it again.
 */
export async function loader({ request, context, params }: Route.LoaderArgs) {
  const setupTarget = new URL(request.url).searchParams.get("target");
  const integrations = connectIntegrations(context);
  // A catalog provider opens on the API connection the agent set it up at, while it exists. Its
  // card may name none: the catalog was read before the agent set it up, beside the page.
  const providerAddress = catalogProviderAddress(params.source);
  if (setupTarget === null || setupTarget === providerAddress) {
    const connected = (await listConnections(integrations)).some(
      (connection) => connection.connectionId === providerAddress,
    );
    const method: ConnectMethod = connected
      ? { kind: "connected", connectionId: providerAddress }
      : { kind: "agent" };
    return { method };
  }
  if (integrationConnectionKind(setupTarget) !== "connector") {
    const method: ConnectMethod = { kind: "agent" };
    return { method };
  }
  const account = (await listConnections(integrations)).find(
    (connection) =>
      connection.integrationId === params.source && isConnectedConnectorAccount(connection),
  );
  const method: ConnectMethod = account
    ? { kind: "connected", connectionId: account.connectionId }
    : {
        kind: "authorization",
        connectionId: setupTarget,
        // Checking an attempt the provider finished confirms it with the gateway.
        progress: await integrations.setup({ kind: "check", connectionId: setupTarget }),
      };
  return { method };
}

export default function BackofficeIntegrationsConnectSource({ loaderData }: Route.ComponentProps) {
  const { service, connectPath, selectedScope } = useOutletContext<ConnectSourceContext>();
  const openAgentDrawer = useOpenAgentDrawer();
  const [searchParams, setSearchParams] = useSearchParams();

  // An action that handed the conversation to the agent lands here; open it beside the page.
  useEffect(() => {
    if (searchParams.get("agent") !== "opened") {
      return;
    }
    // Connect hands every conversation to the main agent.
    openAgentDrawer(MAIN_PI_AGENT_NAME);
    const next = new URLSearchParams(searchParams);
    next.delete("agent");
    setSearchParams(next, { replace: true, preventScrollReset: true });
  }, [searchParams, setSearchParams, openAgentDrawer]);

  // A saved connection that does not work yet, such as one waiting on OAuth consent, is finished
  // with the agent before anything builds on it.
  const loaded = loaderData.method;
  const method: ConnectMethod =
    loaded.kind === "connected" &&
    !service.connections.some(
      (connection) => connection.connectionId === loaded.connectionId && connection.ready,
    )
      ? { kind: "agent" }
      : loaded;
  return (
    <div className="flex flex-col gap-space-200">
      {service.connections.length > 0 ? (
        <SourceConnections connections={service.connections} selectedScope={selectedScope} />
      ) : null}
      <ConnectStep service={service} method={method} connectPath={connectPath} />
    </div>
  );
}

/** The ways the source is connected, each with its connections, which open their own pages. */
function SourceConnections({
  connections,
  selectedScope,
}: {
  connections: readonly SourceConnection[];
  selectedScope: BackofficeScopeSelection;
}) {
  const methods = METHOD_ORDER.filter((kind) =>
    connections.some((connection) => connection.kind === kind),
  );
  return (
    <section aria-label="Connected through" className="flex flex-col gap-space-100">
      <h3 className="text-xs font-semibold text-[var(--bo-fg)]">Connected through</h3>
      {methods.map((kind) => (
        <div key={kind} className="flex flex-col gap-space-050">
          <h4 className="text-xs text-[var(--bo-muted)]">{connectionMethodLabels[kind]}</h4>
          <ul aria-label={connectionMethodLabels[kind]} className="flex flex-col gap-space-050">
            {connections
              .filter((connection) => connection.kind === kind)
              .map((connection) => (
                <li key={connection.connectionId}>
                  <Link
                    to={integrationConnectionPath(selectedScope, connection.connectionId)}
                    className="group flex min-w-0 items-baseline gap-space-100 text-xs leading-5"
                  >
                    <span className="truncate font-semibold text-[var(--bo-fg)] group-hover:underline">
                      {connection.name}
                    </span>
                    <span className="truncate font-mono text-[11px] text-[var(--bo-muted)]">
                      {connection.connectionId}
                    </span>
                    {connection.ready ? null : (
                      <span className="shrink-0 text-[var(--bo-waiting)]">Not ready</span>
                    )}
                  </Link>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

const POLL_INTERVAL_MS = 3000;

function ConnectStep({
  service,
  method,
  connectPath,
}: {
  service: ConnectSource;
  method: ConnectMethod;
  connectPath: string;
}) {
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const busy = navigation.state !== "idle";
  const waiting =
    method.kind === "authorization" && method.progress.status === "needs-authorization";

  // The provider's return brings the browser back here, but the gateway can confirm the account a
  // moment later, and a sign-in left open elsewhere ends without one; the page checks until then.
  useEffect(() => {
    if (!waiting) {
      return undefined;
    }
    const interval = window.setInterval(() => {
      if (revalidator.state === "idle") {
        void revalidator.revalidate();
      }
    }, POLL_INTERVAL_MS);
    return () => {
      window.clearInterval(interval);
    };
  }, [waiting, revalidator]);

  return (
    <>
      {method.kind === "agent" && service.connections.length > 0 ? (
        <Form method="post" action={connectPath} className="flex flex-col gap-space-100">
          <p className="text-xs leading-5 text-pretty text-[var(--bo-muted)]">
            {service.connections.some((connection) => connection.ready)
              ? "Already connected. Your agent checks that it still works and tells you what to fix."
              : "Not ready yet. Your agent checks what is missing, such as a sign-in or a key, and helps you finish."}
          </p>
          <input type="hidden" name="source" value={service.id} />
          <ActionItem
            type="submit"
            name="intent"
            value="investigate"
            icon="search"
            emphasis="primary"
            disabled={busy}
          >
            {service.connections.some((connection) => connection.ready)
              ? "Investigate connection"
              : "Finish setup"}
          </ActionItem>
        </Form>
      ) : method.kind === "agent" ? (
        <Form method="post" action={connectPath} className="flex flex-col gap-space-100">
          <p className="text-xs leading-5 text-pretty text-[var(--bo-muted)]">
            Needs details only you have, like a token. Your agent sets it up with you.
          </p>
          <input type="hidden" name="source" value={service.id} />
          <ActionItem
            type="submit"
            name="intent"
            value="ask-agent"
            icon="message-square"
            emphasis="primary"
            disabled={busy}
          >
            Connect
          </ActionItem>
        </Form>
      ) : method.kind === "connected" ? (
        <ConnectedActions
          service={service}
          connectionId={method.connectionId}
          busy={busy}
          connectPath={connectPath}
        />
      ) : (
        <AuthorizationState
          service={service}
          connectionId={method.connectionId}
          progress={method.progress}
          busy={busy}
          connectPath={connectPath}
        />
      )}
    </>
  );
}

function AuthorizationState({
  service,
  connectionId,
  progress,
  busy,
  connectPath,
}: {
  service: ConnectSource;
  connectionId: string;
  progress: IntegrationSetupProgress;
  busy: boolean;
  connectPath: string;
}) {
  switch (progress.status) {
    case "ready":
      return (
        <ConnectedActions
          service={service}
          connectionId={connectionId}
          busy={busy}
          connectPath={connectPath}
        />
      );
    case "needs-authorization":
      return (
        <div className="flex flex-col gap-space-100">
          <p className="text-xs leading-5 text-pretty text-[var(--bo-muted)]">
            Waiting for you to sign in to {service.label}…
          </p>
          <ActionItemLink
            to={progress.authorizationUrl}
            reloadDocument
            icon="external-link"
            emphasis="primary"
          >
            Continue to {service.label}
          </ActionItemLink>
        </div>
      );
    case "needs-input":
      return (
        <div className="flex flex-col gap-space-100">
          <p className="text-xs leading-5 text-pretty text-[var(--bo-muted)]">
            Sign in with {service.label}. Leyway never sees your password.
          </p>
          <ConnectorActionForm
            intent="start"
            action={connectPath}
            connectionId={connectionId}
            busy={busy}
          >
            Connect {service.label}
          </ConnectorActionForm>
        </div>
      );
    case "pending":
      return (
        <p className="text-xs leading-5 text-pretty text-[var(--bo-muted)]">{progress.message}</p>
      );
    case "blocked":
    case "expired":
      return <InlineAlert>{progress.reason}</InlineAlert>;
  }
  progress satisfies never;
  throw new Error("Connect received an unsupported setup status.");
}

function ConnectedActions({
  service,
  connectionId,
  busy,
  connectPath,
}: {
  service: ConnectSource;
  connectionId: string;
  busy: boolean;
  connectPath: string;
}) {
  return (
    <div className="flex flex-col gap-space-100">
      <p className="text-xs leading-5 text-pretty text-[var(--bo-muted)]">
        Your agents can use {service.label} now. Next, put it to work in a workflow.
      </p>
      <ConnectorActionForm
        intent="create-workflow"
        action={connectPath}
        connectionId={connectionId}
        busy={busy}
      >
        Create a workflow
      </ConnectorActionForm>
    </div>
  );
}
