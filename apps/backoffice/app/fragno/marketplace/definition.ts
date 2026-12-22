import {
  MARKETPLACE_FEATURED_LIMIT,
  MARKETPLACE_NO_MEDIA,
  marketplaceListingPageInputSchema,
  marketplacePublishedListingInputSchema,
  type MarketplaceCategory,
  type MarketplaceFeatureEntry,
  type MarketplaceListing,
  type MarketplaceListingContent,
  type MarketplaceListingDetail,
  type MarketplaceListingMedia,
  type MarketplaceListingPageInput,
  type MarketplaceOwner,
  type MarketplaceOwnerScope,
  type MarketplacePublishedListingInput,
  type MarketplaceScope,
} from "@leyway/api/v0/marketplace";

import { defineFragment } from "@fragno-dev/core";
import { withDatabase } from "@fragno-dev/db";

import {
  marketplaceAddDraftVersionInputSchema,
  marketplaceArchiveListingInputSchema,
  marketplaceListingStorageInputSchema,
  marketplaceCreateDraftListingInputSchema,
  marketplaceFeatureListingInputSchema,
  marketplaceInsertStaticEntriesInputSchema,
  marketplaceLatestPublishedVersionsInputSchema,
  marketplaceOwnedListingInputSchema,
  marketplaceOwnedListingPageInputSchema,
  marketplacePublishVersionInputSchema,
  marketplaceUnfeatureInputSchema,
  marketplaceUpdateListingInputSchema,
  type MarketplaceArchiveResult,
  type MarketplaceListingStorage,
  type MarketplaceDraftResult,
  type MarketplaceFeaturedListing,
  type MarketplaceInsertStaticEntriesResult,
  type MarketplaceLatestPublishedVersions,
  type MarketplaceListingPage,
  type MarketplaceListingStatus,
  type MarketplaceListingUpdateResult,
  type MarketplaceOwnedListingDetail,
  type MarketplaceOwnedListingPage,
  type MarketplaceOwnedListingPageInput,
  type MarketplaceOperationErrorCode,
  type MarketplacePublishVersionResult,
} from "./contracts";
import { compareMarketplaceFeatureEntries, marketplaceFeatureState } from "./featured";
import {
  marketplaceAcceptsOwner,
  marketplaceListingId,
  marketplaceListingSlug,
  marketplaceOwnerKey,
  marketplaceVersionId,
} from "./owner";
import { marketplacePackageUploadName } from "./package-files";
import {
  type MarketplacePackagePublishRequest,
  type MarketplacePackagePublishIntent,
  type MarketplacePackagePublishPlan,
  type MarketplaceVersionPublishState,
} from "./package-publishing";
import {
  decodeMarketplaceListingCursor,
  decodeMarketplaceOwnedListingCursor,
  decodeMarketplaceOwnedVersionCursor,
  decodeMarketplacePublishedVersionCursor,
  encodeMarketplaceOwnedVersionCursor,
  encodeMarketplacePublishedVersionCursor,
  MARKETPLACE_CATEGORY_LISTING_INDEX,
  MARKETPLACE_LISTING_INDEX,
  MARKETPLACE_OWNED_LISTING_INDEX,
  MARKETPLACE_OWNED_LISTING_STATUS_INDEX,
  MARKETPLACE_OWNED_VERSION_INDEX,
  MARKETPLACE_PUBLISHED_VERSION_INDEX,
} from "./pagination";
import { marketplaceFragmentSchema } from "./schema";
import { compareMarketplaceVersions } from "./version";

export class MarketplaceDomainError extends Error {
  constructor(
    readonly code: MarketplaceOperationErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export class MarketplaceOwnerConflictError extends MarketplaceDomainError {
  constructor(slug: string) {
    super("MARKETPLACE_OWNER_CONFLICT", `Marketplace listing ${slug} has a different owner.`);
    this.name = "MarketplaceOwnerConflictError";
  }
}

export class MarketplaceListingConflictError extends MarketplaceDomainError {
  constructor(slug: string) {
    super("MARKETPLACE_LISTING_CONFLICT", `Marketplace listing ${slug} already exists.`);
    this.name = "MarketplaceListingConflictError";
  }
}

export class MarketplaceListingArchivedError extends MarketplaceDomainError {
  constructor(slug: string) {
    super("MARKETPLACE_LISTING_ARCHIVED", `Marketplace listing ${slug} is archived.`);
    this.name = "MarketplaceListingArchivedError";
  }
}

export class MarketplaceListingNotFoundError extends MarketplaceDomainError {
  constructor(slug: string) {
    super("MARKETPLACE_LISTING_NOT_FOUND", `Marketplace listing ${slug} was not found.`);
    this.name = "MarketplaceListingNotFoundError";
  }
}

export class MarketplaceVersionNotFoundError extends MarketplaceDomainError {
  constructor(slug: string, version: string) {
    super("MARKETPLACE_VERSION_NOT_FOUND", `Marketplace version ${slug}@${version} was not found.`);
    this.name = "MarketplaceVersionNotFoundError";
  }
}

export class MarketplaceVersionTransitionError extends MarketplaceDomainError {
  constructor(slug: string, version: string) {
    super(
      "MARKETPLACE_VERSION_TRANSITION_INVALID",
      `Marketplace version ${slug}@${version} cannot become the latest published version.`,
    );
    this.name = "MarketplaceVersionTransitionError";
  }
}

export class MarketplaceOwnerOutsideScopeError extends MarketplaceDomainError {
  constructor(slug: string) {
    super(
      "MARKETPLACE_OWNER_OUTSIDE_SCOPE",
      `Marketplace listing ${slug} must be owned by this organization Marketplace's organization.`,
    );
    this.name = "MarketplaceOwnerOutsideScopeError";
  }
}

export class MarketplacePublicationConflictError extends MarketplaceDomainError {
  constructor(message: string) {
    super("MARKETPLACE_PUBLICATION_CONFLICT", message);
    this.name = "MarketplacePublicationConflictError";
  }
}

export class MarketplaceListingNotPublishedError extends MarketplaceDomainError {
  constructor(slug: string) {
    super("MARKETPLACE_LISTING_NOT_PUBLISHED", `Marketplace listing ${slug} is not published.`);
    this.name = "MarketplaceListingNotPublishedError";
  }
}

export class MarketplaceFeatureWindowInvalidError extends MarketplaceDomainError {
  constructor() {
    super(
      "MARKETPLACE_FEATURE_WINDOW_INVALID",
      "A feature must end after it starts and after the current time.",
    );
    this.name = "MarketplaceFeatureWindowInvalidError";
  }
}

export class MarketplaceFeaturedLimitError extends MarketplaceDomainError {
  constructor() {
    super(
      "MARKETPLACE_FEATURED_LIMIT_REACHED",
      `This Marketplace already has ${MARKETPLACE_FEATURED_LIMIT} active or scheduled features. Unfeature a listing first.`,
    );
    this.name = "MarketplaceFeaturedLimitError";
  }
}

type MarketplaceListingRow = {
  id: { externalId: string };
  publisherName: string;
  metadata: MarketplaceListingContent;
  media: MarketplaceListingMedia | null;
  category: MarketplaceCategory;
  status: MarketplaceListingStatus;
  latestPublishedVersion: string | null;
  publishedAt: Date | null;
  updatedAt: Date;
};

function publishedMarketplaceListing(
  listing: MarketplaceListingRow,
  featured: boolean,
): MarketplaceListing {
  if (!listing.latestPublishedVersion || !listing.publishedAt) {
    throw new Error(`Published marketplace listing ${listing.id.externalId} is incomplete.`);
  }
  return {
    listingId: listing.id.externalId,
    slug: marketplaceListingSlug(listing.id.externalId),
    publisherName: listing.publisherName,
    ...listing.metadata,
    category: listing.category,
    status: "published",
    latestVersion: listing.latestPublishedVersion,
    publishedAt: listing.publishedAt.toISOString(),
    updatedAt: listing.updatedAt.toISOString(),
    media: listing.media ?? MARKETPLACE_NO_MEDIA,
    featured,
  };
}

function planMarketplacePackagePublication(
  intent: MarketplacePackagePublishIntent,
  listing: { status: string; latestPublishedVersion: string | null } | null,
  version: {
    id: { version: number };
    status: string;
    publish: MarketplaceVersionPublishState | null;
  } | null,
): MarketplacePackagePublishPlan {
  const { version: requestedVersion, slug: name, snapshotId } = intent.release;
  if (listing?.status === "archived") {
    throw new MarketplaceListingArchivedError(name);
  }
  const publish = version?.publish;
  if (version && publish && publish.state !== "failed" && publish.snapshotId === snapshotId) {
    return publish.state === "published"
      ? {
          state: "published",
          workflowInstanceId: publish.workflowInstanceId,
          expectedVersionRevision: version.id.version,
        }
      : { state: "requested", workflowInstanceId: publish.workflowInstanceId };
  }
  if (publish?.state === "publishing") {
    throw new MarketplacePublicationConflictError(
      "Marketplace release is already being published. Wait for its workflow to finish or terminate it before submitting a replacement.",
    );
  }
  if (
    !intent.skipVersionCheck &&
    (version?.status === "published" ||
      (listing?.latestPublishedVersion &&
        compareMarketplaceVersions(requestedVersion, listing.latestPublishedVersion) <= 0))
  ) {
    throw new MarketplaceVersionTransitionError(name, requestedVersion);
  }
  return { state: "new", expectedVersionRevision: version?.id.version ?? null };
}

const assertOwnerOwnsListing = (
  owners: readonly { ownerKey: string }[],
  ownerScope: MarketplaceOwnerScope,
  slug: string,
) => {
  if (!owners.some((candidate) => candidate.ownerKey === marketplaceOwnerKey(ownerScope))) {
    throw new MarketplaceOwnerConflictError(slug);
  }
};

/** Listings are created only through owners the Marketplace accepts; later mutations require that owner. */
function assertMarketplaceAcceptsOwner(
  marketplace: MarketplaceScope,
  owner: MarketplaceOwner,
  slug: string,
): void {
  if (!marketplaceAcceptsOwner(marketplace, owner.scope)) {
    throw new MarketplaceOwnerOutsideScopeError(slug);
  }
}

function marketplaceFeatureEntry(
  entry: {
    id: { externalId: string };
    priority: number;
    note: string | null;
    startsAt: Date;
    until: Date | null;
    featuredBy: string;
    createdAt: Date;
    updatedAt: Date;
  },
  listing: { status: MarketplaceListingStatus; metadata: MarketplaceListingContent } | null,
  now: Date,
): MarketplaceFeatureEntry {
  return {
    listingId: entry.id.externalId,
    name: listing?.metadata.name ?? marketplaceListingSlug(entry.id.externalId),
    state: marketplaceFeatureState(entry, listing?.status ?? null, now),
    priority: entry.priority,
    note: entry.note,
    startsAt: entry.startsAt.toISOString(),
    until: entry.until?.toISOString() ?? null,
    featuredBy: entry.featuredBy,
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
  };
}

export type MarketplaceFragmentConfig = {
  scope: MarketplaceScope;
  /** Feature windows are evaluated against the hosting object's clock. */
  now: () => Date;
};

export const marketplaceFragmentDefinition = defineFragment<MarketplaceFragmentConfig>(
  "marketplace",
)
  .extend(withDatabase(marketplaceFragmentSchema))
  .providesBaseService(({ defineService, config }) =>
    defineService({
      listPublishedListings: function (rawInput: MarketplaceListingPageInput = {}) {
        const input = marketplaceListingPageInputSchema.parse(rawInput);
        const category = input.category;
        const cursor = decodeMarketplaceListingCursor({
          encodedCursor: input.cursor,
          category,
        });
        const effectivePageSize = cursor?.pageSize ?? input.pageSize;

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findWithCursor("marketplace_listing", (b) => {
                if (category) {
                  const categoryQuery = b
                    .whereIndex(MARKETPLACE_CATEGORY_LISTING_INDEX, (eb) =>
                      eb.and(eb("status", "=", "published"), eb("category", "=", category)),
                    )
                    .orderByIndex(MARKETPLACE_CATEGORY_LISTING_INDEX, "desc")
                    .pageSize(effectivePageSize);
                  return cursor ? categoryQuery.after(cursor) : categoryQuery;
                }

                const listingQuery = b
                  .whereIndex(MARKETPLACE_LISTING_INDEX, (eb) => eb("status", "=", "published"))
                  .orderByIndex(MARKETPLACE_LISTING_INDEX, "desc")
                  .pageSize(effectivePageSize);
                return cursor ? listingQuery.after(cursor) : listingQuery;
              })
              .find("marketplace_featured_listing", (b) =>
                b.whereIndex("primary").pageSize(MARKETPLACE_FEATURED_LIMIT),
              ),
          )
          .transformRetrieve(([page, features]) => {
            const now = config.now();
            const featuredListingIds = new Set(
              features
                .filter((entry) => marketplaceFeatureState(entry, "published", now) === "active")
                .map((entry) => entry.id.externalId),
            );
            return {
              listings: page.items.map((listing) =>
                publishedMarketplaceListing(listing, featuredListingIds.has(listing.id.externalId)),
              ),
              ...(page.cursor ? { nextCursor: page.cursor.encode() } : {}),
              hasNextPage: page.hasNextPage,
            } satisfies MarketplaceListingPage;
          })
          .build();
      },

      getPublishedListing: function (rawInput: MarketplacePublishedListingInput) {
        const input = marketplacePublishedListingInputSchema.parse(rawInput);
        const versionCursor = decodeMarketplacePublishedVersionCursor({
          encodedCursor: input.versionCursor,
          listingId: input.listingId,
        });
        const effectiveVersionPageSize = versionCursor?.pageSize ?? input.versionPageSize;

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.listingId)),
              )
              .findWithCursor("marketplace_version", (b) => {
                const versionQuery = b
                  .whereIndex(MARKETPLACE_PUBLISHED_VERSION_INDEX, (eb) =>
                    eb.and(eb("listingId", "=", input.listingId), eb("status", "=", "published")),
                  )
                  .orderByIndex(MARKETPLACE_PUBLISHED_VERSION_INDEX, "desc")
                  .pageSize(effectiveVersionPageSize);
                return versionCursor ? versionQuery.after(versionCursor) : versionQuery;
              })
              .findFirst("marketplace_featured_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.listingId)),
              ),
          )
          .transformRetrieve(([listing, versionPage, feature]): MarketplaceListingDetail | null => {
            if (listing?.status !== "published") {
              return null;
            }

            return {
              listing: publishedMarketplaceListing(
                listing,
                feature !== null &&
                  marketplaceFeatureState(feature, "published", config.now()) === "active",
              ),
              versions: versionPage.items.map((version) => {
                if (!version.publishedAt) {
                  throw new Error(
                    `Published marketplace version ${version.version} is incomplete.`,
                  );
                }
                return {
                  version: version.version,
                  publishedAt: version.publishedAt.toISOString(),
                };
              }),
              ...(versionPage.cursor
                ? {
                    nextVersionCursor: encodeMarketplacePublishedVersionCursor(
                      versionPage.cursor,
                      input.listingId,
                    ),
                  }
                : {}),
              hasNextVersionPage: versionPage.hasNextPage,
            };
          })
          .build();
      },

      getListingStorage: function (rawInput: unknown) {
        const input = marketplaceListingStorageInputSchema.parse(rawInput);

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.listingId)),
              )
              .find("marketplace_version", (b) =>
                b
                  .whereIndex(MARKETPLACE_PUBLISHED_VERSION_INDEX, (eb) =>
                    eb.and(eb("listingId", "=", input.listingId), eb("status", "=", "published")),
                  )
                  .orderByIndex(MARKETPLACE_PUBLISHED_VERSION_INDEX, "desc"),
              ),
          )
          .transformRetrieve(([listing, versions]): MarketplaceListingStorage | null => {
            if (!listing) {
              return null;
            }
            if (
              listing.status === "published" &&
              (!listing.latestPublishedVersion || !listing.publishedAt)
            ) {
              throw new Error(
                `Published marketplace listing ${listing.id.externalId} is incomplete.`,
              );
            }

            return {
              listingId: listing.id.externalId,
              slug: marketplaceListingSlug(listing.id.externalId),
              listingStatus: listing.status,
              uploadName: marketplacePackageUploadName({
                marketplace: config.scope,
                listingId: listing.id.externalId,
              }),
              versions: versions
                .map((version) => version.version)
                .sort((left, right) => compareMarketplaceVersions(right, left)),
            };
          })
          .build();
      },

      getLatestPublishedVersions: function (rawInput: unknown) {
        const input = marketplaceLatestPublishedVersionsInputSchema.parse(rawInput);

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow.find("marketplace_listing", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "in", input.listingIds)),
            ),
          )
          .transformRetrieve(([listings]): MarketplaceLatestPublishedVersions => {
            const versions: MarketplaceLatestPublishedVersions = Object.fromEntries(
              input.listingIds.map((listingId) => [listingId, null]),
            );
            for (const listing of listings) {
              if (listing.status !== "published") {
                continue;
              }
              if (!listing.latestPublishedVersion || !listing.publishedAt) {
                throw new Error(
                  `Published marketplace listing ${listing.id.externalId} is incomplete.`,
                );
              }
              versions[listing.id.externalId] = listing.latestPublishedVersion;
            }
            return versions;
          })
          .build();
      },

      /** Browsing shows only active entries, in curator order. */
      listFeaturedListings: function () {
        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow.find("marketplace_featured_listing", (b) =>
              // The featured set is capped, so one bounded read loads every entry with its listing.
              b
                .whereIndex("primary")
                .pageSize(MARKETPLACE_FEATURED_LIMIT)
                .joinOne("listing", "marketplace_listing", (listing) =>
                  listing.onIndex("primary", (eb) => eb("id", "=", eb.parent("listingId"))),
                ),
            ),
          )
          .transformRetrieve(([entries]): { listings: MarketplaceFeaturedListing[] } => {
            const now = config.now();
            return {
              listings: entries
                .filter(
                  (entry) =>
                    marketplaceFeatureState(entry, entry.listing?.status ?? null, now) === "active",
                )
                .sort(compareMarketplaceFeatureEntries)
                .flatMap((entry) =>
                  entry.listing
                    ? [
                        {
                          listing: publishedMarketplaceListing(entry.listing, true),
                          note: entry.note,
                        },
                      ]
                    : [],
                ),
            };
          })
          .build();
      },

      listFeatureEntries: function () {
        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow.find("marketplace_featured_listing", (b) =>
              // The featured set is capped, so one bounded read loads every entry with its listing.
              b
                .whereIndex("primary")
                .pageSize(MARKETPLACE_FEATURED_LIMIT)
                .joinOne("listing", "marketplace_listing", (listing) =>
                  listing.onIndex("primary", (eb) => eb("id", "=", eb.parent("listingId"))),
                ),
            ),
          )
          .transformRetrieve(([entries]) => {
            const now = config.now();
            return {
              entries: entries
                .sort(compareMarketplaceFeatureEntries)
                .map((entry) => marketplaceFeatureEntry(entry, entry.listing, now)),
              limit: MARKETPLACE_FEATURED_LIMIT,
            };
          })
          .build();
      },

      featureListing: function (rawInput: unknown) {
        const input = marketplaceFeatureListingInputSchema.parse(rawInput);
        const slug = marketplaceListingSlug(input.listingId);

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.listingId)),
              )
              .find("marketplace_featured_listing", (b) =>
                b
                  .whereIndex("primary")
                  .pageSize(MARKETPLACE_FEATURED_LIMIT)
                  .joinOne("listing", "marketplace_listing", (listing) =>
                    listing.onIndex("primary", (eb) => eb("id", "=", eb.parent("listingId"))),
                  ),
              ),
          )
          .mutate(({ uow, retrieveResult: [listing, entries] }): MarketplaceFeatureEntry => {
            if (!listing) {
              throw new MarketplaceListingNotFoundError(slug);
            }
            if (listing.status !== "published") {
              throw new MarketplaceListingNotPublishedError(slug);
            }
            const now = config.now();
            const startsAt = input.startsAt ?? now;
            if (input.until && (input.until <= startsAt || input.until <= now)) {
              throw new MarketplaceFeatureWindowInvalidError();
            }

            const existing = entries.find((entry) => entry.id.externalId === input.listingId);
            // Expired and unpublished entries no longer show anywhere, so they give up their slots.
            const stale = entries.filter(
              (entry) =>
                entry !== existing &&
                ["expired", "hidden"].includes(
                  marketplaceFeatureState(entry, entry.listing?.status ?? null, now),
                ),
            );
            if (!existing && entries.length - stale.length >= MARKETPLACE_FEATURED_LIMIT) {
              throw new MarketplaceFeaturedLimitError();
            }
            if (stale.length > 0) {
              uow.deleteMany(
                "marketplace_featured_listing",
                stale.map((entry) => entry.id),
              );
            }

            const values = {
              priority: input.priority,
              note: input.note,
              startsAt,
              until: input.until,
              featuredBy: input.featuredBy,
              updatedAt: now,
            };
            if (existing) {
              uow.update("marketplace_featured_listing", existing.id, (b) => b.set(values).check());
            } else {
              uow.create("marketplace_featured_listing", {
                id: input.listingId,
                listingId: input.listingId,
                ...values,
                createdAt: now,
              });
            }
            return marketplaceFeatureEntry(
              {
                ...values,
                id: { externalId: input.listingId },
                createdAt: existing?.createdAt ?? now,
              },
              listing,
              now,
            );
          })
          .build();
      },

      unfeatureListing: function (rawInput: unknown) {
        const input = marketplaceUnfeatureInputSchema.parse(rawInput);

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow.findFirst("marketplace_featured_listing", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", input.listingId)),
            ),
          )
          .mutate(({ uow, retrieveResult: [entry] }) => {
            if (entry) {
              uow.delete("marketplace_featured_listing", entry.id, (b) => b.check());
            }
            return { listingId: input.listingId, removed: entry !== null };
          })
          .build();
      },

      listOwnedListings: function (rawInput: MarketplaceOwnedListingPageInput) {
        const input = marketplaceOwnedListingPageInputSchema.parse(rawInput);
        const ownerKey = marketplaceOwnerKey(input.ownerScope);
        const status = input.status;
        const cursor = decodeMarketplaceOwnedListingCursor({
          encodedCursor: input.cursor,
          ownerScope: input.ownerScope,
          status,
        });
        const effectivePageSize = cursor?.pageSize ?? input.pageSize;

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow.findWithCursor("marketplace_listing_owner", (b) => {
              const ownership = b.joinOne("listing", "marketplace_listing", (listing) =>
                listing.onIndex("primary", (eb) => eb("id", "=", eb.parent("listingId"))),
              );
              if (status) {
                const statusQuery = ownership
                  .whereIndex(MARKETPLACE_OWNED_LISTING_STATUS_INDEX, (eb) =>
                    eb.and(eb("ownerKey", "=", ownerKey), eb("listingStatus", "=", status)),
                  )
                  .orderByIndex(MARKETPLACE_OWNED_LISTING_STATUS_INDEX, "desc")
                  .pageSize(effectivePageSize);
                return cursor ? statusQuery.after(cursor) : statusQuery;
              }

              const listingQuery = ownership
                .whereIndex(MARKETPLACE_OWNED_LISTING_INDEX, (eb) => eb("ownerKey", "=", ownerKey))
                .orderByIndex(MARKETPLACE_OWNED_LISTING_INDEX, "desc")
                .pageSize(effectivePageSize);
              return cursor ? listingQuery.after(cursor) : listingQuery;
            }),
          )
          .transformRetrieve(
            ([page]) =>
              ({
                listings: page.items.map((ownership) => {
                  const listing = ownership.listing;
                  if (!listing) {
                    throw new Error(`Marketplace owner ${ownership.id.externalId} has no listing.`);
                  }
                  return {
                    listingId: listing.id.externalId,
                    slug: marketplaceListingSlug(listing.id.externalId),
                    publisherName: listing.publisherName,
                    ...listing.metadata,
                    category: listing.category,
                    status: listing.status,
                    latestPublishedVersion: listing.latestPublishedVersion,
                    publishedAt: listing.publishedAt?.toISOString() ?? null,
                    createdAt: listing.createdAt.toISOString(),
                    updatedAt: listing.updatedAt.toISOString(),
                  };
                }),
                ...(page.cursor ? { nextCursor: page.cursor.encode() } : {}),
                hasNextPage: page.hasNextPage,
              }) satisfies MarketplaceOwnedListingPage,
          )
          .build();
      },

      getOwnedListing: function (rawInput: unknown) {
        const input = marketplaceOwnedListingInputSchema.parse(rawInput);
        const ownerKey = marketplaceOwnerKey(input.ownerScope);
        const versionCursor = decodeMarketplaceOwnedVersionCursor({
          encodedCursor: input.versionCursor,
          listingId: input.listingId,
        });
        const effectiveVersionPageSize = versionCursor?.pageSize ?? input.versionPageSize;

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing_owner", (b) =>
                b
                  .whereIndex("idx_marketplace_listing_owner_listingId_ownerKey", (eb) =>
                    eb.and(eb("listingId", "=", input.listingId), eb("ownerKey", "=", ownerKey)),
                  )
                  .joinOne("listing", "marketplace_listing", (listing) =>
                    listing.onIndex("primary", (eb) => eb("id", "=", eb.parent("listingId"))),
                  ),
              )
              .findWithCursor("marketplace_version", (b) => {
                const versionQuery = b
                  .whereIndex(MARKETPLACE_OWNED_VERSION_INDEX, (eb) =>
                    eb("listingId", "=", input.listingId),
                  )
                  .orderByIndex(MARKETPLACE_OWNED_VERSION_INDEX, "desc")
                  .pageSize(effectiveVersionPageSize);
                return versionCursor ? versionQuery.after(versionCursor) : versionQuery;
              }),
          )
          .transformRetrieve(([ownership, versionPage]): MarketplaceOwnedListingDetail | null => {
            const listing = ownership?.listing;
            if (!listing) {
              return null;
            }

            return {
              listing: {
                listingId: listing.id.externalId,
                slug: marketplaceListingSlug(listing.id.externalId),
                publisherName: listing.publisherName,
                ...listing.metadata,
                category: listing.category,
                status: listing.status,
                latestPublishedVersion: listing.latestPublishedVersion,
                publishedAt: listing.publishedAt?.toISOString() ?? null,
                createdAt: listing.createdAt.toISOString(),
                updatedAt: listing.updatedAt.toISOString(),
              },
              versions: versionPage.items.map((version) => ({
                version: version.version,
                status: version.status,
                createdAt: version.createdAt.toISOString(),
                publishedAt: version.publishedAt?.toISOString() ?? null,
              })),
              ...(versionPage.cursor
                ? {
                    nextVersionCursor: encodeMarketplaceOwnedVersionCursor(
                      versionPage.cursor,
                      input.listingId,
                    ),
                  }
                : {}),
              hasNextVersionPage: versionPage.hasNextPage,
            };
          })
          .build();
      },

      insertStaticEntries: function (rawInput: unknown) {
        const input = marketplaceInsertStaticEntriesInputSchema.parse(rawInput);
        for (const entry of input.entries) {
          assertMarketplaceAcceptsOwner(config.scope, entry.owner, entry.slug);
        }
        const entries = input.entries.map((entry) => {
          const listingId = marketplaceListingId({
            ownerScope: entry.owner.scope,
            slug: entry.slug,
          });
          return {
            entry,
            listingId,
            versionId: marketplaceVersionId({ listingId, version: entry.version }),
          };
        });
        const listingIds = entries.map((entry) => entry.listingId);
        const versionIds = entries.map((entry) => entry.versionId);

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .find("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "in", listingIds)),
              )
              .find("marketplace_version", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "in", versionIds)),
              )
              .find("marketplace_listing_owner", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "in", listingIds)),
              ),
          )
          .mutate(
            ({
              uow,
              retrieveResult: [existingListings, existingVersions, existingOwners],
            }): MarketplaceInsertStaticEntriesResult => {
              const listingsById = new Map(
                existingListings.map((listing) => [listing.id.externalId, listing]),
              );
              const versionsById = new Map(
                existingVersions.map((version) => [version.id.externalId, version]),
              );
              const ownersById = new Map(
                existingOwners.map((owner) => [owner.id.externalId, owner]),
              );
              const inserted: MarketplaceInsertStaticEntriesResult["inserted"] = [];
              const skipped: MarketplaceInsertStaticEntriesResult["skipped"] = [];
              const now = uow.now();

              for (const { entry, listingId, versionId } of entries) {
                const identity = { listingId, slug: entry.slug, version: entry.version };
                const ownerKey = marketplaceOwnerKey(entry.owner.scope);
                const listing = listingsById.get(listingId);
                const owner = ownersById.get(listingId);
                const version = versionsById.get(versionId);
                const { category, ...metadata } = entry.metadata;

                if (listing) {
                  if (!owner) {
                    throw new MarketplaceOwnerConflictError(entry.slug);
                  }
                  if (version) {
                    if (version.status !== "published" || listing.status !== "published") {
                      throw new MarketplaceVersionTransitionError(entry.slug, entry.version);
                    }
                    skipped.push(identity);
                    continue;
                  }

                  if (
                    listing.latestPublishedVersion !== null &&
                    compareMarketplaceVersions(entry.version, listing.latestPublishedVersion) <= 0
                  ) {
                    throw new MarketplaceVersionTransitionError(entry.slug, entry.version);
                  }

                  uow.update("marketplace_listing", listing.id, (b) =>
                    b
                      .set({
                        publisherName: entry.owner.publisherName,
                        metadata,
                        // Static entries are text, so the new latest release has no pictures.
                        media: MARKETPLACE_NO_MEDIA,
                        category,
                        status: "published",
                        latestPublishedVersion: entry.version,
                        publishedAt: now,
                        updatedAt: now,
                      })
                      .check(),
                  );
                  uow.update("marketplace_listing_owner", owner.id, (b) =>
                    b.set({ listingStatus: "published", listingUpdatedAt: now }).check(),
                  );
                } else {
                  if (version) {
                    throw new MarketplaceListingConflictError(entry.slug);
                  }

                  uow.create("marketplace_listing", {
                    id: listingId,
                    publisherName: entry.owner.publisherName,
                    metadata,
                    category,
                    status: "published",
                    latestPublishedVersion: entry.version,
                    publishedAt: now,
                    createdAt: now,
                    updatedAt: now,
                  });
                  uow.create("marketplace_listing_owner", {
                    id: listingId,
                    listingId,
                    ownerKey,
                    ownerScope: entry.owner.scope,
                    listingStatus: "published",
                    listingUpdatedAt: now,
                    createdAt: now,
                  });
                }

                uow.create("marketplace_version", {
                  id: versionId,
                  listingId,
                  version: entry.version,
                  status: "published",
                  publishedAt: now,
                  createdAt: now,
                });
                inserted.push(identity);
              }

              return { inserted, skipped };
            },
          )
          .build();
      },

      createDraftListing: function (rawInput: unknown) {
        const input = marketplaceCreateDraftListingInputSchema.parse(rawInput);
        assertMarketplaceAcceptsOwner(config.scope, input.owner, input.slug);
        const ownerKey = marketplaceOwnerKey(input.owner.scope);
        const listingId = marketplaceListingId({
          ownerScope: input.owner.scope,
          slug: input.slug,
        });
        const versionId = marketplaceVersionId({ listingId, version: input.version });

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", listingId)),
              )
              .findFirst("marketplace_version", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", versionId)),
              )
              .find("marketplace_listing_owner", (b) =>
                b.whereIndex("idx_marketplace_listing_owner_listingId_ownerKey", (eb) =>
                  eb("listingId", "=", listingId),
                ),
              ),
          )
          .mutate(({ uow, retrieveResult: [existingListing, existingVersion, owners] }) => {
            if (existingListing) {
              assertOwnerOwnsListing(owners, input.owner.scope, input.slug);
              if (existingVersion) {
                return {
                  listingId,
                  slug: input.slug,
                  version: input.version,
                  created: false,
                } satisfies MarketplaceDraftResult;
              }
              throw new MarketplaceListingConflictError(input.slug);
            }

            const { category, ...metadata } = input.metadata;
            const now = uow.now();
            uow.create("marketplace_listing", {
              id: listingId,
              publisherName: input.owner.publisherName,
              metadata,
              category,
              status: "draft",
              latestPublishedVersion: null,
              publishedAt: null,
              createdAt: now,
              updatedAt: now,
            });
            uow.create("marketplace_listing_owner", {
              id: listingId,
              listingId,
              ownerKey,
              ownerScope: input.owner.scope,
              listingStatus: "draft",
              listingUpdatedAt: now,
              createdAt: now,
            });
            uow.create("marketplace_version", {
              id: versionId,
              listingId,
              version: input.version,
              status: "draft",
              publishedAt: null,
              createdAt: now,
            });

            return {
              listingId,
              slug: input.slug,
              version: input.version,
              created: true,
            } satisfies MarketplaceDraftResult;
          })
          .build();
      },

      addDraftVersion: function (rawInput: unknown) {
        const input = marketplaceAddDraftVersionInputSchema.parse(rawInput);
        const slug = marketplaceListingSlug(input.listingId);
        const versionId = marketplaceVersionId({
          listingId: input.listingId,
          version: input.version,
        });

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.listingId)),
              )
              .findFirst("marketplace_version", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", versionId)),
              )
              .find("marketplace_listing_owner", (b) =>
                b.whereIndex("idx_marketplace_listing_owner_listingId_ownerKey", (eb) =>
                  eb("listingId", "=", input.listingId),
                ),
              ),
          )
          .mutate(({ uow, retrieveResult: [listing, existingVersion, owners] }) => {
            if (!listing) {
              throw new MarketplaceListingNotFoundError(slug);
            }
            assertOwnerOwnsListing(owners, input.owner.scope, slug);

            if (existingVersion) {
              return {
                listingId: input.listingId,
                slug,
                version: input.version,
                created: false,
              } satisfies MarketplaceDraftResult;
            }

            const now = uow.now();
            uow.create("marketplace_version", {
              id: versionId,
              listingId: input.listingId,
              version: input.version,
              status: "draft",
              publishedAt: null,
              createdAt: now,
            });
            uow.update("marketplace_listing", listing.id, (b) =>
              b.set({ publisherName: input.owner.publisherName, updatedAt: now }).check(),
            );
            for (const ownership of owners) {
              uow.update("marketplace_listing_owner", ownership.id, (b) =>
                b.set({ listingUpdatedAt: now }).check(),
              );
            }

            return {
              listingId: input.listingId,
              slug,
              version: input.version,
              created: true,
            } satisfies MarketplaceDraftResult;
          })
          .build();
      },

      updateListing: function (rawInput: unknown) {
        const input = marketplaceUpdateListingInputSchema.parse(rawInput);
        const slug = marketplaceListingSlug(input.listingId);

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.listingId)),
              )
              .find("marketplace_listing_owner", (b) =>
                b.whereIndex("idx_marketplace_listing_owner_listingId_ownerKey", (eb) =>
                  eb("listingId", "=", input.listingId),
                ),
              ),
          )
          .mutate(({ uow, retrieveResult: [listing, owners] }): MarketplaceListingUpdateResult => {
            if (!listing) {
              throw new MarketplaceListingNotFoundError(slug);
            }
            assertOwnerOwnsListing(owners, input.owner.scope, slug);

            const { category, ...metadata } = input.metadata;
            const now = uow.now();
            uow.update("marketplace_listing", listing.id, (b) =>
              b
                .set({
                  metadata,
                  category,
                  publisherName: input.owner.publisherName,
                  updatedAt: now,
                })
                .check(),
            );
            for (const ownership of owners) {
              uow.update("marketplace_listing_owner", ownership.id, (b) =>
                b.set({ listingUpdatedAt: now }).check(),
              );
            }

            return { listingId: input.listingId, slug, ...input.metadata };
          })
          .build();
      },

      publishVersion: function (rawInput: unknown) {
        const input = marketplacePublishVersionInputSchema.parse(rawInput);
        const slug = marketplaceListingSlug(input.listingId);
        const versionId = marketplaceVersionId({
          listingId: input.listingId,
          version: input.version,
        });

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.listingId)),
              )
              .findFirst("marketplace_version", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", versionId)),
              )
              .find("marketplace_listing_owner", (b) =>
                b.whereIndex("idx_marketplace_listing_owner_listingId_ownerKey", (eb) =>
                  eb("listingId", "=", input.listingId),
                ),
              ),
          )
          .mutate(({ uow, retrieveResult: [listing, version, owners] }) => {
            if (!listing) {
              throw new MarketplaceListingNotFoundError(slug);
            }
            assertOwnerOwnsListing(owners, input.owner.scope, slug);
            if (!version) {
              throw new MarketplaceVersionNotFoundError(slug, input.version);
            }

            if (version.status === "published") {
              if (listing.status === "published") {
                return {
                  listingId: input.listingId,
                  slug,
                  version: input.version,
                  published: false,
                } satisfies MarketplacePublishVersionResult;
              }

              const now = uow.now();
              uow.update("marketplace_listing", listing.id, (b) =>
                b
                  .set({
                    publisherName: input.owner.publisherName,
                    status: "published",
                    updatedAt: now,
                  })
                  .check(),
              );
              for (const ownership of owners) {
                uow.update("marketplace_listing_owner", ownership.id, (b) =>
                  b.set({ listingStatus: "published", listingUpdatedAt: now }).check(),
                );
              }
              return {
                listingId: input.listingId,
                slug,
                version: input.version,
                published: true,
              } satisfies MarketplacePublishVersionResult;
            }

            if (
              listing.latestPublishedVersion !== null &&
              compareMarketplaceVersions(input.version, listing.latestPublishedVersion) <= 0
            ) {
              throw new MarketplaceVersionTransitionError(slug, input.version);
            }

            const now = uow.now();
            uow.update("marketplace_version", version.id, (b) =>
              b
                .set({
                  status: "published",
                  publishedAt: now,
                })
                .check(),
            );
            uow.update("marketplace_listing", listing.id, (b) =>
              b
                .set({
                  publisherName: input.owner.publisherName,
                  status: "published",
                  latestPublishedVersion: input.version,
                  // A draft version has no files, so the listing has no pictures to show.
                  media: MARKETPLACE_NO_MEDIA,
                  publishedAt: now,
                  updatedAt: now,
                })
                .check(),
            );
            for (const ownership of owners) {
              uow.update("marketplace_listing_owner", ownership.id, (b) =>
                b.set({ listingStatus: "published", listingUpdatedAt: now }).check(),
              );
            }

            return {
              listingId: input.listingId,
              slug,
              version: input.version,
              published: true,
            } satisfies MarketplacePublishVersionResult;
          })
          .build();
      },

      planPackagePublish: function (rawIntent: MarketplacePackagePublishIntent) {
        const { release: intent } = rawIntent;
        assertMarketplaceAcceptsOwner(config.scope, intent.owner, intent.slug);
        const versionId = marketplaceVersionId({
          listingId: intent.listingId,
          version: intent.version,
        });
        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", intent.listingId)),
              )
              .findFirst("marketplace_version", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", versionId)),
              ),
          )
          .transformRetrieve(([listing, version]) =>
            planMarketplacePackagePublication(rawIntent, listing, version),
          )
          .build();
      },

      beginPackagePublish: function (request: MarketplacePackagePublishRequest) {
        const { workflowInstanceId } = request;
        const { release: intent } = request.intent;
        const { slug } = intent;
        assertMarketplaceAcceptsOwner(config.scope, intent.owner, slug);
        const versionId = marketplaceVersionId({
          listingId: intent.listingId,
          version: intent.version,
        });
        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", intent.listingId)),
              )
              .findFirst("marketplace_version", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", versionId)),
              )
              .find("marketplace_listing_owner", (b) =>
                b.whereIndex("idx_marketplace_listing_owner_listingId_ownerKey", (eb) =>
                  eb("listingId", "=", intent.listingId),
                ),
              ),
          )
          .mutate(
            ({ uow, retrieveResult: [listing, version, owners] }): "publishing" | "published" => {
              if (listing?.status === "archived") {
                throw new MarketplaceListingArchivedError(slug);
              }
              if (listing) {
                assertOwnerOwnsListing(owners, intent.owner.scope, slug);
              }
              const currentPublish = version?.publish;
              if (version && currentPublish?.workflowInstanceId === workflowInstanceId) {
                if (currentPublish.state === "failed") {
                  uow.update("marketplace_version", version.id, (b) =>
                    b.set({ publish: { ...currentPublish, state: "publishing" } }).check(),
                  );
                  return "publishing";
                }
                return currentPublish.state;
              }
              if (
                (version?.id.version ?? null) !== request.expectedVersionRevision ||
                version?.publish?.state === "publishing"
              ) {
                throw new MarketplacePublicationConflictError(
                  "Marketplace release changed after publication was prepared. Submit a new publication.",
                );
              }
              planMarketplacePackagePublication(request.intent, listing, version);
              const now = uow.now();
              if (!listing) {
                const { category, ...metadata } = intent.metadata;
                uow.checkAbsent("marketplace_listing", "primary", { id: intent.listingId });
                uow.create(
                  "marketplace_listing",
                  {
                    id: intent.listingId,
                    publisherName: intent.owner.publisherName,
                    metadata,
                    category,
                    status: "draft",
                    latestPublishedVersion: null,
                    publishedAt: null,
                    createdAt: now,
                    updatedAt: now,
                  },
                  { retryOnUniqueConflict: ({ error }) => error.kind === "unique" },
                );
                uow.create("marketplace_listing_owner", {
                  id: intent.listingId,
                  listingId: intent.listingId,
                  ownerKey: marketplaceOwnerKey(intent.owner.scope),
                  ownerScope: intent.owner.scope,
                  listingStatus: "draft",
                  listingUpdatedAt: now,
                  createdAt: now,
                });
              }
              const publish: MarketplaceVersionPublishState = {
                state: "publishing",
                workflowInstanceId,
                snapshotId: intent.snapshotId,
              };
              if (version) {
                uow.update("marketplace_version", version.id, (b) => b.set({ publish }).check());
              } else {
                uow.checkAbsent("marketplace_version", "primary", { id: versionId });
                uow.create(
                  "marketplace_version",
                  {
                    id: versionId,
                    listingId: intent.listingId,
                    version: intent.version,
                    status: "draft",
                    publishedAt: null,
                    createdAt: now,
                    publish,
                  },
                  { retryOnUniqueConflict: ({ error }) => error.kind === "unique" },
                );
              }
              return "publishing";
            },
          )
          .build();
      },

      failPackagePublish: function (input: {
        listingId: string;
        version: string;
        workflowInstanceId: string;
      }) {
        const versionId = marketplaceVersionId(input);
        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow.findFirst("marketplace_version", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", versionId)),
            ),
          )
          .mutate(({ uow, retrieveResult: [version] }) => {
            const publish = version?.publish;
            if (
              version &&
              publish?.workflowInstanceId === input.workflowInstanceId &&
              publish.state === "publishing"
            ) {
              uow.update("marketplace_version", version.id, (b) =>
                b.set({ publish: { ...publish, state: "failed" } }).check(),
              );
            }
          })
          .build();
      },

      completePackagePublish: function (request: MarketplacePackagePublishRequest) {
        const { release: intent } = request.intent;
        const { version: requestedVersion, slug } = intent;
        const versionId = marketplaceVersionId({
          listingId: intent.listingId,
          version: requestedVersion,
        });
        const publish: MarketplaceVersionPublishState = {
          state: "published",
          workflowInstanceId: request.workflowInstanceId,
          snapshotId: intent.snapshotId,
        };
        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", intent.listingId)),
              )
              .findFirst("marketplace_version", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", versionId)),
              )
              .find("marketplace_listing_owner", (b) =>
                b.whereIndex("idx_marketplace_listing_owner_listingId_ownerKey", (eb) =>
                  eb("listingId", "=", intent.listingId),
                ),
              ),
          )
          .mutate(({ uow, retrieveResult: [listing, version, owners] }) => {
            if (
              !version ||
              version.publish?.workflowInstanceId !== request.workflowInstanceId ||
              version.publish.state === "failed"
            ) {
              throw new MarketplacePublicationConflictError(
                "Marketplace release changed after publication was prepared. Submit a new publication.",
              );
            }
            if (version.publish.state === "published") {
              return;
            }
            if (!listing) {
              throw new MarketplaceListingNotFoundError(slug);
            }
            if (listing.status === "archived") {
              throw new MarketplaceListingArchivedError(slug);
            }
            assertOwnerOwnsListing(owners, intent.owner.scope, slug);
            const now = uow.now();
            const { category, ...metadata } = intent.metadata;
            const isLatest =
              !listing.latestPublishedVersion ||
              compareMarketplaceVersions(requestedVersion, listing.latestPublishedVersion) >= 0;
            uow.update("marketplace_listing", listing.id, (b) =>
              b
                .set({
                  ...(isLatest
                    ? {
                        publisherName: intent.owner.publisherName,
                        metadata,
                        media: intent.media,
                        category,
                        latestPublishedVersion: requestedVersion,
                      }
                    : {}),
                  status: "published",
                  publishedAt: listing.publishedAt ?? now,
                  updatedAt: now,
                })
                .check(),
            );
            for (const owner of owners) {
              uow.update("marketplace_listing_owner", owner.id, (b) =>
                b.set({ listingStatus: "published", listingUpdatedAt: now }).check(),
              );
            }
            uow.update("marketplace_version", version.id, (b) =>
              b
                .set({ publish, status: "published", publishedAt: version.publishedAt ?? now })
                .check(),
            );
          })
          .build();
      },

      archiveListing: function (rawInput: unknown) {
        const input = marketplaceArchiveListingInputSchema.parse(rawInput);
        const slug = marketplaceListingSlug(input.listingId);

        return this.serviceTx(marketplaceFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("marketplace_listing", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.listingId)),
              )
              .find("marketplace_listing_owner", (b) =>
                b.whereIndex("idx_marketplace_listing_owner_listingId_ownerKey", (eb) =>
                  eb("listingId", "=", input.listingId),
                ),
              ),
          )
          .mutate(({ uow, retrieveResult: [listing, owners] }) => {
            if (!listing) {
              throw new MarketplaceListingNotFoundError(slug);
            }
            assertOwnerOwnsListing(owners, input.ownerScope, slug);
            if (listing.status === "archived") {
              return {
                listingId: input.listingId,
                slug,
                archived: false,
              } satisfies MarketplaceArchiveResult;
            }

            const now = uow.now();
            uow.update("marketplace_listing", listing.id, (b) =>
              b.set({ status: "archived", updatedAt: now }).check(),
            );
            for (const ownership of owners) {
              uow.update("marketplace_listing_owner", ownership.id, (b) =>
                b.set({ listingStatus: "archived", listingUpdatedAt: now }).check(),
              );
            }
            return {
              listingId: input.listingId,
              slug,
              archived: true,
            } satisfies MarketplaceArchiveResult;
          })
          .build();
      },
    }),
  )
  .build();
