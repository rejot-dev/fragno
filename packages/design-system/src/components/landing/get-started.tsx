import type { ReactNode } from "react";

import { PillArrow, PillButtonLink, PillLabel, pillClassName } from "../controls/pill-button";
import { type Locale, useLocale } from "../i18n/locale";
import { useAppOrigins } from "../layout/app-origins";
import { LANDING_SECTION_TITLE_CLASS_NAME, LandingColumn } from "./landing-section";

const COPY: Record<
  Locale,
  {
    title: string;
    app: { title: string; body: string; action: string };
    agency: { title: string; body: string; actionLabel: string; actionPrefix: string };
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
  },
};

/**
 * The two ways in, as two open columns: start in the app for free straight away, or have the agency
 * partner set Leyway up with you.
 */
export function LandingGetStarted({
  velocityMark,
}: {
  /**
   * The agency partner's wordmark, in the page's ink, shown in its button. It is theirs, so the
   * app supplies it.
   */
  velocityMark: ReactNode;
}) {
  const copy = COPY[useLocale()];
  const origins = useAppOrigins();
  return (
    // A full-width band in the hero sky's violet, in both themes. It redefines the page's colors, as
    // the footer does, so the rule, the text, and the pills take white ink without saying so.
    // Padded less than a section apart: it holds two short columns, not a section's visual.
    <section
      aria-labelledby="landing-get-started"
      className="bg-[#463c96] py-space-600 text-(--bo-fg) [--bo-bg:#463c96] [--bo-border:rgb(255_255_255/0.22)] [--bo-fg:#ffffff] [--bo-muted:rgb(255_255_255/0.75)] lg:py-space-800"
    >
      <LandingColumn>
        <h2 id="landing-get-started" className={LANDING_SECTION_TITLE_CLASS_NAME}>
          {copy.title}
        </h2>
        <div className="mt-heading grid grid-cols-[minmax(0,1fr)] gap-x-cards gap-y-0 md:grid-cols-[repeat(2,minmax(0,1fr))]">
          <GetStartedPath
            title={copy.app.title}
            body={copy.app.body}
            action={
              // The page's call to action again, as the hero's filled pill.
              <PillButtonLink
                to={`${origins.app}/backoffice`}
                reloadDocument
                variant="filled"
                size="default"
                ring={false}
              >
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
    // Stacked, the second is set a heading's gap below the first.
    // The title, text, and action are rows of the parent's grid, so side by side columns share them:
    // their text and actions start level however their titles and text wrap.
    <div className="row-span-3 grid grid-rows-subgrid gap-y-0 max-md:last:pt-heading">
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
