import type { ReactNode } from "react";

import { PillArrow, PillButtonLink, PillLabel, pillClassName } from "../controls/pill-button";
import { type Locale, useLocale } from "../i18n/locale";
import { LANDING_SECTION_TITLE_CLASS_NAME, LandingColumn } from "./landing-section";

// The businesses already running on Leyway, by their own logos. Each logo's height is set by eye, so
// the marks look about the same size whatever their proportions. Each logo links to its business's
// website. The logos themselves are the businesses', so the app supplies them rather than the
// published design system.
export type LandingCustomerId = "dpc-bouw" | "x-road" | "momentum-club" | "moyai" | "smaac";

type Customer = { id: LandingCustomerId; name: string; heightClassName: string; website: string };
const CUSTOMERS: readonly Customer[] = [
  { id: "dpc-bouw", name: "DPC Bouw", heightClassName: "h-8", website: "https://dpc-bouw.nl/" },
  { id: "x-road", name: "X-Road", heightClassName: "h-9", website: "https://x-road.nl/" },
  {
    id: "momentum-club",
    name: "Momentum Club",
    heightClassName: "h-7",
    website: "https://getmomentum.club/",
  },
  { id: "moyai", name: "Moyai", heightClassName: "h-9", website: "https://moyai.ai/" },
  { id: "smaac", name: "Smaac", heightClassName: "h-8", website: "https://www.smaac.nl/en" },
];

const COPY: Record<
  Locale,
  {
    title: string;
    app: { title: string; body: string; action: string };
    agency: { title: string; body: string; actionLabel: string; actionPrefix: string };
    customers: string;
  }
> = {
  en: {
    title: "The time to start is now.",
    app: {
      title: "Start in the app.",
      body: "Open the app, connect the tools your teams already use, and describe how a process runs. Your first workflow runs in minutes.",
      action: "Start automating",
    },
    agency: {
      title: "Start with our agency partner.",
      body: "Velocity, our dedicated agency partner, maps how your business runs, connects your tools, and builds your first workflows with you.",
      actionLabel: "Talk to Velocity",
      actionPrefix: "Talk to",
    },
    customers: "Already running on Leyway",
  },
  nl: {
    title: "Dit is het moment om te beginnen.",
    app: {
      title: "Begin in de app.",
      body: "Open de app, koppel de tools die je teams al gebruiken en beschrijf hoe een proces loopt. Binnen een paar minuten draait je eerste workflow.",
      action: "Begin met automatiseren",
    },
    agency: {
      title: "Begin met ons partnerbureau.",
      body: "Velocity, ons vaste partnerbureau, brengt in kaart hoe je bedrijf draait, koppelt je tools en bouwt samen met jou je eerste workflows.",
      actionLabel: "Praat met Velocity",
      actionPrefix: "Praat met",
    },
    customers: "Draait al op Leyway",
  },
};

/**
 * The two ways in, as two open columns split by a line, like the how-it-works grid above: start in
 * the app for free straight away, or have the agency partner set Leyway up with you. Under them, the
 * businesses already running on it.
 */
export function LandingGetStarted({
  customerLogos,
  velocityMark,
}: {
  /** Each customer's logo, by URL. */
  customerLogos: Record<LandingCustomerId, string>;
  /**
   * The agency partner's wordmark, in the page's ink, shown in its button. It is theirs, so the
   * app supplies it.
   */
  velocityMark: ReactNode;
}) {
  const copy = COPY[useLocale()];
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
          {copy.title}
        </h2>
        {/* The gap is the separator: the grid's background shows through it. */}
        <div className="mt-heading grid grid-cols-[minmax(0,1fr)] gap-px bg-[var(--bo-border)] md:grid-cols-[repeat(2,minmax(0,1fr))]">
          <GetStartedPath
            title={copy.app.title}
            body={copy.app.body}
            action={
              // The page's call to action again, as the hero's filled pill.
              <PillButtonLink to="/backoffice" variant="filled" size="default" ring={false}>
                <PillLabel>{copy.app.action}</PillLabel>
                <PillArrow />
              </PillButtonLink>
            }
          />
          <GetStartedPath
            title={copy.agency.title}
            body={copy.agency.body}
            action={
              // Outlined beside the filled one, so the call to action leads. It leaves the site, so
              // it is a plain link drawn as a pill rather than a router link.
              <a
                href="https://www.velocity-ai.nl/"
                target="_blank"
                rel="noopener noreferrer"
                aria-label={copy.agency.actionLabel}
                className={pillClassName({ variant: "outlined", size: "default", ring: false })}
              >
                <PillLabel>{copy.agency.actionPrefix}</PillLabel>
                {velocityMark}
                <PillArrow />
              </a>
            }
          />
        </div>
        {/* A business's own colors would fight the violet, so every logo is a white silhouette:
            darkened to black, then inverted. */}
        <div className="mt-heading flex flex-col gap-space-300 border-t border-(--bo-border) pt-heading md:flex-row md:items-center md:gap-space-800">
          <p className="shrink-0 text-sm text-(--bo-muted)">{copy.customers}</p>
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
                    src={customerLogos[customer.id]}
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
      <p className="mt-space-150 max-w-md text-base leading-relaxed text-pretty text-[var(--bo-muted)]">
        {body}
      </p>
      <div className="pt-space-400">{action}</div>
    </div>
  );
}
