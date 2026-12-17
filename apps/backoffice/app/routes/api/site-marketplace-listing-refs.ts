import {
  MARKETPLACE_MAX_PAGE_SIZE,
  type MarketplaceSiteListingRefs,
} from "@leyway/api/v0/marketplace";

import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { loadMarketplaceListingRefs } from "../backoffice/marketplace/listing-route.server";
import type { Route } from "./+types/site-marketplace-listing-refs";

/** Every published public listing's ref, page by page as search would reach them, for the sitemap. */
export async function loader({ context }: Route.LoaderArgs) {
  const objects = context.get(BackofficeWorkerContext).runtime.objects;
  const marketplace = objects.marketplace.singleton().commands;
  const listingIds: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await marketplace.listPublishedListings({
      pageSize: MARKETPLACE_MAX_PAGE_SIZE,
      cursor,
    });
    listingIds.push(...page.listings.map((listing) => listing.listingId));
    cursor = page.hasNextPage ? page.nextCursor : undefined;
  } while (cursor !== undefined);
  const listingRefs = await loadMarketplaceListingRefs(objects, listingIds);
  return Response.json({
    listingRefs: listingIds.map((listingId) => listingRefs[listingId]),
  } satisfies MarketplaceSiteListingRefs);
}
