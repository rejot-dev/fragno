import { useLocation, useMatches, type Params } from "react-router";

/** One of the tabs a section's pages open with, which the sidebar also lists under the section. */
export type SectionTab = { id: string; label: string; to: string; active: boolean };

type SectionTabsHandle = {
  sectionTabs: (match: { params: Params; loaderData: unknown }, pathname: string) => SectionTab[];
};

/**
 * The `handle` of the route that draws a section's tabs, built from the same function as its tab
 * row, so the sidebar lists exactly what the row shows. `tabs` reads the route's own loader data,
 * which it casts to what its loader returns.
 */
export function sectionTabsHandle(
  tabs: (input: { params: Params; loaderData: unknown }, pathname: string) => SectionTab[],
): SectionTabsHandle {
  return {
    sectionTabs: ({ params, loaderData }, pathname) =>
      // A loader that threw leaves no data; the error boundary shows instead of the tabs.
      loaderData === undefined ? [] : tabs({ params, loaderData }, pathname),
  };
}

/** The `handle` of a route whose section's tabs follow from its URL alone. */
export function urlSectionTabsHandle(
  tabs: (params: Params, pathname: string) => SectionTab[],
): SectionTabsHandle {
  return { sectionTabs: ({ params }, pathname) => tabs(params, pathname) };
}

function isSectionTabsHandle(handle: unknown): handle is SectionTabsHandle {
  return typeof handle === "object" && handle !== null && "sectionTabs" in handle;
}

/**
 * The current section's tabs. The outermost route that has them wins: a section's layout, such as an
 * organization's settings, is the section, and a route it shares with another section, such as the
 * billing page that is also the user's usage, speaks only for itself.
 */
export function useSectionTabs(): SectionTab[] {
  const matches = useMatches();
  const { pathname } = useLocation();
  const match = matches.find((candidate) => isSectionTabsHandle(candidate.handle));
  return match && isSectionTabsHandle(match.handle)
    ? match.handle.sectionTabs(match, pathname)
    : [];
}
