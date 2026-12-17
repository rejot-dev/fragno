import { Link } from "react-router";

import { cn } from "../../cn";
import { Icon, type IconName } from "../icon";

// Resolved by the consumer: which destinations exist, where they point, and which one is current
// are routing concerns, so navigation items only render them.
export type NavigationItem = {
  label: string;
  to: string;
  icon: IconName;
  active: boolean;
};

/** A place within the current section, such as one of the tabs its pages open with. */
export type NavigationSubItem = { id: string; label: string; to: string; active: boolean };

/** Something the sidebar opens rather than a place it goes to, such as a dialog to send feedback. */
export type NavigationAction = {
  label: string;
  icon: IconName;
  onClick: () => void;
};

function sidebarNavigationItemClassName(active: boolean, collapsed: boolean) {
  return cn(
    "flex min-h-[round(up,calc(var(--spacing)*11),1px)] items-center rounded-[4px] border text-sm font-semibold text-[var(--bo-fg)] transition-[background-color,border-color,box-shadow,color] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none",
    // With the nav's px-space-150 and this 1px border, pl puts the icon slot at the selector's
    // pl-space-200, so icons center under the workspace tile and labels line up with the
    // selector's label.
    collapsed
      ? "justify-center px-0"
      : "pr-space-100 pl-[calc(var(--spacing-space-200)-var(--spacing-space-150)-1px)]",
    active
      ? "border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] shadow-[var(--bo-selected-shadow)]"
      : "border-transparent hover:bg-[var(--bo-panel-2)]",
  );
}

function SidebarNavigationItemContent({
  label,
  icon,
  collapsed,
}: {
  label: string;
  icon: IconName;
  collapsed: boolean;
}) {
  return (
    <>
      {/* Matches the selector's workspace tile so icons and labels share its columns. */}
      <span className="flex size-8 shrink-0 items-center justify-center">
        <Icon name={icon} className="size-4 text-[var(--bo-muted)]" strokeWidth={1.75} />
      </span>
      {collapsed ? null : (
        // The margins and the 1px line sum to the selector's mr-space-050 + gap-space-100 after its
        // tile, so labels stay aligned, and centre the line between the glyph and the label: the
        // size-4 glyph leaves 2 spacing units of slot padding on its right, which the left margin
        // makes up for.
        <span
          aria-hidden="true"
          className="mr-[calc((var(--spacing-space-050)+var(--spacing-space-100)-1px+var(--spacing)*2)/2)] ml-[calc((var(--spacing-space-050)+var(--spacing-space-100)-1px-var(--spacing)*2)/2)] h-6 w-px shrink-0 bg-[var(--bo-border)]"
        />
      )}
      {/* The brand font's ascent is far taller than its caps, so an untrimmed line box centres the
          glyphs below the icon; trimming to cap height and baseline centres the letters themselves. */}
      <span className={collapsed ? "sr-only" : "[text-box:trim-both_cap_alphabetic]"}>{label}</span>
    </>
  );
}

// Collapsed, the label stays in the accessible name and moves to the tooltip, and the sub-items,
// which have no icons to stand for them, give way to the page's own tabs.
export function SidebarNavigationItem({
  item,
  subItems,
  collapsed,
}: {
  item: NavigationItem;
  /** Shown under the item, for the current section; empty for none. */
  subItems: readonly NavigationSubItem[];
  collapsed: boolean;
}) {
  const link = (
    <Link
      to={item.to}
      // A click otherwise discovers the route's chunks one import level at a time.
      prefetch="intent"
      aria-current={item.active ? "page" : undefined}
      title={collapsed ? item.label : undefined}
      className={sidebarNavigationItemClassName(item.active, collapsed)}
    >
      <SidebarNavigationItemContent label={item.label} icon={item.icon} collapsed={collapsed} />
    </Link>
  );
  if (collapsed || subItems.length === 0) {
    return link;
  }
  return (
    <div className="flex flex-col">
      {link}
      {/* Opening a section unfolds its places: the grid row grows from nothing to the list's
          height as the list appears, which a plain height cannot animate to. */}
      <div className="grid grid-rows-[1fr] opacity-100 transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none starting:grid-rows-[0fr] starting:opacity-0">
        <div className="min-h-0 overflow-hidden">
          <ul aria-label={item.label} className={SUB_ITEM_LIST_CLASS_NAME}>
            {subItems.map((subItem) => (
              <li key={subItem.id}>
                <Link
                  to={subItem.to}
                  prefetch="intent"
                  aria-current={subItem.active ? "page" : undefined}
                  className={cn(
                    SUB_ITEM_CLASS_NAME,
                    subItem.active
                      ? "font-semibold text-[var(--bo-fg)] before:bg-[var(--bo-fg)]"
                      : "text-[var(--bo-muted)] hover:text-[var(--bo-fg)]",
                  )}
                >
                  <span className="truncate">{subItem.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

// The guide runs down from the line between the item's icon and its label: past the item's border
// and padding (space-200 - space-150), its size-8 icon slot, and the line's left margin. Each
// sub-item's padding is the line's right margin, so its label starts where the item's does.
const SUB_ITEM_LIST_CLASS_NAME =
  "mt-space-050 ml-[calc(var(--spacing-space-200)-var(--spacing-space-150)+var(--spacing)*8+(var(--spacing-space-050)+var(--spacing-space-100)-1px-var(--spacing)*2)/2)] flex flex-col border-l border-[color:var(--bo-border)]";
// The current sub-item darkens its stretch of the guide.
const SUB_ITEM_CLASS_NAME =
  "relative -ml-px flex min-h-8 items-center border-l border-transparent pr-space-100 pl-[calc((var(--spacing-space-050)+var(--spacing-space-100)-1px+var(--spacing)*2)/2)] text-sm transition-[color] duration-150 ease-out outline-none before:absolute before:inset-y-space-050 before:-left-px before:w-px focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30";

/** A sidebar entry that opens a dialog, looking like the places beside it. */
export function SidebarNavigationButton({
  action,
  collapsed,
}: {
  action: NavigationAction;
  collapsed: boolean;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={action.onClick}
      title={collapsed ? action.label : undefined}
      className={cn("w-full cursor-pointer", sidebarNavigationItemClassName(false, collapsed))}
    >
      <SidebarNavigationItemContent label={action.label} icon={action.icon} collapsed={collapsed} />
    </button>
  );
}

export function MobileNavigationItem({ item }: { item: NavigationItem }) {
  return (
    <Link
      to={item.to}
      prefetch="intent"
      aria-current={item.active ? "page" : undefined}
      className={cn(
        "relative flex min-h-11 min-w-0 items-center justify-center border-b-2 px-space-050 text-[9px] font-semibold tracking-[0.1em] uppercase transition-[scale,background-color,border-color,color] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none focus-visible:ring-inset active:scale-[0.96]",
        item.active
          ? "border-[color:var(--bo-accent)] bg-[var(--bo-selected-bg)] text-[var(--bo-fg)]"
          : "border-transparent text-[var(--bo-muted)] hover:bg-[var(--bo-panel-2)] hover:text-[var(--bo-fg)]",
      )}
    >
      {item.label}
    </Link>
  );
}

// Icon over label, sized for a thumb; the current destination takes the foreground colour.
function bottomNavigationClassName(active: boolean) {
  return cn(
    "flex min-h-14 min-w-0 cursor-pointer flex-col items-center justify-center gap-space-050 text-[10px] font-semibold transition-[scale,color] duration-150 ease-out outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:ring-inset active:scale-[0.96]",
    active ? "text-[var(--bo-fg)]" : "text-[var(--bo-muted-2)] hover:text-[var(--bo-fg)]",
  );
}

function BottomNavigationGlyph({ icon, active }: { icon: IconName; active: boolean }) {
  return (
    <span
      className={cn(
        "flex h-7 w-12 items-center justify-center rounded-full transition-[background-color] duration-150 ease-out",
        active && "bg-[var(--bo-selected-bg)] shadow-[var(--bo-selected-shadow)]",
      )}
    >
      <Icon name={icon} className="size-5" strokeWidth={active ? 2 : 1.75} />
    </span>
  );
}

export function BottomNavigationItem({ item }: { item: NavigationItem }) {
  return (
    <Link
      to={item.to}
      prefetch="intent"
      aria-current={item.active ? "page" : undefined}
      className={bottomNavigationClassName(item.active)}
    >
      <BottomNavigationGlyph icon={item.icon} active={item.active} />
      <span className="max-w-full truncate px-space-050">{item.label}</span>
    </Link>
  );
}

/**
 * A bottom navigation slot that opens something rather than going somewhere, such as a sheet of
 * the destinations that do not fit. `active` marks it while the current page is one of them.
 */
export function BottomNavigationButton({
  label,
  icon,
  active,
  expanded,
  onClick,
}: {
  label: string;
  icon: IconName;
  active: boolean;
  expanded: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={expanded}
      onClick={onClick}
      className={bottomNavigationClassName(active)}
    >
      <BottomNavigationGlyph icon={icon} active={active} />
      <span className="max-w-full truncate px-space-050">{label}</span>
    </button>
  );
}
