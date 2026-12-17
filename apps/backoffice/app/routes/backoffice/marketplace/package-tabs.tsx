import { useLocation } from "react-router";

import { AutomationSubpageTabs } from "../automations/shared";

const MARKETPLACE_PACKAGE_TABS = [
  { id: "overview", label: "Overview" },
  { id: "screenshots", label: "Screenshots" },
  { id: "workflows", label: "Workflows" },
  { id: "files", label: "Files" },
  { id: "install", label: "Install" },
] as const;

/** Package sections share the selected release, including the installation tab. */
export type MarketplacePackageTab = (typeof MARKETPLACE_PACKAGE_TABS)[number]["id"];

/** The tabs a listing shows: Screenshots only when its latest release has some. */
function marketplacePackageTabs(screenshots: boolean) {
  return MARKETPLACE_PACKAGE_TABS.filter((tab) => screenshots || tab.id !== "screenshots");
}

/** Unrecognized package tabs, and tabs the listing doesn't show, show the overview. */
export function marketplacePackageTabFromSearch(
  search: string,
  { screenshots }: { screenshots: boolean },
): MarketplacePackageTab {
  const requestedTab = new URLSearchParams(search).get("packageTab");
  return (
    marketplacePackageTabs(screenshots).find((tab) => tab.id === requestedTab)?.id ?? "overview"
  );
}

/** Overview and installation links clear file selections while preserving the selected release. */
export function buildMarketplacePackageTabPath(
  pathname: string,
  currentSearch: string,
  tab: MarketplacePackageTab,
): string {
  const search = new URLSearchParams(currentSearch);
  search.set("packageTab", tab);
  if (tab === "overview" || tab === "screenshots" || tab === "install") {
    search.delete("packagePath");
    search.delete("packageContent");
  }
  return `${pathname}?${search}`;
}

/** Package navigation remains available while an installation is running or contents are unavailable. */
export function MarketplacePackageTabs({ screenshots }: { screenshots: boolean }) {
  const location = useLocation();
  return (
    <AutomationSubpageTabs
      tabs={marketplacePackageTabs(screenshots).map((tab) => ({
        ...tab,
        to: buildMarketplacePackageTabPath(location.pathname, location.search, tab.id),
      }))}
      activeTab={marketplacePackageTabFromSearch(location.search, { screenshots })}
      ariaLabel="Marketplace package sections"
    />
  );
}
