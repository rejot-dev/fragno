import { DOCS_SECTIONS } from "@fragno-private/leyway-docs/pages";
import { isLocale } from "@leyway/design-system/i18n/locale";

import type { Route } from "./+types/docs-index";

/**
 * The docs' pages in one language, in the sidebar's order, for clients that list or download them,
 * such as the Leyway CLI. Each page is at `/<lang>/docs/<slug>.md` as markdown.
 */
export function loader({ params }: Route.LoaderArgs) {
  const locale = params.lang;
  if (!isLocale(locale)) {
    throw new Response("Not Found", { status: 404 });
  }
  return Response.json({
    sections: DOCS_SECTIONS.map((section) => ({
      title: section.title[locale],
      pages: section.pages.map((page) => ({
        slug: page.slug,
        title: page.title[locale],
        description: page.description[locale],
      })),
    })),
  });
}
