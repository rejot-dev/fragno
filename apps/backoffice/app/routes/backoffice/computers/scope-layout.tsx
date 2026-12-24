import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import { Outlet } from "react-router";

import { backofficeRouteScopeFromResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { RouteErrorPage } from "@/components/backoffice/route-error-page";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { resourcesTabs } from "../resources-tabs";
import { getRouteErrorMessage } from "../route-errors";
import type { Route } from "./+types/scope-layout";
import type { ComputersLayoutContext } from "./layout-context";

export async function loader({ context }: Route.LoaderArgs) {
  return {
    selectedScope: requireScopeSelection(context),
    // Resources' tabs include Large files where the deployment stores them.
    hasLargeFiles: context.get(BackofficeWorkerContext).runtime.config.bindings.blobs,
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Computers · ${loaderData?.selectedScope.label ?? "scope"}` }];
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return (
    <RouteErrorPage
      title="Computers unavailable"
      description={getRouteErrorMessage(error, "This scope's computers could not be opened.")}
      error={error}
    />
  );
}

export default function BackofficeComputersScopeLayout({ loaderData }: Route.ComponentProps) {
  const { selectedScope } = loaderData;
  const routeScope = backofficeRouteScopeFromResolvedScope(selectedScope);

  return (
    <div className="flex flex-1 flex-col">
      <h1 className="sr-only">Computers for {selectedScope.label}</h1>
      <BackofficeTabHeader
        trail={[]}
        items={resourcesTabs(selectedScope, "computers", loaderData.hasLargeFiles)}
        ariaLabel="Resources"
        trailing={null}
        options={null}
      />
      <div className={`${backofficePageBodyClassName} flex flex-1 flex-col`}>
        <Outlet context={{ routeScope } satisfies ComputersLayoutContext} />
      </div>
    </div>
  );
}
