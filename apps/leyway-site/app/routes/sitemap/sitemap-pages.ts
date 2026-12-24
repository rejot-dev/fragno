import { DOCS_SECTIONS } from "@fragno-private/leyway-docs/pages";
import { LANDING_CASES } from "@leyway/design-system/landing/cases";

import { fetchMarketplaceListingRefs } from "../../backoffice.server";
import type { Route } from "./+types/sitemap-pages";
import { localizedSitemapResponse } from "./sitemap-xml";

/**
 * The site's own pages, generated from what defines them: the docs' pages, the cases, and the
 * marketplace's published listings. A page added to any of those is listed without touching this
 * file. The integrations' pages have a sitemap of their own.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const { origin } = new URL(request.url);
  const listingRefs = await fetchMarketplaceListingRefs(request);

  return localizedSitemapResponse(origin, [
    "/",
    "/about",
    "/marketplace",
    ...DOCS_SECTIONS.flatMap((section) => section.pages.map((page) => `/docs/${page.slug}`)),
    ...Object.keys(LANDING_CASES.en).map((slug) => `/cases/${slug}`),
    ...listingRefs.map((listingRef) => `/marketplace/${listingRef}`),
  ]);
}
