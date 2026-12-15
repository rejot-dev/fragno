// The least of the page a side drawer leaves beside it; any wider, it takes its full width and covers
// the page instead.
export const SIDE_DRAWER_MIN_PAGE_WIDTH = 500;

/**
 * Whether a drawer `width` pixels wide leaves the page its least width beside it, with `inset` (any
 * CSS length) left uncovered on the screen's left; otherwise the drawer would cover the page.
 */
export function sideDrawerFitsBesidePage(width: number, inset: string): boolean {
  const probe = document.createElement("div");
  probe.style.cssText = `position:absolute;visibility:hidden;width:${inset}`;
  document.body.appendChild(probe);
  const insetWidth = probe.offsetWidth;
  probe.remove();
  return window.innerWidth - insetWidth - width >= SIDE_DRAWER_MIN_PAGE_WIDTH;
}
