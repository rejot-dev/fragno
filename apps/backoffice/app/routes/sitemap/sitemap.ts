import { LOCALES, localizedPath } from "@fragno-private/design-system/i18n/locale";
import { LANDING_CASES } from "@fragno-private/design-system/landing/cases";
import { MARKETPLACE_MAX_PAGE_SIZE } from "@leyway/api/v0/marketplace";

import type { MarketplaceCommands } from "@/backoffice-runtime/object-registry";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { loadMarketplaceListingRefs } from "../backoffice/marketplace/listing-route.server";
import { DOCS_SECTIONS } from "../docs/docs-pages";
import type { Route } from "./+types/sitemap";

/**
 * The public pages for search engines, in every language, generated from what defines them: the
 * docs' pages, the cases, and the marketplace's published listings. A page added to any of those
 * is listed without touching this file.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const { origin } = new URL(request.url);
  const objects = context.get(BackofficeWorkerContext).runtime.objects;
  const listingIds = await publishedListingIds(objects.marketplace.singleton().commands);
  const listingRefs = await loadMarketplaceListingRefs(objects, listingIds);

  const paths = [
    "/",
    "/about",
    "/marketplace",
    ...DOCS_SECTIONS.flatMap((section) => section.pages.map((page) => `/docs/${page.slug}`)),
    ...Object.keys(LANDING_CASES.en).map((slug) => `/cases/${slug}`),
    ...listingIds.map((listingId) => `/marketplace/${listingRefs[listingId]}`),
  ];

  return new Response(sitemapXml(origin, paths), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      // Crawlers fetch it rarely; an hour keeps new listings from waiting long.
      "Cache-Control": "public, max-age=3600",
    },
  });
}

/** Every published listing, page by page, as search would reach them. */
async function publishedListingIds(
  marketplace: Pick<MarketplaceCommands, "listPublishedListings">,
): Promise<string[]> {
  const listingIds: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await marketplace.listPublishedListings({
      pageSize: MARKETPLACE_MAX_PAGE_SIZE,
      cursor,
    });
    listingIds.push(...page.listings.map((listing) => listing.listingId));
    cursor = page.hasNextPage ? page.nextCursor : undefined;
  } while (cursor !== undefined);
  return listingIds;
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
