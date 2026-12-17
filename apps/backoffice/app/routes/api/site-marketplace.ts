import {
  MARKETPLACE_MAX_PAGE_SIZE,
  type MarketplaceSiteCatalog,
  marketplaceSearchInputSchema,
} from "@leyway/api/v0/marketplace";

import {
  decodeMarketplaceListingCursor,
  MarketplaceListingCursorError,
} from "@/fragno/marketplace/pagination";
import { searchPublishedListings } from "@/fragno/marketplace/search";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { loadMarketplaceListingRefs } from "../backoffice/marketplace/listing-route.server";
import type { Route } from "./+types/site-marketplace";

/**
 * The public Marketplace as Leyway's site shows it: the curated listings, or, given `q`, a page of
 * search results. Anonymous visitors read only the public Marketplace; organization Marketplaces are
 * separate objects.
 */
export async function loader({ context, url }: Route.LoaderArgs) {
  const query = url.searchParams.get("q")?.trim() ?? "";
  if (query && !marketplaceSearchInputSchema._zod.innerType.shape.query.safeParse(query).success) {
    throw new Response("Search query is too long.", { status: 400 });
  }
  const cursor = url.searchParams.get("cursor")?.trim() || undefined;
  try {
    decodeMarketplaceListingCursor({ encodedCursor: cursor });
  } catch (error) {
    if (error instanceof MarketplaceListingCursorError) {
      throw new Response(error.message, { status: 400 });
    }
    throw error;
  }

  const objects = context.get(BackofficeWorkerContext).runtime.objects;
  const marketplace = objects.marketplace.singleton().commands;
  if (!query) {
    // Browsing shows only the curated set; search reaches every public listing.
    const { listings } = await marketplace.listFeaturedListings();
    const listingRefs = await loadMarketplaceListingRefs(
      objects,
      listings.map(({ listing }) => listing.listingId),
    );
    return Response.json({
      kind: "featured",
      listings,
      listingRefs,
    } satisfies MarketplaceSiteCatalog);
  }
  const page = await searchPublishedListings(marketplace, {
    query,
    category: undefined,
    // Search filters one candidate page, so examine as many listings per request as allowed.
    pageSize: MARKETPLACE_MAX_PAGE_SIZE,
    cursor,
  });
  const listingRefs = await loadMarketplaceListingRefs(
    objects,
    page.listings.map((listing) => listing.listingId),
  );
  return Response.json({
    kind: "search",
    query,
    listings: page.listings,
    nextCursor: page.nextCursor ?? null,
    hasNextPage: page.hasNextPage,
    listingRefs,
  } satisfies MarketplaceSiteCatalog);
}
