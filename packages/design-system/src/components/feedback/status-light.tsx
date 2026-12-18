import type { ReactNode } from "react";

import { cn } from "../../cn";
import { Icon, type IconName } from "../icon";
import type { BackofficeStatusTone } from "./status-tone";

/**
 * A status as a tinted pill: deep text and icon in the tone's hue over a pastel wash of it, in the
 * theme's --bo-pill-* pairs. The icon says the state at a glance even without colour: a check for
 * live and info, an alert for failed, a clock for waiting, and a dash for muted. Without the icon
 * the pill keeps its colours, for labels that are categories rather than states.
 */
export function BackofficeStatusLight({
  children,
  tone = "info",
  icon = true,
  wrap = false,
  role,
}: {
  children: ReactNode;
  tone?: BackofficeStatusTone;
  /** Shows the tone's icon before the label. */
  icon?: boolean;
  /** Wraps within the container instead of keeping one line, for labels of unbounded length. */
  wrap?: boolean;
  /** Announces text changes to screen readers, for statuses that update in place. */
  role?: "status";
}) {
  return (
    <span
      data-tone={tone}
      role={role}
      className={cn(
        // w-fit keeps the light its label's width where flex columns and grids stretch children.
        "inline-flex w-fit min-h-7 gap-space-100 rounded-[6px] px-space-100 py-space-050 text-xs font-medium",
        PILL_COLORS[tone],
        wrap
          ? "max-w-full items-start [overflow-wrap:anywhere]"
          : "shrink-0 items-center whitespace-nowrap",
      )}
    >
      {icon ? (
        // One line tall, so the icon stays beside the first line of a label that wraps.
        <span aria-hidden="true" className="flex h-lh shrink-0 items-center">
          <Icon name={ICONS[tone]} className="size-4" strokeWidth={2.75} />
        </span>
      ) : null}
      {children}
    </span>
  );
}

const PILL_COLORS: Record<BackofficeStatusTone, string> = {
  info: "bg-[var(--bo-pill-info-bg)] text-[var(--bo-pill-info-fg)]",
  live: "bg-[var(--bo-pill-live-bg)] text-[var(--bo-pill-live-fg)]",
  waiting: "bg-[var(--bo-pill-waiting-bg)] text-[var(--bo-pill-waiting-fg)]",
  failed: "bg-[var(--bo-pill-failed-bg)] text-[var(--bo-pill-failed-fg)]",
  muted: "bg-[var(--bo-pill-muted-bg)] text-[var(--bo-pill-muted-fg)]",
};

const ICONS: Record<BackofficeStatusTone, IconName> = {
  info: "check",
  live: "check",
  failed: "alert-circle",
  waiting: "clock",
  muted: "minus",
};
