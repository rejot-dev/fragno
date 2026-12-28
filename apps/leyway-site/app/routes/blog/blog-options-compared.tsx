import { LeywayLockup } from "@leyway/design-system/brand/leyway-lockup";
import { type Locale, useLocale } from "@leyway/design-system/i18n/locale";
import { Icon, type IconName } from "@leyway/design-system/icon";
import { Surface } from "@leyway/design-system/layout/surface";

/** How well an option answers a row's question. */
type Verdict = "no" | "partly" | "yes";

// Each verdict has its own shape as well as its own color, so they differ without color too.
const VERDICTS: Record<Verdict, { icon: IconName; className: string }> = {
  no: { icon: "x", className: "bg-[var(--bo-failed-bg)] text-[var(--bo-failed)]" },
  partly: { icon: "minus", className: "bg-[var(--bo-waiting-bg)] text-[var(--bo-waiting)]" },
  yes: { icon: "check", className: "bg-[var(--bo-live-bg)] text-[var(--bo-live)]" },
};
// On Leyway's violet the pastel chips would glare, so its verdicts are white on a faint white wash.
const VERDICT_ON_VIOLET = "bg-white/20 text-white";

// The three options, in the order every row's cells follow; the last is Leyway.
type PerOption<T> = readonly [personal: T, businessPlan: T, leyway: T];

const ROWS: readonly {
  icon: IconName;
  verdicts: PerOption<Verdict>;
  text: Record<Locale, { label: string; cells: PerOption<string> }>;
}[] = [
  {
    icon: "shuffle",
    verdicts: ["no", "partly", "yes"],
    text: {
      en: {
        label: "Who chooses the provider",
        cells: [
          "Each employee, for themselves",
          "The organization: one provider",
          "Model-agnostic: a model per agent, free to switch",
        ],
      },
      nl: {
        label: "Wie de aanbieder kiest",
        cells: [
          "Elke medewerker, voor zichzelf",
          "De organisatie: één aanbieder",
          "Modelonafhankelijk: per agent een model, vrij om te wisselen",
        ],
      },
    },
  },
  {
    icon: "lock",
    verdicts: ["no", "yes", "yes"],
    text: {
      en: {
        label: "Your data",
        cells: [
          "Under the terms each employee accepted",
          "One agreement, no training on your data",
          "One agreement, stored in the EU",
        ],
      },
      nl: {
        label: "Je gegevens",
        cells: [
          "Onder de voorwaarden van elke medewerker",
          "Eén overeenkomst, geen training op je gegevens",
          "Eén overeenkomst, opgeslagen in de EU",
        ],
      },
    },
  },
  {
    icon: "repeat",
    verdicts: ["no", "no", "yes"],
    text: {
      en: {
        label: "Work that repeats",
        cells: [
          "Worked out again, and paid for, each time",
          "Worked out again each time, with solutions built in many places",
          "Written once as a workflow that runs the same way",
        ],
      },
      nl: {
        label: "Werk dat zich herhaalt",
        cells: [
          "Telkens opnieuw bedacht, en opnieuw betaald",
          "Telkens opnieuw bedacht, met oplossingen op meerdere plekken gebouwd",
          "Eén keer vastgelegd als workflow die steeds hetzelfde verloopt",
        ],
      },
    },
  },
  {
    icon: "share-2",
    verdicts: ["no", "partly", "yes"],
    text: {
      en: {
        label: "What people build",
        cells: [
          "Stays in personal accounts",
          "Stays with each person's assistant",
          "Belongs to the organization's workspace",
        ],
      },
      nl: {
        label: "Wat mensen bouwen",
        cells: [
          "Blijft in persoonlijke accounts",
          "Blijft bij de assistent van elke persoon",
          "Is van de workspace van de organisatie",
        ],
      },
    },
  },
  {
    icon: "link",
    verdicts: ["no", "partly", "yes"],
    text: {
      en: {
        label: "Connections to your systems",
        cells: [
          "Per person, invisible to everyone else",
          "Per person's assistant",
          "Company accounts shared; personal ones stay personal, visible to admins",
        ],
      },
      nl: {
        label: "Koppelingen met je systemen",
        cells: [
          "Per persoon, onzichtbaar voor alle anderen",
          "Per assistent van een persoon",
          "Bedrijfsaccounts gedeeld; persoonlijke blijven persoonlijk, zichtbaar voor beheerders",
        ],
      },
    },
  },
];

const COPY: Record<
  Locale,
  { name: string; options: PerOption<string>; verdicts: Record<Verdict, string> }
> = {
  en: {
    name: "The options side by side",
    options: ["Personal subscriptions", "A model provider's business plan", "Leyway"],
    verdicts: { no: "No", partly: "Partly", yes: "Yes" },
  },
  nl: {
    name: "De opties naast elkaar",
    options: ["Persoonlijke abonnementen", "Zakelijk abonnement van een modelaanbieder", "Leyway"],
    verdicts: { no: "Nee", partly: "Deels", yes: "Ja" },
  },
};

// Leyway's column is set like the landing page's featured plan: a violet gradient card raised
// over the white one, standing out above and below it.
const VIOLET =
  "bg-[linear-gradient(160deg,#231a5c_0%,#3d2f99_55%,#5a3fc0_100%)] shadow-[0_1px_2px_rgb(11_11_10/0.06),0_24px_48px_-24px_rgb(70_60_150/0.6)]";
// A neutral gray from the ink, where the theme's muted text colors lean blue.
const ICON_GRAY = "text-[color-mix(in_srgb,var(--bo-ink)_50%,transparent)]";
const CELL_PADDING = "px-space-200 py-space-200";
const LEYWAY = 2;

/**
 * The post's three options compared row by row, as a table. Built from divs with table roles
 * rather than a table element, because the post's styles restyle every table inside it.
 *
 * From `sm` up it is one grid of four columns: what is compared, then the three options. Every
 * cell names its own row and column, because the violet card behind Leyway's column takes those
 * cells first and the grid would otherwise place Leyway's cells elsewhere. Below `sm` there is no
 * room for four columns, so each row stacks, and every cell names its own option.
 */
export function BlogOptionsCompared() {
  const locale = useLocale();
  const copy = COPY[locale];
  return (
    // The violet card stands out of the white one, so the figure leaves it room.
    <figure className="my-space-800 text-[0.9375rem] leading-6">
      <Surface
        variant="screen"
        element="div"
        className="overflow-visible px-space-100 py-space-100 sm:px-space-300 sm:py-space-200"
      >
        <div
          role="table"
          aria-label={copy.name}
          className="sm:grid sm:grid-cols-[minmax(0,0.85fr)_repeat(3,minmax(0,1fr))]"
        >
          <div
            aria-hidden="true"
            className={`-my-space-400 hidden rounded-xl sm:block ${VIOLET}`}
            style={{ gridColumn: LEYWAY + 2, gridRow: `1 / span ${ROWS.length + 1}` }}
          />
          <div role="row" className="hidden sm:contents">
            <span role="columnheader" style={{ gridColumn: 1, gridRow: 1 }} />
            {copy.options.map((option, index) => (
              <span
                key={option}
                role="columnheader"
                style={{ gridColumn: index + 2, gridRow: 1 }}
                // Centered in its column, the icon over the name, like the cells under it. Both
                // start from the top, so the icons share one line and the names another, however
                // many lines a name takes. Leyway's is its logo, centered in the header's height.
                className={`flex flex-col items-center gap-space-100 text-center font-heading text-base leading-tight font-semibold tracking-[-0.01em] text-balance ${CELL_PADDING} ${index === LEYWAY ? "justify-center text-white" : "justify-start text-[var(--bo-fg)]"}`}
              >
                {index === LEYWAY ? (
                  <>
                    <LeywayLockup className="text-[1.75rem]" />
                    {/* The logo is decorative, so the column is named in text. */}
                    <span className="sr-only">{option}</span>
                  </>
                ) : (
                  <>
                    <Icon
                      name={index === 0 ? "user" : "briefcase"}
                      className={`size-[1.25rem] shrink-0 ${ICON_GRAY}`}
                    />
                    {option}
                  </>
                )}
              </span>
            ))}
          </div>
          {ROWS.map((row, rowIndex) => {
            const text = row.text[locale];
            return (
              <div
                key={text.label}
                role="row"
                className={`border-[var(--bo-border)] max-sm:py-space-150 sm:contents ${rowIndex === 0 ? "" : "max-sm:border-t"}`}
              >
                <span
                  role="rowheader"
                  style={{ gridColumn: 1, gridRow: rowIndex + 2 }}
                  className={`flex items-center gap-space-150 border-[var(--bo-border)] font-semibold text-[var(--bo-fg)] sm:border-t sm:pl-0 ${CELL_PADDING}`}
                >
                  {/* Set like the icons under the landing page's plans. */}
                  <span className="flex size-[1.5rem] shrink-0 items-center justify-center rounded-full border border-[var(--bo-border)] bg-[var(--bo-panel)]">
                    <Icon name={row.icon} className={`size-[0.8125rem] ${ICON_GRAY}`} />
                  </span>
                  {text.label}
                </span>
                {text.cells.map((cell, index) => {
                  const verdict = VERDICTS[row.verdicts[index]];
                  const leyway = index === LEYWAY;
                  return (
                    <span
                      key={copy.options[index]}
                      role="cell"
                      style={{ gridColumn: index + 2, gridRow: rowIndex + 2 }}
                      className={`flex items-start gap-space-100 text-pretty sm:flex-col sm:items-center sm:justify-center sm:border-t sm:text-center ${CELL_PADDING} ${
                        leyway
                          ? "font-medium text-white max-sm:rounded-lg max-sm:bg-[linear-gradient(160deg,#231a5c_0%,#3d2f99_55%,#5a3fc0_100%)] sm:border-white/15"
                          : // The post's own text color: the muted gray is too faint at this size.
                            "border-[var(--bo-border)] text-[color-mix(in_srgb,var(--bo-fg)_82%,transparent)]"
                      }`}
                    >
                      <span
                        // Stacked on phones, it is centered on the first line: a 1.25rem mark in
                        // a 1.5rem line. In the table it sits over the text.
                        className={`flex size-[1.25rem] shrink-0 items-center justify-center rounded-full max-sm:mt-space-025 ${leyway ? VERDICT_ON_VIOLET : verdict.className}`}
                      >
                        <Icon name={verdict.icon} className="size-[0.75rem]" strokeWidth={3} />
                        <span className="sr-only">{copy.verdicts[row.verdicts[index]]}:</span>
                      </span>
                      <span>
                        <span
                          className={`block text-[0.8125rem] font-semibold sm:hidden ${leyway ? "text-white" : "text-[var(--bo-fg)]"}`}
                        >
                          {copy.options[index]}
                        </span>
                        {cell}
                      </span>
                    </span>
                  );
                })}
              </div>
            );
          })}
        </div>
      </Surface>
    </figure>
  );
}
