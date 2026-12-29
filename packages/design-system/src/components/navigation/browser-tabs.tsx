import { cn } from "../../cn";

// The style of browser tabs, the top-level sections of a workspace, shared by the breadcrumb bar
// and the tab rows. The selected tab takes the page background with its bottom border cleared, so
// it reads as the page opening beneath it.
type BrowserTabState = "selected" | "idle" | "disabled";

// A tab's bottom row lies on the header's divider. Its height is rounded up to a whole pixel: at
// 11 spacing units, 35.2px, the divider falls between pixels, and WebKit, which does not snap the
// clip and shadow filter to pixels, lets a faint line of the divider show under the selected tab.
// The clip keeps everything a tab draws above
// that row's bottom edge, so nothing of it shows under the divider, and leaves room at the sides
// for the selected tab's flared corners and the shadow beside the right one.
const BASE =
  "relative inline-flex min-h-[round(up,calc(var(--spacing)*11),1px)] shrink-0 items-center gap-space-100 rounded-t-[6px] border px-space-150 text-sm font-semibold whitespace-nowrap outline-none transition-[background-color,border-color,filter,color] duration-150 ease-out [clip-path:inset(-8px_-8px_0_-8px)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30";

// The selected tab's surface: the page's background, bordered but for the bottom, where it opens
// onto the page. Its bottom corners flare out into the divider with the radius of its top corners,
// the curve drawn by a ring in each corner's gradient. Each corner is pinned to the tab's and its
// curve scales with its size, so shrinking it turns the flare into a square corner. Its shadow is a filter rather than a box
// shadow, so it follows the tab's outline round the right corner's curve into the divider.
const SELECTED_SURFACE =
  "border-[color:var(--bo-border)] border-b-transparent bg-[var(--bo-bg)] text-[var(--bo-fg)] [filter:var(--bo-selected-shadow-filter)] before:pointer-events-none before:absolute before:right-full before:-bottom-px before:size-[6px] before:bg-[radial-gradient(circle_farthest-side_at_0_0,transparent_calc(100%_-_1.4px),var(--bo-border)_calc(100%_-_1px),var(--bo-border)_calc(100%_-_0.4px),var(--bo-bg)_100%)] before:transition-[width,height] before:duration-150 before:ease-out before:content-[''] after:pointer-events-none after:absolute after:-bottom-px after:left-full after:size-[6px] after:bg-[radial-gradient(circle_farthest-side_at_100%_0,transparent_calc(100%_-_1.4px),var(--bo-border)_calc(100%_-_1px),var(--bo-border)_calc(100%_-_0.4px),var(--bo-bg)_100%)] after:transition-[width,height] after:duration-150 after:ease-out after:content-['']";

const STATES: Record<BrowserTabState, string> = {
  selected: SELECTED_SURFACE,
  // Hovering an inactive tab only lights its text; a surface is what the selected tab alone has.
  idle: "cursor-pointer border-transparent text-[var(--bo-chrome-muted)] hover:text-[var(--bo-fg)]",
  disabled: "cursor-not-allowed border-transparent text-[var(--bo-muted-2)] opacity-50",
};

export function browserTabClassName(state: BrowserTabState) {
  return cn(BASE, STATES[state]);
}

/**
 * For a tab that opens a menu, such as "More": while the menu is open, it takes the selected
 * tab's surface, but square at the bottom, without the flared corners, so the menu below
 * continues it as one shape. Its background comes at once rather than fading, so the divider
 * never shows through it where the menu joins.
 */
export const browserTabOpenClassName =
  "data-[popup-open]:transition-[border-color,filter,color] data-[popup-open]:border-[color:var(--bo-border)] data-[popup-open]:border-b-transparent data-[popup-open]:bg-[var(--bo-bg)] data-[popup-open]:text-[var(--bo-fg)] data-[popup-open]:[filter:var(--bo-selected-shadow-filter)] data-[popup-open]:before:hidden data-[popup-open]:after:hidden";

// For a selector menu that opens from a browser tab: its rows are as tall as the tabs, and it
// hangs from the header's divider without a top border of its own. Under the tab, which covers
// the divider, tab and menu join as one shape; past the tab, the divider is the menu's top edge.
//
// Its rows start as far in as a tab's label, and their labels are set as the tab's are, so text in
// the menu lines up with the tab above and a menu of the tab's own names is as wide as the tab.
//
// It casts the open tab's offset shadow, so tab and menu read as one raised shape.
//
// It unfolds down out of the tab: a clip opens from its top edge as it fades in, and closes back
// up as it goes. The clip reaches past the right and bottom edges by the shadow's 2px offset (and
// a pixel for rounding), so it does not cut the shadow off.
export const browserTabMenuClassName =
  "border-t-0 shadow-[var(--bo-selected-shadow)] [--selector-menu-inset:var(--spacing-space-150)] [--selector-menu-label-weight:var(--font-weight-semibold)] [--selector-menu-row-padding:0px] [--selector-menu-row-height:round(up,calc(var(--spacing)*11),1px)] [clip-path:inset(0_-3px_-3px_0)] transition-[opacity,scale,clip-path] duration-200 data-[ending-style]:[clip-path:inset(0_-3px_100%_0)] data-[starting-style]:[clip-path:inset(0_-3px_100%_0)]";
