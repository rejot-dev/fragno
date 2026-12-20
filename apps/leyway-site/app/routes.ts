import { type RouteConfig, index, route } from "@react-router/dev/routes";

import { DOCS_PAGE_ROUTE_ID } from "./route-ids";

// The localized pages' paths without a language, as older links name them.
const LOCALIZED_PATHS = [
  "marketplace",
  "marketplace/:publisher/:packageSlug",
  "cases/:case",
  "about",
  "docs/:page?",
  "integrations/:integration",
  "for/healthcare-administration",
];

export default [
  // The pages, in every language, for search engines.
  route("sitemap.xml", "routes/sitemap/sitemap.ts"),
  // The pages live under their language. Their paths without one, the home page's and older
  // links', send the visitor on to the page in their language.
  index("routes/locale/locale-redirect.tsx", { id: "locale-redirect" }),
  ...LOCALIZED_PATHS.map((path) =>
    route(path, "routes/locale/locale-redirect.tsx", { id: `locale-redirect:${path}` }),
  ),
  route(":lang", "routes/locale/locale-layout.tsx", [
    index("routes/landing/index.tsx"),
    route("marketplace", "routes/marketplace/index.tsx"),
    route("marketplace/:publisher/:packageSlug", "routes/marketplace/listing.tsx"),
    route("cases/:case", "routes/cases/case.tsx"),
    route("about", "routes/about/about.tsx"),
    route("docs/:page?", "routes/docs/docs-page.tsx", { id: DOCS_PAGE_ROUTE_ID }),
    route("docs/:page.md", "routes/docs/docs-markdown-page.ts"),
    route("docs.json", "routes/docs/docs-index.ts"),
    route("integrations/:integration", "routes/integrations/integration.tsx"),
    // Sales pages, one per kind of organization; they are shared directly rather than linked from
    // the site.
    route("for/healthcare-administration", "routes/for/healthcare-administration.tsx"),
  ]),
  // Internal concepts, English only and shared by link; the sitemap leaves them out.
  route("concepts/agentic-workspace", "routes/concepts/agentic-workspace.tsx"),
  // The legal pages are English only.
  route("legal/:document", "routes/legal/legal-document.tsx"),
] satisfies RouteConfig;
