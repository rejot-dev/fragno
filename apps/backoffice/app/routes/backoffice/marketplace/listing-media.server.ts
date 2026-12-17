import type {
  BackofficeObjectRegistry,
  MarketplaceCommands,
} from "@/backoffice-runtime/object-registry";

import { resolveMarketplaceListingRoute } from "./listing-route.server";
import { MARKETPLACE_PACKAGE_ROOT_PATH } from "./package-files-model";
import { fetchPublishedMarketplacePackageFile } from "./package-files.server";

/**
 * Serves the pictures a listing's latest release names, and no other file, so the public
 * Marketplace can show them while package files stay behind sign-in.
 */
export async function fetchMarketplaceListingMedia({
  marketplace,
  objects,
  request,
  params,
}: {
  marketplace: Pick<MarketplaceCommands, "getPublishedListing" | "getListingStorage">;
  objects: BackofficeObjectRegistry;
  request: Request;
  params: Readonly<Record<string, string | undefined>>;
}): Promise<Response> {
  const { listingId } = await resolveMarketplaceListingRoute(objects, params);
  const detail = await marketplace.getPublishedListing({ listingId });
  const path = params["*"];
  if (
    !detail ||
    params.version !== detail.listing.latestVersion ||
    !path ||
    (path !== detail.listing.media.icon &&
      !detail.listing.media.screenshots.some((screenshot) => screenshot.path === path))
  ) {
    return new Response("Not Found", { status: 404 });
  }
  return fetchPublishedMarketplacePackageFile({
    manifest: await marketplace.getListingStorage({ listingId }),
    objects,
    request,
    path: `${MARKETPLACE_PACKAGE_ROOT_PATH}/${detail.listing.latestVersion}/${path}`,
  });
}
