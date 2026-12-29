import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";

import { cn } from "../../cn";
import { Icon } from "../icon";

// Tooltips portal to the body, so they must clear the sticky top bar and its menus.
const POPUP_Z_INDEX = 2147483647;
// Base UI waits 600ms before showing a tooltip; these explain a figure the person is already
// looking at, so they come up almost at once.
const HINT_DELAY_MS = 100;

/** A focusable mark that explains itself in a tooltip on hover or focus, and to screen readers. */
export function Hint({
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

/** Marks the element whose hover or focus shows the help marks inside it. */
export const HELP_HINT_AREA_CLASS_NAME = "group/help-hint-area";

/**
 * The question mark right after a title that explains what it counts. It sits close and small, so
 * it reads as part of the title rather than as one more icon in the row. With a mouse it fades in
 * only while the pointer is over its area, which `HELP_HINT_AREA_CLASS_NAME` marks; a touch
 * screen has no hover, and a keyboard reaches it by focus, so there it stays. It fades out slower
 * than it fades in, so it does not vanish the moment the pointer slips past the card's edge.
 */
export function HelpHint({ text }: { text: string }) {
  return (
    <Hint
      text={text}
      className="flex size-4 shrink-0 items-center justify-center rounded-full text-[var(--bo-muted-2)] transition-opacity duration-300 ease-in-out group-focus-within/help-hint-area:opacity-100 group-focus-within/help-hint-area:duration-150 group-focus-within/help-hint-area:ease-out group-hover/help-hint-area:opacity-100 group-hover/help-hint-area:duration-150 group-hover/help-hint-area:ease-out hover:text-[var(--bo-fg)] motion-reduce:transition-none pointer-fine:opacity-0"
    >
      <Icon name="help-circle" className="size-3.5" />
    </Hint>
  );
}
