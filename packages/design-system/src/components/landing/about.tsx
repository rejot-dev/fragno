import { LeywayLockup } from "../brand/leyway-lockup";
import { LeywayMark } from "../brand/leyway-mark";
import { pillClassName, PillArrow, PillLabel } from "../controls/pill-button";
import { type Locale, useLocale } from "../i18n/locale";
import { LandingCyclingWord } from "./cycling-word";
import { LandingHeroDawn, LandingHeroRange } from "./hero-range";
import {
  LANDING_GRID_CLASS_NAME,
  LANDING_SECTION_INTRO_CLASS_NAME,
  LANDING_SECTION_TITLE_CLASS_NAME,
  LandingColumn,
  LandingPageColumn,
} from "./landing-section";
import { LandingTeamMember } from "./team-member";

const FOUNDERS_EMAIL = "founders@leyway.com";

// The team, in the order the page shows them.
const TEAM = ["wilco-kruijer", "niklas-kors"] as const;

const COPY: Record<
  Locale,
  {
    headline: string;
    lede: string;
    philosophyTitle: string;
    // Copywriting/Philosophy's argument as one paragraph, with Direction's building blocks and
    // the Target audience's approved access and recorded steps.
    philosophy: string;
    teamTitle: string;
    roles: Record<(typeof TEAM)[number], string>;
    closingTitleStart: string;
    // The kinds of work a business runs, one at a time in the closing's title.
    closingProcesses: readonly string[];
    closingProcessesSpoken: string;
    closingTitleEnd: string;
    contactUs: string;
  }
> = {
  en: {
    headline: "We build automation that businesses can trust.",
    lede: "Leyway turns how a business runs into workflows. You describe the process, agents write it, and it runs the same way every time: deterministic, auditable, and in your control.",
    philosophyTitle: "Why we build it this way.",
    philosophy:
      "Most of a business should run the same way every time. Invoices, approvals, and handoffs are what it depends on, and that is why it can be trusted. Automation exists to remove the random, so an agent that improvises the job on every run brings back the problem automation was for. Agents are flexible, and that is their strength: they find the fixed patterns in the work your teams do by hand and write them as workflows, from secure building blocks we build and curate. The workflows do the work, the same way every time, with only the access you approve and every step on the record. As your business changes, the agents evolve the workflows with it.",
    teamTitle: "The team",
    roles: { "wilco-kruijer": "Co-founder", "niklas-kors": "Founding engineer" },
    closingTitleStart: "Tell us how your",
    closingProcesses: ["invoicing", "onboarding", "support", "planning", "sales"],
    closingProcessesSpoken: "invoicing, onboarding, support, planning, or sales",
    closingTitleEnd: "runs.",
    contactUs: "Contact us",
  },
  nl: {
    headline: "We bouwen automatisering waar bedrijven op kunnen vertrouwen.",
    lede: "Leyway maakt workflows van de manier waarop een bedrijf draait. Jij beschrijft het proces, agents schrijven het uit, en het draait elke keer op dezelfde manier: voorspelbaar, controleerbaar en onder jouw regie.",
    philosophyTitle: "Waarom we het zo bouwen.",
    philosophy:
      "Het meeste werk in een bedrijf hoort elke keer hetzelfde te gaan. Facturen, goedkeuringen en overdrachten zijn waar het op draait, en daardoor kun je erop vertrouwen. Automatisering is er om het toeval weg te nemen, dus een agent die het werk bij elke run opnieuw verzint, brengt precies het probleem terug waar automatisering voor was. Agents zijn flexibel, en daar zit hun kracht: ze vinden de vaste patronen in het werk dat je teams nu met de hand doen en schrijven die uit als workflows, opgebouwd uit veilige bouwstenen die wij bouwen en beheren. De workflows doen het werk, elke keer op dezelfde manier, met alleen de toegang die jij goedkeurt en elke stap vastgelegd. Verandert je bedrijf, dan laten de agents de workflows met je bedrijf mee veranderen.",
    teamTitle: "Het team",
    roles: { "wilco-kruijer": "Medeoprichter", "niklas-kors": "Founding engineer" },
    closingTitleStart: "Vertel ons hoe jouw",
    closingProcesses: ["facturatie", "onboarding", "klantenservice", "planning", "verkoop"],
    closingProcessesSpoken: "facturatie, onboarding, klantenservice, planning of verkoop",
    closingTitleEnd: "draait.",
    contactUs: "Neem contact op",
  },
};

/** The About page: what Leyway is for, why it is built the way it is, and who builds it. */
export function LandingAbout() {
  const copy = COPY[useLocale()];
  return (
    <>
      <AboutHero />
      <LandingPageColumn>
        {/* On the landing grid: from lg the text takes the left six columns and the logo sits
            centered in the right six; below lg it follows the text. */}
        <section
          aria-labelledby="landing-about-philosophy"
          className={`${LANDING_GRID_CLASS_NAME} items-center`}
        >
          <div className="col-span-full lg:col-span-6">
            <h2 id="landing-about-philosophy" className={LANDING_SECTION_TITLE_CLASS_NAME}>
              {copy.philosophyTitle}
            </h2>
            <p className={LANDING_SECTION_INTRO_CLASS_NAME}>{copy.philosophy}</p>
          </div>
          <div className="col-span-full mt-heading flex lg:col-span-6 lg:col-start-7 lg:mt-0 lg:justify-center">
            <LeywayLockup className="text-[length:calc(var(--spacing)*18)] text-[var(--bo-fg)]" />
          </div>
        </section>

        {/* The two of them side by side, centered under the philosophy. Unheaded, so the
            section is named for screen readers alone. */}
        <section aria-label={copy.teamTitle} className="flex justify-center">
          <ul className="grid w-full max-w-lg grid-cols-2 gap-space-1200">
            {TEAM.map((person) => (
              <li key={person}>
                <LandingTeamMember person={person} role={copy.roles[person]} />
              </li>
            ))}
          </ul>
        </section>
      </LandingPageColumn>

      {/* Closes on the homepage's light gray band, in the light theme's ink in both themes, as the
          sales pages do. */}
      <div className="overflow-hidden bg-[var(--bo-stone)] py-section text-[#111827] [--bo-bg:var(--bo-stone)] [--bo-fg:#111827] [--bo-muted:#56647a]">
        <LandingColumn>
          {/* The homepage closing's watermark: the mark oversized behind the text, in light grays a
              step apart on the band, standing on its bottom edge and sunk 30% below it. */}
          <section aria-labelledby="landing-about-closing" className="relative isolate">
            <LeywayMark className="pointer-events-none absolute -right-[24%] -bottom-section -z-10 h-[clamp(14rem,32vw,30rem)] translate-y-[30%] [--leyway-mark-back:#e6e6e2] [--leyway-mark-front:#dcdcd8] [--leyway-mark-ground:#cdcdc9]" />
            <h2
              id="landing-about-closing"
              className="max-w-4xl font-heading text-[clamp(2.25rem,4.6vw,4.25rem)] leading-[1] font-[560] tracking-[-0.03em] text-balance"
            >
              {copy.closingTitleStart}{" "}
              {/* Its own line, kept whole, so a word of another width never moves a line break. */}
              <span className="block whitespace-nowrap">
                <LandingCyclingWord
                  words={copy.closingProcesses}
                  spoken={copy.closingProcessesSpoken}
                />{" "}
                {copy.closingTitleEnd}
              </span>
            </h2>
            {/* A white pill on the gray band: the band's ink swapped, so the filled pill draws white
                with the ink as its label. */}
            <div className="mt-heading [--bo-bg:#111827] [--bo-fg:#ffffff]">
              <a
                href={`mailto:${FOUNDERS_EMAIL}`}
                className={pillClassName({ variant: "filled", size: "default", ring: true })}
              >
                <PillLabel>{copy.contactUs}</PillLabel>
                <PillArrow />
              </a>
            </div>
          </section>
        </LandingColumn>
      </div>
    </>
  );
}

/**
 * The page's opening, on the homepage's dark dawn band so the page reads as Leyway's. Like the
 * homepage's hero, it runs up behind the header, the header's height and its border, and is padded
 * back down by the same, so the header blurs it from the top of the page.
 */
function AboutHero() {
  const copy = COPY[useLocale()];
  return (
    <section
      data-landing-dark
      aria-labelledby="landing-about-hero"
      className="relative -mt-[calc(var(--spacing)*16+1px)] overflow-hidden bg-[var(--bo-charcoal)] pt-[calc(var(--spacing)*16+1px)] text-white"
    >
      <div aria-hidden="true" className="landing-film-mono">
        <LandingHeroDawn />
        <LandingHeroRange />
      </div>
      <div className="relative mx-auto w-full max-w-landing px-page py-section">
        <h1
          id="landing-about-hero"
          className="max-w-4xl font-heading text-[clamp(2.25rem,4.2vw,3.75rem)] leading-[1.05] font-semibold tracking-[-0.02em] text-balance"
        >
          {copy.headline}
        </h1>
        <p className="mt-stack max-w-[40rem] text-[clamp(1.125rem,1.5vw,1.25rem)] leading-[1.65] text-pretty text-white/88">
          {copy.lede}
        </p>
      </div>
    </section>
  );
}
