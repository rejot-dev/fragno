import { SUPPORTED_INTEGRATIONS } from "@fragno-private/leyway-docs/integrations";
import { DOCS_SECTIONS } from "@fragno-private/leyway-docs/pages";
import { LOCALES, localizedPath } from "@leyway/design-system/i18n/locale";
import { LANDING_CASES } from "@leyway/design-system/landing/cases";

import { fetchMarketplaceListingRefs } from "../../backoffice.server";
import type { Route } from "./+types/sitemap";

/**
 * The public pages for search engines, in every language, generated from what defines them: the
 * docs' pages, the cases, the supported integrations, and the marketplace's published listings. A page added to any of those
 * is listed without touching this file.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const { origin } = new URL(request.url);
  const listingRefs = await fetchMarketplaceListingRefs(request);

  const paths = [
    "/",
    "/about",
    "/marketplace",
    ...DOCS_SECTIONS.flatMap((section) => section.pages.map((page) => `/docs/${page.slug}`)),
    ...Object.keys(LANDING_CASES.en).map((slug) => `/cases/${slug}`),
    ...SUPPORTED_INTEGRATIONS.map(({ id }) => `/integrations/${id}`),
    ...listingRefs.map((listingRef) => `/marketplace/${listingRef}`),
  ];

  return new Response(sitemapXml(origin, paths), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      // Crawlers fetch it rarely; an hour keeps new listings from waiting long.
      "Cache-Control": "public, max-age=3600",
    },
  });
}

/**
 * One entry per page and language, each naming the page's other languages. The page's path
 * without a language is its x-default: it sends visitors on to the page in their own.
 */
function sitemapXml(origin: string, paths: readonly string[]): string {
  const entries = paths.flatMap((path) => {
    const alternates = [
      ...LOCALES.map((locale) => alternateLink(locale, `${origin}${localizedPath(locale, path)}`)),
      alternateLink("x-default", `${origin}${path}`),
    ].join("");
    return LOCALES.map(
      (locale) =>
        `<url><loc>${escapeXml(`${origin}${localizedPath(locale, path)}`)}</loc>${alternates}</url>`,
    );
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${entries.join("\n")}
</urlset>
`;
}

function alternateLink(hreflang: string, href: string): string {
  return `<xhtml:link rel="alternate" hreflang="${hreflang}" href="${escapeXml(href)}"/>`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
