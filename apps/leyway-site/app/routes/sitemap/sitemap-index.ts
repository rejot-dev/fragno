import type { Route } from "./+types/sitemap-index";
import { sitemapIndexResponse } from "./sitemap-xml";

/** The sitemaps of the public pages, at the address search engines already know. */
export function loader({ request }: Route.LoaderArgs) {
  const { origin } = new URL(request.url);
  return sitemapIndexResponse([
    `${origin}/sitemap-pages.xml`,
    `${origin}/sitemap-integrations.xml`,
  ]);
}
