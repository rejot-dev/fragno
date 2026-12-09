import { Menu } from "@base-ui/react/menu";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";

import { cn } from "../../cn";
import {
  SelectorMenu,
  SelectorMenuGroup,
  SelectorMenuOption,
  SelectorMenuPopup,
  type SelectorMenuTile,
} from "../controls/selector-menu";
import { Icon } from "../icon";
import { browserTabClassName } from "./browser-tabs";
import { backofficePageColumnClassName } from "./tab-header";

// The places above the page read as a path rather than as tabs: text links, without a tab's
// surface. Each keeps a tab's box, its padding, corners, and a border without colour, so the
// place the page opened from can turn from the selected tab it was into a link in place.
const TRAIL_LINK_CLASS_NAME =
  "inline-flex min-h-11 max-w-full items-center gap-space-100 rounded-t-[6px] border border-transparent px-space-150 text-sm font-semibold whitespace-nowrap text-[var(--bo-muted)] outline-none transition-[color] duration-150 ease-out hover:text-[var(--bo-fg)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30";

// Each place of the trail is followed by the space a tab row leaves between its tabs. While a
// subpage's crumb slides out from behind the trail, the trail covers it: each place, with its
// space, is laid over it on the bar's background. The cover stops a pixel short of the bottom, so
// the divider beneath stays drawn.
const TRAIL_ITEM_CLASS_NAME =
  "relative z-10 flex min-w-0 shrink pr-space-150 before:absolute before:inset-x-0 before:top-0 before:bottom-px before:-z-10 before:bg-[var(--bo-bg)]";

/** Marks a place as nested in the one before it, at the start of its label. */
function NestedMark() {
  return (
    <Icon
      name="arrow-right"
      className="size-3.5 shrink-0 text-[var(--bo-muted-2)]"
      strokeWidth={2.25}
    />
  );
}

/** A place above the current page, which its crumb links back to. */
export type BreadcrumbBarItem = { label: string; to: string };

/** A place beside the current page, which its crumb's menu switches to. */
export type BreadcrumbBarSibling = {
  id: string;
  label: string;
  to: string;
  /** Its tile, as the project selector's options show one; null for none. */
  tile: SelectorMenuTile | null;
  description: string | null;
  current: boolean;
};

/**
 * Where the page sits, in place of a tab row on pages that are a level below another, such as an
 * agent under Agents. It keeps the tab row's shape so pages open the same way: the places above
 * are links, and the current page is the selected tab, opening onto the page beneath. Where the
 * page has `siblings`, its crumb opens a menu that switches between them.
 */
export function BackofficeBreadcrumbBar({
  trail,
  current,
  trailing,
}: {
  /** The places above the page, outermost first. */
  trail: readonly BreadcrumbBarItem[];
  current: {
    label: string;
    siblings: readonly BreadcrumbBarSibling[] | null;
  };
  /** Ends the bar at its right edge, such as the page's own controls. */
  trailing: ReactNode | null;
}) {
  const shown: ShownCrumbs = {
    trail: trail.map((item) => item.label),
    current: current.label,
    menu: current.siblings !== null,
  };
  // The crumb of the subpage the reader came back from, which slides back behind this page's.
  const [leaving, setLeaving] = useState(() => leavingCrumb(lastShown, shown));
  useEffect(() => {
    lastShown = shown;
  });
  const activates = leaving !== null;

  return (
    <header className="flex-none border-b border-[color:var(--bo-border)] bg-[color:var(--bo-bg)]">
      {/* Spaced as the tab header, so the current crumb sits where a page's first tab would and
          drops over the divider onto the page. */}
      <div
        className={`${backofficePageColumnClassName} flex items-end gap-space-100 px-space-100 pt-space-150 sm:px-space-150`}
      >
        <nav aria-label="Breadcrumb" className="-mb-px min-w-0 flex-1 overflow-hidden">
          <ol className="flex min-w-0 items-end">
            {trail.map((item, index) => (
              <li key={item.to} className={TRAIL_ITEM_CLASS_NAME}>
                <Link
                  to={item.to}
                  className={cn(
                    TRAIL_LINK_CLASS_NAME,
                    // The page it opened from stays selected until the crumb is out.
                    index === trail.length - 1 && "bo-breadcrumb-parent",
                  )}
                >
                  {index === 0 ? null : <NestedMark />}
                  <span className="truncate">{item.label}</span>
                </Link>
              </li>
            ))}
            <li
              // A subpage's crumb comes out from behind its trail as the page opens, from the
              // first paint on, so it moves while the page's content still loads. Coming back, the
              // crumb covers the one leaving, as the trail does.
              className={cn(
                "flex min-w-0 shrink",
                trail.length > 0 && "bo-breadcrumb-enter",
                activates && TRAIL_ITEM_CLASS_NAME,
              )}
            >
              {current.siblings === null ? (
                <span
                  aria-current="page"
                  className={cn(
                    browserTabClassName("selected"),
                    "max-w-full",
                    activates && "bo-breadcrumb-activate",
                  )}
                >
                  {trail.length > 0 ? <NestedMark /> : null}
                  <span className="truncate">{current.label}</span>
                </span>
              ) : (
                <SiblingMenu
                  label={current.label}
                  nested={trail.length > 0}
                  activates={activates}
                  siblings={current.siblings}
                />
              )}
            </li>
            {leaving === null ? null : (
              <li
                aria-hidden="true"
                className="bo-breadcrumb-leave flex min-w-0 shrink"
                onAnimationEnd={() => {
                  setLeaving(null);
                }}
              >
                <span className={cn(browserTabClassName("selected"), "max-w-full")}>
                  <NestedMark />
                  <span className="truncate">{leaving.label}</span>
                  {leaving.menu ? <MenuChevron /> : null}
                </span>
              </li>
            )}
          </ol>
        </nav>
        {trailing === null ? null : (
          <div className="flex shrink-0 items-center gap-space-100 self-center">{trailing}</div>
        )}
      </div>
    </header>
  );
}

/** The current crumb as the trigger of a selector menu, like the top bar's project selector. */
function SiblingMenu({
  label,
  nested,
  activates,
  siblings,
}: {
  label: string;
  /** Whether the page is nested in a place of the trail, which its label then marks. */
  nested: boolean;
  /** Whether it turns from a link into the selected tab, as a subpage's crumb leaves. */
  activates: boolean;
  siblings: readonly BreadcrumbBarSibling[];
}) {
  return (
    <SelectorMenu onOpenChange={null}>
      <Menu.Trigger
        aria-current="page"
        aria-label={`${label}. Switch to another page beside it`}
        className={cn(
          browserTabClassName("selected"),
          "group max-w-full cursor-pointer",
          activates && "bo-breadcrumb-activate",
        )}
      >
        {nested ? <NestedMark /> : null}
        <span className="truncate">{label}</span>
        <MenuChevron />
      </Menu.Trigger>
      <SelectorMenuPopup align="start" height="capped" width="content">
        <SelectorMenuGroup label={null}>
          {siblings.map((sibling) => (
            <SelectorMenuOption
              key={sibling.id}
              to={sibling.to}
              tile={sibling.tile}
              label={sibling.label}
              description={sibling.description}
              badge={null}
              current={sibling.current}
            />
          ))}
        </SelectorMenuGroup>
      </SelectorMenuPopup>
    </SelectorMenu>
  );
}

function MenuChevron() {
  return (
    <Icon
      name="chevron-down"
      className="size-3.5 shrink-0 text-[var(--bo-muted)] transition-transform duration-150 ease-out group-data-[popup-open]:rotate-180"
    />
  );
}

/** What a bar showed, by label: enough to tell where the reader goes next. */
type ShownCrumbs = { trail: readonly string[]; current: string; menu: boolean };

/**
 * The crumbs the last bar showed. Only navigation within the app shows one bar after another; a
 * page load starts without any, so its bar shows no crumb leaving.
 */
let lastShown: ShownCrumbs | null = null;

/**
 * The crumb of the subpage the reader came back from, when the last bar showed a page directly
 * below this one: its trail was this bar's, followed by this page.
 */
function leavingCrumb(
  previous: ShownCrumbs | null,
  shown: ShownCrumbs,
): { label: string; menu: boolean } | null {
  if (previous === null || previous.trail.length !== shown.trail.length + 1) {
    return null;
  }
  const above = [...shown.trail, shown.current];
  return previous.trail.every((label, index) => label === above[index])
    ? { label: previous.current, menu: previous.menu }
    : null;
}
