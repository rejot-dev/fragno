import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import { Outlet, useLocation, useOutletContext } from "react-router";

import {
  backofficeRouteScopeFromResolvedScope,
  backofficeRuntimeScopeFromResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import type { BackofficeRouteScope } from "@/backoffice-runtime/route-scope";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { sectionTabsHandle } from "@/components/backoffice/section-tabs";
import type { BackofficeLayoutContext } from "@/layouts/backoffice-layout";
import {
  getBackofficeShellRequest,
  requireRouteScope,
} from "@/layouts/backoffice-shell-request.server";

import { isBackofficeSystemAdministrator } from "../scope-labels";
import type { Route } from "./+types/layout";
import { internalsScopeBasePath } from "./internals-scope";
import { internalsTabs } from "./tabs";

export const handle = sectionTabsHandle(({ loaderData }, pathname) => {
  // The route's handle reads its own loader's data.
  const data = loaderData as Route.ComponentProps["loaderData"];
  return internalsTabs(internalsScopeBasePath(data.selectedRouteScope), pathname);
});

export const middleware: Route.MiddlewareFunction[] = [
  ({ context }) => {
    if (!isBackofficeSystemAdministrator(getBackofficeShellRequest(context).me.user)) {
      throw new Response("Not Found", { status: 404 });
    }
  },
];

export type InternalsLayoutContext = BackofficeLayoutContext & {
  selectedScope: BackofficeContextScope;
  selectedRouteScope: BackofficeRouteScope;
};

// Force the server middleware to run for client navigations to internals routes without loaders.
export function loader({ context }: Route.LoaderArgs) {
  const { resolvedScope } = requireRouteScope(context);
  return {
    selectedScope: backofficeRuntimeScopeFromResolvedScope(resolvedScope),
    selectedRouteScope: backofficeRouteScopeFromResolvedScope(resolvedScope),
  };
}

export default function BackofficeInternalsLayout({ loaderData }: Route.ComponentProps) {
  const backofficeContext = useOutletContext<BackofficeLayoutContext>();
  const { pathname } = useLocation();
  const basePath = internalsScopeBasePath(loaderData.selectedRouteScope);

  return (
    <div className="flex flex-1 flex-col">
      <h1 className="sr-only">Internals</h1>
      <BackofficeTabHeader
        trail={[]}
        items={internalsTabs(basePath, pathname).map((tab) => ({ ...tab, icon: null }))}
        ariaLabel="Internals tools"
        trailing={null}
        options={null}
      />
      <div className={`${backofficePageBodyClassName} flex flex-col gap-space-150`}>
        <Outlet context={{ ...backofficeContext, ...loaderData }} />
      </div>
    </div>
  );
}
