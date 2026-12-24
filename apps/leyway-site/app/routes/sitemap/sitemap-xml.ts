import { LOCALES, localizedPath } from "@leyway/design-system/i18n/locale";

/**
 * A sitemap of public pages: one entry per page and language, each naming the page's other
 * languages. The page's path without a language is its x-default: it sends visitors on to the page
 * in their own.
 */
export function localizedSitemapResponse(origin: string, paths: readonly string[]): Response {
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
  return xmlResponse(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${entries.join("\n")}
</urlset>
`);
}

/** A sitemap index, naming the sitemaps at `urls`. */
export function sitemapIndexResponse(urls: readonly string[]): Response {
  const entries = urls.map((url) => `<sitemap><loc>${escapeXml(url)}</loc></sitemap>`);
  return xmlResponse(`<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join("\n")}
</sitemapindex>
`);
}

function xmlResponse(body: string): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      // Crawlers fetch it rarely; an hour keeps new listings from waiting long.
      "Cache-Control": "public, max-age=3600",
    },
  });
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
