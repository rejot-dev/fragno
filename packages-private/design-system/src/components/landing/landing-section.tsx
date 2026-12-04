import type { ReactNode } from "react";

/** A section's heading and the explanation under it, for sections that lay out their own visual. */
export const LANDING_SECTION_TITLE_CLASS_NAME =
  "font-heading max-w-4xl text-[clamp(1.75rem,3vw,2.75rem)] leading-[1.05] font-medium tracking-[-0.03em] text-balance";
export const LANDING_SECTION_INTRO_CLASS_NAME =
  "mt-stack max-w-2xl text-base leading-7 text-pretty text-[var(--bo-muted)]";

/**
 * A landing page section: its heading, its explanation underneath, and the visual that shows the
 * feature. `id` names the heading, so the section is announced by it.
 */
export function LandingSection({
  id,
  title,
  children,
  visual,
}: {
  id: string;
  title: string;
  children: ReactNode;
  visual: ReactNode;
}) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className={LANDING_SECTION_TITLE_CLASS_NAME}>
        {title}
      </h2>
      <p className={LANDING_SECTION_INTRO_CLASS_NAME}>{children}</p>
      <div className="mt-heading">{visual}</div>
    </section>
  );
}

/**
 * The frame around a section's visual: a rounded card, like the hero's, lifted off the page by a
 * soft shadow. The visual sets its own background and overflow.
 */
export const LANDING_FRAME_CLASS_NAME =
  "rounded-[14px] border border-[color:var(--bo-border)] shadow-[0_1px_2px_color-mix(in_srgb,var(--bo-ink)_6%,transparent),0_24px_48px_-24px_color-mix(in_srgb,var(--bo-ink)_30%,transparent)]";

/** A framed stage for a section's visual, set on the second panel color like the app's canvas. */
export function LandingStage({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-hidden border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-100 sm:p-space-200">
      {children}
    </div>
  );
}

/**
 * The landing page's column grid, inside LandingColumn's padding: 4 columns on phones, 8 from sm,
 * and 12 from lg, with the `grid` gap between them. Content that spans whole columns lines up with
 * the development grid overlay, which draws these same columns.
 */
export const LANDING_GRID_CLASS_NAME = "grid grid-cols-4 gap-cards sm:grid-cols-8 lg:grid-cols-12";

/** The homepage's content column, which the header and the hero's grid lines line up with. */
export function LandingColumn({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-landing px-page">{children}</div>;
}

/** Lays sections out the way the landing page does, so stories show their real spacing. */
export function LandingPageColumn({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-landing space-y-section px-page py-section">
      {children}
    </div>
  );
}
