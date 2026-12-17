import type { ReactNode } from "react";

import { cn } from "../../cn";
import { IconButton } from "../controls/button";
import { Icon } from "../icon";
import {
  MobileNavigationItem,
  SidebarNavigationButton,
  SidebarNavigationItem,
  type NavigationAction,
  type NavigationItem,
  type NavigationSubItem,
} from "./navigation-item";
import { sidebarNavigationWidth } from "./sidebar-navigation-width";

/**
 * A group of the sidebar's destinations. A labelled group, such as the record the reader is in,
 * follows the unlabelled ones; collapsed, its label gives way to a rule.
 */
export type NavigationSection = { label: string | null; items: NavigationItem[] };

// `secondaryItems` sit in the sidebar's footer, for places about the current context rather than
// work in it, such as its settings, after `footerActions`, which open something, such as a dialog
// to send feedback. The last secondary item shares its row with the collapse toggle, which
// `onCollapsedChange: null` leaves out where the sidebar stays as it is. The consumer hides the
// sidebar where it does not apply.
export function SidebarNavigation({
  sections,
  footerActions,
  secondaryItems,
  currentSubItems,
  ariaLabel,
  collapsed,
  onCollapsedChange,
}: {
  sections: readonly NavigationSection[];
  /** The places within the current section, which open under its item; empty for none. */
  currentSubItems: readonly NavigationSubItem[];
  footerActions: readonly NavigationAction[];
  secondaryItems: NavigationItem[];
  ariaLabel: string;
  collapsed: boolean;
  onCollapsedChange: ((collapsed: boolean) => void) | null;
}) {
  const inset = collapsed ? "px-space-100" : "px-gutter";
  const footerItems = secondaryItems.slice(0, -1);
  const lastFooterItem = secondaryItems.at(-1) ?? null;
  return (
    // Offsets track the top bar (h-16 plus its 1px border) through the spacing scale; the theme
    // overrides --spacing, so h-16 is not 4rem here.
    <aside
      style={{ width: sidebarNavigationWidth(collapsed) }}
      className="sticky top-[calc(--spacing(16)+1px)] z-20 flex h-[calc(100svh-(--spacing(16)+1px))] shrink-0 flex-col self-start border-r border-[color:var(--bo-border)] bg-[color:var(--bo-sidebar-bg)] transition-[width] duration-150 ease-out"
    >
      {/* A section's sub-items, such as Internals' tools in the footer, can outgrow a short
          window, so the whole column scrolls rather than clipping the footer. */}
      <nav aria-label={ariaLabel} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className={cn("flex flex-col gap-space-100 py-space-150", inset)}>
          {sections.map((section, index) => (
            // Sections are positional: the unlabelled ones have nothing else to tell them apart.
            // oxlint-disable-next-line no-array-index-key
            <div key={index} className="flex flex-col gap-space-100">
              {section.label === null ? null : collapsed ? (
                <hr className="mx-space-100 mt-space-100 border-[color:var(--bo-border)]" />
              ) : (
                <p className="mt-space-150 truncate px-space-100 text-xs font-semibold text-[var(--bo-muted-2)]">
                  {section.label}
                </p>
              )}
              {section.items.map((item) => (
                <SidebarNavigationItem
                  key={item.label}
                  item={item}
                  subItems={item.active ? currentSubItems : []}
                  collapsed={collapsed}
                />
              ))}
            </div>
          ))}
        </div>
        {/* Ruled off across the sidebar's width, so the footer reads as one row of its own. */}
        <div
          className={cn(
            "mt-auto flex flex-col gap-space-100 border-t border-[color:var(--bo-border)] py-space-100",
            inset,
          )}
        >
          {footerActions.map((action) => (
            <SidebarNavigationButton key={action.label} action={action} collapsed={collapsed} />
          ))}
          {footerItems.map((item) => (
            <SidebarNavigationItem
              key={item.label}
              item={item}
              subItems={item.active ? currentSubItems : []}
              collapsed={collapsed}
            />
          ))}
          <div
            className={cn(
              "flex gap-space-100",
              collapsed ? "flex-col gap-space-100" : "items-start",
            )}
          >
            {lastFooterItem ? (
              <div className={collapsed ? undefined : "min-w-0 flex-1"}>
                <SidebarNavigationItem
                  item={lastFooterItem}
                  subItems={lastFooterItem.active ? currentSubItems : []}
                  collapsed={collapsed}
                />
              </div>
            ) : null}
            {onCollapsedChange ? (
              <IconButton
                label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                title={`${collapsed ? "Expand" : "Collapse"} sidebar (⌘B)`}
                onClick={() => {
                  onCollapsedChange(!collapsed);
                }}
                // Expanded, the toggle centres on the item's own row, not on the sub-items the
                // item may open below it: the item's min height less the button's size-9, halved.
                className={
                  collapsed
                    ? "self-center"
                    : "mt-[calc((round(up,calc(var(--spacing)*11),1px)-var(--spacing)*9)/2)] ml-auto shrink-0"
                }
              >
                {collapsed ? (
                  <Icon name="chevrons-right" className="size-4" strokeWidth={1.75} />
                ) : (
                  <Icon name="chevrons-left" className="size-4" strokeWidth={1.75} />
                )}
              </IconButton>
            ) : null}
          </div>
        </div>
      </nav>
    </aside>
  );
}

// Below the sidebar breakpoint the same destinations become an evenly split tab bar.
export function MobileNavigation({
  items,
  ariaLabel,
}: {
  items: NavigationItem[];
  ariaLabel: string;
}) {
  return (
    <nav aria-label={ariaLabel} className="grid auto-cols-fr grid-flow-col">
      {items.map((item) => (
        <MobileNavigationItem key={item.label} item={item} />
      ))}
    </nav>
  );
}

/**
 * Phone navigation stuck to the bottom of the screen, within reach of a thumb: evenly split slots
 * of BottomNavigationItem and BottomNavigationButton. The consumer places it last in the column it
 * spans, which a panel beside the page leaves out, and hides it where it does not apply. It pads
 * itself above the home indicator and, on a phone on its side, clear of the notch. On wide screens,
 * such as an unfolded iPhone Duo, the slots stay together in the middle rather than spreading
 * across the bar. `end` holds a control apart from the slots, at the bar's right edge, such as the
 * toggle of a panel beside the page.
 */
export function BottomNavigation({
  ariaLabel,
  end,
  children,
}: {
  ariaLabel: string;
  end: ReactNode;
  children: ReactNode;
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className="sticky bottom-0 z-30 flex border-t border-[color:var(--bo-border)] bg-[color:var(--bo-top-bar-bg)] pr-[max(var(--spacing-space-050),env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] pl-[max(var(--spacing-space-050),env(safe-area-inset-left))]"
    >
      <div className="mx-auto grid max-w-[36rem] min-w-0 flex-1 auto-cols-fr grid-flow-col">
        {children}
      </div>
      {end}
    </nav>
  );
}
