import type { ReactNode } from "react";

import { OverflowTabRow, type OverflowTabRowItem } from "./overflow-tab-row";

/**
 * The capped, centered column that a page's tabs and content share, so wide screens keep tables
 * and panels readable and the first tab sits right above the content.
 */
export const backofficePageColumnClassName = "mx-auto w-full max-w-[96rem]";

/**
 * The tab row every top-level page opens with. A page without siblings still shows its one tab, so
 * moving between pages never shifts where the content starts.
 */
export function BackofficeTabHeader({
  items,
  ariaLabel,
  trailing,
  options,
}: {
  items: readonly OverflowTabRowItem[];
  ariaLabel: string;
  /** Ends the tab row at its right edge, such as a `TabPinMenu`. */
  trailing: ReactNode | null;
  options: ReactNode | null;
}) {
  return (
    <header className="flex-none border-b border-[color:var(--bo-border)] bg-[color:var(--bo-bg)]">
      {/* pt-space-150 and the tabs' min-h-11 match the sidebar's py-space-150 and its items' height, so tabs line
          up with the navigation; -mb-px drops them over the divider so the selected tab opens onto
          the page beneath. */}
      <div
        className={`${backofficePageColumnClassName} flex items-end gap-space-100 px-space-100 pt-space-150 sm:px-space-150`}
      >
        <div className="-mb-px min-w-0 flex-1">
          <OverflowTabRow
            items={items}
            ariaLabel={ariaLabel}
            variant="browser"
            trailing={trailing}
          />
        </div>
        {options ? (
          <div className="flex shrink-0 items-center gap-space-100 self-center sm:gap-space-100">
            {options}
          </div>
        ) : null}
      </div>
    </header>
  );
}
