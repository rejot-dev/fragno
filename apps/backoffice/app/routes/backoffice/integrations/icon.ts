import type { Route } from "./+types/icon";
import { catalogIconSource } from "./integration-icon";

/**
 * Logos change rarely and are named by their provider, not their content, so browsers keep one for
 * a month and then show it while they check it again.
 */
const LOGO_CACHE_CONTROL = "public, max-age=2592000, stale-while-revalidate=2592000";

const IMAGE_CONTENT_TYPES = new Set([
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/svg+xml",
  "image/webp",
]);

/** Headers a validator answer keeps, so a browser's own check of its kept logo is answered 304. */
const VALIDATORS = ["etag", "last-modified"];

/**
 * Serves a catalog provider's logo from the Connector's catalog. Mounted outside the Backoffice
 * layout, unauthenticated: the logos are public, and the Connect page shows dozens at once.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const source = catalogIconSource(new URL(request.url).pathname);
  if (source === null) {
    return new Response(null, { status: 404 });
  }
  const conditions = new Headers();
  for (const name of ["if-none-match", "if-modified-since"]) {
    const value = request.headers.get(name);
    if (value !== null) {
      conditions.set(name, value);
    }
  }
  const upstream = await fetch(source, { headers: conditions });
  const headers = new Headers({
    "cache-control": LOGO_CACHE_CONTROL,
    "x-content-type-options": "nosniff",
    // SVG logos style themselves with inline styles; served from Leyway's origin, nothing in one may
    // load or run.
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "cross-origin-resource-policy": "same-origin",
  });
  for (const name of VALIDATORS) {
    const value = upstream.headers.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }
  if (upstream.status === 304) {
    return new Response(null, { status: 304, headers });
  }
  const contentType = upstream.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (!upstream.ok || contentType === undefined || !IMAGE_CONTENT_TYPES.has(contentType)) {
    await upstream.body?.cancel();
    return new Response(null, { status: upstream.status === 404 ? 404 : 502 });
  }
  headers.set("content-type", contentType);
  return new Response(upstream.body, { headers });
}
