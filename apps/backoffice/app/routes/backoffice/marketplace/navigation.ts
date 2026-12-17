import { marketplaceSlugSchema } from "@leyway/api/v0/marketplace";
import { z } from "zod";

import type { BackofficeScopeSelection } from "@/backoffice-runtime/resolved-scope";
import { backofficeRouteScopePath } from "@/backoffice-runtime/route-scope";
import { marketplaceListingSlug } from "@/fragno/marketplace/owner";

import { marketplaceScopeTabPath, type MarketplaceCatalog } from "./scope";

export const marketplaceListingRouteSchema = z.object({
  publisher: z
    .string()
    .regex(/^(?:@[a-z0-9]+(?:-[a-z0-9]+)*|system|user:[^/#]+|project:[^/#:]+:[^/#]+)$/u),
  packageSlug: marketplaceSlugSchema,
});

/** Public listing pages hand installation to the signed-in user's active workspace. */
export function marketplaceInstallEntryPath(listingRef: string): string {
  return `/backoffice/marketplace?${new URLSearchParams({ listing: listingRef })}`;
}

export function marketplaceListingPath(
  listingRef: string,
  scope: BackofficeScopeSelection,
  catalog: MarketplaceCatalog,
): string {
  return `${marketplaceScopeTabPath(scope, catalog)}/${listingRef}`;
}

export function buildPackageVersionPath(
  pathname: string,
  currentSearch: string,
  currentVersion: string,
  nextVersion: string,
): string {
  const search = new URLSearchParams(currentSearch);
  search.set("packageVersion", nextVersion);

  const selectedPath = search.get("packagePath")?.trim();
  const currentVersionRoot = `/package/${currentVersion}`;
  if (selectedPath === currentVersionRoot || selectedPath?.startsWith(`${currentVersionRoot}/`)) {
    search.set(
      "packagePath",
      `/package/${nextVersion}${selectedPath.slice(currentVersionRoot.length)}`,
    );
  }

  return `${pathname}?${search}`;
}

/**
 * Where an organization manages one of its listings: below the catalog the listing is in, in the
 * organization's own workspace, since only an organization publishes.
 */
export function marketplaceListingManagePath({
  listingId,
  organizationSlug,
  catalog,
  result,
}: {
  listingId: string;
  organizationSlug: string;
  catalog: MarketplaceCatalog;
  result: Readonly<Record<string, string>> | null;
}): string {
  const query = new URLSearchParams(result ?? {}).toString();
  return `${organizationCatalogPath(organizationSlug, catalog)}/@${organizationSlug}/${marketplaceListingSlug(listingId)}/manage${query ? `?${query}` : ""}`;
}

/** Where an organization starts a draft for one of its catalogs. */
export function marketplaceNewDraftPath(
  organizationSlug: string,
  catalog: MarketplaceCatalog,
): string {
  return `${organizationCatalogPath(organizationSlug, catalog)}/new`;
}

function organizationCatalogPath(organizationSlug: string, catalog: MarketplaceCatalog): string {
  return `/backoffice/marketplace/${backofficeRouteScopePath({ kind: "org", orgSlug: organizationSlug })}/${catalog}`;
}
