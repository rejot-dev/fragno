/**
 * Where Backoffice serves a published listing's pictures. Backoffice's `/api` shares the site's
 * domain when deployed; its dev server listens on a port of its own.
 */
export function marketplaceMediaPath(appOrigin: string, listingRef: string): string {
  return `${appOrigin}/api/site/marketplace/${listingRef}`;
}
