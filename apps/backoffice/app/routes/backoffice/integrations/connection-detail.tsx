import type { LofiSqliteClient } from "@fragno-dev/lofi/sqlite";
import { integrationConnectionIdSchema } from "@leyway/api/v0/integrations";
import { IntegrationIcon } from "@leyway/design-system/controls/integration-icon";
import { Surface } from "@leyway/design-system/layout/surface";
import { isRouteErrorResponse, useNavigation, useOutletContext } from "react-router";

import {
  isBackofficeForbiddenError,
  isBackofficeUnavailableError,
} from "@/backoffice-runtime/kernel";
import { BackofficeOperationError } from "@/backoffice-runtime/operation-error";
import { useAutomationRead } from "@/fragno/automation/lofi/replica";
import {
  describeIntegrationConnectionKind,
  presentedConnectionName,
} from "@/fragno/runtime-tools/families/integrations/integration-connections";
import { createIntegrationsRuntime } from "@/fragno/runtime-tools/families/integrations/integrations-runtime";
import { requireRouteScope } from "@/layouts/backoffice-shell-request.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { AutomationDetailRows } from "../automations/detail-rows";
import { formatTimestamp } from "../automations/formatting";
import type { Route } from "./+types/connection-detail";
import { ApiConnectionDetails } from "./api-connection-details";
import {
  DetailSection,
  IntegrationConnectionStateLight,
  integrationAuthMethodLabels,
} from "./connection-display";
import { integrationsConnectPath } from "./connection-paths";
import { ConnectorActionForm } from "./connector-action-form";
import { ConnectorConnectionDetails } from "./connector-connection-details";
import { EmailConnectionDetails } from "./email-connection-details";
import type { IntegrationsLayoutContext } from "./layout-context";
import { McpConnectionDetails } from "./mcp-connection-details";
import { NativeConnectionDetails, NativeSummaryDetails } from "./native-connection-details";
import { WebhookConnectionDetails } from "./webhook-connection-details";

export async function loader({ context, params }: Route.LoaderArgs) {
  const connectionId = integrationConnectionIdSchema.safeParse(params.connectionId);
  if (!connectionId.success) {
    throw new Response("Not Found", { status: 404 });
  }
  const { execution } = requireRouteScope(context);
  const { runtime, kernel } = context.get(BackofficeWorkerContext);
  try {
    return await createIntegrationsRuntime({
      runtime,
      kernel,
      execution,
      nowEpochMs: Date.now,
    }).describe({ connectionId: connectionId.data });
  } catch (error) {
    if (isBackofficeForbiddenError(error)) {
      throw new Response(error.message, { status: 403 });
    }
    if (
      isBackofficeUnavailableError(error) ||
      (error instanceof BackofficeOperationError && error.kind === "not_found")
    ) {
      throw new Response(error.message, { status: 404 });
    }
    throw error;
  }
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const message = isRouteErrorResponse(error)
    ? `${error.status} · ${typeof error.data === "string" ? error.data : error.statusText}`
    : error instanceof Error
      ? error.message
      : "The connection could not be read.";
  return (
    <Surface variant="panel" element="div" className="p-space-150 text-sm text-[var(--bo-failed)]">
      <p>{message}</p>
    </Surface>
  );
}

export default function BackofficeIntegrationConnectionDetail({
  loaderData: { connection, details },
}: Route.ComponentProps) {
  const { selectedScope, replica } = useOutletContext<IntegrationsLayoutContext>();
  const historyRead = useAutomationRead(replica, "integrationConnectionHistory", {
    connectionId: connection.connectionId,
  });
  const history = historyRead.status === "ready" ? historyRead.data : [];
  // Its state outlives the events of its history, which are deleted as they age.
  const connectionsRead = useAutomationRead(replica, "integrationConnections", undefined);
  const current =
    connectionsRead.status === "ready"
      ? connectionsRead.data.find((record) => record.connectionId === connection.connectionId)
      : undefined;
  const navigation = useNavigation();

  return (
    <article className="flex min-w-0 flex-col gap-space-150">
      <Surface
        variant="panel"
        element="header"
        className="flex items-start justify-between gap-space-100 p-space-150"
      >
        <div className="flex min-w-0 items-start gap-space-150">
          {details.kind === "mcp" && details.server?.profile.icon ? (
            <IntegrationIcon
              icon={{ kind: "published", ...details.server.profile.icon, fallback: "cpu" }}
              marked={false}
            />
          ) : null}
          <div className="min-w-0 space-y-space-050">
            <p className="text-xs text-[var(--bo-muted)]">
              {current ? describeIntegrationConnectionKind(current) : connection.integrationId}
            </p>
            <h2 className="truncate text-xl font-semibold text-[var(--bo-fg)]">
              {details.kind === "mcp" && details.server
                ? presentedConnectionName(connection, details.server.profile.title)
                : connection.name}
            </h2>
            <p className="font-mono text-[11px] break-all text-[var(--bo-muted)]">
              {connection.connectionId}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-space-100">
          {current ? <IntegrationConnectionStateLight state={current.state} /> : null}
          {/* A Connector account signs in, or once it has, starts a workflow, without leaving it. */}
          {details.kind === "connector" ? (
            <ConnectorActionForm
              intent={current?.state === "ready" ? "create-workflow" : "start"}
              action={integrationsConnectPath(selectedScope)}
              connectionId={connection.connectionId}
              busy={navigation.state !== "idle"}
            >
              {current?.state === "ready" ? "Create workflow" : "Connect"}
            </ConnectorActionForm>
          ) : null}
        </div>
      </Surface>

      {/* What the source reports gets the room; inspection and history are short lists beside it. */}
      <div className="grid items-start gap-space-150 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <Surface
          variant="panel"
          element="div"
          className="flex min-w-0 flex-col gap-space-150 p-space-150"
        >
          <ConnectionSourceDetails
            details={details}
            selectedScope={selectedScope}
            replica={replica}
            service={connection.integrationId}
          />
        </Surface>
        <Surface
          variant="panel"
          element="div"
          className="flex min-w-0 flex-col gap-space-150 p-space-150"
        >
          <DetailSection title="Inspection">
            <AutomationDetailRows
              layout="inspector"
              rows={[
                {
                  label: "Configuration",
                  value:
                    connection.configuration.status === "missing"
                      ? `missing: ${connection.configuration.missingFields.join(", ")}`
                      : "configured",
                },
                {
                  label: "Auth method",
                  value: connection.authMethod
                    ? integrationAuthMethodLabels[connection.authMethod]
                    : "—",
                },
                { label: "Authorization", value: connection.authorization.status },
                // Opening the page runs no check, so most have no result to show here; what stands in
                // a check's way is in the next steps.
                ...connection.checks.flatMap((check) =>
                  check.status === "not-checked"
                    ? []
                    : [
                        {
                          label: check.label,
                          value: `${check.status} at ${formatTimestamp(check.checkedAt)}: ${check.message}`,
                        },
                      ],
                ),
              ]}
            />
            {connection.nextSteps.length > 0 ? (
              <ul className="list-disc space-y-space-050 px-space-300 py-space-100 text-xs text-[var(--bo-muted)]">
                {connection.nextSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ul>
            ) : null}
          </DetailSection>

          <DetailSection title="Recent state changes">
            {history.length === 0 ? (
              <p className="px-space-100 py-space-100 text-xs text-[var(--bo-muted)]">
                No recent state change for this address; older ones are deleted with old events.
              </p>
            ) : (
              <ol className="divide-y divide-[color:var(--bo-border)]">
                {history.map((change) => (
                  <li
                    key={change.eventId}
                    className="flex items-center justify-between gap-space-100 px-space-100 py-space-100"
                  >
                    <IntegrationConnectionStateLight state={change.state} />
                    <span className="text-xs text-[var(--bo-muted)]">
                      {formatTimestamp(change.occurredAt)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </DetailSection>
        </Surface>
      </div>
    </article>
  );
}

function ConnectionSourceDetails({
  details,
  selectedScope,
  replica,
  service,
}: {
  details: Route.ComponentProps["loaderData"]["details"];
  selectedScope: IntegrationsLayoutContext["selectedScope"];
  replica: LofiSqliteClient;
  service: string;
}) {
  switch (details.kind) {
    case "api":
      return <ApiConnectionDetails details={details} />;
    case "webhook":
      return <WebhookConnectionDetails details={details} replica={replica} />;
    case "mcp":
      return <McpConnectionDetails details={details} />;
    case "connector":
      return <ConnectorConnectionDetails details={details} />;
    case "email":
      return <EmailConnectionDetails details={details} />;
    case "summary":
      return <NativeSummaryDetails summary={details.summary} />;
    case "native":
      return <NativeConnectionDetails selectedScope={selectedScope} service={service} />;
  }
  throw new Error("Integration connection details are unsupported.", {
    cause: details satisfies never,
  });
}
