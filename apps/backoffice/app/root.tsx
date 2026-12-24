import "./app.css";

import { brandFontLatinUrl } from "@leyway/design-system/brand-font";
import { isLocale, type Locale } from "@leyway/design-system/i18n/locale";
import { AppOriginsProvider } from "@leyway/design-system/layout/app-origins";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useMatches,
} from "react-router";

import type { Route } from "./+types/root";
import { AnalyticsConsentBar } from "./components/backoffice/analytics-consent-bar";
import { getRouteErrorDebugDetails } from "./routes/backoffice/route-errors";

// Leyway's site (apps/leyway-site) serves leyway.com alone, while Backoffice also answers on other
// hosts, such as backoffice.rejot.dev and a standalone Node server, where a relative link to the
// site's pages would reach Backoffice. Its dev server listens on a port of its own.
const APP_ORIGINS = {
  site: import.meta.env.LEYWAY_SITE_DEV_ORIGIN ?? "https://leyway.com",
  app: "",
};

export const links: Route.LinksFunction = () => [
  // Generated from public/favicon.svg by `pnpm favicons:generate` (pwa-assets.config.ts). The
  // ".ico" claims every size so browsers that read SVG favicons still pick the SVG.
  { rel: "icon", href: "/favicon.ico", sizes: "any" },
  { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
  { rel: "apple-touch-icon", href: "/apple-touch-icon-180x180.png" },
  { rel: "manifest", href: "/manifest.webmanifest" },
  // Preloaded so the design system's @font-face resolves before the first paint; without it the
  // page paints in the system fallback and swaps to the brand font later.
  {
    rel: "preload",
    as: "font",
    type: "font/woff2",
    href: brandFontLatinUrl,
    crossOrigin: "anonymous",
  },
];

// The defaults for routes that set no metadata of their own. As the root route's meta rather than
// tags in the layout, a route that does set its own replaces them, so every page serves one title
// and description, and link previews read the page's own.
export const meta: Route.MetaFunction = () => {
  const description = "A programmable workspace for operations, automation, and files.";
  return [
    { name: "description", content: description },
    { property: "og:title", content: "Leyway" },
    { property: "og:description", content: description },
    { property: "og:type", content: "website" },
  ];
};

/**
 * The language the page is written in: the one a public page's loader names as its `locale`, or
 * English, the app's.
 */
function usePageLocale(): Locale {
  const matches = useMatches();
  for (const match of [...matches].reverse()) {
    const data: unknown = match.loaderData;
    if (
      typeof data === "object" &&
      data !== null &&
      "locale" in data &&
      typeof data.locale === "string" &&
      isLocale(data.locale)
    ) {
      return data.locale;
    }
  }
  return "en";
}

export function Layout({ children }: { children: React.ReactNode }) {
  const locale = usePageLocale();
  return (
    <html lang={locale} className="antialiased" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <Meta />
        <Links />
      </head>
      <body className="flex min-h-dvh flex-col">
        <AppOriginsProvider origins={APP_ORIGINS}>
          {/* First in the document, though it shows at the bottom of the screen, so screen reader
              and keyboard users meet it before the page. */}
          <AnalyticsConsentBar locale={locale} />
          {children}
        </AppOriginsProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = "Unexpected error";
  let details = "An unexpected error occurred while loading this page.";

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "Not Found" : "Request failed";
    details = error.statusText || details;
  } else if (error instanceof Error) {
    details = error.message;
  }

  const debugDetails =
    import.meta.env.MODE === "development" ? getRouteErrorDebugDetails(error) : null;

  return (
    <div className="min-h-screen bg-background p-space-400 text-sm">
      <h1 className="text-2xl font-semibold">{message}</h1>
      <p className="mt-space-100 text-zinc-600">{details}</p>
      {debugDetails ? (
        <details className="mt-space-200" open>
          <summary className="cursor-pointer text-xs font-medium text-zinc-500">
            Error details
          </summary>
          <pre className="mt-space-100 max-h-[70vh] overflow-auto border border-zinc-200 bg-zinc-50 p-space-150 text-xs whitespace-pre-wrap text-zinc-900">
            {debugDetails}
          </pre>
        </details>
      ) : null}
    </div>
  );
}
