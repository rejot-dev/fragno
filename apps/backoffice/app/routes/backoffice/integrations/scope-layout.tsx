import { ClientOnly } from "@fragno-private/design-system/client-only";
import { PaneSpinner } from "@fragno-private/design-system/feedback/pane-message";
import { BackofficeSystemState } from "@fragno-private/design-system/feedback/system-state";
import { Icon } from "@fragno-private/design-system/icon";
import { Suspense, use, type ReactNode } from "react";
import { Link, Outlet, redirect } from "react-router";

import {
  backofficeResolvedScopeId,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { useCurrentBackofficeContext } from "@/components/backoffice/current-context";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { getAutomationReplica } from "@/fragno/automation/lofi/replica";
import { describeAutomationReplicaSource } from "@/fragno/automation/lofi/replica-source";
import { LofiReplicaGate } from "@/fragno/lofi/replica-gate";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";

import { shouldRevalidateWithinScope } from "../scope-revalidation";
import type { Route } from "./+types/scope-layout";
import { ProviderReturnNotice } from "./connection-display";
import { integrationsConnectPath } from "./connection-paths";
import type { IntegrationsLayoutContext } from "./layout-context";

/**
 * Connect lists the scope's sources, so the scope's own address opens it, keeping a provider's
 * return query. Connections and their labels come from local connection events.
 */
export async function loader({ request, context, params }: Route.LoaderArgs) {
  const selectedScope = requireScopeSelection(context);
  if (params.connectionId === undefined) {
    throw redirect(`${integrationsConnectPath(selectedScope)}${new URL(request.url).search}`);
  }
  return { selectedScope };
}

/** Selecting a connection changes nothing the loader selects. */
export const shouldRevalidate = shouldRevalidateWithinScope;

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Integrations · ${loaderData?.selectedScope.label ?? "scope"}` }];
}

export default function BackofficeIntegrationsScopeLayout({ loaderData }: Route.ComponentProps) {
  const { selectedScope } = loaderData;
  const { resolvedScope } = useCurrentBackofficeContext();
  const loading = (
    <IntegrationsPage selectedScope={selectedScope}>
      <PaneSpinner label="Synchronizing connection events" />
    </IntegrationsPage>
  );

  return (
    <div data-integrations-workspace className="flex flex-col">
      <h1 className="sr-only">Integrations in {selectedScope.label}</h1>
      <ClientOnly fallback={loading}>
        {/* A navigation keeps a boundary that shows content until its new data arrives, so
            without the key, switching scopes would wait for the new scope's replica. */}
        <Suspense key={backofficeResolvedScopeId(resolvedScope)} fallback={loading}>
          <IntegrationsClient selectedScope={selectedScope} />
        </Suspense>
      </ClientOnly>
    </div>
  );
}

const DOWNLOAD_TITLE = "Downloading connection events…";

/** A connection's page opens from its source on Connect, and leads back there. */
function IntegrationsPage({
  selectedScope,
  children,
}: {
  selectedScope: BackofficeScopeSelection;
  children: ReactNode;
}) {
  return (
    <div className={`${backofficePageBodyClassName} flex flex-col gap-space-150`}>
      <Link
        to={integrationsConnectPath(selectedScope)}
        className="inline-flex items-center gap-space-050 self-start text-sm text-[var(--bo-muted)] hover:text-[var(--bo-fg)]"
      >
        <Icon name="arrow-left" className="size-4" />
        Back to sources
      </Link>
      <ProviderReturnNotice />
      {children}
    </div>
  );
}

type WorkspaceProps = {
  selectedScope: BackofficeScopeSelection;
};

function IntegrationsClient({ selectedScope }: WorkspaceProps) {
  const automationReplicaSource = use(useCurrentBackofficeContext().automationReplicaSource);
  if (automationReplicaSource.status === "unavailable") {
    return (
      <IntegrationsPage selectedScope={selectedScope}>
        <BackofficeSystemState
          tone="error"
          label="Unavailable"
          title="Connection events could not be synchronized."
          description={automationReplicaSource.message}
        />
      </IntegrationsPage>
    );
  }
  const source = automationReplicaSource.source;
  const replica = use(getAutomationReplica(source));
  return (
    <LofiReplicaGate replica={replica} title={DOWNLOAD_TITLE}>
      <IntegrationsPage
        key={describeAutomationReplicaSource(source).resourceKey}
        selectedScope={selectedScope}
      >
        <Outlet context={{ selectedScope, replica } satisfies IntegrationsLayoutContext} />
      </IntegrationsPage>
    </LofiReplicaGate>
  );
}
