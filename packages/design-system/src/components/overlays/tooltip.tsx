import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { CSSProperties, ReactElement, ReactNode } from "react";

import { cn } from "../../cn";

// The dashboard chart's flat look: a hairline border and no shadow, so a tooltip reads as a label
// on the page rather than a panel floating over it.
const SURFACE_CLASS_NAME =
  "rounded-[4px] border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-150 py-space-100 text-xs text-[var(--bo-fg)]";

// Tooltips portal to the body, so they must clear the sticky top bar and its menus.
const POPUP_Z_INDEX = 2147483647;

/**
 * A tooltip's box, for one its owner places itself, such as a chart's over the hovered bar.
 * `className` positions it.
 */
export function TooltipSurface({
  className,
  style,
  children,
}: {
  className: string;
  style: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div role="tooltip" style={style} className={cn(SURFACE_CLASS_NAME, className)}>
      {children}
    </div>
  );
}

/**
 * Shows `content` while `children`, the trigger, is hovered or focused. The trigger is the element
 * itself, so it keeps its own tag, label and styling.
 */
export function Tooltip({
  content,
  side,
  delay,
  children,
}: {
  content: ReactNode;
  side: "top" | "bottom";
  delay: number;
  children: ReactElement;
}) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger delay={delay} render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={6} style={{ zIndex: POPUP_Z_INDEX }}>
          <BaseTooltip.Popup
            data-backoffice-root
            className={cn(
              SURFACE_CLASS_NAME,
              "max-w-72 transition-opacity duration-150 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0",
            )}
          >
            {content}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}

/**
 * Tooltips that sit side by side, such as a row of faces: once one is open, the pointer moves to the
 * next without waiting for its delay again.
 */
export function TooltipGroup({ children }: { children: ReactNode }) {
  return <BaseTooltip.Provider>{children}</BaseTooltip.Provider>;
}
