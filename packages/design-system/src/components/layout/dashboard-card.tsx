import type { ReactNode } from "react";

import { HELP_HINT_AREA_CLASS_NAME, HelpHint } from "../feedback/hint";
import { Icon, type IconName } from "../icon";
import { Surface } from "./surface";

/**
 * A card on a dashboard, drawn on the panel surface, named by a bold title after its icon, with
 * its count and a help mark that explains what it shows beside the title and its switch at the far end. Its body fills the rest of the card, so figures can
 * sit at its foot; a footer runs edge to edge under a rule, such as a link to everything the card
 * summarizes.
 */
export function DashboardCard({
  label,
  meta,
  icon,
  help,
  actions,
  footer,
  children,
}: {
  label: string;
  /** A count or short note after the label, such as "2". */
  meta: string | null;
  icon: IconName | null;
  /** What the card shows, in a tooltip beside its label; null for a card that explains itself. */
  help: string | null;
  actions: ReactNode | null;
  footer: ReactNode | null;
  children: ReactNode;
}) {
  return (
    <Surface
      variant="panel"
      element="section"
      aria-label={label}
      className={`${HELP_HINT_AREA_CLASS_NAME} flex min-w-0 flex-col`}
    >
      <header className="flex min-h-9 items-center justify-between gap-space-150 px-card pt-card">
        <h2 className="flex min-w-0 items-center gap-space-100 text-[13px] font-semibold text-[var(--bo-fg)]">
          {icon === null ? null : (
            <Icon name={icon} className="size-4 shrink-0 text-[var(--bo-chrome-muted)]" />
          )}
          <span className="flex items-center gap-space-050">
            <span>
              {label}
              {meta === null ? null : (
                <span className="font-normal text-[var(--bo-muted-2)]"> · {meta}</span>
              )}
            </span>
            {help === null ? null : <HelpHint text={help} />}
          </span>
        </h2>
        {actions}
      </header>
      <div className="flex min-h-0 flex-1 flex-col px-card pt-space-150 pb-card">{children}</div>
      {footer === null ? null : (
        <div className="flex flex-wrap items-center justify-between gap-space-150 border-t border-[color:var(--bo-border)] px-card py-space-150">
          {footer}
        </div>
      )}
    </Surface>
  );
}

/** A card's one large figure, with a short line under it; it sits at the card's foot. */
export function CardFigure({ value, detail }: { value: string; detail: string }) {
  return (
    <div className="mt-auto pt-space-300">
      <p className="text-4xl leading-none font-medium tracking-tight text-[var(--bo-fg)] tabular-nums">
        {value}
      </p>
      <p className="mt-space-150 truncate text-xs text-[var(--bo-muted)]">{detail}</p>
    </div>
  );
}
