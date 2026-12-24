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
import { Analytics } from "./analytics";

// Deployed, people open the app on its own host; Backoffice's dev server listens on a port of its
// own.
const APP_ORIGINS = {
  site: "",
  app: import.meta.env.BACKOFFICE_DEV_ORIGIN ?? "https://app.leyway.com",
};

export const links: Route.LinksFunction = () => [
  // The ".ico" claims every size so browsers that read SVG favicons still pick the SVG.
  { rel: "icon", href: "/favicon.ico", sizes: "any" },
  { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
  { rel: "apple-touch-icon", href: "/apple-touch-icon-180x180.png" },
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

/** The language the page is written in: the one its loader names as its `locale`, or English. */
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
    <html lang={locale} className="antialiased">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        {/* The site is always light. Browsers that tint their bars from theme-color would
            otherwise pick a color from the page, such as the hero's dark photo. It is the light
            theme's --background, which the document shows. */}
        <meta name="theme-color" content="#fbf9f8" />
        <Meta />
        <Links />
      </head>
      {/* Every page sets its headings in the body's Plus Jakarta Sans, as the landing page's hero
          does, not the theme's Outfit, which stays the app's. */}
      <body className="flex min-h-dvh flex-col [--font-heading:var(--font-sans)]">
        <AppOriginsProvider origins={APP_ORIGINS}>
          <Analytics locale={locale}>{children}</Analytics>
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

  return (
    <div className="min-h-screen bg-background p-space-400 text-sm">
      <h1 className="text-2xl font-semibold">{message}</h1>
      <p className="mt-space-100 text-zinc-600">{details}</p>
    </div>
  );
}
