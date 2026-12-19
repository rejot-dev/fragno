import { Tabs } from "@base-ui/react/tabs";
import { useState } from "react";
import { Link } from "react-router";

import { cn } from "../../cn";
import calendlyUrl from "../../connection-icons/calendly.svg?url";
import gmailUrl from "../../connection-icons/gmail.svg?url";
import googleDriveUrl from "../../connection-icons/google-drive.svg?url";
import hubspotUrl from "../../connection-icons/hubspot.svg?url";
import slackUrl from "../../connection-icons/slack.svg?url";
import stripeUrl from "../../connection-icons/stripe.svg?url";
import { LeywayMark } from "../brand/leyway-mark";
import { type Locale, useLocale, useLocalizedPath } from "../i18n/locale";
import { Icon, type IconName } from "../icon";
import { BackofficeTabHeader } from "../navigation/tab-header";
import { LandingFrame } from "./landing-frame";
import { LandingColumn } from "./landing-section";
import {
  ai,
  ask,
  code,
  PanelLabel,
  type Step,
  StepRow,
  stepProgress,
  useRunPlayback,
} from "./workflow-steps";

const CASE_SLUGS = [
  "online-shop",
  "accounting-firm",
  "recruitment-agency",
  "property-management",
] as const;

type CaseSlug = (typeof CASE_SLUGS)[number];

type CaseWorkflow = {
  name: string;
  purpose: string;
  trigger: { icon: IconName; text: string };
  steps: readonly Step[];
};

/** What a case tells, in one language. */
type CaseStory = {
  industry: string;
  headline: string;
  summary: string;
  business: string;
  before: string;
  workflows: readonly CaseWorkflow[];
  outcomes: readonly string[];
};

/** What a case shows, the same in every language. */
type CaseScene = {
  icon: IconName;
  /** A photo from images.unsplash.com, free under the Unsplash License; the card sizes it. */
  image: string;
  tools: readonly ToolId[];
};

// An app a case connects: a brand's own logo, or a generic icon for what no single brand stands for.
type ToolMarkData = { kind: "logo"; url: string } | { kind: "icon"; icon: IconName };

const TOOL_MARKS = {
  gmail: { kind: "logo", url: gmailUrl },
  googleDrive: { kind: "logo", url: googleDriveUrl },
  slack: { kind: "logo", url: slackUrl },
  stripe: { kind: "logo", url: stripeUrl },
  hubspot: { kind: "logo", url: hubspotUrl },
  calendly: { kind: "logo", url: calendlyUrl },
  bank: { kind: "icon", icon: "credit-card" },
} satisfies Record<string, ToolMarkData>;

type ToolId = keyof typeof TOOL_MARKS;

const CASE_SCENES: Record<CaseSlug, CaseScene> = {
  "online-shop": {
    icon: "shopping-bag",
    // https://unsplash.com/photos/DUG-pc65Yj0
    image: "https://images.unsplash.com/photo-1790891526007-fb2aa1af1df0",
    tools: ["stripe", "gmail", "slack"],
  },
  "accounting-firm": {
    icon: "file-text",
    // https://unsplash.com/photos/5rAJrrjs9io
    image: "https://images.unsplash.com/photo-1761735485907-c59db6a69ccf",
    tools: ["gmail", "bank", "googleDrive", "slack"],
  },
  "recruitment-agency": {
    icon: "users",
    // https://unsplash.com/photos/Ugnm0F4e00U
    image: "https://images.unsplash.com/photo-1631193816258-28b44b21e78b",
    tools: ["hubspot", "calendly", "gmail", "slack"],
  },
  "property-management": {
    icon: "home",
    // https://unsplash.com/photos/5q1KnUjtjaM
    image: "https://images.unsplash.com/photo-1545324418-cc1a3fa10c00",
    tools: ["gmail", "googleDrive", "slack"],
  },
};

// Example businesses, not customers: none is named and none claims a measured result, so the cases
// show how Leyway fits a kind of business without standing in for a reference. Workflow names are
// code identifiers, so they read the same in every language.
export const LANDING_CASES: Record<Locale, Record<CaseSlug, CaseStory>> = {
  en: {
    "online-shop": {
      industry: "E-commerce",
      headline: "Returns handled before the morning coffee",
      summary:
        "An online retailer refunds the routine returns on its own and asks a person about the expensive ones.",
      business: "An online clothing retailer shipping thousands of orders a day.",
      before:
        "Every return request landed in a shared inbox. Someone read it, found the order, decided whether it qualified, made the refund, and emailed a label. On Mondays the returns team spent the whole morning in it.",
      workflows: [
        {
          name: "handle-return",
          purpose:
            "Return requests are checked against the policy and refunded, with a person on big ones.",
          trigger: { icon: "clipboard", text: "A customer sends the return form" },
          steps: [
            ai("Damaged, wrong size, or changed their mind?"),
            code("Look up the order"),
            code("Stop if it is past the 30-day window"),
            ask("You approve refunds over €150"),
            code("Refund the payment in Stripe"),
            code("Email the return label"),
          ],
        },
        {
          name: "flag-damaged",
          purpose:
            "Damaged items are collected per supplier, so the claim is ready at the end of the week.",
          trigger: { icon: "clock", text: "Every Friday at 16:00" },
          steps: [
            code("Collect this week’s damaged returns"),
            code("Group them by supplier"),
            code("Post the list in #purchasing"),
          ],
        },
      ],
      outcomes: [
        "Routine returns are refunded the moment they come in.",
        "The policy is code, so every customer gets the same answer.",
        "Supplier claims start from a list instead of a search.",
      ],
    },
    "accounting-firm": {
      industry: "Accounting",
      headline: "Receipts that book themselves",
      summary:
        "An accounting firm stops forwarding receipts by hand and only looks at the ones that don’t match.",
      business: "An accounting firm doing the books for thousands of businesses.",
      before:
        "Clients sent receipts by email, WhatsApp, and the occasional shoebox. Someone matched each one to a bank transaction, booked it, and chased the clients whose month was still incomplete. Every quarter ended with a week of reminders.",
      workflows: [
        {
          name: "book-receipt",
          purpose: "Every receipt a client emails is matched and booked, or put in front of you.",
          trigger: { icon: "mail", text: "A client emails a receipt" },
          steps: [
            ai("Which client, amount, and cost category?"),
            code("Match it to a bank transaction"),
            ask("An accountant checks receipts without a match"),
            code("Book it in the ledger"),
          ],
        },
        {
          name: "chase-statements",
          purpose: "Clients with an incomplete month get one reminder, listing what is missing.",
          trigger: { icon: "clock", text: "On the 5th of every month" },
          steps: [
            code("List transactions without a receipt, per client"),
            code("Fill in the reminder"),
            code("Email each client their list"),
          ],
        },
      ],
      outcomes: [
        "The team reviews exceptions instead of every receipt.",
        "Clients hear exactly which receipts are missing, once a month.",
        "Each booking links to the run that made it, for the auditor.",
      ],
    },
    "recruitment-agency": {
      industry: "Recruitment",
      headline: "Every applicant gets an answer",
      summary:
        "A recruitment agency turns a pile of CVs into a shortlist, and recruiters choose who to call.",
      business: "A recruitment agency placing engineers and project managers.",
      before:
        "Applications came in through the website, LinkedIn, and email. Recruiters copied details into the CRM by hand, and good candidates waited days for a reply while weaker ones never heard back at all.",
      workflows: [
        {
          name: "intake-candidate",
          purpose: "Each application becomes a CRM contact with the facts a recruiter needs.",
          trigger: { icon: "inbox", text: "An application comes in" },
          steps: [
            ai("Role, years of experience, and availability?"),
            code("Add the candidate to HubSpot"),
            ai("Which open roles fit?"),
            ask("A recruiter picks who to contact"),
            code("Book an intro call in Calendly"),
          ],
        },
        {
          name: "close-application",
          purpose: "Candidates who are not a fit hear so within a week, politely.",
          trigger: { icon: "clock", text: "Every weekday at 17:00" },
          steps: [
            code("List applications rejected today"),
            code("Fill in the reply template"),
            code("Email each candidate"),
          ],
        },
      ],
      outcomes: [
        "Recruiters start their day with a shortlist, not an inbox.",
        "No candidate is left without an answer.",
        "The CRM is complete because nobody has to type it in.",
      ],
    },
    "property-management": {
      industry: "Property management",
      headline: "Leaks reported, plumbers booked",
      summary:
        "A property manager routes repair requests to the right contractor and keeps tenants posted.",
      business: "A property manager looking after thousands of apartments.",
      before:
        "Tenants called, emailed, and texted about repairs. Office staff worked out the building, the kind of job, and which contractor to call, then forgot to tell the tenant when someone was coming.",
      workflows: [
        {
          name: "route-repair",
          purpose: "Each repair request reaches the building’s contractor for that kind of job.",
          trigger: { icon: "clipboard", text: "A tenant reports a repair" },
          steps: [
            ai("Plumbing, electrical, or other? How urgent?"),
            code("Look up the building’s contractor"),
            ask("You approve jobs over the building’s budget"),
            code("Send the job to the contractor"),
            code("Tell the tenant who is coming"),
          ],
        },
        {
          name: "chase-open-jobs",
          purpose: "Jobs nobody closed come back to the office before the tenant calls again.",
          trigger: { icon: "clock", text: "Every morning at 08:00" },
          steps: [
            code("List jobs open longer than three days"),
            code("Ask each contractor for a date"),
            code("Post the overdue ones in #maintenance"),
          ],
        },
      ],
      outcomes: [
        "Urgent leaks go out first, whoever is at the desk.",
        "Tenants hear who is coming without calling the office.",
        "Every job’s history is one place to look when a dispute comes up.",
      ],
    },
  },
  nl: {
    "online-shop": {
      industry: "E-commerce",
      headline: "Retouren afgehandeld voor de eerste koffie",
      summary:
        "Een webwinkel betaalt gewone retouren vanzelf terug en legt de dure voor aan een mens.",
      business: "Een online kledingwinkel die elke dag duizenden bestellingen verstuurt.",
      before:
        "Elk retourverzoek kwam in een gedeelde inbox terecht. Iemand las het, zocht de bestelling op, besloot of het retour mocht, betaalde terug en mailde een label. Op maandag was het retourteam er de hele ochtend mee bezig.",
      workflows: [
        {
          name: "handle-return",
          purpose:
            "Retourverzoeken worden aan het beleid getoetst en terugbetaald, met een mens erbij bij grote bedragen.",
          trigger: { icon: "clipboard", text: "Een klant stuurt het retourformulier" },
          steps: [
            ai("Beschadigd, verkeerde maat of toch niet gewild?"),
            code("Bestelling opzoeken"),
            code("Stoppen als de 30 dagen voorbij zijn"),
            ask("Jij keurt terugbetalingen boven €150 goed"),
            code("Betaling terugstorten in Stripe"),
            code("Retourlabel mailen"),
          ],
        },
        {
          name: "flag-damaged",
          purpose:
            "Beschadigde artikelen worden per leverancier verzameld, zodat de claim aan het eind van de week klaarligt.",
          trigger: { icon: "clock", text: "Elke vrijdag om 16:00" },
          steps: [
            code("Beschadigde retouren van deze week verzamelen"),
            code("Per leverancier groeperen"),
            code("De lijst in #inkoop zetten"),
          ],
        },
      ],
      outcomes: [
        "Gewone retouren worden terugbetaald zodra ze binnenkomen.",
        "Het beleid is code, dus elke klant krijgt hetzelfde antwoord.",
        "Claims bij leveranciers beginnen met een lijst in plaats van een zoektocht.",
      ],
    },
    "accounting-firm": {
      industry: "Boekhouding",
      headline: "Bonnetjes die zichzelf boeken",
      summary:
        "Een administratiekantoor stuurt bonnetjes niet meer met de hand door en kijkt alleen nog naar de bonnetjes die niet aansluiten.",
      business: "Een administratiekantoor dat de boekhouding doet voor duizenden bedrijven.",
      before:
        "Klanten stuurden bonnetjes per e-mail, via WhatsApp en af en toe in een schoenendoos. Iemand koppelde elk bonnetje aan een banktransactie, boekte het en zat klanten achter de broek van wie de maand nog niet compleet was. Elk kwartaal eindigde met een week vol herinneringen.",
      workflows: [
        {
          name: "book-receipt",
          purpose:
            "Elk bonnetje dat een klant mailt wordt gekoppeld en geboekt, of aan jou voorgelegd.",
          trigger: { icon: "mail", text: "Een klant mailt een bonnetje" },
          steps: [
            ai("Welke klant, welk bedrag en welke kostensoort?"),
            code("Koppelen aan een banktransactie"),
            ask("Een boekhouder controleert bonnetjes zonder match"),
            code("Boeken in de administratie"),
          ],
        },
        {
          name: "chase-statements",
          purpose:
            "Klanten met een onvolledige maand krijgen één herinnering, met wat er ontbreekt.",
          trigger: { icon: "clock", text: "Op de 5e van elke maand" },
          steps: [
            code("Transacties zonder bonnetje per klant op een rij zetten"),
            code("De herinnering invullen"),
            code("Elke klant zijn lijst mailen"),
          ],
        },
      ],
      outcomes: [
        "Het team controleert de uitzonderingen in plaats van elk bonnetje.",
        "Klanten horen één keer per maand precies welke bonnetjes ontbreken.",
        "Elke boeking linkt naar de run die hem maakte, voor de accountant.",
      ],
    },
    "recruitment-agency": {
      industry: "Recruitment",
      headline: "Elke sollicitant krijgt antwoord",
      summary:
        "Een recruitmentbureau maakt van een stapel cv’s een shortlist, en recruiters kiezen wie ze bellen.",
      business: "Een recruitmentbureau dat engineers en projectmanagers plaatst.",
      before:
        "Sollicitaties kwamen binnen via de website, LinkedIn en e-mail. Recruiters namen de gegevens met de hand over in het CRM, en goede kandidaten wachtten dagen op een reactie terwijl zwakkere nooit meer iets hoorden.",
      workflows: [
        {
          name: "intake-candidate",
          purpose:
            "Elke sollicitatie wordt een contact in het CRM, met wat een recruiter moet weten.",
          trigger: { icon: "inbox", text: "Er komt een sollicitatie binnen" },
          steps: [
            ai("Functie, jaren ervaring en beschikbaarheid?"),
            code("Kandidaat toevoegen aan HubSpot"),
            ai("Welke openstaande vacatures passen?"),
            ask("Een recruiter kiest wie er benaderd wordt"),
            code("Kennismakingsgesprek inplannen in Calendly"),
          ],
        },
        {
          name: "close-application",
          purpose: "Kandidaten die niet passen horen dat binnen een week, netjes.",
          trigger: { icon: "clock", text: "Elke werkdag om 17:00" },
          steps: [
            code("Vandaag afgewezen sollicitaties op een rij zetten"),
            code("Het antwoordsjabloon invullen"),
            code("Elke kandidaat mailen"),
          ],
        },
      ],
      outcomes: [
        "Recruiters beginnen hun dag met een shortlist, niet met een inbox.",
        "Geen kandidaat blijft zonder antwoord.",
        "Het CRM is compleet, omdat niemand het hoeft over te typen.",
      ],
    },
    "property-management": {
      industry: "Vastgoedbeheer",
      headline: "Lekkage gemeld, loodgieter ingepland",
      summary:
        "Een vastgoedbeheerder stuurt reparatieverzoeken naar de juiste vakman en houdt huurders op de hoogte.",
      business: "Een vastgoedbeheerder die duizenden appartementen beheert.",
      before:
        "Huurders belden, mailden en appten over reparaties. Op kantoor zocht iemand uit om welk gebouw het ging, wat voor klus het was en welke vakman gebeld moest worden, en vergat daarna de huurder te laten weten wanneer er iemand kwam.",
      workflows: [
        {
          name: "route-repair",
          purpose:
            "Elk reparatieverzoek komt bij de vakman die het gebouw voor dat soort klus heeft.",
          trigger: { icon: "clipboard", text: "Een huurder meldt een reparatie" },
          steps: [
            ai("Loodgieter, elektricien of iets anders? Hoe dringend?"),
            code("Vakman van het gebouw opzoeken"),
            ask("Jij keurt klussen boven het budget van het gebouw goed"),
            code("Klus naar de vakman sturen"),
            code("Huurder laten weten wie er komt"),
          ],
        },
        {
          name: "chase-open-jobs",
          purpose:
            "Klussen die niemand afsloot komen terug bij kantoor, voordat de huurder weer belt.",
          trigger: { icon: "clock", text: "Elke ochtend om 08:00" },
          steps: [
            code("Klussen die langer dan drie dagen openstaan op een rij zetten"),
            code("Elke vakman om een datum vragen"),
            code("De achterstallige in #onderhoud zetten"),
          ],
        },
      ],
      outcomes: [
        "Dringende lekkages gaan als eerste de deur uit, wie er ook aan de balie zit.",
        "Huurders horen wie er komt, zonder kantoor te bellen.",
        "Komt er een geschil, dan staat de hele geschiedenis van de klus op één plek.",
      ],
    },
  },
};

const COPY: Record<
  Locale,
  {
    sectionLabel: string;
    tabsLabel: string;
    before: string;
    withLeyway: string;
    connectedApps: string;
    allCases: string;
    exampleCase: string;
    workflowsHeading: string;
    workflowsBody: string;
    connectedTo: string;
    moreCases: string;
    counts: (workflows: number, steps: number) => string;
    whatRuns: string;
    pause: string;
    play: string;
    tools: Record<ToolId, string>;
  }
> = {
  en: {
    sectionLabel: "How businesses run on Leyway",
    tabsLabel: "Example businesses",
    before: "Before",
    withLeyway: "With Leyway",
    connectedApps: "Connected apps",
    allCases: "All cases",
    exampleCase: "Example case",
    workflowsHeading: "The workflows",
    workflowsBody:
      "Described to an agent in a sentence or two, written as code you can read, and run the same way every time.",
    connectedTo: "Connected to",
    moreCases: "More cases",
    counts: (workflows, steps) => `${workflows} workflows · ${steps} steps`,
    whatRuns: "What runs every time",
    pause: "Pause the workflow runs",
    play: "Play the workflow runs",
    tools: {
      gmail: "Gmail",
      googleDrive: "Google Drive",
      slack: "Slack",
      stripe: "Stripe",
      hubspot: "HubSpot",
      calendly: "Calendly",
      bank: "Your bank",
    },
  },
  nl: {
    sectionLabel: "Hoe bedrijven draaien op Leyway",
    tabsLabel: "Voorbeeldbedrijven",
    before: "Voorheen",
    withLeyway: "Met Leyway",
    connectedApps: "Gekoppelde apps",
    allCases: "Alle cases",
    exampleCase: "Voorbeeldcase",
    workflowsHeading: "De workflows",
    workflowsBody:
      "In een zin of twee aan een agent beschreven, geschreven als code die je kunt lezen, en elke keer op dezelfde manier uitgevoerd.",
    connectedTo: "Gekoppeld aan",
    moreCases: "Meer cases",
    counts: (workflows, steps) => `${workflows} workflows · ${steps} stappen`,
    whatRuns: "Wat elke keer draait",
    pause: "Workflowruns pauzeren",
    play: "Workflowruns afspelen",
    tools: {
      gmail: "Gmail",
      googleDrive: "Google Drive",
      slack: "Slack",
      stripe: "Stripe",
      hubspot: "HubSpot",
      calendly: "Calendly",
      bank: "Je bank",
    },
  },
};

/**
 * The homepage's cases: a tab per example business. Each shows the story, what it was like before
 * and what changed, beside the workflow that does the work, laid over a photo of the business.
 */
export function LandingCases() {
  // One switch for every tab, so a visitor who paused the runs finds them paused on the next tab.
  const [playing, setPlaying] = useState(true);
  const [selected, setSelected] = useState<CaseSlug>(CASE_SLUGS[0]);
  const locale = useLocale();
  const copy = COPY[locale];
  return (
    // No visible heading: the tabs open the section, so it is named for assistive technology instead.
    <section id="cases" aria-label={copy.sectionLabel} className="scroll-mt-24">
      <LandingColumn>
        <Tabs.Root value={selected}>
          <BackofficeTabHeader
            trail={[]}
            items={CASE_SLUGS.map((slug) => ({
              id: slug,
              label: LANDING_CASES[locale][slug].industry,
              icon: CASE_SCENES[slug].icon,
              active: slug === selected,
              onSelect: () => {
                setSelected(slug);
              },
            }))}
            ariaLabel={copy.tabsLabel}
            trailing={null}
            options={null}
          />
          {CASE_SLUGS.map((slug) => (
            <Tabs.Panel key={slug} value={slug} className="pt-heading outline-none">
              <CasePanel slug={slug} playing={playing} onPlayingChange={setPlaying} />
            </Tabs.Panel>
          ))}
        </Tabs.Root>
      </LandingColumn>
    </section>
  );
}

/** One case on the homepage: its story on the left, its main workflow over its photo on the right. */
function CasePanel({
  slug,
  playing,
  onPlayingChange,
}: {
  slug: CaseSlug;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
}) {
  const locale = useLocale();
  const copy = COPY[locale];
  const story = LANDING_CASES[locale][slug];
  const scene = CASE_SCENES[slug];
  // Only its main workflow; the case's own page lists the others.
  const [workflow] = story.workflows;
  return (
    <div className="grid gap-heading lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-space-800">
      <div>
        {/* At the size it had under the section's own heading, with a little more air between its
            lines and looser tracking, so a two-line headline reads as a sentence. */}
        <h3 className="font-heading text-[clamp(1.5rem,2.2vw,1.875rem)] leading-[1.2] font-medium tracking-[-0.01em] text-balance text-[var(--bo-ink)]">
          {story.headline}
        </h3>
        {/* Before and after as two stops on one line: the old way, marked by the clock it cost,
            and the new one, by Leyway's own mark. */}
        <ol className="mt-heading">
          <li className="relative grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-space-150 pb-space-500">
            <span
              aria-hidden="true"
              className="absolute top-8 bottom-1 left-[0.875rem] border-l border-dashed border-[color:var(--bo-border-strong)]"
            />
            <span className="flex size-7 items-center justify-center rounded-full border border-[color:var(--bo-border)] bg-[var(--bo-panel)]">
              <Icon name="clock" className="size-3.5 text-[var(--bo-muted)]" />
            </span>
            <h4 className="self-center font-heading text-lg leading-tight font-medium tracking-[-0.01em] text-[var(--bo-muted)]">
              {copy.before}
            </h4>
            <p className="col-start-2 mt-space-150 text-base leading-relaxed text-pretty text-[var(--bo-muted)]">
              {story.before}
            </p>
          </li>
          <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-space-150">
            <span className="flex size-7 items-center justify-center rounded-full border border-[color:var(--bo-border)] bg-[var(--bo-panel)] shadow-[var(--bo-panel-shadow)]">
              <LeywayMark className="h-2.5 w-auto" />
            </span>
            <h4 className="self-center font-heading text-lg leading-tight font-medium tracking-[-0.01em] text-[var(--bo-ink)]">
              {copy.withLeyway}
            </h4>
            <ul className="col-start-2 mt-space-150 space-y-space-100">
              {story.outcomes.map((outcome) => (
                <li key={outcome} className="flex gap-space-100 text-base leading-relaxed">
                  {/* As tall as a line of the text, so the check centers on the first line. */}
                  <span className="flex h-7 shrink-0 items-center">
                    <Icon name="check" className="size-4 text-[var(--bo-live)]" strokeWidth={2.5} />
                  </span>
                  {outcome}
                </li>
              ))}
            </ul>
          </li>
        </ol>
        <ul aria-label={copy.connectedApps} className="mt-heading flex flex-wrap gap-space-100">
          {scene.tools.map((tool) => (
            <li
              key={tool}
              className="inline-flex items-center gap-space-050 rounded-full border border-[color:var(--bo-border)] bg-[var(--bo-panel)] py-space-050 pr-space-150 pl-space-100 text-xs font-medium"
            >
              <ToolMark tool={tool} className="size-3.5" />
              {copy.tools[tool]}
            </li>
          ))}
        </ul>
      </div>
      {/* The workflow is the point, the photo only sets the scene: the card overlaps the photo's
          lower part, so it reads as the work done in that business. Decorative, since the story
          beside it says what the photo shows. */}
      <div>
        <img
          src={`${scene.image}?auto=format&fit=crop&w=1400&q=70`}
          alt=""
          loading="lazy"
          decoding="async"
          className="aspect-[3/2] w-full rounded-[14px] bg-[var(--bo-border)] object-cover"
        />
        <div className="relative -mt-[22%] px-space-100 sm:px-space-500">
          <WorkflowCard workflow={workflow} playing={playing} onPlayingChange={onPlayingChange} />
        </div>
      </div>
    </div>
  );
}

/**
 * A case's own page: the business, what it was like before, the workflows that run now, and what
 * changed. Ends on the other cases.
 */
export function LandingCase({ slug }: { slug: CaseSlug }) {
  // One switch for all of the case's workflows, as on the homepage's tabs.
  const [playing, setPlaying] = useState(true);
  const locale = useLocale();
  const localized = useLocalizedPath();
  const copy = COPY[locale];
  const story = LANDING_CASES[locale][slug];
  const scene = CASE_SCENES[slug];

  return (
    <article>
      <Link
        to={`${localized("/")}#cases`}
        className="inline-flex items-center gap-space-050 text-sm text-[var(--bo-muted)] no-underline transition-colors duration-150 hover:text-[var(--bo-fg)]"
      >
        <Icon name="arrow-left" className="size-4" />
        {copy.allCases}
      </Link>

      <header className="mt-space-400 border-b border-[color:var(--bo-border)] pb-space-600">
        <p className="flex items-center gap-space-100 text-xs font-semibold tracking-[0.14em] text-[var(--bo-accent-strong)] uppercase">
          <Icon name={scene.icon} className="size-4" />
          {story.industry}
          <span className="text-[var(--bo-muted-2)]">· {copy.exampleCase}</span>
        </p>
        <h1 className="mt-space-200 max-w-4xl font-heading text-[clamp(2.75rem,6vw,5.25rem)] leading-[0.98] font-medium tracking-[-0.03em] text-balance">
          {story.headline}
        </h1>
        <p className="mt-space-300 max-w-2xl text-lg leading-relaxed text-pretty text-[var(--bo-muted)]">
          {story.business} {story.summary}
        </p>
      </header>

      <div className="grid gap-space-500 py-space-600 lg:grid-cols-2 lg:gap-space-600">
        <section aria-labelledby="case-before">
          <h2 id="case-before" className="font-heading text-2xl font-medium tracking-[-0.02em]">
            {copy.before}
          </h2>
          <p className="mt-space-150 text-base leading-relaxed text-pretty text-[var(--bo-muted)]">
            {story.before}
          </p>
        </section>
        <section aria-labelledby="case-after">
          <h2 id="case-after" className="font-heading text-2xl font-medium tracking-[-0.02em]">
            {copy.withLeyway}
          </h2>
          <ul className="mt-space-150 space-y-space-100">
            {story.outcomes.map((outcome) => (
              <li key={outcome} className="flex gap-space-100 text-base leading-relaxed">
                <Icon
                  name="check"
                  className="mt-space-050 size-4 shrink-0 text-[var(--bo-accent-strong)]"
                />
                {outcome}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section aria-labelledby="case-workflows">
        <h2
          id="case-workflows"
          className="font-heading text-[clamp(1.75rem,3vw,2.5rem)] leading-[1.1] font-medium tracking-[-0.025em]"
        >
          {copy.workflowsHeading}
        </h2>
        <p className="mt-space-150 max-w-2xl text-base leading-relaxed text-pretty text-[var(--bo-muted)]">
          {copy.workflowsBody}
        </p>
        <div className="mt-space-400 grid gap-space-200 lg:grid-cols-2">
          {story.workflows.map((workflow) => (
            <WorkflowCard
              key={workflow.name}
              workflow={workflow}
              playing={playing}
              onPlayingChange={setPlaying}
            />
          ))}
        </div>
        <p className="mt-space-300 flex flex-wrap items-center gap-space-100 text-sm text-[var(--bo-muted)]">
          {copy.connectedTo}
          {scene.tools.map((tool) => (
            <span
              key={tool}
              className="inline-flex items-center gap-space-050 rounded-full border border-[color:var(--bo-border)] bg-[var(--bo-panel)] py-space-050 pr-space-100 pl-space-100 text-xs font-medium text-[var(--bo-fg)]"
            >
              <ToolMark tool={tool} className="size-3.5" />
              {copy.tools[tool]}
            </span>
          ))}
        </p>
      </section>

      <section aria-labelledby="case-others" className="mt-space-800">
        <h2 id="case-others" className="font-heading text-2xl font-medium tracking-[-0.02em]">
          {copy.moreCases}
        </h2>
        <CaseCards
          slugs={CASE_SLUGS.filter((other) => other !== slug)}
          className="mt-space-300 overflow-hidden rounded-[14px] xl:grid-cols-3"
        />
      </section>
    </article>
  );
}

/** Which sides of a card lean: the row's outer edges stay straight, the edges between cards slant. */
type Slant = "right" | "both" | "left";

// Per slant, from xl, where the cards share one row: the card reaches half a slant into each
// slanted neighbor and its clip cuts the slant, the left one 1px past it, under which the
// neighbor's photo continues, so no seam of the page shows between cards. The outer cards keep
// their text --case-bleed further in, where a row reaches past its column. The text sits in the
// card's middle, so it only needs to clear a slant there: three quarters of the slant, where the
// slant crosses the text's lowest or highest line, keeps it clear of either side.
// The industry heads the card, clear of a left slant's top corner; the last card's text starts
// there too, so the two share one left edge. The middle card's block is about as wide as its
// longest lines and centered between its slants, its lines still starting on one left edge; at
// full width, its ragged right side would make it look pushed left.
const SLANT_CLASS_NAMES = {
  right: {
    item: "xl:-mr-[calc(var(--case-slant)/2)]",
    clip: "xl:[clip-path:polygon(0_0,100%_0,calc(100%-var(--case-slant))_100%,0_100%)]",
    text: "xl:pl-[calc(var(--case-bleed,0px)+1.5rem)] xl:pr-[calc(var(--case-slant)*0.75+0.75rem)]",
    footer:
      "xl:left-[calc(var(--case-bleed,0px)+1.5rem)] xl:right-[calc(var(--case-slant)+0.75rem)]",
    label: "xl:left-[calc(var(--case-bleed,0px)+1.5rem)]",
    body: "",
  },
  both: {
    item: "xl:-mx-[calc(var(--case-slant)/2)]",
    clip: "xl:[clip-path:polygon(calc(var(--case-slant)-1px)_0,100%_0,calc(100%-var(--case-slant))_100%,-1px_100%)]",
    text: "xl:px-[calc(var(--case-slant)*0.75+0.75rem)]",
    footer: "xl:left-14 xl:right-[calc(var(--case-slant)+0.75rem)]",
    label: "xl:left-[calc(var(--case-slant)+0.75rem)]",
    body: "xl:mx-auto xl:max-w-[15rem]",
  },
  left: {
    item: "xl:-ml-[calc(var(--case-slant)/2)]",
    clip: "xl:[clip-path:polygon(calc(var(--case-slant)-1px)_0,100%_0,100%_100%,-1px_100%)]",
    text: "xl:pl-[calc(var(--case-slant)+0.75rem)] xl:pr-[calc(var(--case-bleed,0px)+1.5rem)]",
    footer: "xl:left-14 xl:right-[calc(var(--case-bleed,0px)+1.5rem)]",
    label: "xl:left-[calc(var(--case-slant)+0.75rem)]",
    body: "",
  },
} satisfies Record<
  Slant,
  { item: string; clip: string; text: string; footer: string; label: string; body: string }
>;

/**
 * Photo cards set flush against each other. From xl they share one row and their sides between
 * them lean like the header's call to action, at the wordmark's angle, so the row reads as a run of
 * slashes. The list's class name decides the columns and whether the row is rounded.
 */
function CaseCards({ slugs, className }: { slugs: readonly CaseSlug[]; className: string }) {
  const locale = useLocale();
  const copy = COPY[locale];
  return (
    <ul
      className={`grid [--case-height:30rem] [--case-slant:calc(var(--case-height)*tan(24.83deg))] sm:grid-cols-2 ${className}`}
    >
      {slugs.map((slug, index) => {
        const story = LANDING_CASES[locale][slug];
        const scene = CASE_SCENES[slug];
        const steps = story.workflows.flatMap((workflow) => workflow.steps);
        const slant: Slant = index === 0 ? "right" : index === slugs.length - 1 ? "left" : "both";
        const slantClassNames = SLANT_CLASS_NAMES[slant];
        // In two columns, before xl, an odd row's last card would stand alone beside an empty
        // slot; it fills the row instead, twice as wide and as tall as the pair above it, with its
        // text block kept a card's width and started as far down.
        const fillsRow = index === slugs.length - 1 && slugs.length % 2 === 1;
        return (
          <li
            key={slug}
            className={`flex ${slantClassNames.item} ${fillsRow ? "sm:col-span-2 xl:col-span-1" : ""}`}
          >
            {/* Not a link yet: the case pages stay unpublished until they are ready, so the card
                does not navigate. Hovering still clears its glass, to show the photo. */}
            <div
              className={`group relative isolate flex min-h-[26rem] w-full flex-col overflow-hidden bg-[var(--bo-ink)] p-space-200 text-white ${fillsRow ? "sm:aspect-[2/1]" : "sm:aspect-square"} sm:min-h-0 xl:block xl:aspect-auto xl:h-[var(--case-height)] xl:pt-[calc(var(--case-height)*0.3)] xl:pb-space-800 ${slantClassNames.clip} ${slantClassNames.text}`}
            >
              <img
                src={`${scene.image}?auto=format&fit=crop&w=1200&q=70`}
                alt=""
                loading="lazy"
                decoding="async"
                className="absolute inset-0 -z-10 size-full object-cover"
              />
              {/* Frosted glass over the photo keeps the white text readable: the blur takes out the
                  detail that fights the letters, and a light tint the brightest highlights. */}
              <span
                aria-hidden="true"
                // Hovered, the glass clears to show the photo sharp, under a deeper shade that keeps
                // the text readable on its full detail.
                className="absolute inset-0 -z-10 bg-black/35 backdrop-blur-sm transition-[background-color,backdrop-filter] duration-500 ease-out group-hover:bg-black/60 group-hover:backdrop-blur-[0px]"
              />
              {/* The industry heads the card. The rest starts at the same height on every card,
                  about a third down, so the headings line up across a row while each block sits
                  near the middle. Past a left slant's top corner, the industry clears the cut. */}
              <span
                className={`block text-[11px] font-semibold tracking-[0.14em] text-white/75 uppercase xl:absolute xl:top-6 ${slantClassNames.label}`}
              >
                {story.industry}
              </span>
              <span
                className={`mt-[30%] mb-auto block pb-space-300 xl:mt-0 xl:pb-0 ${fillsRow ? "sm:mt-[10%] sm:max-w-[calc(50%-3rem)] xl:max-w-none" : "sm:mt-[20%]"} ${slantClassNames.body}`}
              >
                <span className="block font-heading text-2xl leading-[1.15] font-medium tracking-[-0.02em] text-balance">
                  {story.headline}
                </span>
                <span className="mt-space-100 block text-base leading-relaxed text-pretty text-white/85">
                  {story.summary}
                </span>
                {/* The apps the case's workflows connect, frosted over the photo. */}
                <span
                  className="mt-space-150 flex flex-wrap gap-space-050"
                  aria-label={copy.connectedApps}
                >
                  {scene.tools.map((tool) => (
                    <span
                      key={tool}
                      className="inline-flex items-center gap-space-100 rounded-full bg-white/15 py-space-050 pr-space-100 pl-space-050 text-xs font-medium text-white backdrop-blur-sm"
                    >
                      {/* Logos sit on a white disc so their own colors read over any photo. */}
                      <span className="flex size-5 items-center justify-center rounded-full bg-white">
                        <ToolMark tool={tool} className="size-3 text-[var(--bo-ink)]" />
                      </span>
                      {copy.tools[tool]}
                    </span>
                  ))}
                </span>
              </span>
              <span
                className={`flex items-center justify-between gap-space-100 border-t border-white/20 pt-space-150 text-xs text-white/75 xl:absolute xl:bottom-6 xl:mt-0 ${slantClassNames.footer}`}
              >
                {copy.counts(story.workflows.length, steps.length)}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** The case's main workflow, running over and over: its trigger fires, then each step in turn. */
function WorkflowCard({
  workflow,
  playing,
  onPlayingChange,
}: {
  workflow: CaseWorkflow;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
}) {
  const run = useRunPlayback(workflow.steps, playing);
  const copy = COPY[useLocale()];
  return (
    <LandingFrame className="bg-[var(--bo-panel)] p-space-200 sm:p-card">
      <div className="flex items-center justify-between gap-space-100">
        <PanelLabel>{copy.whatRuns}</PanelLabel>
        {/* The runs play on their own, so visitors can stop them while they read (WCAG 2.2.2). A
            visitor who prefers less motion sees them still anyway, so the switch is left out. */}
        <button
          type="button"
          aria-label={playing ? copy.pause : copy.play}
          className="-my-space-050 flex size-6 shrink-0 items-center justify-center rounded-full text-[var(--bo-muted)] transition-colors duration-150 outline-none hover:bg-[var(--bo-panel-2)] hover:text-[var(--bo-fg)] focus-visible:outline-2 focus-visible:outline-[var(--bo-fg)] motion-reduce:hidden"
          onClick={() => {
            onPlayingChange(!playing);
          }}
        >
          <Icon name={playing ? "pause" : "play"} className="size-3.5" />
        </button>
      </div>
      <p className="mt-space-150 text-sm leading-6 text-pretty">{workflow.purpose}</p>

      <div
        className={cn(
          "mt-space-200 flex items-center gap-space-100 rounded-t-[10px] border border-l-2 border-[color:var(--bo-border)] px-space-150 py-space-100 text-sm transition-colors duration-200",
          run.at.kind === "trigger"
            ? "border-l-[var(--bo-accent)] bg-[var(--bo-panel-2)]"
            : "border-l-[color:var(--bo-border)]",
        )}
      >
        <Icon name={workflow.trigger.icon} className="size-4 shrink-0 text-[var(--bo-fg)]" />
        {workflow.trigger.text}
      </div>
      <ol className="overflow-hidden rounded-b-[10px] border-x border-b border-[color:var(--bo-border)]">
        {workflow.steps.map((step, index) => (
          <StepRow
            key={step.text}
            step={step}
            number={index + 1}
            progress={stepProgress(run.at, index)}
            added={false}
          />
        ))}
      </ol>
    </LandingFrame>
  );
}

function ToolMark({ tool, className }: { tool: ToolId; className: string }) {
  const mark: ToolMarkData = TOOL_MARKS[tool];
  switch (mark.kind) {
    case "logo":
      return <img src={mark.url} alt="" className={`block shrink-0 ${className}`} />;
    case "icon":
      return <Icon name={mark.icon} className={`shrink-0 ${className}`} />;
    default:
      throw new Error("Unsupported tool mark.", { cause: mark satisfies never });
  }
}
