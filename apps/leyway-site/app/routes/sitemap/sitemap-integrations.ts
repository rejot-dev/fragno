import { SUPPORTED_INTEGRATIONS } from "@fragno-private/leyway-docs/integrations";

import type { Route } from "./+types/sitemap-integrations";
import { localizedSitemapResponse } from "./sitemap-xml";

/**
 * One page per supported integration. They outnumber the site's own pages a hundredfold, so they
 * have a sitemap of their own, which Search Console reports on apart from the pages that matter
 * most.
 */
export function loader({ request }: Route.LoaderArgs) {
  const { origin } = new URL(request.url);
  return localizedSitemapResponse(
    origin,
    SUPPORTED_INTEGRATIONS.map(({ id }) => `/integrations/${id}`),
  );
}
