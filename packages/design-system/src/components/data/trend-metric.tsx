import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";

import { cn } from "../../cn";
import { Icon } from "../icon";
import { Surface } from "../layout/surface";
import { NavigationGlyph, type NavigationIconName } from "../navigation/navigation-item";

// Tooltips portal to the body, so they must clear the sticky top bar and its menus.
const POPUP_Z_INDEX = 2147483647;
// Base UI waits 600ms before showing a tooltip; these explain a figure the person is already
// looking at, so they come up almost at once.
const HINT_DELAY_MS = 100;

const PERCENT = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
const COUNT = new Intl.NumberFormat("en");
const MAGNITUDE = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });

/** How a figure grew since the period before, as the badge beside it shows it. */
export type TrendMetricGrowth =
  /** Against what the period before counted, as a percentage, such as interactions. */
  | { kind: "relative"; previous: number; period: string }
  /** As how many it gained, such as artifacts created this week. */
  | { kind: "added"; added: number; period: string };

/**
 * One figure on a panel, and how it grew since the period before: the title and what it counts on
 * the left, the figure and its growth on the right. The help mark explains the figure and the
 * growth explains itself on hover. Only a rise shows, in purple; a fall or no change shows nothing,
 * since a dashboard celebrates progress rather than scolding. A relative rise needs the period
 * before to have counted something, since no percentage compares against zero. A figure still
 * being counted shows a dash.
 */
export function TrendMetric({
  icon,
  title,
  description,
  help,
  value,
  growth,
}: {
  /** Shown before the title, as a dashboard card's icon is; null for none. */
  icon: NavigationIconName | null;
  title: string;
  description: string;
  help: string;
  value: number | null;
  /** How the figure grew, its period as it reads after "on" or "in", such as "the 7 days
   * before"; null for a figure that compares to nothing. */
  growth: TrendMetricGrowth | null;
}) {
  const rise = value === null || growth === null ? null : describeRise(value, growth);
  return (
    <Surface
      variant="panel"
      element="section"
      aria-label={title}
      className="flex min-w-0 flex-wrap content-center items-center justify-between gap-space-200 p-card"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-space-100">
          {icon === null ? null : (
            <NavigationGlyph
              icon={icon}
              className="size-4 shrink-0 text-[var(--bo-chrome-muted)]"
              strokeWidth={2}
            />
          )}
          <h2 className="text-sm font-semibold text-[var(--bo-fg)]">{title}</h2>
          <Hint
            text={help}
            className="flex size-5 items-center justify-center rounded-full text-[var(--bo-chrome-muted)] hover:text-[var(--bo-fg)]"
          >
            <Icon name="help-circle" className="size-4" />
          </Hint>
        </div>
        <p className="mt-space-050 text-xs text-[var(--bo-muted)]">{description}</p>
      </div>
      <div className="flex items-center gap-space-200">
        <p className="text-3xl leading-none font-medium tracking-tight text-[var(--bo-fg)] tabular-nums">
          {value === null ? "–" : COUNT.format(value)}
        </p>
        {rise === null ? null : (
          <Hint
            text={rise.explanation}
            // Purple, as the runs chart's successes, rather than the status green, so a rise reads
            // as progress and not as a state.
            className="rounded-[4px] bg-[color-mix(in_srgb,var(--bo-series-7)_12%,transparent)] px-space-100 py-space-050 text-xs font-medium text-[var(--bo-series-7)] tabular-nums"
          >
            {rise.label}
          </Hint>
        )}
      </div>
    </Surface>
  );
}

/** The badge and its explanation for a figure that rose, or null for one that did not. */
function describeRise(value: number, growth: TrendMetricGrowth) {
  switch (growth.kind) {
    case "relative": {
      if (growth.previous === 0 || value <= growth.previous) {
        return null;
      }
      const change = (value - growth.previous) / growth.previous;
      return {
        label: PERCENT.format(change),
        explanation: `Up ${MAGNITUDE.format(change)} on ${growth.period} (${COUNT.format(growth.previous)}).`,
      };
    }
    case "added":
      return growth.added === 0
        ? null
        : {
            label: `+${COUNT.format(growth.added)}`,
            explanation: `${COUNT.format(growth.added)} new ${growth.period}.`,
          };
  }
  throw new Error("Unsupported trend metric growth.");
}

/** A focusable mark that explains itself in a tooltip on hover or focus, and to screen readers. */
function Hint({
  text,
  className,
  children,
}: {
  text: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={HINT_DELAY_MS}
        aria-label={text}
        className={cn(
          "cursor-help outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30",
          className,
        )}
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="top" sideOffset={6} style={{ zIndex: POPUP_Z_INDEX }}>
          <Tooltip.Popup
            data-backoffice-root
            className="max-w-64 rounded-[4px] border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-150 py-space-100 text-xs text-[var(--bo-fg)] transition-opacity duration-150 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0"
          >
            {text}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
