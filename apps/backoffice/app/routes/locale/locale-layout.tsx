import { isLocale, LocaleProvider } from "@leyway/design-system/i18n/locale";
import { LandingBookACall } from "@leyway/design-system/landing/book-a-call";
import { Outlet, useMatches } from "react-router";

import { DOCS_PAGE_ROUTE_ID } from "../backoffice/route-ids";
import type { Route } from "./+types/locale-layout";

/** The public pages in one language, named by the path's first segment: `/en/…` or `/nl/…`. */
export function loader({ params }: Route.LoaderArgs) {
  if (!isLocale(params.lang)) {
    throw new Response("Not Found", { status: 404 });
  }
  return { locale: params.lang };
}

export default function LocaleLayout({ loaderData }: Route.ComponentProps) {
  // The docs are read, not a way in, so they leave their corner to the reader.
  const docs = useMatches().some((match) => match.id === DOCS_PAGE_ROUTE_ID);
  return (
    <LocaleProvider locale={loaderData.locale}>
      <Outlet />
      {docs ? null : <LandingBookACall />}
    </LocaleProvider>
  );
}
