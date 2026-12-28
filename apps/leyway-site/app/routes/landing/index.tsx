import "@leyway/design-system/components.css";

import { ScreenFrame } from "@leyway/design-system/app-preview/screen-frame";
import { headingFontLatinUrl } from "@leyway/design-system/brand-font";
import { isChristmas } from "@leyway/design-system/brand/christmas";
import { ClientOnly } from "@leyway/design-system/client-only";
import { PillArrow, PillButtonLink, PillLabel } from "@leyway/design-system/controls/pill-button";
import { LoadingBar } from "@leyway/design-system/feedback/loading-bar";
import {
  isLocale,
  type Locale,
  useLocale,
  useLocalizedPath,
} from "@leyway/design-system/i18n/locale";
import { LandingHeroCopy } from "@leyway/design-system/landing/hero-copy";
import { LandingHeroDawn, LandingHeroRange } from "@leyway/design-system/landing/hero-range";
import { LandingHeroSnow } from "@leyway/design-system/landing/hero-snow";
import { LandingHomeSections } from "@leyway/design-system/landing/home";
import { LANDING_GRID_CLASS_NAME } from "@leyway/design-system/landing/landing-section";
import { useAppOrigins } from "@leyway/design-system/layout/app-origins";
import { LandingFooter } from "@leyway/design-system/layout/landing-footer";
import { LandingHeader } from "@leyway/design-system/layout/landing-header";
import { lazy, Suspense } from "react";
import { Link } from "react-router";

import { BLOG_POSTS } from "../blog/blog-posts";
import type { Route } from "./+types/index";
import { HeroPeel } from "./hero-peel";
import { HeroPillSwap } from "./hero-pill-swap";
import { LANDING_INTEGRATIONS } from "./integrations";
import { LandingFontPicker } from "./landing-font-picker";
import { LandingGridOverlay } from "./landing-grid-overlay";
import { VelocityLogo } from "./velocity-logo";

// Preloaded like the brand font in root.tsx, so the headings paint in Outfit from the start.
export function links() {
  return [
    {
      rel: "preload",
      as: "font",
      type: "font/woff2",
      href: headingFontLatinUrl,
      crossOrigin: "anonymous",
    },
  ];
}

const COPY: Record<
  Locale,
  {
    title: string;
    description: string;
    headline: readonly [string, string];
    lede: string;
    openApp: string;
    connectAi: string;
    backedByYc: string;
    latestPost: string;
    demoLabel: string;
    demoLoading: string;
  }
> = {
  en: {
    title: "Leyway — Accelerated automation, without the risk",
    description:
      "Leyway is an automation workspace that evolves with your business. We provide the secure and reliable building blocks your agents work with.",
    headline: ["Accelerated automation,", "without the risk"],
    lede: "Turn business processes into workflows. Connect your tools and apps to Leyway and let AI build automations. Deterministic and auditable.",
    openApp: "Open app",
    connectAi: "Connect your AI",
    backedByYc: "Backed by Y Combinator",
    latestPost: "New:",
    demoLabel: "The Leyway dashboard demo",
    demoLoading: "Loading the Leyway dashboard demo",
  },
  nl: {
    title: "Leyway — Sneller automatiseren, zonder risico",
    description:
      "Leyway is een automatiseringsomgeving die meegroeit met je bedrijf. Wij leveren de veilige en betrouwbare bouwstenen waarmee je agents werken.",
    headline: ["Sneller automatiseren,", "zonder risico"],
    lede: "Maak van je bedrijfsprocessen workflows. Koppel je tools en apps aan Leyway en laat AI de automatiseringen bouwen. Voorspelbaar en controleerbaar.",
    openApp: "Open de app",
    connectAi: "Koppel je AI",
    backedByYc: "Gesteund door Y Combinator",
    latestPost: "Nieuw:",
    demoLabel: "De demo van het Leyway-dashboard",
    demoLoading: "De demo van het Leyway-dashboard wordt geladen",
  },
};

export function meta({ params }: Route.MetaArgs) {
  // The language layout turns any other language away with a 404; meta reads the path on its own.
  const { title, description } = COPY[isLocale(params.lang) ? params.lang : "en"];
  const ogImage = "https://leyway.com/og-image.png";

  return [
    { title },
    { name: "description", content: description },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:type", content: "website" },
    { property: "og:image", content: ogImage },
    { property: "og:image:width", content: "1200" },
    { property: "og:image:height", content: "630" },
    { property: "og:image:alt", content: title },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: title },
    { name: "twitter:description", content: description },
    { name: "twitter:image", content: ogImage },
  ];
}

/**
 * The snow is decided on the server, so the page hydrates with the snow it was rendered with. The
 * newest post is read here too, so the posts' text stays out of the landing page's bundle.
 */
export function loader({ params }: Route.LoaderArgs) {
  const [latestPost] = BLOG_POSTS;
  return {
    christmas: isChristmas(Date.now()),
    latestPost: {
      slug: latestPost.slug,
      // The language layout turns any other language away with a 404; loaders run side by side.
      title: latestPost.text[isLocale(params.lang) ? params.lang : "en"].title,
    },
  };
}

// The loading bar shows at least this long, even when the demo's chunk is already cached, so it
// reads as the demo arriving rather than a flicker.
const DASHBOARD_DEMO_MIN_LOADING_MS = 800;

// The dashboard demo is the page's heaviest part, so it loads in the browser after the page
// renders, in its own chunk; the server renders only its placeholder.
const DashboardDemo = lazy(async () => {
  const [{ DashboardDemoPlayer }, { DASHBOARD_DEMO_STATE }] = await Promise.all([
    import("./dashboard-demo/dashboard-demo-player"),
    import("./dashboard-demo/dashboard-demo-state"),
    new Promise((resolve) => {
      setTimeout(resolve, DASHBOARD_DEMO_MIN_LOADING_MS);
    }),
  ]);
  return { default: () => <DashboardDemoPlayer state={DASHBOARD_DEMO_STATE} /> };
});

/**
 * The demo's empty frame while it loads: the same screen and timeline bar, so nothing shifts when
 * the demo arrives, with a loading bar centered on the screen. The loading bar lies over the frame
 * rather than in it, since the frame hides its screen until it has measured itself in the browser.
 */
function DashboardDemoLoading() {
  const copy = COPY[useLocale()];
  return (
    <div className="relative">
      {/* As tall as the timeline bar, which on phones adds a line for the playing chapter's title. */}
      <ScreenFrame gloss label={copy.demoLabel} bar={<div className="min-h-14 max-sm:min-h-21" />}>
        {null}
      </ScreenFrame>
      {/* Above the timeline bar, which is as tall as its sections. */}
      <div className="absolute inset-x-0 top-0 bottom-14 flex items-center justify-center max-sm:bottom-21">
        {/* In the preview's black and white, like the screen it stands in for. */}
        <div className="w-48 grayscale">
          <LoadingBar label={copy.demoLoading} />
        </div>
      </div>
    </div>
  );
}

export default function LandingPage({ loaderData }: Route.ComponentProps) {
  const origins = useAppOrigins();
  const copy = COPY[useLocale()];
  const localized = useLocalizedPath();

  return (
    <div
      data-backoffice-root
      className="bo-grid-backdrop relative min-h-svh overflow-x-clip bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)]"
    >
      <LandingHeader startsOverDark={true} nav="product" />
      {/* Only the page's own content is main, so the header and footer keep their banner and
          contentinfo landmarks. */}
      <main>
        {/* The hero's grainy black and gray stays fixed in both themes, so it reads the same for
          everyone. It runs up behind the header, the header's height and its border, and is padded
          back down by the same, so the header blurs it from the top of the page. */}
        <section
          data-landing-dark
          className="group/hero relative -mt-[calc(var(--spacing)*20+1px)] overflow-hidden bg-[var(--bo-charcoal)] pt-[calc(var(--spacing)*20+1px)] text-white"
        >
          {/* Under the same grainy film as the other heroes. */}
          <div aria-hidden="true" className="landing-film-mono">
            <LandingHeroDawn />
            <LandingHeroRange />
          </div>
          {/* Outside the film, so the flakes stay white rather than taking its grain. */}
          {loaderData.christmas && <LandingHeroSnow />}
          {/* The bottom padding is the dashboard's overlap (36 spacing units on sm, 44 on lg), the
            YC pill above it (space-300 tall, space-300 clear of the preview), and a section's
            space between the copy and the pill. From sm up the top padding is that same section's
            space, so the centered copy stands as far below the header as above the pill. Phones
            show no preview, so nothing overlaps; they add space-400 above and below the copy
            instead, so the hero stays tall. */}
          <div className="mx-auto flex w-full max-w-landing items-center px-page pt-[calc(3.625rem+var(--spacing-space-400))] pb-[calc(var(--spacing-section)+var(--spacing-space-300)*2+var(--spacing-space-400))] sm:min-h-[min(920px,calc(100svh-1rem))] sm:pt-section sm:pb-[calc(var(--spacing)*36+var(--spacing-section)+var(--spacing-space-300)*2)] lg:min-h-0 lg:pb-[calc(var(--spacing)*44+var(--spacing-section)+var(--spacing-space-300)*2)]">
            <div className="relative min-w-0 flex-1">
              <div className="relative z-10 text-center">
                <LandingHeroCopy headline={copy.headline} lede={copy.lede} />
                {/* The marketplace button that sat beside this one is off the site for now. The pill
                  draws in the hero's white ink, its label in the sky's violet. */}
                <div className="mt-space-400 flex flex-wrap justify-center gap-space-100 [--bo-bg:var(--bo-violet)] [--bo-fg:#ffffff]">
                  <PillButtonLink
                    to={`${origins.app}/backoffice`}
                    reloadDocument
                    variant="filled"
                    size="default"
                    ring={false}
                    className="whitespace-nowrap"
                  >
                    <PillLabel>{copy.openApp}</PillLabel>
                    <PillArrow />
                  </PillButtonLink>
                  {/* The other way in: an assistant the visitor already uses, connected over MCP. */}
                  <PillButtonLink
                    to={localized("/docs/mcp")}
                    variant="outlined"
                    size="default"
                    ring={false}
                    className="whitespace-nowrap"
                  >
                    <PillLabel>{copy.connectAi}</PillLabel>
                  </PillButtonLink>
                </div>
              </div>
            </div>
          </div>
          <HeroPeel />
        </section>

        <LandingHomeSections
          preview={
            <>
              {/* The dashboard overlaps the hero's lower edge, so the product is the first thing under the
          pitch. Phones have no room for it, so it is hidden there. It sits on the page's column
          grid: all 8 columns from sm, and the middle 10 of 12 from lg, so it stays a preview rather than filling wide screens and its
          edges line up with the columns. Its screen is shown in a light black and white
          (DashboardDemoPlayer). */}
              {/* The overlap is geometry, not spacing: the hero's padding and this margin are measured in
            the same unit, so the two stay level. */}
              <div className="relative z-20 sm:-mt-[calc(var(--spacing)*36)] lg:-mt-[calc(var(--spacing)*44)]">
                {/* The YC pill, centered on the page like the copy and the header's logo (the header's free
            middle column is not: its links are wider on the right). Anchored to the preview rather
            than the copy, so it sits space-300 above it however tall the hero grows. */}
                <div className="absolute inset-x-0 bottom-full mb-space-300 flex justify-center">
                  <HeroPillSwap
                    firstLabel={copy.backedByYc}
                    secondLabel={`${copy.latestPost} ${loaderData.latestPost.title}`}
                    first={
                      // Leaves the site for Y Combinator's, so it opens in a new tab.
                      <a
                        href="https://www.ycombinator.com/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group/yc inline-flex h-space-300 items-center gap-space-050 rounded-full border border-white/25 bg-white/20 pr-space-150 pl-space-100 text-xs font-medium text-white no-underline backdrop-blur-sm transition-colors duration-150 outline-none hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      >
                        {/* A white disc with the Y cut out of it, so the pill shows through the letter. The
                    baseline sits half the font's cap height below the center, centering the Y. On
                    hover, Y Combinator's own orange with a white Y grows out of its center over it,
                    overshooting a little before it settles; with reduced motion it only fades in. */}
                        <svg aria-hidden="true" viewBox="0 0 14 14" className="size-3.5">
                          <mask id="landing-yc-cutout">
                            <rect width="14" height="14" fill="#ffffff" />
                            <text
                              x="7"
                              y="10.2"
                              textAnchor="middle"
                              fontSize="9"
                              fontWeight="700"
                              fill="#000000"
                            >
                              Y
                            </text>
                          </mask>
                          <circle
                            cx="7"
                            cy="7"
                            r="7"
                            fill="#ffffff"
                            mask="url(#landing-yc-cutout)"
                          />
                          <g className="origin-center scale-0 opacity-0 transition-[opacity,scale] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] [transform-box:fill-box] group-hover/yc:scale-100 group-hover/yc:opacity-100 motion-reduce:scale-100">
                            <circle cx="7" cy="7" r="7" fill="#ff6600" />
                            <text
                              x="7"
                              y="10.2"
                              textAnchor="middle"
                              fontSize="9"
                              fontWeight="700"
                              fill="#ffffff"
                            >
                              Y
                            </text>
                          </g>
                        </svg>
                        {copy.backedByYc}
                      </a>
                    }
                    second={
                      // The newest post, in the same pill, behind an article's mark where Y
                      // Combinator's has its own. Its title is cut off rather than wrapped where the
                      // screen is too narrow for it.
                      <Link
                        to={localized(`/blog/${loaderData.latestPost.slug}`)}
                        className="inline-flex h-space-300 max-w-full min-w-0 items-center gap-space-050 rounded-full border border-white/25 bg-white/20 pr-space-150 pl-space-100 text-xs font-medium text-white no-underline backdrop-blur-sm transition-colors duration-150 outline-none hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      >
                        {/* A white disc with an article's lines cut out of it, drawn like Y Combinator's
                            disc with its Y, so the two pills match. */}
                        <svg aria-hidden="true" viewBox="0 0 14 14" className="size-3.5 shrink-0">
                          <mask id="landing-post-cutout">
                            <rect width="14" height="14" fill="#ffffff" />
                            <path
                              d="M4.25 4.75h5.5M4.25 7h5.5M4.25 9.25h3.25"
                              fill="none"
                              stroke="#000000"
                              strokeWidth="1.25"
                              strokeLinecap="round"
                            />
                          </mask>
                          <circle
                            cx="7"
                            cy="7"
                            r="7"
                            fill="#ffffff"
                            mask="url(#landing-post-cutout)"
                          />
                        </svg>
                        <span className="shrink-0 text-white/70">{copy.latestPost}</span>
                        <span className="ml-space-050 truncate">{loaderData.latestPost.title}</span>
                        <span aria-hidden="true" className="ml-space-050 shrink-0">
                          →
                        </span>
                      </Link>
                    }
                  />
                </div>
                <div className="relative mx-auto hidden w-full max-w-landing px-page sm:block">
                  <div className={LANDING_GRID_CLASS_NAME}>
                    <div
                      data-grid-guide="Preview"
                      className="col-span-full lg:col-span-10 lg:col-start-2"
                    >
                      <ClientOnly fallback={<DashboardDemoLoading />}>
                        <Suspense fallback={<DashboardDemoLoading />}>
                          <DashboardDemo />
                        </Suspense>
                      </ClientOnly>
                    </div>
                  </div>
                </div>
              </div>
            </>
          }
          integrations={LANDING_INTEGRATIONS}
          velocityMark={<VelocityLogo />}
        />
      </main>

      <LandingFooter />
      {/* Design tools for development; production builds drop them. */}
      {import.meta.env.DEV && (
        <>
          <LandingGridOverlay />
          <LandingFontPicker />
        </>
      )}
    </div>
  );
}
