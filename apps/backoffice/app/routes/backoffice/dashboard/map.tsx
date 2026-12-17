import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";

import { backofficeRouteScopeFromResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";

import { loadPageSources } from "../pages/load.server";
import type { Route } from "./+types/map";
import { DashboardReplica } from "./dashboard-replica";
import { DashboardTabs, dashboardTabsHandle } from "./dashboard-tabs";
import { loadOrchestration } from "./orchestration-loader.server";
import { ScopeOrchestration } from "./orchestration-panel";
import { OrganizationUniverse } from "./orchestration-universe-panel";
import { dashboardMapViewPath, shouldRevalidateOrchestration, type DashboardMapView } from "./path";

export const handle = dashboardTabsHandle;

const pageClassName = `${backofficePageBodyClassName} flex flex-col gap-space-150`;

const MAP_VIEWS: Record<DashboardMapView, string> = { graph: "Graph", universe: "Universe" };

export async function loader({ request, context, url }: Route.LoaderArgs) {
  return {
    ...(await loadOrchestration({ request, context, url })),
    pageSources: loadPageSources(context),
  };
}

export const shouldRevalidate = shouldRevalidateOrchestration;

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Map · ${loaderData?.selectedScope.label ?? "scope"}` }];
}

/**
 * How the scope is wired: every source, event, route, and what each route reaches. An
 * organization's Map can also show its universe: the organization among its projects and members.
 */
export default function BackofficeDashboardMap({ loaderData }: Route.ComponentProps) {
  const { selectedScope, universe } = loaderData;
  const view: DashboardMapView = universe ? "universe" : "graph";
  return (
    <>
      <DashboardTabs
        selectedScope={selectedScope}
        active={{ kind: "map" }}
        pageSources={loaderData.pageSources}
      />
      <div className={pageClassName}>
        <h1 className="sr-only">How {selectedScope.label} is wired</h1>
        {selectedScope.kind === "org" ? (
          <BackofficeTabHeader
            trail={[]}
            items={Object.entries(MAP_VIEWS).map(([id, label]) => ({
              id,
              label,
              icon: null,
              to: dashboardMapViewPath(
                backofficeRouteScopeFromResolvedScope(selectedScope),
                id as DashboardMapView,
              ),
              active: id === view,
            }))}
            ariaLabel="Map view"
            trailing={null}
            options={null}
          />
        ) : null}
        <DashboardReplica>
          {(replica) =>
            universe && selectedScope.kind === "org" ? (
              <OrganizationUniverse
                replica={replica}
                selectedScope={selectedScope}
                scopes={universe}
              />
            ) : (
              <ScopeOrchestration replica={replica} loaderData={loaderData} />
            )
          }
        </DashboardReplica>
      </div>
    </>
  );
}
