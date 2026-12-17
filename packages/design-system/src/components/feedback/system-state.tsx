import type { ReactNode } from "react";

import { LeywayMark } from "../brand/leyway-mark";
import { Surface } from "../layout/surface";

// Loading shows a PaneSpinner instead: a pending pane has nothing yet to explain.
type BackofficeSystemStateTone = "empty" | "error";

const DEFAULT_LABELS: Record<BackofficeSystemStateTone, string> = {
  empty: "No data",
  error: "Connection failed",
};

// The mark recolored per tone, three steps of one color, mixed with the tile behind it so the planes stay opaque where they overlap: nothing to show
// fades it to the muted gray, a failure turns it the failure red.
const MARK_CLASS_NAMES: Record<BackofficeSystemStateTone, string> = {
  empty:
    "[--leyway-mark-back:color-mix(in_srgb,var(--bo-muted-2)_35%,var(--bo-panel-2))] [--leyway-mark-front:color-mix(in_srgb,var(--bo-muted-2)_70%,var(--bo-panel-2))] [--leyway-mark-ground:var(--bo-muted-2)]",
  error:
    "[--leyway-mark-back:color-mix(in_srgb,var(--bo-failed)_45%,var(--bo-panel-2))] [--leyway-mark-front:var(--bo-failed)] [--leyway-mark-ground:color-mix(in_srgb,var(--bo-failed)_75%,var(--bo-panel-2))]",
};

export function BackofficeSystemState({
  tone,
  title,
  description,
  label = DEFAULT_LABELS[tone],
  actions,
  children,
  flush = false,
}: {
  tone: BackofficeSystemStateTone;
  title: string;
  description?: string;
  label?: string;
  actions?: ReactNode;
  children?: ReactNode;
  // Set when the panel sits flush against the surrounding chrome (tab rail, top bar,
  // view edges): square corners and only a bottom edge, instead of the raised panel.
  flush?: boolean;
}) {
  const content = (
    <div className="flex items-start gap-space-100">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-[4px] bg-[var(--bo-panel-2)] shadow-[inset_0_0_0_1px_var(--bo-border)]">
        <LeywayMark className={`h-[14px] w-auto ${MARK_CLASS_NAMES[tone]}`} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="bo-system-state-label text-xs font-semibold text-[var(--bo-muted-2)]">
          {label}
        </p>
        <h2 className="mt-space-050 text-base font-semibold text-balance text-[var(--bo-fg)]">
          {title}
        </h2>
        {description ? (
          <p className="mt-space-050 max-w-2xl text-sm text-pretty text-[var(--bo-muted)]">
            {description}
          </p>
        ) : null}
        {children ? (
          <div className="mt-space-100 text-sm text-[var(--bo-muted)]">{children}</div>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap gap-space-100">{actions}</div> : null}
    </div>
  );
  const role = tone === "error" ? "alert" : "status";
  return flush ? (
    <section
      role={role}
      data-tone={tone}
      className="bo-system-state border-b border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] p-space-150"
    >
      {content}
    </section>
  ) : (
    <Surface
      variant="panel"
      element="section"
      role={role}
      data-tone={tone}
      className="bo-system-state p-space-150"
    >
      {content}
    </Surface>
  );
}
