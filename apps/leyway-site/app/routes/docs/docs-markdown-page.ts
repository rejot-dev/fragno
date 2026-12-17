import { docsMarkdownResponse } from "@fragno-private/leyway-docs/markdown.server";
import { isLocale } from "@leyway/design-system/i18n/locale";

import type { Route } from "./+types/docs-markdown-page";

/** A docs page as markdown at its own URL, `/en/docs/mcp.md`, for links and agents that cannot set `Accept`. */
export async function loader({ request, params }: Route.LoaderArgs) {
  const response = isLocale(params.lang)
    ? await docsMarkdownResponse(request, params.lang, params.page)
    : null;
  if (response === null) {
    throw new Response("Not Found", { status: 404 });
  }
  return response;
}
