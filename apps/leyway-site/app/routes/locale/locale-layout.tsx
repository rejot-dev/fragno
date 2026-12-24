import {
  isLocale,
  type Locale,
  LOCALES,
  LocaleProvider,
  localizedPath,
} from "@leyway/design-system/i18n/locale";
import { LandingBookACall } from "@leyway/design-system/landing/book-a-call";
import { Outlet, useLocation, useMatches } from "react-router";

import { DOCS_PAGE_ROUTE_ID } from "../../route-ids";
import type { Route } from "./+types/locale-layout";

/** The public pages in one language, named by the path's first segment: `/en/…` or `/nl/…`. */
export function loader({ params, url }: Route.LoaderArgs) {
  if (!isLocale(params.lang)) {
    throw new Response("Not Found", { status: 404 });
  }
  return { locale: params.lang, origin: url.origin };
}

export default function LocaleLayout({ loaderData }: Route.ComponentProps) {
  // The docs are read, not a way in, so they leave their corner to the reader.
  const docs = useMatches().some((match) => match.id === DOCS_PAGE_ROUTE_ID);
  return (
    <LocaleProvider locale={loaderData.locale}>
      <LanguageLinks locale={loaderData.locale} origin={loaderData.origin} />
      <Outlet />
      {docs ? null : <LandingBookACall />}
    </LocaleProvider>
  );
}

/**
 * Names the page's own address as its canonical one, and its address in every language, so search
 * engines index each language's page rather than folding them together as duplicates. The path
 * without a language is the x-default: it sends visitors on to the page in their own. React hoists
 * the links into the head.
 */
function LanguageLinks({ locale, origin }: { locale: Locale; origin: string }) {
  // The location, not the loader: the layout's loader does not run again as the visitor moves
  // between pages in one language.
  const { pathname } = useLocation();
  const path = pathname.slice(`/${locale}`.length) || "/";
  return (
    <>
      <link rel="canonical" href={`${origin}${pathname}`} />
      {LOCALES.map((locale) => (
        <link
          key={locale}
          rel="alternate"
          hrefLang={locale}
          href={`${origin}${localizedPath(locale, path)}`}
        />
      ))}
      <link rel="alternate" hrefLang="x-default" href={`${origin}${path}`} />
    </>
  );
}
