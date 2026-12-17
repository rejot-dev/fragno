import type { MarketplaceListing } from "@leyway/api/v0/marketplace";

/** A picture's address under its listing's page, in the public Marketplace and in Backoffice alike. */
export function marketplaceListingMediaSrc(
  listingPath: string,
  listing: Pick<MarketplaceListing, "latestVersion">,
  path: string,
): string {
  return `${listingPath}/media/${encodeURIComponent(listing.latestVersion)}/${path}`;
}
