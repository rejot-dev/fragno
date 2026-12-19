import { LeywayMark } from "../brand/leyway-mark";
import { pillClassName, PillArrow, PillLabel } from "../controls/pill-button";
import { type Locale, useLocale } from "../i18n/locale";
import { Surface } from "../layout/surface";
import { LandingCyclingWord } from "./cycling-word";
import { LandingHeroDawn, LandingHeroRange } from "./hero-range";
import { LandingColumn, LandingPageColumn } from "./landing-section";
import { LandingReveal } from "./reveal";
import { LandingTeamMember } from "./team-member";

const FOUNDERS_EMAIL = "founders@leyway.com";

// The team, in the order the page shows them.
const TEAM = ["wilco-kruijer", "niklas-kors"] as const;

// The two kinds of work, and the four steps of the argument, in the order Copywriting/Philosophy
// gives them.
type Kind = { name: string; traits: readonly [string, string, string] };
type Step = { title: string; body: string };

const COPY: Record<
  Locale,
  {
    headline: string;
    lede: string;
    // Copywriting/Philosophy, as it is written there.
    philosophyTitle: string;
    philosophyIntro: string;
    kinds: readonly [Kind, Kind];
    argument: readonly [Step, Step, Step, Step];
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
    philosophyIntro:
      "There is a fundamental distinction between deterministic and probabilistic work. Leyway is built on keeping them apart, and on using each for what it does best.",
    kinds: [
      {
        name: "Deterministic work",
        traits: [
          "The same input gives the same result, every time.",
          "Most of a business, and for good reasons.",
          "What workflows do.",
        ],
      },
      {
        name: "Probabilistic work",
        traits: [
          "Flexible: finds patterns in chaotic environments.",
          "Can give a different result each time.",
          "What agents, in essence LLMs with memory, do.",
        ],
      },
    ],
    argument: [
      {
        title: "Most of a business is deterministic, and should be.",
        body: "Invoices, approvals, handoffs: the work a business depends on has to happen the same way every time. That isn't a limitation to engineer away; it's why the business can be trusted.",
      },
      {
        title: "Automation exists to remove the random.",
        body: "The original idea of automating a process is to run it reliably, eliminating the chance of doing random things. Making everything agentic brings that chance back, so it doesn't solve the problem automation was for.",
      },
      {
        title: "Agents find the deterministic workflows.",
        body: "Agents are probabilistic, and that is their strength: they are flexible and find the fixed patterns in chaotic work. In Leyway they capture those patterns and turn them into deterministic workflows.",
      },
      {
        title: "Agents evolve the workflows with the business.",
        body: "Businesses change, and the environment a workflow runs in changes with them. Agents observe the workflows as they run and make sure they evolve with it, so each one stays deterministic as the business moves.",
      },
    ],
    teamTitle: "The team",
    roles: { "wilco-kruijer": "Founder", "niklas-kors": "Founding engineer" },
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
    philosophyIntro:
      "Er is een fundamenteel verschil tussen deterministisch en probabilistisch werk. Leyway is gebouwd op het uit elkaar houden van die twee, en op het inzetten van elk voor waar het het beste in is.",
    kinds: [
      {
        name: "Deterministisch werk",
        traits: [
          "Dezelfde invoer geeft elke keer hetzelfde resultaat.",
          "Het grootste deel van een bedrijf, en met goede redenen.",
          "Wat workflows doen.",
        ],
      },
      {
        name: "Probabilistisch werk",
        traits: [
          "Flexibel: vindt patronen in chaotische omgevingen.",
          "Kan elke keer een ander resultaat geven.",
          "Wat agents, in wezen LLM's met geheugen, doen.",
        ],
      },
    ],
    argument: [
      {
        title: "Het grootste deel van een bedrijf is deterministisch, en hoort dat te zijn.",
        body: "Facturen, goedkeuringen, overdrachten: het werk waar een bedrijf op draait, moet elke keer op dezelfde manier gebeuren. Dat is geen beperking om weg te werken; het is waarom je het bedrijf kunt vertrouwen.",
      },
      {
        title: "Automatisering is er om het toeval weg te nemen.",
        body: "Het oorspronkelijke idee van een proces automatiseren is het betrouwbaar laten draaien, zonder kans op willekeur. Alles agentisch maken brengt die kans terug, en lost dus niet het probleem op waar automatisering voor was.",
      },
      {
        title: "Agents vinden de deterministische workflows.",
        body: "Agents zijn probabilistisch, en daar zit hun kracht: ze zijn flexibel en vinden de vaste patronen in chaotisch werk. In Leyway leggen ze die patronen vast en maken ze er deterministische workflows van.",
      },
      {
        title: "Agents laten de workflows meegroeien met het bedrijf.",
        body: "Bedrijven veranderen, en de omgeving waarin een workflow draait verandert mee. Agents volgen de workflows terwijl ze draaien en zorgen dat ze meebewegen, zodat elke workflow deterministisch blijft terwijl het bedrijf verandert.",
      },
    ],
    teamTitle: "Het team",
    roles: { "wilco-kruijer": "Oprichter", "niklas-kors": "Founding engineer" },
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
        <AboutPhilosophy />

        {/* The two of them side by side, centered under the philosophy. Unheaded, so the
            section is named for screen readers alone. */}
        <section aria-label={copy.teamTitle} className="flex justify-center">
          <ul className="grid w-full max-w-lg grid-cols-2 gap-space-1200">
            {TEAM.map((person, index) => (
              <li key={person}>
                {/* They pop in one after the other as the page is scrolled to them. */}
                <LandingReveal from="pop" delay={index * 120} className="">
                  <LandingTeamMember person={person} role={copy.roles[person]} />
                </LandingReveal>
              </li>
            ))}
          </ul>
        </section>
      </LandingPageColumn>

      {/* Closes on white like the homepage, in the light theme's ink in both themes, so the
          footer's dark gray below reads as the page's end. */}
      <div className="overflow-hidden bg-[#ffffff] py-section text-[#111827] [--bo-bg:#ffffff] [--bo-fg:#111827] [--bo-muted:#56647a]">
        <LandingColumn>
          {/* The homepage closing's watermark: the mark oversized behind the text, in the homepage's light grays
              a step apart on the white band, standing on its bottom edge and sunk 30% below it. */}
          <section aria-labelledby="landing-about-closing" className="relative isolate">
            <LeywayMark className="pointer-events-none absolute -right-[24%] -bottom-section -z-10 h-[clamp(14rem,32vw,30rem)] translate-y-[30%] [--leyway-mark-back:#f1f1ee] [--leyway-mark-front:#e9e9e6] [--leyway-mark-ground:#dededa]" />
            <h2
              id="landing-about-closing"
              className="max-w-4xl font-heading text-[clamp(2.25rem,4.6vw,4.25rem)] leading-[1] font-[560] tracking-[-0.03em] text-balance text-[var(--bo-ink)]"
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
            {/* The brand's violet pill with a white label, like the homepage's calls to action: a
                filled pill draws in the ink and labels in the ground, so the two are set here. */}
            <div className="mt-heading [--bo-bg:#ffffff] [--bo-fg:var(--bo-violet)]">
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
 * Why Leyway is built the way it is, as Copywriting/Philosophy sets it out: the distinction between
 * the two kinds of work, side by side so the two are never blurred, then the argument built on it,
 * numbered, two steps to a row from sm. Its parts come in as the page is first scrolled to them.
 */
function AboutPhilosophy() {
  const copy = COPY[useLocale()];
  return (
    <section aria-labelledby="landing-about-philosophy">
      {/* Centered, in the homepage's section heading. */}
      <LandingReveal from="below" delay={0} className="mx-auto max-w-3xl text-center">
        <h2
          id="landing-about-philosophy"
          className="font-heading text-[clamp(2rem,3.6vw,3.25rem)] leading-[1.05] font-semibold tracking-[-0.03em] text-balance text-[var(--bo-ink)]"
        >
          {copy.philosophyTitle}
        </h2>
        <p className="mt-stack text-base leading-relaxed text-pretty text-[var(--bo-muted)] sm:text-lg">
          {copy.philosophyIntro}
        </p>
      </LandingReveal>
      {/* The two kinds on the homepage's screen surface, closing in from either side. */}
      <div className="mt-heading grid gap-cards sm:grid-cols-2">
        {copy.kinds.map((kind, index) => (
          <LandingReveal
            key={kind.name}
            from={index === 0 ? "left" : "right"}
            delay={index * 80}
            className="h-full"
          >
            <Surface variant="screen" element="div" className="h-full p-card">
              <h3 className="text-lg font-semibold text-[var(--bo-ink)]">{kind.name}</h3>
              <ul className="mt-space-150 flex list-disc flex-col gap-space-050 pl-space-300 text-base leading-relaxed text-[var(--bo-muted)]">
                {kind.traits.map((trait) => (
                  <li key={trait}>{trait}</li>
                ))}
              </ul>
            </Surface>
          </LandingReveal>
        ))}
      </div>
      <ol className="mt-heading grid gap-x-cards gap-y-space-600 sm:grid-cols-2">
        {copy.argument.map((step, index) => (
          <li key={step.title}>
            <LandingReveal
              from="below"
              // A row's two steps come in together, the second a beat behind.
              delay={(index % 2) * 80}
              className="grid grid-cols-[2rem_1fr] gap-space-150"
            >
              <span className="pt-space-050 font-mono text-sm text-[var(--bo-muted)] tabular-nums">
                {String(index + 1).padStart(2, "0")}
              </span>
              <div>
                <h3 className="text-xl font-semibold tracking-[-0.01em] text-balance text-[var(--bo-ink)]">
                  {step.title}
                </h3>
                <p className="mt-space-100 text-base leading-relaxed text-pretty text-[var(--bo-muted)]">
                  {step.body}
                </p>
              </div>
            </LandingReveal>
          </li>
        ))}
      </ol>
    </section>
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
      className="relative -mt-[calc(var(--spacing)*20+1px)] overflow-hidden bg-[var(--bo-charcoal)] pt-[calc(var(--spacing)*20+1px)] text-white"
    >
      <div aria-hidden="true" className="landing-film-mono">
        <LandingHeroDawn />
        <LandingHeroRange />
      </div>
      {/* Centered, like the homepage's hero. */}
      <div className="relative mx-auto w-full max-w-landing px-page py-section text-center">
        <h1
          id="landing-about-hero"
          className="mx-auto max-w-4xl font-heading text-[clamp(2.25rem,4.2vw,3.75rem)] leading-[1.05] font-semibold tracking-[-0.02em] text-balance"
        >
          {copy.headline}
        </h1>
        <p className="mx-auto mt-stack max-w-[40rem] text-[clamp(1.125rem,1.5vw,1.25rem)] leading-[1.65] text-pretty text-white/88">
          {copy.lede}
        </p>
      </div>
    </section>
  );
}
