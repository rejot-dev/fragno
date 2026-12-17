import { column, idColumn, referenceColumn, schema, type Column } from "@fragno-dev/db/schema";
import type {
  MarketplaceCategory,
  MarketplaceListingContent,
  MarketplaceListingMedia,
  MarketplaceOwnerScope,
} from "@leyway/api/v0/marketplace";

import type { MarketplaceListingStatus, MarketplaceVersionStatus } from "./contracts";
import type { MarketplaceVersionPublishState } from "./package-publishing";

const jsonColumn = <T>() => column("json") as Column<"json", T, T>;
const categoryColumn = () =>
  column("string") as Column<"string", MarketplaceCategory, MarketplaceCategory>;
const listingStatusColumn = () =>
  column("string") as Column<"string", MarketplaceListingStatus, MarketplaceListingStatus>;
const versionStatusColumn = () =>
  column("string") as Column<"string", MarketplaceVersionStatus, MarketplaceVersionStatus>;

export const marketplaceFragmentSchema = schema("marketplace", (s) =>
  s
    .addTable("marketplace_listing", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("publisherName", column("string"))
        .addColumn("metadata", jsonColumn<MarketplaceListingContent>())
        .addColumn("category", categoryColumn())
        .addColumn("status", listingStatusColumn())
        .addColumn("latestPublishedVersion", column("string").nullable())
        .addColumn("publishedAt", column("timestamp").nullable())
        .addColumn(
          "createdAt",
          column("timestamp").defaultTo((b) => b.now()),
        )
        .addColumn(
          "updatedAt",
          column("timestamp").defaultTo((b) => b.now()),
        )
        .createIndex("idx_marketplace_listing_status_publishedAt_id", [
          "status",
          "publishedAt",
          "id",
        ])
        .createIndex("idx_marketplace_listing_status_category_publishedAt_id", [
          "status",
          "category",
          "publishedAt",
          "id",
        ]),
    )
    .addTable("marketplace_listing_owner", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("listingId", referenceColumn({ table: "marketplace_listing" }))
        .addColumn("ownerKey", column("string"))
        .addColumn("ownerScope", jsonColumn<MarketplaceOwnerScope>())
        .addColumn("listingStatus", listingStatusColumn())
        .addColumn("listingUpdatedAt", column("timestamp"))
        .addColumn(
          "createdAt",
          column("timestamp").defaultTo((b) => b.now()),
        )
        .createIndex(
          "idx_marketplace_listing_owner_listingId_ownerKey",
          ["listingId", "ownerKey"],
          { unique: true },
        )
        .createIndex("idx_marketplace_listing_owner_ownerKey_listingUpdatedAt_listingId", [
          "ownerKey",
          "listingUpdatedAt",
          "listingId",
        ])
        .createIndex(
          "idx_marketplace_listing_owner_ownerKey_listingStatus_listingUpdatedAt_listingId",
          ["ownerKey", "listingStatus", "listingUpdatedAt", "listingId"],
        ),
    )
    .addTable("marketplace_version", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("listingId", referenceColumn({ table: "marketplace_listing" }))
        .addColumn("version", column("string"))
        .addColumn("status", versionStatusColumn())
        .addColumn("publishedAt", column("timestamp").nullable())
        .addColumn(
          "createdAt",
          column("timestamp").defaultTo((b) => b.now()),
        )
        .createIndex("idx_marketplace_version_listingId_status_publishedAt_id", [
          "listingId",
          "status",
          "publishedAt",
          "id",
        ])
        .createIndex("idx_marketplace_version_listingId_createdAt_id", [
          "listingId",
          "createdAt",
          "id",
        ]),
    )
    .alterTable("marketplace_version", (t) =>
      t.addColumn("publish", jsonColumn<MarketplaceVersionPublishState>().nullable()),
    )
    // One entry per listing, keyed by its listing id. The set is capped, so reads load it whole.
    .addTable("marketplace_featured_listing", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("listingId", referenceColumn({ table: "marketplace_listing" }))
        .addColumn("priority", column("integer"))
        .addColumn("note", column("string").nullable())
        .addColumn("startsAt", column("timestamp"))
        .addColumn("until", column("timestamp").nullable())
        .addColumn("featuredBy", column("string"))
        .addColumn("createdAt", column("timestamp"))
        .addColumn("updatedAt", column("timestamp")),
    )
    // The latest release's pictures, which only publishing that release sets. Null on listings
    // whose latest release was published before releases had pictures.
    .alterTable("marketplace_listing", (t) =>
      t.addColumn("media", jsonColumn<MarketplaceListingMedia>().nullable()),
    ),
);
