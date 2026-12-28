import { useSearchParams } from "react-router";

import { backofficeRouteScopeFromResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";

import { loadPageSources } from "../pages/load.server";
import { shouldRevalidateWithinScope } from "../scope-revalidation";
import type { Route } from "./+types/activity";
import { DashboardReplica } from "./dashboard-replica";
import { DashboardTabs } from "./dashboard-tabs";
import { EventActivity } from "./event-activity";
import { dashboardActivityFilter, dashboardActivityPath } from "./path";
import { retryRouteAction } from "./route-retry.server";

/** Traces come from the scope's Automations replica; the loader only selects scope. */
export async function loader({ context }: Route.LoaderArgs) {
  return {
    selectedScope: requireScopeSelection(context),
    pageSources: loadPageSources(context),
  };
}

/** The only write here retries a route; its new state arrives through the synchronized rows. */
export async function action({ request, context }: Route.ActionArgs) {
  return await retryRouteAction({ request, context });
}

/** Opening a trace or filtering the list only changes the URL. */
export const shouldRevalidate = shouldRevalidateWithinScope;

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Activity · ${loaderData?.selectedScope.label ?? "scope"}` }];
}

export default function BackofficeDashboardActivity({ loaderData }: Route.ComponentProps) {
  const { selectedScope, pageSources } = loaderData;
  const [searchParams] = useSearchParams();
  const scope = backofficeRouteScopeFromResolvedScope(selectedScope);
  const filter = dashboardActivityFilter(searchParams);
  return (
    <>
      <DashboardTabs
        selectedScope={selectedScope}
        active={{ kind: "activity" }}
        pageSources={pageSources}
      />
      <div className={`${backofficePageBodyClassName} flex flex-col gap-space-150`}>
        <h1 className="sr-only">Activity in {selectedScope.label}</h1>
        <DashboardReplica>
          {(replica) => (
            <EventActivity
              selectedScope={selectedScope}
              replica={replica}
              workflowScript={null}
              filters={{
                current: filter,
                path: (next) => dashboardActivityPath(scope, { trace: null, filter: next }),
              }}
              tracePath={(trace) => dashboardActivityPath(scope, { trace, filter })}
              empty={{
                title: "Nothing has happened yet",
                description:
                  "What schedules, events from integrations, and agents set in motion appears here.",
              }}
            />
          )}
        </DashboardReplica>
      </div>
    </>
  );
}
