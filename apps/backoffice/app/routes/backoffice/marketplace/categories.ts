import type { MarketplaceCategory } from "@leyway/api/v0/marketplace";
import type { IconName } from "@leyway/design-system/icon";

/** How the catalog and a package's own page name and draw each category. */
export const MARKETPLACE_CATEGORY_DISPLAY = {
  communication: { label: "Communication", icon: "message-circle" },
  "developer-tools": { label: "Developer tools", icon: "code" },
  operations: { label: "Operations", icon: "tool" },
  productivity: { label: "Productivity", icon: "check-square" },
  reporting: { label: "Reporting", icon: "bar-chart-2" },
} satisfies Record<MarketplaceCategory, { label: string; icon: IconName }>;
