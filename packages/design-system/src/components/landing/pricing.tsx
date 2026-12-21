import { useState, type ReactNode } from "react";

import { cn } from "../../cn";
import { PillArrow, PillButtonLink, PillLabel, pillClassName } from "../controls/pill-button";
import { type Locale, useLocale } from "../i18n/locale";
import { Icon, type IconName } from "../icon";
import { useAppOrigins } from "../layout/app-origins";
import { LandingColumn } from "./landing-section";

const CONTACT_HREF = "mailto:founders@leyway.com";
const SEAT_PRICE_EUR = 100;

type Tier = { summary: string; cadence: string };

// The plans keep their English names in every language, as the app and the invoices name them.
const COPY: Record<
  Locale,
  {
    title: string;
    intro: string;
    individual: Tier;
    professional: Tier;
    enterprise: { summary: string; price: string };
    startFree: string;
    everyPlanTitle: string;
    // What every plan gets without a limit: the product is the same on every plan, and the plans
    // differ only in who uses it and how much.
    everyPlan: readonly { icon: IconName; title: string; body: string }[];
    removeSeat: string;
    addSeat: string;
    // The calculator's caption, around the total it works out.
    seatsCost: (seats: number) => string;
    perMonth: string;
    contact: string;
    agency: { title: string; body: string; action: string };
  }
> = {
  en: {
    title: "Start free. Add your team when it runs.",
    intro:
      "Every plan is all of Leyway. Try it on your own processes, then pay per seat once your team runs the business on it.",
    individual: { summary: "Try Leyway on your own processes.", cadence: "per month" },
    professional: {
      summary: "For teams running their business on Leyway every day.",
      cadence: "per seat per month",
    },
    enterprise: {
      summary: "For organizations with their own scale, security, and contract needs.",
      price: "Custom",
    },
    startFree: "Start for free",
    everyPlanTitle: "Every plan includes",
    everyPlan: [
      {
        icon: "terminal",
        title: "MCP",
        body: "Connect your own AI assistant to your workspace over MCP.",
      },
      {
        icon: "link",
        title: "Unlimited integrations",
        body: "Connect every tool your business runs on, at no extra cost.",
      },
      {
        icon: "git-branch",
        title: "Unlimited workflows",
        body: "Automate as many processes as you have, on any plan.",
      },
    ],
    removeSeat: "Remove a seat",
    addSeat: "Add a seat",
    seatsCost: (seats) => `${seats} ${seats === 1 ? "seat" : "seats"} is`,
    perMonth: "a month, credits included.",
    contact: "Contact us",
    agency: {
      title: "Start with our agency partner.",
      body: "Velocity, our dedicated agency partner, maps how your business runs, connects your tools, and builds your first workflows with you.",
      action: "Talk to Velocity",
    },
  },
  nl: {
    title: "Begin gratis. Haal je team erbij zodra het draait.",
    intro:
      "Elk abonnement is heel Leyway. Probeer het op je eigen processen en betaal per gebruiker zodra je team er het bedrijf op draait.",
    individual: { summary: "Probeer Leyway op je eigen processen.", cadence: "per maand" },
    professional: {
      summary: "Voor teams die hun bedrijf elke dag op Leyway draaien.",
      cadence: "per gebruiker per maand",
    },
    enterprise: {
      summary: "Voor organisaties met eigen eisen aan schaal, beveiliging en contracten.",
      price: "Op maat",
    },
    startFree: "Begin gratis",
    everyPlanTitle: "Elk abonnement bevat",
    everyPlan: [
      {
        icon: "terminal",
        title: "MCP",
        body: "Koppel je eigen AI-assistent via MCP aan je workspace.",
      },
      {
        icon: "link",
        title: "Onbeperkt integraties",
        body: "Koppel elke tool waar je bedrijf op draait, zonder extra kosten.",
      },
      {
        icon: "git-branch",
        title: "Onbeperkt workflows",
        body: "Automatiseer zoveel processen als je hebt, op elk abonnement.",
      },
    ],
    removeSeat: "Verwijder een gebruiker",
    addSeat: "Voeg een gebruiker toe",
    seatsCost: (seats) => (seats === 1 ? "1 gebruiker kost" : `${seats} gebruikers kosten`),
    perMonth: "per maand, inclusief credits.",
    contact: "Neem contact op",
    agency: {
      title: "Begin met ons partnerbureau.",
      body: "Velocity, ons vaste partnerbureau, brengt in kaart hoe je bedrijf draait, koppelt je tools en bouwt samen met jou je eerste workflows.",
      action: "Praat met Velocity",
    },
  },
};

/**
 * The three plans side by side: Individual free to start, Professional per seat, and Enterprise on request,
 * each with a small picture of what it buys. Professional is set in a violet gradient,
 * so the plan most teams pick leads. Under them, the agency partner, for teams that would rather
 * have Leyway set up with them, and what every plan includes.
 */
export function LandingPricing({
  velocityMark,
}: {
  /**
   * The agency partner's wordmark, drawn in --bo-fg and sized by its parent's font, shown large in
   * their color in the agency partner's block. It is theirs, so the app supplies it.
   */
  velocityMark: ReactNode;
}) {
  const copy = COPY[useLocale()];
  const origins = useAppOrigins();
  return (
    <section aria-labelledby="landing-pricing" className="text-(--bo-fg)">
      <LandingColumn>
        {/* Centered, like the integrations' and workflows' headings. */}
        <div className="mx-auto max-w-3xl text-center">
          <h2
            id="landing-pricing"
            className="font-heading text-[clamp(2rem,3.6vw,3.25rem)] leading-[1.05] font-semibold tracking-[-0.03em] text-balance text-[var(--bo-ink)]"
          >
            {copy.title}
          </h2>
          <p className="mt-stack text-base leading-relaxed text-pretty text-(--bo-muted) sm:text-lg">
            {copy.intro}
          </p>
        </div>
        {/* The cards are rows of one grid, so side by side their prices, pictures, and actions
            start level however their summaries wrap. Side by side they join into one strip, with
            the featured card standing out of it above and below; the grid's vertical margin makes
            room for that overhang. */}
        <ul className="mt-heading grid grid-cols-[minmax(0,1fr)] gap-cards md:mt-[calc(var(--spacing-heading)+var(--spacing-space-300))] md:grid-cols-[repeat(3,minmax(0,1fr))] md:gap-0">
          <PricingTier
            name="Individual"
            summary={copy.individual.summary}
            price="€0"
            cadence={copy.individual.cadence}
            featured={false}
            action={
              <PillButtonLink
                to={`${origins.app}/backoffice/sign-up`}
                reloadDocument
                variant="outlined"
                size="default"
                ring={true}
              >
                <PillLabel>{copy.startFree}</PillLabel>
                <PillArrow />
              </PillButtonLink>
            }
            picture={null}
          />
          <PricingTier
            name="Professional"
            summary={copy.professional.summary}
            price={`€${SEAT_PRICE_EUR}`}
            cadence={copy.professional.cadence}
            featured
            action={<ContactAction variant="filled" />}
            picture={<SeatCalculator />}
          />
          <PricingTier
            name="Enterprise"
            summary={copy.enterprise.summary}
            price={copy.enterprise.price}
            cadence={null}
            featured={false}
            action={<ContactAction variant="outlined" />}
            picture={null}
          />
        </ul>
        <AgencyPartner velocityMark={velocityMark} />
        <div className="mt-heading border-t border-(--bo-border) pt-heading md:mt-[calc(var(--spacing-heading)+var(--spacing-space-300))]">
          <h3 className="text-sm text-(--bo-muted)">{copy.everyPlanTitle}</h3>
          <ul className="mt-space-300 grid grid-cols-[minmax(0,1fr)] gap-cards md:grid-cols-[repeat(3,minmax(0,1fr))]">
            {copy.everyPlan.map((item) => (
              <li key={item.title} className="flex gap-space-150">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-(--bo-border) bg-(--bo-panel)">
                  <Icon name={item.icon} className="size-4" />
                </span>
                <div>
                  <p className="text-base leading-6 font-medium">{item.title}</p>
                  <p className="mt-space-050 text-base leading-relaxed text-pretty text-(--bo-muted)">
                    {item.body}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </LandingColumn>
    </section>
  );
}

/**
 * The agency partner as a block the plans' full width, a card like theirs: Velocity's wordmark,
 * large, then who they are, then the way to reach them, in a row, stacked on phones.
 */
function AgencyPartner({ velocityMark }: { velocityMark: ReactNode }) {
  const copy = COPY[useLocale()].agency;
  return (
    // Side by side, the featured plan overhangs the strip by space-300, so the block keeps a cards'
    // gap below that overhang.
    <div className="mt-cards flex flex-col gap-space-300 rounded-[14px] border border-(--bo-border) bg-(--bo-panel) p-card md:mt-[calc(var(--spacing-cards)+var(--spacing-space-300))] md:flex-row md:items-center md:gap-cards">
      {/* Their wordmark, large and in their cobalt, which lightens in the dark theme as their own
          site's does on dark. Side by side it stands in a column of its own, ruled off from the
          text. */}
      <div className="shrink-0 text-3xl [--bo-fg:#193d65] md:flex md:items-center md:self-stretch md:border-r md:border-(--bo-border) md:pr-cards dark:[--bo-fg:#94a4f5]">
        {velocityMark}
      </div>
      <div className="max-w-2xl md:flex-1">
        <h3 className="font-heading text-2xl leading-8 font-medium tracking-[-0.02em]">
          {copy.title}
        </h3>
        <p className="mt-space-100 text-base leading-relaxed text-pretty text-(--bo-muted)">
          {copy.body}
        </p>
      </div>
      {/* It leaves the site, so it is a plain link drawn as a pill rather than a router link. The
          wordmark beside it names them, so the pill says it in words. It keeps to the block's
          right edge however wide the text runs, and runs the logo's ring on hover, like the plans'
          outlined pills. */}
      <a
        href="https://www.velocity-ai.nl/"
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          pillClassName({ variant: "outlined", size: "default", ring: true }),
          "shrink-0 self-end md:ml-auto md:self-center",
        )}
      >
        <PillLabel>{copy.action}</PillLabel>
        <PillArrow />
      </a>
    </div>
  );
}

function PricingTier({
  name,
  summary,
  price,
  cadence,
  featured,
  action,
  picture,
}: {
  name: string;
  summary: string;
  price: string;
  cadence: string | null;
  featured: boolean;
  action: ReactNode;
  picture: ReactNode;
}) {
  return (
    <li
      className={cn(
        "row-span-4 grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-subgrid gap-y-0 rounded-[14px] border p-card",
        // The featured card redefines the page's colors, as the footer does, so its text,
        // rules, pictures, and pills take white ink without saying so. Its shadow lifts it off the
        // page, like the section frames'.
        // Side by side, the outer cards give up their inner border and corners to the featured card
        // between them, and turn back from it on the edge they share, so their outer edges recede
        // and the three fan out around the featured card.
        "md:first:rounded-r-none md:first:border-r-0 md:last:rounded-l-none md:last:border-l-0",
        "md:first:origin-right md:first:[transform:perspective(1400px)_rotateY(-6deg)] md:last:origin-left md:last:[transform:perspective(1400px)_rotateY(6deg)]",
        featured
          ? // It reaches past its neighbours by space-300 at the top and bottom. Its padding grows by
            // the same amount, so its content still shares the grid's rows with theirs.
            // A quiet gradient from deep indigo to the hero sky's violet, dark enough that
            // white text keeps at least 6:1. --bo-bg is its darkest stop, the ink of its filled pill.
            "relative z-10 border-transparent bg-[linear-gradient(160deg,#231a5c_0%,#3d2f99_55%,#5a3fc0_100%)] md:-my-space-300 md:py-[calc(var(--spacing-card)+var(--spacing-space-300))] text-(--bo-fg) shadow-[0_1px_2px_rgb(11_11_10/0.06),0_24px_48px_-24px_rgb(70_60_150/0.6)] [--bo-bg:#231a5c] [--bo-border:rgb(255_255_255/0.24)] [--bo-fg:#ffffff] [--bo-muted:rgb(255_255_255/0.78)]"
          : "border-(--bo-border) bg-(--bo-panel)",
      )}
    >
      <div>
        <h3 className="font-heading text-2xl leading-8 font-medium tracking-[-0.02em]">{name}</h3>
        <p className="mt-space-100 text-base leading-relaxed text-pretty text-(--bo-muted)">
          {summary}
        </p>
      </div>
      <p className="mt-space-400 flex flex-wrap items-baseline gap-x-space-100">
        <span className="font-heading text-[clamp(2.25rem,3.6vw,3rem)] leading-none font-medium tracking-[-0.03em]">
          {price}
        </span>
        {cadence === null ? null : <span className="text-sm text-(--bo-muted)">{cadence}</span>}
      </p>
      {/* A tier without a picture still fills the row, so its action stays level with the others'. */}
      {picture === null ? (
        <div />
      ) : (
        <div className="mt-space-400 border-t border-(--bo-border) pt-space-300">{picture}</div>
      )}
      <div className="pt-space-400">{action}</div>
    </li>
  );
}

// A tier's picture sits on a wash of the page's own background inside the card, so on the
// gradient card the gradient shows through it, and on the others it reads as an inset.
const INSET_CLASS_NAME =
  "rounded-lg border border-(--bo-border) bg-[color-mix(in_srgb,var(--bo-bg)_55%,transparent)]";
const CAPTION_CLASS_NAME = "mt-space-150 text-sm leading-6 text-(--bo-muted)";

const MAX_SEATS = 50;
// More seats than this are shown as a count, so the stack keeps to one line in a narrow card.
const SHOWN_SEATS = 6;

/** What Professional costs a team, worked out as the reader picks how many seats they need. */
function SeatCalculator() {
  const locale = useLocale();
  const copy = COPY[locale];
  const [seats, setSeats] = useState(5);
  return (
    <div>
      <div
        className={cn(
          INSET_CLASS_NAME,
          "flex items-center gap-space-150 px-space-150 py-space-100",
        )}
      >
        {/* A face per seat, overlapping like a team's avatars. */}
        <div aria-hidden="true" className="flex min-w-0 flex-1 items-center overflow-hidden">
          {Array.from({ length: Math.min(seats, SHOWN_SEATS) }, (_, seat) => (
            <span
              key={seat}
              className="-ml-space-100 flex size-7 items-center justify-center rounded-full border-2 border-(--bo-bg) bg-(--bo-fg) text-(--bo-bg) first:ml-0"
            >
              <Icon name="user" className="size-3.5" strokeWidth={2.5} />
            </span>
          ))}
          {seats > SHOWN_SEATS ? (
            <span className="ml-space-100 text-xs text-(--bo-muted) tabular-nums">
              +{seats - SHOWN_SEATS}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-space-100">
          <SeatButton
            icon="minus"
            label={copy.removeSeat}
            disabled={seats === 1}
            onClick={() => {
              setSeats(seats - 1);
            }}
          />
          <span className="w-6 text-center font-mono text-sm tabular-nums">{seats}</span>
          <SeatButton
            icon="plus"
            label={copy.addSeat}
            disabled={seats === MAX_SEATS}
            onClick={() => {
              setSeats(seats + 1);
            }}
          />
        </div>
      </div>
      <p className={CAPTION_CLASS_NAME}>
        <output aria-live="polite">
          {copy.seatsCost(seats)}{" "}
          <span className="font-medium text-(--bo-fg) tabular-nums">
            €{(seats * SEAT_PRICE_EUR).toLocaleString(locale)}
          </span>{" "}
          {copy.perMonth}
        </output>
      </p>
    </div>
  );
}

function SeatButton({
  icon,
  label,
  disabled,
  onClick,
}: {
  icon: IconName;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-7 items-center justify-center rounded-full border border-(--bo-border) transition-colors hover:bg-(--bo-fg) hover:text-(--bo-bg) disabled:pointer-events-none disabled:opacity-40"
    >
      <Icon name={icon} className="size-3.5" strokeWidth={2.5} />
    </button>
  );
}

function ContactAction({ variant }: { variant: "filled" | "outlined" }) {
  const copy = COPY[useLocale()];
  // It leaves the site for the mail client, so it is a plain link drawn as a pill.
  return (
    <a href={CONTACT_HREF} className={pillClassName({ variant, size: "default", ring: true })}>
      <PillLabel>{copy.contact}</PillLabel>
      <PillArrow />
    </a>
  );
}
