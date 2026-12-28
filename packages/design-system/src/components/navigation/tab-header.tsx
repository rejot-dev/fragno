import { Menu } from "@base-ui/react/menu";
import { Tabs } from "@base-ui/react/tabs";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";

import { cn } from "../../cn";
import { prefersReducedMotion } from "../controls/appearance-preferences";
import {
  SelectorMenu,
  SelectorMenuChoice,
  SelectorMenuGroup,
  SelectorMenuOption,
  SelectorMenuPopup,
  type SelectorMenuLead,
} from "../controls/selector-menu";
import { Icon } from "../icon";
import {
  browserTabClassName,
  browserTabMenuClassName,
  browserTabOpenClassName,
} from "./browser-tabs";
import { NavigationGlyph, type NavigationIconName } from "./navigation-item";
import { visibleOverflowTabCount } from "./tab-header-layout";

/**
 * A place above the current page, which its crumb links back to. Its icon is the one its tab
 * shows, so the tab keeps its look as it moves off into the crumb.
 */
export type TabHeaderPlace = { label: string; to: string; icon: NavigationIconName | null };

/** A page beside the current one, which the current tab's menu switches to. */
export type TabHeaderSibling = {
  id: string;
  label: string;
  to: string;
  /** Its tile, as the project selector's options show one; null for none. */
  tile: SelectorMenuLead | null;
  description: string | null;
  current: boolean;
};

/**
 * A tab goes to a route, switches what a section shows in place, or is the current page itself:
 * selected, and with `siblings` a menu that switches to the pages beside it. A row of tabs that
 * switch in place is a tab list: wrap the header and the content in Base UI's `Tabs.Root`, set to
 * the selected tab's id, with a `Tabs.Panel` per tab, so the tabs move with the arrow keys and
 * name the panel each shows.
 */
export type TabHeaderItem = {
  id: string;
  label: string;
  /**
   * Shown before the label: an icon, such as the sidebar shows for the tab's section, or a face
   * (AgentFace at its option size); null for none.
   */
  icon: NavigationIconName | { face: ReactNode } | null;
  groupId?: string;
  disabled?: boolean;
  active?: boolean;
} & ({ to: string } | { onSelect: () => void } | { siblings: readonly TabHeaderSibling[] | null });

/**
 * The capped, centered column that a page's tabs and content share, so wide screens keep tables
 * and panels readable and the first tab sits right above the content.
 */
export const backofficePageColumnClassName = "mx-auto w-full max-w-[96rem]";

// The places above the page read as a path rather than as tabs: text links, without a tab's
// surface. Each keeps a tab's box, its padding, corners, and a border without colour, so the
// selected tab's surface can move off the place the page opened from and leave a link in place.
const TRAIL_LINK_CLASS_NAME =
  "inline-flex min-h-[round(up,calc(var(--spacing)*11),1px)] max-w-full items-center gap-space-100 rounded-t-[6px] border border-transparent px-space-150 text-sm font-semibold whitespace-nowrap text-[var(--bo-chrome-muted)] outline-none transition-[color] duration-150 ease-out hover:text-[var(--bo-fg)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30";

function isActive(tab: TabHeaderItem) {
  return "siblings" in tab || Boolean(tab.active);
}

/**
 * The header every page opens with: the places above the page, if it sits below another, then the
 * tabs of its own level. A page without siblings still shows its one tab, so moving between pages
 * never shifts where the content starts, and the selected tab opens onto the page beneath.
 */
export function BackofficeTabHeader({
  trail,
  items,
  ariaLabel,
  trailing,
  options,
}: {
  /** The places above the page, outermost first; empty on a top-level page. */
  trail: readonly TabHeaderPlace[];
  items: readonly TabHeaderItem[];
  ariaLabel: string;
  /** Ends the tab row at its right edge, such as a `TabPinMenu`. */
  trailing: ReactNode | null;
  options: ReactNode | null;
}) {
  // Only a header whose current tab is the page itself is a page's place in the app; tab rows
  // within a page, which switch views or filters, take no part in moving between places.
  const place = items.find((item) => "siblings" in item);
  const shown: ShownCrumbs | null =
    place && "siblings" in place
      ? {
          trail: trail.map((crumb) => crumb.label),
          current: place.label,
          menu: place.siblings !== null,
        }
      : null;
  // Moving between places keeps one selected tab: its surface moves from where the last page's
  // was to this page's, so the reader sees the tab travel rather than one tab swapped for another.
  const [move] = useState(() => (shown === null ? null : placeMove(lastPlace, shown)));
  const [moving, setMoving] = useState(move !== null);
  // The crumb of the subpage the reader came back from, which fades as the tab leaves it.
  const [leaving, setLeaving] = useState(() => (move?.kind === "return" ? move.leaving : null));
  const navRef = useRef<HTMLElement>(null);
  const surfaceRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const surface = surfaceRef.current;
    const target = nav ? currentSurface(nav) : null;
    // Test DOMs without the Web Animations API show the tab in place.
    if (move === null || !nav || !surface || !target || typeof surface.animate !== "function") {
      setMoving(false);
      return undefined;
    }
    // Going back up, the subpage's label fades out first (.bo-breadcrumb-leave, 120ms), and only
    // then does the tab move; labels the tab moves to fade in once it is there.
    const animation = surface.animate([rectKeyframe(move.from), rectKeyframe(target)], {
      duration: 420,
      delay: move.kind === "return" ? 120 : 0,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      fill: "both",
    });
    animation.onfinish = () => {
      setMoving(false);
    };
    return () => {
      animation.cancel();
    };
    // The move plays once, as the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const nav = navRef.current;
    const surface = nav ? currentSurface(nav) : null;
    if (shown !== null && surface !== null) {
      lastPlace = { shown, surface };
    }
  });
  // Only the page right after this one moves from it: a page between, such as one without a place
  // of its own, leaves the next to open without a move. React unmounts this header after the next
  // page's has read the last place, and before that header records its own.
  useEffect(
    () => () => {
      lastPlace = null;
    },
    [],
  );
  const nested = trail.length > 0;

  return (
    <header className="flex-none border-b border-[color:var(--bo-border)] bg-[color:var(--bo-bg)]">
      {/* pt-space-150 and the tabs' height match the sidebar's py-space-150 and its items' height, so tabs line
          up with the navigation; px-pane is the page body's padding, so the first and last tabs
          line up with the content's edges; -mb-px drops them over the divider so the selected tab opens onto
          the page beneath. The row clips there, so no selected tab's shadow shows under the
          divider, including the one the trail's last place fades out of as a subpage opens. */}
      <div
        className={`${backofficePageColumnClassName} flex items-end gap-space-100 px-pane pt-space-150`}
      >
        <nav
          ref={navRef}
          aria-label={ariaLabel}
          className="relative -mb-px flex min-w-0 flex-1 items-end [clip-path:inset(-100%_-100%_0_-100%)]"
        >
          {moving ? (
            // The selected tab's surface on its way, under the labels, which lie above it.
            <span
              ref={surfaceRef}
              aria-hidden="true"
              // Held to the row's bottom, where the tab meets the divider, so the surface covers the
              // divider exactly however the row's top falls on the pixel grid.
              className={cn(
                browserTabClassName("selected"),
                "pointer-events-none absolute bottom-0",
              )}
            />
          ) : null}
          {nested ? (
            <ol className="relative flex min-w-0 shrink items-end">
              {trail.map((place, index) => (
                <li key={place.to} className="flex min-w-0 shrink pr-space-150">
                  <Link
                    to={place.to}
                    className={cn(
                      TRAIL_LINK_CLASS_NAME,
                      // The page it opened from dims to a link as the tab moves off it.
                      move?.kind === "enter" &&
                        index === trail.length - 1 &&
                        "bo-breadcrumb-parent",
                    )}
                  >
                    {index === 0 ? null : <NestedMark />}
                    {place.icon === null ? null : <TabGlyph icon={place.icon} />}
                    <span className="truncate">{place.label}</span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : null}
          <div className="min-w-0 flex-1">
            <TabRow
              items={items}
              nested={nested}
              move={move}
              moving={moving}
              leaving={leaving}
              onLeft={() => {
                setLeaving(null);
              }}
              trailing={trailing}
            />
          </div>
        </nav>
        {options ? (
          <div className="flex shrink-0 items-center gap-space-100 self-center sm:gap-space-100">
            {options}
          </div>
        ) : null}
      </div>
    </header>
  );
}

/**
 * Marks a place as nested in the one before it, at the start of its label. It sits in a slot as
 * wide as the tiles of the current tab's menu, so tiles centre under it and labels line up.
 */
function NestedMark() {
  return (
    <span className="flex size-5 shrink-0 items-center justify-center">
      <Icon
        name="arrow-right"
        className="size-3.5 text-[var(--bo-chrome-muted-2)]"
        strokeWidth={2.25}
      />
    </span>
  );
}

// In a slot as wide as the check that marks the current option in its menu, so the menu ends
// where the tab does.
function MenuChevron() {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      <Icon
        name="chevron-down"
        className="size-3.5 text-[var(--bo-muted)] transition-transform duration-150 ease-out group-data-[popup-open]:rotate-180"
      />
    </span>
  );
}

// Softer than the label beside it, so the name stays what reads first.
function TabGlyph({ icon }: { icon: NavigationIconName }) {
  return (
    <NavigationGlyph
      icon={icon}
      className="size-4 shrink-0 text-[var(--bo-chrome-muted-2)]"
      strokeWidth={2}
    />
  );
}

function TabLabel({ tab, nested }: { tab: TabHeaderItem; nested: boolean }) {
  return (
    <>
      {nested ? <NestedMark /> : null}
      {tab.icon === null ? null : typeof tab.icon === "string" ? (
        <TabGlyph icon={tab.icon} />
      ) : (
        tab.icon.face
      )}
      <span className="truncate">{tab.label}</span>
      {"siblings" in tab && tab.siblings !== null ? <MenuChevron /> : null}
    </>
  );
}

function Tab({
  tab,
  nested,
  move,
  moving,
}: {
  tab: TabHeaderItem;
  /** Whether the row sits below a trail, which each tab's label then marks. */
  nested: boolean;
  /** How the selected tab moved as this page opened, if it did. */
  move: PlaceMove | null;
  /** Whether that move is under way, while the header draws the selected surface itself. */
  moving: boolean;
}) {
  const active = isActive(tab);
  const className = cn(
    browserTabClassName(tab.disabled ? "disabled" : active ? "selected" : "idle"),
    "max-w-full",
    // The current page's tab stays in the row whatever its width, so it may shrink and truncate.
    "siblings" in tab && "min-w-0 shrink",
    // The moving surface stands in for the tab's own until it arrives.
    active &&
      moving &&
      "border-transparent bg-transparent [filter:none] before:hidden after:hidden",
    // As the moving surface arrives it hands over to the tab's own in the same frame: a fade would
    // show the divider through the tab, or stack two shadows, for its length.
    active && move !== null && "transition-none",
    // Coming back, the page's label brightens once the tab is back; otherwise the new label fades
    // in once the tab is there. Kept for the header's life, past the move, so the delayed
    // animation plays out.
    active &&
      move !== null &&
      (move.kind === "return" ? "bo-breadcrumb-activate" : "bo-breadcrumb-enter"),
  );
  const surface = active ? "" : undefined;
  const label = <TabLabel tab={tab} nested={nested} />;

  if (tab.disabled) {
    return (
      <span aria-disabled="true" className={className}>
        {label}
      </span>
    );
  }
  if ("to" in tab) {
    return (
      <Link
        to={tab.to}
        prefetch="intent"
        // Switching tabs keeps the reader where they are, as choosing one from the More menu does.
        preventScrollReset
        aria-current={active ? "page" : undefined}
        data-tab-surface={surface}
        className={className}
      >
        {label}
      </Link>
    );
  }
  if ("siblings" in tab) {
    return tab.siblings === null ? (
      <span aria-current="page" data-tab-surface={surface} className={className}>
        {label}
      </span>
    ) : (
      <SiblingMenu label={tab.label} className={className} siblings={tab.siblings}>
        {label}
      </SiblingMenu>
    );
  }
  return (
    <Tabs.Tab
      value={tab.id}
      onClick={tab.onSelect}
      data-tab-surface={surface}
      className={className}
    >
      {label}
    </Tabs.Tab>
  );
}

/** The current tab as the trigger of a selector menu, like the top bar's project selector. */
function SiblingMenu({
  label,
  className,
  siblings,
  children,
}: {
  label: string;
  className: string;
  siblings: readonly TabHeaderSibling[];
  children: ReactNode;
}) {
  return (
    <SelectorMenu onOpenChange={null}>
      <Menu.Trigger
        aria-current="page"
        aria-label={`${label}. Switch to another page beside it`}
        data-tab-surface=""
        // Open, the tab joins its menu, so the corners that flare into the divider square off.
        className={cn(
          className,
          "group cursor-pointer data-[popup-open]:before:size-0 data-[popup-open]:after:size-0",
        )}
      >
        {children}
      </Menu.Trigger>
      <SelectorMenuPopup
        anchor="scrolls"
        side="bottom"
        align="start"
        height="capped"
        width="content"
        // The menu starts as far in as the tab's label (browserTabMenuClassName); with the tile
        // as wide as the nested mark's slot and set off by the row's gap alone, tiles centre under
        // the mark and labels start where the tab's does.
        className={cn(browserTabMenuClassName, "[--selector-menu-tile-gap:0px]")}
      >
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

const moreTriggerClassName = (active: boolean) =>
  cn(browserTabClassName(active ? "selected" : "idle"), "group", browserTabOpenClassName);

// Hidden tabs keep their groups in the menu, each group set off from the one before it. A disabled
// tab has nothing to open, so the menu leaves it out.
function overflowGroups(tabs: readonly TabHeaderItem[]): TabHeaderItem[][] {
  const groups: TabHeaderItem[][] = [];
  for (const tab of tabs.filter((candidate) => !candidate.disabled)) {
    const group = groups.at(-1);
    if (group !== undefined && group[0].groupId === tab.groupId) {
      group.push(tab);
    } else {
      groups.push([tab]);
    }
  }
  return groups;
}

function OverflowOption({ tab }: { tab: TabHeaderItem }) {
  if ("to" in tab) {
    return (
      <SelectorMenuOption
        to={tab.to}
        tile={null}
        label={tab.label}
        description={null}
        badge={null}
        current={Boolean(tab.active)}
      />
    );
  }
  if ("siblings" in tab) {
    // The current page stays in the row (see TabRow), so the menu never lists it.
    return null;
  }
  return (
    <SelectorMenuChoice
      tile={null}
      label={tab.label}
      description={null}
      badge={null}
      current={Boolean(tab.active)}
      disabled={false}
      onSelect={tab.onSelect}
    />
  );
}

// The tabs that fit, then a "More" menu with the rest. Which fit is measured from an invisible copy
// of the row, so the count follows the labels and the available width.
function TabRow({
  items,
  nested,
  move,
  moving,
  leaving,
  onLeft,
  trailing,
}: {
  items: readonly TabHeaderItem[];
  nested: boolean;
  move: PlaceMove | null;
  moving: boolean;
  /** The crumb of the subpage the reader came back from, fading as the tab leaves it. */
  leaving: LeavingCrumb | null;
  onLeft: () => void;
  /**
   * Ends the row at its right edge, such as a menu that opens more tabs, so it stays put as tabs
   * come and go; it never overflows.
   */
  trailing: ReactNode | null;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const measurementRef = useRef<HTMLDivElement>(null);
  const trailingRef = useRef<HTMLDivElement>(null);
  const hasTrailing = trailing !== null;
  const [visibleTabCount, setVisibleTabCount] = useState(items.length);
  const measurementKey = items
    .map((item) => `${item.id}:${item.label}:${item.groupId ?? ""}`)
    .join("|");

  useLayoutEffect(() => {
    const rail = railRef.current;
    const measurement = measurementRef.current;
    if (!rail || !measurement) {
      return undefined;
    }

    const measureVisibleTabs = () => {
      // A row that isn't laid out, such as one in a hidden panel, has no width to fit tabs into;
      // measuring it would move every tab into the menu.
      if (rail.clientWidth === 0) {
        return;
      }
      const measuredElements = Array.from(
        measurement.querySelectorAll<HTMLElement>("[data-overflow-tab-measure]"),
      );
      const moreTrigger = measurement.querySelector<HTMLElement>("[data-more-trigger]");
      const separator = measurement.querySelector<HTMLElement>("[data-group-separator]");
      if (measuredElements.length !== items.length || !moreTrigger || !separator) {
        return;
      }

      const measuredTabs = measuredElements.map((element, index) => ({
        width: element.offsetWidth,
        startsGroup: index > 0 && items[index - 1].groupId !== items[index].groupId,
      }));
      const computedStyle = getComputedStyle(measurement);
      const gapWidth = Number.parseFloat(computedStyle.columnGap) || 8;
      const trailingWidth = trailingRef.current ? trailingRef.current.offsetWidth + gapWidth : 0;
      const nextVisibleTabCount = visibleOverflowTabCount({
        // The rail's padding holds the corners, not tabs.
        availableWidth:
          rail.clientWidth -
          trailingWidth -
          (Number.parseFloat(getComputedStyle(rail).paddingLeft) || 0) -
          (Number.parseFloat(getComputedStyle(rail).paddingRight) || 0),
        tabs: measuredTabs,
        moreTriggerWidth: moreTrigger.offsetWidth,
        separatorWidth: separator.offsetWidth,
        gapWidth,
      });
      setVisibleTabCount((current) =>
        current === nextVisibleTabCount ? current : nextVisibleTabCount,
      );
    };

    measureVisibleTabs();
    if (typeof ResizeObserver === "undefined") {
      return undefined;
    }

    const observer = new ResizeObserver(measureVisibleTabs);
    observer.observe(rail);
    return () => {
      observer.disconnect();
    };
  }, [items, measurementKey, hasTrailing, nested]);

  // The current page's own tab never moves into the menu, where its switcher could not open: it
  // stays at the row's end and its label truncates instead.
  const place = items.find((item) => "siblings" in item);
  const fitting = items.slice(0, visibleTabCount);
  const visibleTabs = place && !fitting.includes(place) ? [...fitting, place] : fitting;
  const overflowTabs = items.slice(visibleTabCount).filter((item) => item !== place);
  const inPlace = items.some((item) => !("to" in item) && !("siblings" in item));
  const activeTabIsOverflowing = overflowTabs.some(isActive);

  // The invisible measurement row must not widen the document on narrow screens.
  return (
    // The row reaches past its column by the selected tab's flared corners, padded back in, so the
    // clip of tabs that don't fit leaves a first or last tab's corners whole. Below a trail that
    // reach lies over the trail's last place, so only the tabs themselves take the pointer.
    <div
      ref={railRef}
      className="pointer-events-none relative -mx-space-100 overflow-hidden px-space-100"
    >
      <div
        ref={measurementRef}
        aria-hidden="true"
        className="invisible absolute flex min-w-max items-center gap-space-150 whitespace-nowrap"
      >
        {items.map((tab) => (
          <span key={tab.id} data-overflow-tab-measure className={browserTabClassName("idle")}>
            <TabLabel tab={tab} nested={nested} />
          </span>
        ))}
        <span data-group-separator className="h-6 w-px shrink-0" />
        <span data-more-trigger className={`${browserTabClassName("idle")} gap-space-100`}>
          More
          <span className="text-xs tabular-nums">99</span>
          <span className="size-3.5 shrink-0" />
        </span>
      </div>

      <TabRowList inPlace={inPlace}>
        {visibleTabs.map((tab, index) => {
          const startsGroup = index > 0 && visibleTabs[index - 1].groupId !== tab.groupId;
          return (
            <Fragment key={tab.id}>
              {startsGroup ? (
                <span
                  className="h-6 w-px shrink-0 self-center bg-[var(--bo-border)]"
                  aria-hidden="true"
                />
              ) : null}
              <Tab tab={tab} nested={nested} move={move} moving={moving} />
            </Fragment>
          );
        })}

        {leaving === null ? null : (
          <span
            aria-hidden="true"
            className={cn(TRAIL_LINK_CLASS_NAME, "bo-breadcrumb-leave shrink text-[var(--bo-fg)]")}
            onAnimationEnd={onLeft}
          >
            <NestedMark />
            <span className="truncate">{leaving.label}</span>
            {leaving.menu ? <MenuChevron /> : null}
          </span>
        )}

        {overflowTabs.length > 0 ? (
          <SelectorMenu onOpenChange={null}>
            <Menu.Trigger
              type="button"
              aria-label={`More sections. ${overflowTabs.length} hidden.`}
              className={moreTriggerClassName(activeTabIsOverflowing)}
            >
              More
              <span className="text-xs text-[var(--bo-chrome-muted-2)] tabular-nums">
                {overflowTabs.length}
              </span>
              <Icon
                name="chevron-down"
                className="size-3.5 shrink-0 text-[var(--bo-chrome-muted-2)] transition-transform duration-150 ease-out group-data-[popup-open]:rotate-180"
              />
            </Menu.Trigger>
            <SelectorMenuPopup
              anchor="scrolls"
              side="bottom"
              align="end"
              height="capped"
              width="content"
              className={browserTabMenuClassName}
            >
              {overflowGroups(overflowTabs).map((group) => (
                <SelectorMenuGroup key={group[0].id} label={null}>
                  {group.map((tab) => (
                    <OverflowOption key={tab.id} tab={tab} />
                  ))}
                </SelectorMenuGroup>
              ))}
            </SelectorMenuPopup>
          </SelectorMenu>
        ) : null}

        {hasTrailing ? (
          <div ref={trailingRef} className="ml-auto flex shrink-0 items-center self-center">
            {trailing}
          </div>
        ) : null}
      </TabRowList>
    </div>
  );
}

// Tabs that switch in place are Base UI's tab list, which takes the arrow keys and links each tab
// to its panel; route tabs are links in the navigation.
function TabRowList({ inPlace, children }: { inPlace: boolean; children: ReactNode }) {
  const className = "pointer-events-auto flex min-w-0 items-end gap-space-150";
  return inPlace ? (
    <Tabs.List className={className}>{children}</Tabs.List>
  ) : (
    <div className={className}>{children}</div>
  );
}

/** What a header showed, by label: enough to tell where the reader goes next. */
type ShownCrumbs = { trail: readonly string[]; current: string; menu: boolean };

type LeavingCrumb = { label: string; menu: boolean };

/** Where the selected tab's surface lies, relative to the tab row's start. */
type SurfaceRect = { left: number; width: number; height: number };

/**
 * How the selected tab moves as this page opens from the last: into a subpage, back up from one,
 * or across to a page beside it under the same place. Pages elsewhere in the app, such as another
 * section, which has no place above it, open without a move.
 */
type PlaceMove =
  | { kind: "enter"; from: SurfaceRect }
  | { kind: "return"; from: SurfaceRect; leaving: LeavingCrumb }
  | { kind: "sibling"; from: SurfaceRect };

/**
 * The place the last header showed and where its selected tab lay. Only navigation within the app
 * shows one header after another; a page load starts without any, so its tab does not move.
 */
let lastPlace: { shown: ShownCrumbs; surface: SurfaceRect } | null = null;

function placeMove(
  previous: { shown: ShownCrumbs; surface: SurfaceRect } | null,
  shown: ShownCrumbs,
): PlaceMove | null {
  if (previous === null || prefersReducedMotion()) {
    return null;
  }
  const from = previous.surface;
  const last = previous.shown;
  if (sameLabels(shown.trail, [...last.trail, last.current])) {
    return { kind: "enter", from };
  }
  if (sameLabels(last.trail, [...shown.trail, shown.current])) {
    return { kind: "return", from, leaving: { label: last.current, menu: last.menu } };
  }
  if (
    shown.trail.length > 0 &&
    sameLabels(shown.trail, last.trail) &&
    shown.current !== last.current
  ) {
    return { kind: "sibling", from };
  }
  return null;
}

function sameLabels(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((label, index) => label === b[index]);
}

function currentSurface(nav: HTMLElement): SurfaceRect | null {
  const tab = nav.querySelector<HTMLElement>("[data-tab-surface]");
  if (tab === null) {
    return null;
  }
  const navBox = nav.getBoundingClientRect();
  const box = tab.getBoundingClientRect();
  // Whole pixels, so the surface's bottom edge never lands between two and lets the divider show.
  return {
    left: Math.round(box.left - navBox.left),
    width: Math.round(box.width),
    height: Math.round(box.height),
  };
}

function rectKeyframe(rect: SurfaceRect): Keyframe {
  return { left: `${rect.left}px`, width: `${rect.width}px`, height: `${rect.height}px` };
}
