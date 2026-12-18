import type { HTMLAttributes } from "react";

import { cn } from "../../cn";

/**
 * panel is the raised box of records and details, drawn like the chat's activity cards and the
 * selected sidebar item. screen stands out like the landing page's preview screen: a low block
 * resting on the page, its side a hard edge straight below in the border color, set down by a faint
 * soft shadow. It holds a page's one task, such as an authorization request.
 */
export type SurfaceVariant = "panel" | "screen";

const VARIANTS: Record<SurfaceVariant, string> = {
  panel:
    "rounded-[4px] border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] shadow-[var(--bo-selected-shadow)]",
  screen:
    "overflow-hidden rounded-[10px] bg-[var(--bo-panel)] shadow-[0_5px_0_0_var(--bo-border),0_6px_16px_-2px_color-mix(in_srgb,var(--bo-ink)_8%,transparent)]",
};

/**
 * The one place a box's surface is drawn. The caller picks the element and owns layout and
 * padding; its className merges last, so it may also change the background, such as on hover.
 */
export function Surface({
  variant,
  element: Element,
  className,
  ...props
}: HTMLAttributes<HTMLElement> & {
  variant: SurfaceVariant;
  element: "section" | "article" | "header" | "figure" | "div";
}) {
  return <Element className={cn(VARIANTS[variant], className)} {...props} />;
}
