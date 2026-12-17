import type { MarketplaceVisibility } from "@leyway/api/v0/marketplace";
import {
  type BackofficeContextScope,
  backofficeScopeOrganization,
} from "@leyway/api/v0/shared/scope";

import {
  backofficeRouteScopeFromResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { backofficeRouteScopePath } from "@/backoffice-runtime/route-scope";
import type { BrowsableMarketplaceScope } from "@/fragno/marketplace/owner";

/** Catalog route segments; "marketplace" keeps the public catalog's established URL. */
export type MarketplaceCatalog = "marketplace" | "organization";

/**
 * A route below one of the Marketplace's tabs, such as a package or a listing, exports this as its
 * `handle`; the tabs give way to the trail back that its page draws.
 */
export const BELOW_MARKETPLACE_TAB = { belowMarketplaceTab: true } as const;

/** Each catalog's name in the catalog page's filter. */
export const MARKETPLACE_CATALOG_LABELS = {
  marketplace: "Public",
  organization: "Organization",
} satisfies Record<MarketplaceCatalog, string>;

export const marketplaceCatalogVisibility = (catalog: MarketplaceCatalog): MarketplaceVisibility =>
  catalog === "organization" ? "organization" : "public";

export const marketplaceCatalogForVisibility = (
  visibility: MarketplaceVisibility,
): MarketplaceCatalog => (visibility === "organization" ? "organization" : "marketplace");

const marketplaceScopeBasePath = (scope: BackofficeScopeSelection) =>
  `/backoffice/marketplace/${backofficeRouteScopePath(
    backofficeRouteScopeFromResolvedScope(scope),
  )}`;

export const marketplaceScopeTabPath = (
  scope: BackofficeScopeSelection,
  tab: MarketplaceCatalog = "marketplace",
) => `${marketplaceScopeBasePath(scope)}/${tab}`;

/** Resolves a catalog route to the Marketplace it reads from the route's scope. */
export function marketplaceForCatalog(
  scope: BackofficeContextScope,
  catalog: string | undefined,
): { catalog: MarketplaceCatalog; marketplace: BrowsableMarketplaceScope } {
  if (catalog === "marketplace") {
    return { catalog, marketplace: { kind: "system" } };
  }
  // Only workspaces that belong to an organization have an organization Marketplace.
  const organization = backofficeScopeOrganization(scope);
  if (catalog === "organization" && organization) {
    return { catalog, marketplace: organization };
  }
  throw new Response("Not Found", { status: 404 });
}

/** Organization and project workspaces browse their organization's Marketplace beside the public one. */
export const marketplaceCatalogsForScope = (
  scope: BackofficeScopeSelection,
): MarketplaceCatalog[] =>
  backofficeScopeOrganization(scope) ? ["marketplace", "organization"] : ["marketplace"];
