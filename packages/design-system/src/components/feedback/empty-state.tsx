import { useId, type ReactNode } from "react";

import { LeywayMark } from "../brand/leyway-mark";

// The mark pressed into the surface it sits on, the page unless a panel sets --bo-surface: its
// planes a few steps darker than that surface, back to ground, each mixed with it so they stay
// opaque where they overlap. Lit from above, the top rim inside each
// plane falls in shadow and the rim below it catches the light. Dark mode's near-black page needs
// its own steps, shadow, and a fainter highlight to read the same.
const PRESSED_MARK = [
  "[--leyway-mark-back:color-mix(in_srgb,var(--bo-surface,var(--bo-bg)),black_6%)]",
  "[--leyway-mark-front:color-mix(in_srgb,var(--bo-surface,var(--bo-bg)),black_9%)]",
  "[--leyway-mark-ground:color-mix(in_srgb,var(--bo-surface,var(--bo-bg)),black_12%)]",
  "[--empty-state-inset:rgb(17_24_39/0.3)]",
  "[--empty-state-highlight:rgb(255_255_255/0.95)]",
  "dark:[--leyway-mark-back:color-mix(in_srgb,var(--bo-surface,var(--bo-bg)),black_9%)]",
  "dark:[--leyway-mark-front:color-mix(in_srgb,var(--bo-surface,var(--bo-bg)),black_14%)]",
  "dark:[--leyway-mark-ground:color-mix(in_srgb,var(--bo-surface,var(--bo-bg)),black_19%)]",
  "dark:[--empty-state-inset:rgb(0_0_0/0.6)]",
  "dark:[--empty-state-highlight:rgb(255_255_255/0.12)]",
].join(" ");

/**
 * Says quietly that a list or page has nothing to show yet: a small mark pressed into the page
 * over a line of soft text, unboxed, so it sits in the page instead of on top of it.
 * `action` is a way to fill it, such as a button that creates the first item, or null.
 * BackofficeSystemState is the boxed panel for states that are not empty, such as unavailable.
 */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action: ReactNode;
}) {
  // Several empty states can share a page, so each needs its own filter id.
  const insetId = useId();
  return (
    <section
      role="status"
      className={`flex flex-col items-center px-space-200 py-section text-center ${PRESSED_MARK}`}
    >
      {/* CSS has no inner shadow for an SVG's shapes, so this filter draws it: the mark's own
          outline, shifted down and blurred, cut out of the mark leaves a soft band along each
          plane's top edge. */}
      <svg aria-hidden="true" className="absolute size-0">
        <filter id={insetId} x="-20%" y="-20%" width="140%" height="140%">
          <feOffset in="SourceAlpha" dy="1.5" />
          <feGaussianBlur stdDeviation="1" result="shifted" />
          <feComposite in="SourceAlpha" in2="shifted" operator="out" result="rim" />
          <feFlood style={{ floodColor: "var(--empty-state-inset)" }} />
          <feComposite in2="rim" operator="in" result="inset" />
          <feMerge>
            <feMergeNode in="SourceGraphic" />
            <feMergeNode in="inset" />
          </feMerge>
        </filter>
      </svg>
      <span
        style={{
          filter: `url("#${insetId}") drop-shadow(0 1px 0 var(--empty-state-highlight))`,
        }}
      >
        <LeywayMark className="h-[24px] w-auto" />
      </span>
      <h2 className="mt-space-200 text-sm font-medium text-balance text-[var(--bo-muted)]">
        {title}
      </h2>
      <p className="mt-space-050 max-w-sm text-sm text-pretty text-[var(--bo-muted-2)]">
        {description}
      </p>
      {action === null ? null : <div className="mt-space-200">{action}</div>}
    </section>
  );
}
