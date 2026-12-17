/**
 * A picture's address, among the pictures of its listing's latest release served at `mediaPath`:
 * the listing's page in Backoffice, and Backoffice's API for Leyway's site.
 */
export function marketplaceListingMediaSrc(
  mediaPath: string,
  listing: { latestVersion: string },
  path: string,
): string {
  return `${mediaPath}/media/${encodeURIComponent(listing.latestVersion)}/${path}`;
}
