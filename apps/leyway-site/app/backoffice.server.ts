import {
  type MarketplaceSiteCatalog,
  type MarketplaceSiteListing,
  marketplaceSiteCatalogSchema,
  marketplaceSiteListingRefsSchema,
  marketplaceSiteListingSchema,
} from "@leyway/api/v0/marketplace";
import { env } from "cloudflare:workers";

// The public Marketplace's data lives in Backoffice, which the site reaches through its service
// binding. The two deploy separately, so the site validates what it reads.

/** The curated listings, or, given `q`, a page of search results. */
export async function fetchMarketplaceCatalog(
  request: Request,
  search: { query: string; cursor: string | null },
): Promise<MarketplaceSiteCatalog> {
  const params = new URLSearchParams();
  if (search.query) {
    params.set("q", search.query);
  }
  if (search.cursor) {
    params.set("cursor", search.cursor);
  }
  return marketplaceSiteCatalogSchema.parse(
    await fetchBackoffice(request, `/api/site/marketplace?${params}`),
  );
}

/** One published listing, named by its ref's publisher and slug, with a page of its releases. */
export async function fetchMarketplaceListing(
  request: Request,
  listing: { publisher: string; packageSlug: string; versionCursor: string | null },
): Promise<MarketplaceSiteListing> {
  const params = new URLSearchParams();
  if (listing.versionCursor) {
    params.set("versionCursor", listing.versionCursor);
  }
  const path = `/api/site/marketplace/${encodeURIComponent(listing.publisher)}/${encodeURIComponent(listing.packageSlug)}`;
  return marketplaceSiteListingSchema.parse(await fetchBackoffice(request, `${path}?${params}`));
}

/** Every published listing's ref. */
export async function fetchMarketplaceListingRefs(request: Request): Promise<string[]> {
  return marketplaceSiteListingRefsSchema.parse(
    await fetchBackoffice(request, "/api/site/marketplace/listing-refs"),
  ).listingRefs;
}

/**
 * Backoffice's answer at `path`, on the visitor's own origin, which Backoffice also serves. A
 * visitor's mistake, such as a listing that does not exist, becomes the page's own 400 or 404.
 */
async function fetchBackoffice(request: Request, path: string): Promise<unknown> {
  // The dev registry, which would connect the binding, names one Backoffice for every worktree, so
  // the dev server reaches its own worktree's Backoffice over HTTP instead.
  const devOrigin = import.meta.env.BACKOFFICE_DEV_ORIGIN;
  const response =
    devOrigin === null
      ? await env.BACKOFFICE.fetch(new URL(path, request.url))
      : await fetch(new URL(path, devOrigin));
  if (response.status === 400 || response.status === 404) {
    throw new Response(await response.text(), { status: response.status });
  }
  if (!response.ok) {
    throw new Error(`Backoffice answered ${response.status} for ${path}.`);
  }
  return await response.json();
}
