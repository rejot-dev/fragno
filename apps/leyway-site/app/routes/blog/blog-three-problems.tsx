import { type Locale, useLocale } from "@leyway/design-system/i18n/locale";
import { Icon } from "@leyway/design-system/icon";
import { Surface } from "@leyway/design-system/layout/surface";
import type { ReactNode } from "react";

const GRAY = "text-[color-mix(in_srgb,var(--bo-ink)_45%,transparent)]";
const TILE =
  "flex items-center justify-center rounded-lg border border-[var(--bo-border)] bg-[var(--bo-panel)] shadow-[0_1px_2px_color-mix(in_srgb,var(--bo-ink)_8%,transparent)]";

// A month's use after month, in rem, and what it costs: the price follows the use up.
const USE: readonly { height: number; price: string }[] = [
  { height: 1, price: "€" },
  { height: 1.75, price: "" },
  { height: 2.5, price: "€€" },
  { height: 3.5, price: "" },
  { height: 4.75, price: "€€€" },
];

/** More use each month, and a price that rises with it. */
function EarnMore() {
  return (
    <div className="flex flex-col items-center">
      <div className="flex items-end gap-space-100">
        {USE.map((month, index) => {
          const latest = index === USE.length - 1;
          return (
            <span
              key={month.height}
              className="flex w-[1.5rem] flex-col items-center gap-space-050"
            >
              <span
                className={`text-[0.6875rem] leading-none font-semibold tracking-[-0.02em] whitespace-nowrap ${latest ? "text-[var(--bo-failed)]" : GRAY}`}
              >
                {month.price}
              </span>
              <span
                style={{ height: `${month.height}rem` }}
                className={`w-full rounded-t-[4px] ${
                  latest
                    ? "bg-[linear-gradient(180deg,#5a3fc0_0%,#3d2f99_100%)]"
                    : "bg-[color-mix(in_srgb,var(--bo-brand-purple)_26%,transparent)]"
                }`}
              />
            </span>
          );
        })}
      </div>
      {/* The ground the months stand on, a little wider than they are. */}
      <span className="h-px w-[calc(100%+var(--spacing-space-300))] bg-[color-mix(in_srgb,var(--bo-ink)_22%,transparent)]" />
    </div>
  );
}

// What each person built for themselves.
const BUILT = ["file-text", "message-square", "zap"] as const;

/** Three people, each with what they built, and no way across between them. */
function SharingLater() {
  return (
    <div className="flex items-center">
      {BUILT.map((built, index) => (
        <span key={built} className="flex items-center">
          {index > 0 && (
            <span className={`flex items-center ${GRAY}`}>
              <span className="w-[0.5rem] border-t border-dashed border-current" />
              <span className="flex size-[1rem] items-center justify-center rounded-full bg-[var(--bo-failed-bg)] text-[var(--bo-failed)]">
                <Icon name="x" className="size-[0.625rem]" strokeWidth={3.5} />
              </span>
              <span className="w-[0.5rem] border-t border-dashed border-current" />
            </span>
          )}
          <span className="flex flex-col items-center gap-space-100 rounded-xl border border-dashed border-[color-mix(in_srgb,var(--bo-ink)_28%,transparent)] bg-[color-mix(in_srgb,var(--bo-panel)_55%,transparent)] px-space-100 py-space-150">
            <span
              className={`flex size-[1.5rem] items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--bo-ink)_9%,transparent)] ${GRAY}`}
            >
              <Icon name="user" className="size-[0.875rem]" />
            </span>
            <span className={`size-[2rem] ${TILE} text-[var(--bo-brand-purple)]`}>
              <Icon name={built} className="size-[1rem]" />
            </span>
          </span>
        </span>
      ))}
    </div>
  );
}

// The systems around the assistant and where each stands, in the drawing's units and as a corner.
const SYSTEMS = [
  { icon: "mail", x: 18, y: 18, corner: "top-0 left-0" },
  { icon: "database", x: 158, y: 18, corner: "top-0 right-0" },
  { icon: "folder", x: 18, y: 86, corner: "bottom-0 left-0" },
  { icon: "calendar", x: 158, y: 86, corner: "right-0 bottom-0" },
] as const;

/** An assistant with lines out to systems that are there, but too faint to make out. */
function UnseenConnections() {
  return (
    <div className="relative h-[6.5rem] w-[11rem]">
      <svg
        aria-hidden="true"
        viewBox="0 0 176 104"
        className={`absolute inset-0 size-full ${GRAY}`}
      >
        {SYSTEMS.map((system) => (
          <line
            key={system.icon}
            x1="88"
            y1="52"
            x2={system.x}
            y2={system.y}
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="2 5"
            strokeLinecap="round"
          />
        ))}
      </svg>
      {SYSTEMS.map((system) => (
        <span key={system.icon} className={`absolute size-[2.25rem] ${TILE} ${system.corner}`}>
          {/* Faint, not blurred: a blur filter on these small icons leaves colored edges in some
              browsers. */}
          <Icon
            name={system.icon}
            className="size-[1rem] text-[color-mix(in_srgb,var(--bo-ink)_28%,transparent)]"
          />
          <span className="absolute -top-space-050 -right-space-050 flex size-[0.875rem] items-center justify-center rounded-full bg-[var(--bo-fg)] text-[0.5625rem] leading-none font-bold text-[var(--bo-panel)]">
            ?
          </span>
        </span>
      ))}
      <span className="absolute top-1/2 left-1/2 flex size-[2.75rem] -translate-1/2 items-center justify-center rounded-full bg-[linear-gradient(160deg,#5a3fc0_0%,#3d2f99_100%)] text-white">
        <Icon name="eye-off" className="size-[1.125rem]" />
      </span>
    </div>
  );
}

const PROBLEMS: readonly { drawing: ReactNode; title: Record<Locale, string> }[] = [
  {
    drawing: <EarnMore />,
    title: {
      en: "No incentive to optimize",
      nl: "Geen baat bij optimalisatie",
    },
  },
  {
    drawing: <SharingLater />,
    title: { en: "Sharing is an afterthought", nl: "Delen is een bijzaak" },
  },
  {
    drawing: <UnseenConnections />,
    title: { en: "Nobody can see what is connected", nl: "Niemand ziet wat er gekoppeld is" },
  },
];

/**
 * The three problems a chat assistant for every employee leaves, each as a small drawing over its
 * name, ahead of the sections that explain them. Built from divs and spans, because the post's
 * styles space every paragraph and list inside it.
 */
export function BlogThreeProblems() {
  const locale = useLocale();
  return (
    <figure className="my-space-600 grid gap-cards sm:grid-cols-3">
      {PROBLEMS.map((problem, index) => (
        <Surface key={problem.title.en} variant="screen" element="div" className="flex flex-col">
          {/* The drawings are decoration: the name under each says what it shows. */}
          <div
            aria-hidden="true"
            // A faint dotted ground, like a drawing board.
            className="flex h-[10rem] items-center justify-center border-b border-[var(--bo-border)] bg-[image:radial-gradient(circle,color-mix(in_srgb,var(--bo-brand-purple)_16%,transparent)_1px,transparent_1px)] bg-[length:0.75rem_0.75rem]"
          >
            {problem.drawing}
          </div>
          {/* The number runs in the line with the name, so the two are centered together, also
              when the name takes two lines. */}
          <div className="p-space-200 text-center font-heading text-base leading-6 font-semibold tracking-[-0.01em] text-balance text-[var(--bo-fg)]">
            <span className="mr-space-100 inline-flex size-[1.5rem] items-center justify-center rounded-full bg-[var(--bo-fg)] align-top font-sans text-xs tracking-normal text-[var(--bo-panel)]">
              {index + 1}
            </span>
            {problem.title[locale]}
          </div>
        </Surface>
      ))}
    </figure>
  );
}
