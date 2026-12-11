import { isLocale, LocaleProvider } from "@fragno-private/design-system/i18n/locale";
import { Outlet } from "react-router";

import type { Route } from "./+types/locale-layout";

/** The public pages in one language, named by the path's first segment: `/en/…` or `/nl/…`. */
export function loader({ params }: Route.LoaderArgs) {
  if (!isLocale(params.lang)) {
    throw new Response("Not Found", { status: 404 });
  }
  return { locale: params.lang };
}

export default function LocaleLayout({ loaderData }: Route.ComponentProps) {
  return (
    <LocaleProvider locale={loaderData.locale}>
      <Outlet />
    </LocaleProvider>
  );
}
