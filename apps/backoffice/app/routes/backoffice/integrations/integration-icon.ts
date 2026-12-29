/** Where the Connector's catalog keeps its providers' logos. */
const CATALOG_ICONS_URL = "https://static.oomol.com/logo/";

/** Where Leyway serves the catalog's logos from its own origin, so browsers can keep them. */
export const INTEGRATION_ICONS_PATH = "/backoffice/integration-icons/";

/**
 * The address a catalog icon is shown from: Leyway's own path for a logo the catalog keeps, which
 * it serves with long caching, and any other icon's own URL.
 */
export function integrationIconUrl(iconUrl: string): string {
  return iconUrl.startsWith(CATALOG_ICONS_URL)
    ? `${INTEGRATION_ICONS_PATH}${iconUrl.slice(CATALOG_ICONS_URL.length)}`
    : iconUrl;
}

/**
 * The catalog logo a path under the icons path names, or null when it names none, such as one that
 * climbs out of the catalog's logos with `..`.
 */
export function catalogIconSource(pathname: string): URL | null {
  if (!pathname.startsWith(INTEGRATION_ICONS_PATH)) {
    return null;
  }
  const source = new URL(pathname.slice(INTEGRATION_ICONS_PATH.length), CATALOG_ICONS_URL);
  return source.href.startsWith(CATALOG_ICONS_URL) && source.href !== CATALOG_ICONS_URL
    ? source
    : null;
}
