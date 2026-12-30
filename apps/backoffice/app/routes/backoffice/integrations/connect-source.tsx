import type { IntegrationOverview } from "@leyway/api/v0/integrations";
import { ActionItem } from "@leyway/design-system/controls/action-item";
import { Icon, type IconName } from "@leyway/design-system/icon";
import { useEffect } from "react";
import {
  Form,
  Link,
  useFetcher,
  useNavigation,
  useOutletContext,
  useSearchParams,
} from "react-router";

import type { BackofficeScopeSelection } from "@/backoffice-runtime/resolved-scope";
import { useOpenAgentDrawer } from "@/components/backoffice/open-agent-drawer";
import {
  integrationConnectionKind,
  type IntegrationConnectionKind,
} from "@/fragno/runtime-tools/families/integrations/integration-connections";
import type { IntegrationConnectionProfile } from "@/fragno/runtime-tools/families/integrations/integration-events";

import type { action as connectAction } from "./connect";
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
  /** How its service presents itself, or null when it never said. */
  profile: IntegrationConnectionProfile | null;
};

/** What people call each way a source is connected. */
export const connectionMethodLabels = {
  connector: "OAuth",
  api: "API",
  mcp: "MCP server",
  webhook: "Webhook",
  native: "Built in",
} as const satisfies Record<IntegrationConnectionKind, string>;

/**
 * Each way's symbol: an API and an MCP server as the catalog shows its built-in ones, a webhook as
 * its zap, and OAuth as the sign-in it is.
 */
const CONNECTION_METHOD_ICONS = {
  connector: "log-in",
  api: "globe",
  mcp: "cpu",
  webhook: "zap",
  native: "box",
} as const satisfies Record<IntegrationConnectionKind, IconName>;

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
  /** The API connection the agent set the source up at, which it builds on while it works; or null. */
  apiConnectionId: string | null;
  /**
   * Where the source opens, once the catalog names it: a Connector service's sign-in address, or
   * its API connection; null for a source opened on neither.
   */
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
  | { kind: "sign-in"; connectionId: string }
  | { kind: "agent" };

/**
 * How the open source connects, from its connections' states, which the Connect page holds, and
 * where its card opened (`?target=`): a Connector service's sign-in address, its API connection, or
 * none. A card chosen before the catalog arrived names none, and opens where the catalog then says.
 */
function connectMethod(service: ConnectSource, linkedTarget: string | null): ConnectMethod {
  const target = linkedTarget ?? service.target;
  const ready = service.connections.filter((connection) => connection.ready);
  const api = ready.find((connection) => connection.connectionId === service.apiConnectionId);
  const account = ready.find((connection) => connection.kind === "connector");
  if (api && (target === null || target === api.connectionId)) {
    return { kind: "connected", connectionId: api.connectionId };
  }
  if (target !== null && integrationConnectionKind(target) === "connector") {
    return account
      ? { kind: "connected", connectionId: account.connectionId }
      : { kind: "sign-in", connectionId: target };
  }
  // Until the catalog names its sign-in address, a Connector service opens on its account.
  return target === null && account
    ? { kind: "connected", connectionId: account.connectionId }
    : { kind: "agent" };
}

/** The source the Connect page opened, which needs nothing the page does not already hold. */
export default function BackofficeIntegrationsConnectSource() {
  const { service, connectPath, selectedScope } = useOutletContext<ConnectSourceContext>();
  const openAgentDrawer = useOpenAgentDrawer();
  const [searchParams, setSearchParams] = useSearchParams();

  // An action that handed the conversation to the agent lands here; open it beside the page.
  useEffect(() => {
    if (searchParams.get("agent") !== "opened") {
      return;
    }
    openAgentDrawer?.();
    const next = new URLSearchParams(searchParams);
    next.delete("agent");
    setSearchParams(next, { replace: true, preventScrollReset: true });
  }, [searchParams, setSearchParams, openAgentDrawer]);

  const method = connectMethod(service, searchParams.get("target"));
  return (
    <div className="flex flex-col gap-space-200">
      {service.connections.length > 0 ? (
        <SourceConnections connections={service.connections} selectedScope={selectedScope} />
      ) : null}
      <ConnectStep service={service} method={method} connectPath={connectPath} />
    </div>
  );
}

/**
 * The source's connections, by way of connecting, each named and linked to its own page, which
 * shows its configuration and history; several may share a way.
 */
function SourceConnections({
  connections,
  selectedScope,
}: {
  connections: readonly SourceConnection[];
  selectedScope: BackofficeScopeSelection;
}) {
  const ordered = METHOD_ORDER.flatMap((kind) =>
    connections.filter((connection) => connection.kind === kind),
  );
  return (
    <section aria-label="Connected through" className="flex flex-col gap-space-050">
      <h3 className="text-xs font-semibold text-[var(--bo-fg)]">Connected through</h3>
      <ul className="flex flex-wrap gap-x-space-200 gap-y-space-050">
        {ordered.map((connection) => (
          <li key={connection.connectionId}>
            <Link
              to={integrationConnectionPath(selectedScope, connection.connectionId)}
              className="flex items-center gap-space-050 text-xs text-[var(--bo-muted)] underline-offset-2 hover:text-[var(--bo-fg)] hover:underline"
            >
              <Icon
                name={CONNECTION_METHOD_ICONS[connection.kind]}
                className="size-3.5 shrink-0 text-[var(--bo-muted-2)]"
              />
              {connection.name}
              <span className="text-[var(--bo-muted-2)]">
                · {connectionMethodLabels[connection.kind]}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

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
  const busy = navigation.state !== "idle";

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
        <SignInStep
          service={service}
          connectionId={method.connectionId}
          busy={busy}
          connectPath={connectPath}
        />
      )}
    </>
  );
}

const CHECK_INTERVAL_MS = 3000;

/**
 * Offers to sign in to a Connector service. Opening it asks the gateway nothing; but a sign-in
 * started at this address that is still pending, as its state says, may have been consented to
 * since, which the gateway reports only when asked. So while it is pending the card asks, at once
 * and then every few seconds, until the sign-in is confirmed, whose state the page then reads, or
 * ended. Starting again continues the pending attempt at its own link.
 */
function SignInStep({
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
  const { submit, state, data } = useFetcher<typeof connectAction>();
  const signIn = data !== undefined && "signIn" in data ? data.signIn : null;
  const pending =
    service.connections.some(
      (connection) => connection.connectionId === connectionId && !connection.ready,
    ) &&
    signIn !== "needs-input" &&
    signIn !== "blocked" &&
    signIn !== "expired";

  useEffect(() => {
    if (!pending || state !== "idle") {
      return undefined;
    }
    const timeout = window.setTimeout(
      () => {
        void submit({ intent: "check", connectionId }, { method: "post", action: connectPath });
      },
      data === undefined ? 0 : CHECK_INTERVAL_MS,
    );
    return () => {
      window.clearTimeout(timeout);
    };
  }, [pending, state, data, submit, connectionId, connectPath]);

  return (
    <div className="flex flex-col gap-space-100">
      <p className="text-xs leading-5 text-pretty text-[var(--bo-muted)]">
        {pending
          ? `Waiting for you to sign in to ${service.label}. Leyway never sees your password.`
          : `Sign in with ${service.label}. Leyway never sees your password.`}
      </p>
      <ConnectorActionForm
        intent="start"
        action={connectPath}
        connectionId={connectionId}
        busy={busy}
      >
        {pending ? `Continue to ${service.label}` : `Connect ${service.label}`}
      </ConnectorActionForm>
    </div>
  );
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
