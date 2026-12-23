import type { ArtifactSiteServing } from "@leyway/design-system/artifacts/artifacts-view";

import { backofficeFetch } from "@/fragno/auth/browser-auth.client";

/** How many sites one request may ask about; the server reads R2 once for each. */
export const SITE_SERVINGS_LIMIT = 50;

/** What each site serves, by path. */
export type SiteServings = Record<string, ArtifactSiteServing>;

/** Asks what up to `SITE_SERVINGS_LIMIT` sites serve, in a body, as their paths outgrow a URL. */
export async function requestSiteServings(
  servingsPath: string,
  sitePaths: readonly string[],
  signal: AbortSignal,
): Promise<SiteServings> {
  const response = await backofficeFetch(servingsPath, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(sitePaths),
    signal,
  });
  if (!response.ok) {
    throw new Error(`What the sites serve could not be read: HTTP ${response.status}.`);
  }
  // This application-owned resource route returns its action data unchanged.
  return await response.json<SiteServings>();
}
