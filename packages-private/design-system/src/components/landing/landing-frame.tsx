import type { ReactNode } from "react";

import { cn } from "../../cn";

/**
 * The block a landing page shows the product in, from the homepage's app preview to each section's
 * visual. It rests on the page as a low block: a hard edge straight below, without blur like the
 * app's selected-item shadow, reads as its side, in the border color so it shows in either theme; a
 * faint soft shadow under it sets it down. Its corners and edge are in container widths, so it keeps
 * its proportions however wide it is placed. `className` sets the background, padding, layout, and
 * overflow of what is inside; clip with `overflow-hidden` when the content reaches the corners.
 */
export function LandingFrame({ className, children }: { className: string; children: ReactNode }) {
  return (
    <div className="@container w-full">
      <div
        className={cn(
          "relative w-full rounded-[1cqw] shadow-[0_0.5cqw_0_0_var(--bo-border),0_0.6cqw_1.6cqw_-0.2cqw_color-mix(in_srgb,var(--bo-ink)_8%,transparent)]",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}
