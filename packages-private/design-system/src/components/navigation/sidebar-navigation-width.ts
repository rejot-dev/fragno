/**
 * The sidebar's width, as a CSS length, collapsed or not, for what lays out beside it. Through the
 * spacing scale, which the theme overrides.
 */
export function sidebarNavigationWidth(collapsed: boolean): string {
  return collapsed ? "calc(var(--spacing) * 16)" : "calc(var(--spacing) * 72)";
}
