import type { ReactNode } from "react";

import dpcBouwUrl from "../../customer-logos/dpc-bouw.webp?url";
import momentumClubUrl from "../../customer-logos/momentum-club.webp?url";
import moyaiUrl from "../../customer-logos/moyai.svg?url";
import smaacUrl from "../../customer-logos/smaac.svg?url";
import xRoadUrl from "../../customer-logos/x-road.webp?url";
import { PillArrow, PillButtonLink, PillLabel, pillClassName } from "../controls/pill-button";
import { LANDING_SECTION_TITLE_CLASS_NAME, LandingColumn } from "./landing-section";
import { VelocityLogo } from "./velocity-logo";

// The businesses already running on Leyway, by their own logos. Each logo's height is set by eye, so
// the marks look about the same size whatever their proportions. Each logo links to its business's
// website.
type Customer = { name: string; src: string; heightClassName: string; website: string };
const CUSTOMERS: readonly Customer[] = [
  { name: "DPC Bouw", src: dpcBouwUrl, heightClassName: "h-8", website: "https://dpc-bouw.nl/" },
  { name: "X-Road", src: xRoadUrl, heightClassName: "h-9", website: "https://x-road.nl/" },
  {
    name: "Momentum Club",
    src: momentumClubUrl,
    heightClassName: "h-7",
    website: "https://getmomentum.club/",
  },
  { name: "Moyai", src: moyaiUrl, heightClassName: "h-9", website: "https://moyai.ai/" },
  { name: "Smaac", src: smaacUrl, heightClassName: "h-8", website: "https://www.smaac.nl/en" },
];

/**
 * The two ways in, as two open columns split by a line, like the how-it-works grid above: start in
 * the app for free straight away, or have the agency partner set Leyway up with you. Under them, the
 * businesses already running on it.
 */
export function LandingGetStarted() {
  return (
    // A full-width band in the hero sky's violet, in both themes. It redefines the page's colors, as
    // the footer does, so the columns, their separator, and the pills take white ink without saying so.
    // Padded less than a section apart: it holds two short columns, not a section's visual.
    <section
      aria-labelledby="landing-get-started"
      className="bg-[#463c96] py-space-600 text-(--bo-fg) [--bo-bg:#463c96] [--bo-border:rgb(255_255_255/0.22)] [--bo-fg:#ffffff] [--bo-muted:rgb(255_255_255/0.75)] lg:py-space-800"
    >
      <LandingColumn>
        <h2 id="landing-get-started" className={LANDING_SECTION_TITLE_CLASS_NAME}>
          Start today, your way
        </h2>
        {/* The gap is the separator: the grid's background shows through it. */}
        <div className="mt-heading grid grid-cols-[minmax(0,1fr)] gap-px bg-[var(--bo-border)] md:grid-cols-[repeat(2,minmax(0,1fr))]">
          <GetStartedPath
            title="Start in one click"
            body="It's free to get started. Open the app, connect the tools you already use, and describe how a process runs; your first workflow runs in minutes."
            action={
              // The page's call to action again, as the hero's filled pill.
              <PillButtonLink to="/backoffice" variant="filled" size="default" ring={false}>
                <PillLabel>Start automating</PillLabel>
                <PillArrow />
              </PillButtonLink>
            }
          />
          <GetStartedPath
            title="Get help from our agency"
            body="Velocity, our dedicated agency partner, maps how your business runs, connects your tools, and builds your first automations with you."
            action={
              // Outlined beside the filled one, so the call to action leads. It leaves the site, so
              // it is a plain link drawn as a pill rather than a router link.
              <a
                href="https://www.velocity-ai.nl/"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Talk to Velocity"
                className={pillClassName({ variant: "outlined", size: "default", ring: false })}
              >
                <PillLabel>Talk to</PillLabel>
                <VelocityLogo tone="ink" />
                <PillArrow />
              </a>
            }
          />
        </div>
        {/* A business's own colors would fight the violet, so every logo is a white silhouette:
            darkened to black, then inverted. */}
        <div className="mt-heading flex flex-col gap-space-300 border-t border-(--bo-border) pt-heading md:flex-row md:items-center md:gap-space-800">
          <p className="shrink-0 text-sm text-(--bo-muted)">Already running on Leyway</p>
          <ul className="flex flex-wrap items-center gap-x-space-500 gap-y-space-300 sm:gap-x-space-800">
            {CUSTOMERS.map((customer) => (
              <li key={customer.name} className="flex items-center">
                {/* The logo's alt text names the link. */}
                <a
                  href={customer.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center transition-opacity hover:opacity-75"
                >
                  <img
                    src={customer.src}
                    alt={customer.name}
                    className={`w-auto brightness-0 invert ${customer.heightClassName}`}
                  />
                </a>
              </li>
            ))}
          </ul>
        </div>
      </LandingColumn>
    </section>
  );
}

function GetStartedPath({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action: ReactNode;
}) {
  return (
    // Side by side, padded only towards the separator, both by a card's padding, so the line sits
    // in the middle of a gutter as wide on either side as a card's inset. Unpadded above and below, so the separator runs from the titles' tops to the
    // actions' feet, and the heading's gap above is the heading token alone. Stacked, they span the
    // column, padded only on either side of the line between them.
    // The title, text, and action are rows of the parent's grid, so side by side columns share them:
    // their text and actions start level however their titles and text wrap.
    <div className="row-span-3 grid grid-rows-subgrid gap-y-0 bg-[var(--bo-bg)] max-md:first:pb-card max-md:last:pt-card md:odd:pr-card md:even:pl-card">
      <h3 className="font-heading text-[clamp(1.5rem,2.2vw,1.875rem)] leading-[1.1] font-medium tracking-[-0.02em] text-balance">
        {title}
      </h3>
      <p className="mt-space-150 max-w-md text-base leading-7 text-pretty text-[var(--bo-muted)]">
        {body}
      </p>
      <div className="pt-space-400">{action}</div>
    </div>
  );
}
