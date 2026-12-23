import type { SpanReader } from "@fragno-dev/topology";

/**
 * The requests Backoffice's React Router serves, as
 * `app/worker-runtime/cloudflare-react-router-instrumentation.ts` records them.
 */
export function reactRouterSpans(locus: string): SpanReader {
  return (span) => {
    const { "http.route": route, "http.request.method": method } = span.attributes;
    // A request no route matches has no route.
    if (span.name !== "react_router.request" || typeof route !== "string") {
      return null;
    }
    const trigger = method === "GET" || method === "HEAD" ? "navigate" : "submit";
    return {
      kind: "request",
      // The home page's route is `/`; the others have no leading slash.
      target: { locus, endpoint: `${trigger} /${route.replace(/^\//, "")}`, request: null },
    };
  };
}
