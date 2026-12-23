import { SegmentedNav } from "@leyway/design-system/navigation/segmented-nav";
import {
  BackofficeTabHeader,
  backofficePageColumnClassName,
} from "@leyway/design-system/navigation/tab-header";
import { Outlet, useLocation } from "react-router";

import { backofficeRuntimeScopeFromResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { resourcesTabs } from "../resources-tabs";
import type { Route } from "./+types/scope-layout";
import type { FilesLayoutContext } from "./layout-context";
import { filesViews } from "./scope";
import { FilesErrorBoundary } from "./shared";

export async function loader({ context, url }: Route.LoaderArgs) {
  const selectedScope = requireScopeSelection(context);
  const { runtime } = context.get(BackofficeWorkerContext);
  return {
    origin: url.origin,
    selectedScope,
    sites: runtime.config.sites && runtime.config.sitesDomain !== null,
    hasLargeFiles: runtime.config.bindings.blobs,
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Files · ${loaderData?.selectedScope.label ?? "scope"}` }];
}

export function ErrorBoundary({ error, params }: Route.ErrorBoundaryProps) {
  return <FilesErrorBoundary error={error} params={params} />;
}

export default function BackofficeFilesScopeLayout({ loaderData }: Route.ComponentProps) {
  const { selectedScope, hasLargeFiles } = loaderData;
  const { pathname } = useLocation();
  const views = filesViews(selectedScope, hasLargeFiles, pathname);
  const outletContext = {
    scope: backofficeRuntimeScopeFromResolvedScope(selectedScope),
    selectedScope,
    origin: loaderData.origin,
    sites: loaderData.sites,
  } satisfies FilesLayoutContext;

  return (
    <div className="flex h-[var(--bo-page-height)] min-h-0 flex-col overflow-hidden">
      <h1 className="sr-only">Files for {selectedScope.label}</h1>
      <BackofficeTabHeader
        trail={[]}
        items={resourcesTabs(selectedScope, "files")}
        ariaLabel="Resources"
        trailing={null}
        options={null}
      />
      {/* Lined up with the page body below it, which pads its own top. */}
      {views.length > 1 ? (
        <div
          className={`${backofficePageColumnClassName} px-space-150 pt-space-150 sm:px-space-200 sm:pt-space-200`}
        >
          <SegmentedNav label="File storage" options={views} />
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col">
        <Outlet context={outletContext} />
      </div>
    </div>
  );
}
