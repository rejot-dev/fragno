import { localizedPath } from "@leyway/design-system/i18n/locale";
import { requestLocale } from "@leyway/design-system/i18n/request-locale";
import { redirect } from "react-router";

import type { Route } from "./+types/locale-redirect";

/**
 * Sends a public page's path without a language, such as `/` or an older link to `/docs`, to that
 * page in the visitor's language.
 */
export function loader({ request, url }: Route.LoaderArgs) {
  // `url`, not the request's: a client-side navigation fetches the page's data at `<path>.data`,
  // and `url` is the page's own path without that suffix.
  return redirect(`${localizedPath(requestLocale(request), url.pathname)}${url.search}`, {
    // The answer depends on the visitor, so caches must not hand one visitor's to another.
    headers: { Vary: "Accept-Language, Cookie", "Cache-Control": "private, no-store" },
  });
}
