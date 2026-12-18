/**
 * Where Backoffice serves a published listing's pictures: on the app's own host when deployed, and
 * on its dev server's port locally.
 */
export function marketplaceMediaPath(appOrigin: string, listingRef: string): string {
  return `${appOrigin}/api/site/marketplace/${listingRef}`;
}
