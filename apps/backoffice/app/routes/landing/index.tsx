import "./landing.css";
import "@fragno-private/design-system/components.css";

import { headingFontLatinUrl } from "@fragno-private/design-system/brand-font";
import { ClientOnly } from "@fragno-private/design-system/client-only";
import {
  PillArrow,
  PillButtonLink,
  PillLabel,
} from "@fragno-private/design-system/controls/pill-button";
import { LoadingBar } from "@fragno-private/design-system/feedback/loading-bar";
import {
  LandingHeroDawn,
  LandingHeroRange,
} from "@fragno-private/design-system/landing/hero-range";
import { LandingHomeSections } from "@fragno-private/design-system/landing/home";
import { LANDING_GRID_CLASS_NAME } from "@fragno-private/design-system/landing/landing-section";
import {
  LandingColumnLines,
  LandingHeader,
} from "@fragno-private/design-system/layout/landing-header";
import { useScrolled } from "@fragno-private/design-system/layout/use-scrolled";
import { lazy, Suspense } from "react";

import { ScreenFrame } from "./dashboard-demo/screen-frame";
import { HeroPeel } from "./hero-peel";
import { LandingFontPicker } from "./landing-font-picker";
import { LandingFooter } from "./landing-footer";
import { LandingGridOverlay } from "./landing-grid-overlay";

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

export function meta() {
  const title = "Leyway — AI that shows its work";
  const description =
    "Describe how your business runs, and Leyway writes it as workflows you can read. They run the same way every time, ask before they act, and record every step.";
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
  return (
    <div className="relative">
      {/* As tall as the timeline bar, which on phones adds a line for the playing chapter's title. */}
      <ScreenFrame
        label="The Leyway dashboard demo"
        bar={<div className="min-h-14 max-sm:min-h-21" />}
      >
        {null}
      </ScreenFrame>
      {/* Above the timeline bar, which is as tall as its sections. */}
      <div className="absolute inset-x-0 top-0 bottom-14 flex items-center justify-center max-sm:bottom-21">
        {/* In the preview's black and white, like the screen it stands in for. */}
        <div className="w-48 grayscale">
          <LoadingBar label="Loading the Leyway dashboard demo" />
        </div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const scrolled = useScrolled();

  return (
    <div
      data-backoffice-root
      // The landing page sets its headings in the body's Plus Jakarta Sans, not the theme's Outfit.
      className="bo-grid-backdrop relative min-h-svh overflow-x-clip bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)] [--font-heading:var(--font-sans)]"
    >
      <LandingHeader startsOverDark={true} nav="product" />
      {/* Only the page's own content is main, so the header and footer keep their banner and
          contentinfo landmarks. */}
      <main>
        {/* The hero's grainy black and gray stays fixed in both themes, so it reads the same for
          everyone. It runs up behind the header, the header's height and its border, and is padded
          back down by the same, so the header blurs it from the top of the page. */}
        <section
          data-scrolled={scrolled || undefined}
          data-landing-dark
          className="group/hero relative -mt-[calc(var(--spacing)*16+1px)] overflow-hidden bg-[var(--bo-charcoal)] pt-[calc(var(--spacing)*16+1px)] text-white"
        >
          {/* Under the same grainy film as the other heroes. */}
          <div aria-hidden="true" className="landing-film-mono">
            <LandingHeroDawn />
            <LandingHeroRange />
          </div>
          {/* The bottom padding is the dashboard's overlap (36 spacing units on sm, 44 on lg), the
            YC pill above it (space-300 tall, space-300 clear of the preview), and a section's
            space between the copy and the pill. Phones show no preview, so nothing overlaps; they
            add space-400 above and below the copy instead, so the hero stays tall. */}
          <div className="mx-auto flex w-full max-w-landing items-center px-page pt-[calc(3.625rem+var(--spacing-space-400))] pb-[calc(var(--spacing-section)+var(--spacing-space-300)*2+var(--spacing-space-400))] sm:min-h-[min(920px,calc(100svh-1rem))] sm:pt-[5.25rem] sm:pb-[calc(var(--spacing)*36+var(--spacing-section)+var(--spacing-space-300)*2)] lg:min-h-0 lg:pt-[11.375rem] lg:pb-[calc(var(--spacing)*44+var(--spacing-section)+var(--spacing-space-300)*2)]">
            <div className="landing-hero-fold relative min-w-0 flex-1">
              <div className="landing-hero-copy relative z-10 text-center lg:text-left">
                {/* Set open rather than tight: near-natural spacing and a little air between the
                  lines, in one white, so the heading reads calm over the photo. */}
                {/* From lg up, where the copy sits left, the "A"'s ink starts 0.011em right of its
                  origin in this font, weight and tracking; the margin pulls it back so the
                  heading's ink lines up with the paragraph below. */}
                <h1 className="mx-auto max-w-[1040px] font-heading text-[clamp(2.5rem,5.75vw,5rem)] leading-[1.05] font-semibold tracking-[-0.02em] text-balance lg:mr-0 lg:-ml-[0.011em] lg:text-[76.5px]">
                  Automate your
                  <br />
                  business with AI
                </h1>
                {/* A size between body and heading, with room between its lines, in a white a little
                  softer than the heading's so the heading leads. */}
                <p className="mx-auto mt-space-300 max-w-[36rem] text-[clamp(1.125rem,1.7vw,1.375rem)] leading-[1.65] text-pretty text-white/88 lg:mx-0">
                  Turn business processes into workflows. Connect your tools and apps to Leyway and
                  let AI build automations. Deterministic and auditable.
                </p>
                {/* From lg up, laid on the header's columns like its lines. The button starts on
                  the content column's edge, the header's whole outset in from the first line, so
                  it lines up with the copy above it, and fills its column to space-100 from the
                  next line. The marketplace button that sat past that line is off the site for
                  now. The pill draws in the hero's white ink. */}
                <div className="mt-space-400 flex flex-wrap justify-center gap-space-100 [--bo-bg:var(--bo-ink)] [--bo-fg:#ffffff] lg:-mx-space-150 lg:grid lg:grid-cols-[var(--landing-header-columns,auto_1fr)] lg:gap-0">
                  <PillButtonLink
                    to="/backoffice"
                    variant="filled"
                    size="default"
                    ring={false}
                    className="justify-self-start lg:mr-space-100 lg:ml-space-150 lg:justify-self-stretch"
                  >
                    <PillLabel>Open app</PillLabel>
                    <PillArrow />
                  </PillButtonLink>
                </div>
              </div>
            </div>
          </div>
          {/* Over the connections, under the copy. */}
          <LandingColumnLines />
          <HeroPeel />
        </section>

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
            than the copy, so it sits space-300 above it however tall the hero grows; it fades
            with the copy as the page scrolls. */}
          <div className="landing-hero-copy absolute inset-x-0 bottom-full mb-space-300 flex justify-center">
            {/* Leaves the site for Y Combinator's, so it opens in a new tab. */}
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
                <circle cx="7" cy="7" r="7" fill="#ffffff" mask="url(#landing-yc-cutout)" />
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
              Backed by Y Combinator
            </a>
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
        <LandingHomeSections />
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
