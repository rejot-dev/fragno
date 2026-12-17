import { ButtonLink } from "@leyway/design-system/controls/button";
import { Icon } from "@leyway/design-system/icon";
import { Outlet, useMatches } from "react-router";

import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";

import type { Route } from "./+types/scope-layout";
import type { MarketplaceLayoutContext } from "./layout-context";
import { marketplaceNewDraftPath } from "./navigation";
import { BELOW_MARKETPLACE_TAB } from "./scope";
import { MarketplaceTabHeader, marketplaceCatalogFromPath } from "./tab-header";

function isBelowTab(handle: unknown): boolean {
  return handle === BELOW_MARKETPLACE_TAB;
}

/** System administrators browse the public Marketplace they curate from System scope. */
export async function loader({ context }: Route.LoaderArgs) {
  return { selectedScope: requireScopeSelection(context) };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Marketplace · ${loaderData?.selectedScope.label ?? "scope"}` }];
}

export default function BackofficeMarketplaceScopeLayout({
  loaderData,
  matches,
}: Route.ComponentProps) {
  const currentPath = (matches[matches.length - 1]?.pathname || "").replace(/\/+$/u, "");
  const catalog = marketplaceCatalogFromPath(currentPath);
  const context = { selectedScope: loaderData.selectedScope } satisfies MarketplaceLayoutContext;
  const pageMatches = useMatches();

  // A package's page, and a listing's, sit below a tab, so they draw the tabs themselves, with
  // their own tab next to the one they sit below.
  if (pageMatches.some((match) => isBelowTab(match.handle))) {
    return <Outlet context={context} />;
  }

  return (
    <div className="flex flex-1 flex-col">
      <h1 className="sr-only">Marketplace for {loaderData.selectedScope.label}</h1>
      <MarketplaceTabHeader
        selectedScope={loaderData.selectedScope}
        catalog={catalog}
        page={null}
        trailing={
          // Only an organization publishes, from its own workspace, into either of its catalogs.
          loaderData.selectedScope.kind === "org" ? (
            <ButtonLink
              to={marketplaceNewDraftPath(loaderData.selectedScope.organization.slug, catalog)}
              variant="ghost"
            >
              <Icon name="plus" className="size-4" />
              New draft
            </ButtonLink>
          ) : null
        }
      />
      <div className={`${backofficePageBodyClassName} flex flex-1 flex-col`}>
        <Outlet context={context} />
      </div>
    </div>
  );
}
