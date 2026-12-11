import { localizedPath } from "@fragno-private/design-system/i18n/locale";
import { redirect } from "react-router";

import type { Route } from "./+types/locale-redirect";
import { requestLocale } from "./request-locale.server";

/**
 * Sends a public page's path without a language, such as `/` or an older link to `/docs`, to that
 * page in the visitor's language.
 */
export function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  return redirect(`${localizedPath(requestLocale(request), url.pathname)}${url.search}`, {
    // The answer depends on the visitor, so caches must not hand one visitor's to another.
    headers: { Vary: "Accept-Language, Cookie", "Cache-Control": "private, no-store" },
  });
}
