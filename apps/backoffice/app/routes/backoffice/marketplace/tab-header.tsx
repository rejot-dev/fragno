import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import type { ReactNode } from "react";

import type { BackofficeScopeSelection } from "@/backoffice-runtime/resolved-scope";
import { SECTION_ICONS } from "@/components/backoffice/section-icons";

import { marketplaceScopeTabPath, type MarketplaceCatalog } from "./scope";

// Paths are /backoffice/marketplace/:scopeKind/:scopeId/:catalog/...
export function marketplaceCatalogFromPath(pathname: string): MarketplaceCatalog {
  return pathname.split("/")[5] === "organization" ? "organization" : "marketplace";
}

/**
 * The Marketplace's one tab. Which catalog it shows, public or the organization's, is a filter on
 * the catalog page, so a page below it, such as a package, has a single path back: the trail
 * returns to the catalog it was opened from.
 */
export function MarketplaceTabHeader({
  selectedScope,
  catalog,
  page,
  trailing,
}: {
  selectedScope: BackofficeScopeSelection;
  catalog: MarketplaceCatalog;
  /** The page open below the catalog, such as a package; null on the catalog itself. */
  page: { id: string; label: string } | null;
  /** Ends the row, such as the button that starts a draft; null for none. */
  trailing: ReactNode;
}) {
  return (
    <BackofficeTabHeader
      trail={
        page === null
          ? []
          : [
              {
                label: "Marketplace",
                to: marketplaceScopeTabPath(selectedScope, catalog),
                icon: SECTION_ICONS.marketplace,
              },
            ]
      }
      items={[
        page === null
          ? {
              id: "marketplace",
              label: "Marketplace",
              icon: SECTION_ICONS.marketplace,
              siblings: null,
            }
          : { id: page.id, label: page.label, icon: null, siblings: null },
      ]}
      ariaLabel="Marketplace"
      trailing={trailing}
      options={null}
    />
  );
}
