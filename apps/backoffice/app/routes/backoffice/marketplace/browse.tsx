import { MARKETPLACE_MAX_PAGE_SIZE } from "@leyway/api/v0/marketplace";
import { ButtonLink } from "@leyway/design-system/controls/button";
import {
  IntegrationCatalog,
  type IntegrationCatalogItem,
} from "@leyway/design-system/controls/integration-catalog";
import { EmptyState } from "@leyway/design-system/feedback/empty-state";
import { marketplaceListingMediaSrc } from "@leyway/design-system/marketplace/listing-media-src";
import { SegmentedNav } from "@leyway/design-system/navigation/segmented-nav";
import { useOutletContext } from "react-router";

import { backofficePageBleedClassName } from "@/components/backoffice/page-body";
import { marketplaceOwnerScope } from "@/fragno/marketplace/owner";
import {
  decodeMarketplaceListingCursor,
  MarketplaceListingCursorError,
} from "@/fragno/marketplace/pagination";
import { requireRouteScope } from "@/layouts/backoffice-shell-request.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/browse";
import { MARKETPLACE_CATEGORY_DISPLAY } from "./categories";
import type { MarketplaceLayoutContext } from "./layout-context";
import { loadMarketplaceListingRefs } from "./listing-route.server";
import { marketplaceListingManagePath, marketplaceListingPath } from "./navigation";
import {
  MARKETPLACE_CATALOG_LABELS,
  marketplaceCatalogsForScope,
  marketplaceForCatalog,
  marketplaceScopeTabPath,
} from "./scope";

function marketplacePagePath(basePath: string, cursor: string): string {
  return `${basePath}?${new URLSearchParams({ cursor })}`;
}

export async function loader({ params, context, url }: Route.LoaderArgs) {
  const scope = requireRouteScope(context).execution.scope;
  const { catalog, marketplace: marketplaceScope } = marketplaceForCatalog(scope, params.catalog);
  const cursor = url.searchParams.get("cursor")?.trim() || undefined;
  try {
    decodeMarketplaceListingCursor({ encodedCursor: cursor });
  } catch (error) {
    if (error instanceof MarketplaceListingCursorError) {
      throw new Response(error.message, { status: 400 });
    }
    throw error;
  }

  const { objects } = context.get(BackofficeWorkerContext).runtime;
  const marketplace = objects.marketplace.for(marketplaceScope).commands;
  // The catalog searches and groups what it holds, so it holds as much as a page allows.
  const [page, owned, installations] = await Promise.all([
    marketplace.listPublishedListings(
      cursor ? { cursor } : { pageSize: MARKETPLACE_MAX_PAGE_SIZE },
    ),
    // The workspace's own listings in this catalog, drafts and archived ones too, lead its first
    // page. System curates the public catalog but owns no listings.
    cursor || scope.kind === "system"
      ? Promise.resolve({ listings: [] })
      : marketplace.listOwnedListings({
          ownerScope: marketplaceOwnerScope(scope),
          pageSize: MARKETPLACE_MAX_PAGE_SIZE,
        }),
    // System installs nothing.
    scope.kind === "system"
      ? Promise.resolve([])
      : objects.automations.for(scope).commands.listPackageInstallations(),
  ]);
  const listingRefs = await loadMarketplaceListingRefs(objects, [
    ...new Set([...page.listings, ...owned.listings].map((listing) => listing.listingId)),
  ]);
  return {
    basePath: url.pathname,
    catalog,
    ...page,
    ownedListings: owned.listings,
    installedListingIds: installations.map((installation) => installation.listingId),
    listingRefs,
  };
}

export function meta() {
  return [
    { title: "Packages · Marketplace" },
    {
      name: "description",
      content: "Discover versioned automation packages ready to install.",
    },
  ];
}

/**
 * What the workspace installed leads the catalog, as configured sources lead Connect's, then its own
 * listings, then featured ones.
 */
const INSTALLED = { id: "installed", label: "Installed" };
const MINE = { id: "mine", label: "My listings" };
const FEATURED = { id: "featured", label: "Featured" };

const UNPUBLISHED_STATUS = { draft: "Draft", archived: "Archived" } as const;

export default function BackofficeMarketplaceBrowse({ loaderData }: Route.ComponentProps) {
  const { selectedScope } = useOutletContext<MarketplaceLayoutContext>();
  const {
    basePath,
    catalog,
    listings,
    ownedListings,
    installedListingIds,
    listingRefs,
    nextCursor,
    hasNextPage,
  } = loaderData;
  const isOrganizationCatalog = catalog === "organization";
  const ownedIds = new Set(ownedListings.map((listing) => listing.listingId));
  const installedIds = new Set(installedListingIds);
  // Only an organization manages its listings, from its own workspace.
  const managingOrganizationSlug =
    selectedScope.kind === "org" ? selectedScope.organization.slug : null;

  const publishedItems: IntegrationCatalogItem[] = listings.map((listing) => {
    const category = { id: listing.category, ...MARKETPLACE_CATEGORY_DISPLAY[listing.category] };
    const listingPath = marketplaceListingPath(
      listingRefs[listing.listingId],
      selectedScope,
      catalog,
    );
    return {
      id: listing.listingId,
      label: listing.name,
      description: listing.summary,
      icon: listing.media.icon
        ? {
            kind: "image",
            url: marketplaceListingMediaSrc(listingPath, listing, listing.media.icon),
          }
        : { kind: "symbol", name: category.icon },
      categories: [
        ...(installedIds.has(listing.listingId) ? [INSTALLED] : []),
        ...(ownedIds.has(listing.listingId) ? [MINE] : []),
        ...(listing.featured ? [FEATURED] : []),
        category,
      ],
      attention: null,
      to: listingPath,
    };
  });
  // Listings the catalog does not show: drafts and archived ones, which only their publisher sees,
  // in the one category that is theirs.
  const publishedIds = new Set(listings.map((listing) => listing.listingId));
  const unpublishedItems: IntegrationCatalogItem[] = ownedListings.flatMap((listing) => {
    if (publishedIds.has(listing.listingId)) {
      return [];
    }
    const category = { id: listing.category, ...MARKETPLACE_CATEGORY_DISPLAY[listing.category] };
    const to =
      listing.status === "published"
        ? marketplaceListingPath(listingRefs[listing.listingId], selectedScope, catalog)
        : managingOrganizationSlug
          ? marketplaceListingManagePath({
              listingId: listing.listingId,
              organizationSlug: managingOrganizationSlug,
              catalog,
              result: null,
            })
          : null;
    return to === null
      ? []
      : [
          {
            id: listing.listingId,
            label: listing.name,
            // A draft or archived listing is not wrong, only unpublished, so its card says so
            // rather than asking for attention.
            description:
              listing.status === "published"
                ? listing.summary
                : `${UNPUBLISHED_STATUS[listing.status]} · ${listing.summary}`,
            icon: { kind: "symbol", name: category.icon },
            // An archived listing stays installed where it was.
            categories: [
              ...(installedIds.has(listing.listingId) ? [INSTALLED] : []),
              MINE,
              category,
            ],
            attention: null,
            to,
          },
        ];
  });
  const items = [...publishedItems, ...unpublishedItems];

  // Workspaces in an organization browse its catalog beside the public one; the filter switches
  // between them, and each keeps its own URL.
  const catalogs = marketplaceCatalogsForScope(selectedScope);
  const filter =
    catalogs.length > 1 ? (
      <SegmentedNav
        label="Catalog"
        options={catalogs.map((option) => ({
          id: option,
          label: MARKETPLACE_CATALOG_LABELS[option],
          to: marketplaceScopeTabPath(selectedScope, option),
          current: option === catalog,
        }))}
      />
    ) : null;

  return (
    <div className="flex flex-col gap-space-200">
      {filter}
      <IntegrationCatalog
        label={isOrganizationCatalog ? "Organization packages" : "Packages"}
        itemNoun={{ one: "package", other: "packages" }}
        searchExamples="like a weekly digest"
        items={items}
        leadingCategoryIds={[INSTALLED.id, MINE.id, FEATURED.id]}
        setApartCategoryId={INSTALLED.id}
        toolbarBleed={backofficePageBleedClassName}
        complete
        footer={null}
        scrollsToExpanded={false}
        expanded={null}
        empty={
          <EmptyState
            title={
              isOrganizationCatalog
                ? "No automations published for your organization yet."
                : "No published automations yet."
            }
            description={
              isOrganizationCatalog
                ? "Packages published with organization visibility appear here for members only."
                : "Published packages will appear here when they are ready to install."
            }
            action={null}
          />
        }
      />
      {hasNextPage && nextCursor ? (
        <div className="flex justify-center">
          <ButtonLink to={marketplacePagePath(basePath, nextCursor)} variant="secondary">
            Show more packages →
          </ButtonLink>
        </div>
      ) : null}
    </div>
  );
}
