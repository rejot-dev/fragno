import { isDeepStrictEqual } from "node:util";

import type {
  AppActionsDeclaration,
  AppBranding,
  AppMemberReach,
  AppTrust,
  BackofficeApp,
  BackofficeAppLookupInput,
} from "@leyway/api/v0/apps";
import {
  backofficeProvisioningPermissionSchema,
  type BackofficeProvisioningPermission,
} from "@leyway/api/v0/provisioning";
import type { AppPublisher } from "@leyway/api/v0/publishing";
import type { BackofficePermissionRequirement } from "@leyway/api/v0/shared/permissions";

import { defineFragment } from "@fragno-dev/core";
import { decodeCursor, withDatabase } from "@fragno-dev/db";

import { knownBackofficePermissions } from "@/backoffice-runtime/stored-permissions";

import type {
  BackofficeAppActionsPublishInput,
  BackofficeAppActionsUpdateInput,
  BackofficeAppActionsUpdateResult,
  BackofficeAppOAuthClientLookupInput,
  BackofficeAppPage,
  BackofficeAppPageInput,
  BackofficeAppPermissionsUpdateInput,
  BackofficeAppPermissionsUpdateResult,
  BackofficeAppPublishersUpdateInput,
  BackofficeAppPublishersUpdateResult,
  BackofficeAppPublishing,
  BackofficeAppRegistrationInput,
  BackofficeAppRegistrationResult,
  BackofficeAppSlugLookupInput,
  BackofficeAppTrustUpdateInput,
  BackofficeAppTrustUpdateResult,
} from "./contracts";
import { BackofficeAppDomainError } from "./errors";
import { appPermissionsEqual } from "./permissions";
import { appsFragmentSchema } from "./schema";

type StoredAppTrust = {
  trust: AppTrust["kind"];
  /** Trust set before a provisioning permission was removed still names it. */
  provisioningPermissions: BackofficeProvisioningPermission[] | null;
  branding: AppBranding | null;
};

/**
 * Removed provisioning permissions allow nothing, so reading stored trust drops them instead of
 * failing, as `knownBackofficePermissions` does for stored grants.
 */
function knownProvisioningPermissions(
  permissions: readonly string[],
): BackofficeProvisioningPermission[] {
  return permissions.filter(
    (permission): permission is BackofficeProvisioningPermission =>
      backofficeProvisioningPermissionSchema.safeParse(permission).success,
  );
}

function toStoredAppTrust(trust: AppTrust): StoredAppTrust {
  return trust.kind === "first-party"
    ? {
        trust: "first-party",
        provisioningPermissions: trust.provisioningPermissions,
        branding: trust.branding,
      }
    : { trust: "third-party", provisioningPermissions: null, branding: null };
}

/**
 * An app made first-party before branding existed has none, and stays third-party until an
 * administrator sets its trust again: Backoffice's sign-in cannot speak in an unnamed app's name.
 */
function toAppTrust(stored: StoredAppTrust): AppTrust {
  return stored.trust === "first-party" && stored.branding !== null
    ? {
        kind: "first-party",
        provisioningPermissions: knownProvisioningPermissions(stored.provisioningPermissions ?? []),
        branding: stored.branding,
      }
    : { kind: "third-party" };
}

/** Provisioning permissions are a set, so their order does not matter. */
function appTrustsEqual(left: AppTrust, right: AppTrust): boolean {
  if (left.kind === "third-party" || right.kind === "third-party") {
    return left.kind === right.kind;
  }
  return (
    left.provisioningPermissions.length === right.provisioningPermissions.length &&
    left.provisioningPermissions.every((permission) =>
      right.provisioningPermissions.includes(permission),
    ) &&
    isDeepStrictEqual(left.branding, right.branding)
  );
}

function toBackofficeApp(
  app: {
    id: { externalId: string };
    slug: string | null;
    oauthClientId: string;
    requestedPermissions: BackofficePermissionRequirement[];
    requestedMemberReach: AppMemberReach["kind"];
    actions: AppActionsDeclaration | null;
    actionsRevision: number;
    createdAt: Date;
  } & StoredAppTrust,
): BackofficeApp {
  return {
    id: app.id.externalId,
    slug: app.slug ?? app.id.externalId,
    oauthClientId: app.oauthClientId,
    requestedPermissions: knownBackofficePermissions(app.requestedPermissions),
    requestedMemberReach: { kind: app.requestedMemberReach },
    actions: app.actions ?? { kind: "none" },
    actionsRevision: app.actionsRevision,
    trust: toAppTrust(app),
    createdAt: app.createdAt.toISOString(),
  };
}

/** Publishers are a set, so their order does not matter. */
function appPublishersEqual(left: readonly AppPublisher[], right: readonly AppPublisher[]) {
  return (
    left.length === right.length &&
    left.every((publisher) => right.some((other) => isDeepStrictEqual(publisher, other)))
  );
}

/**
 * What a publisher may not change about an app's actions, which administrators decide: where they
 * are sent, since Backoffice sends signed requests there and hands back the answers, and whether
 * later revisions apply without installations' approval, which a publisher may keep or drop but
 * never start. Null when the change is the publisher's to make.
 */
function reservedActionsChange(
  current: AppActionsDeclaration,
  next: AppActionsDeclaration,
): string | null {
  if (next.kind === "none") {
    return null;
  }
  if (current.kind === "none") {
    return "Only a Leyway administrator gives an app an action endpoint.";
  }
  if (next.endpointUrl !== current.endpointUrl) {
    return `Only a Leyway administrator moves an app's action endpoint; publish the declaration with endpointUrl ${current.endpointUrl}.`;
  }
  if (next.changeApproval === "automatic" && current.changeApproval !== "automatic") {
    return "Only a Leyway administrator lets an app's action changes apply without installations' approval; publish the declaration with changeApproval installation.";
  }
  return null;
}

type StoredApp = { id: { externalId: string }; slug: string | null };

/**
 * The app a slug addresses: the one registered with it, or an app registered before slugs whose ID
 * serves as its slug.
 */
function appAddressedBy<T extends StoredApp>(bySlug: T | null, byId: T | null): T | null {
  return bySlug ?? (byId?.slug === null ? byId : null);
}

function assertSlugAvailable(
  slug: string,
  holders: readonly (StoredApp | null)[],
  registering: StoredApp | null,
) {
  const holder = holders.find(
    (app) => app !== null && app.id.externalId !== registering?.id.externalId,
  );
  if (holder) {
    throw new BackofficeAppDomainError(
      "APP_SLUG_TAKEN",
      `Backoffice app slug '${slug}' is already taken; choose another slug.`,
    );
  }
}

function decodeAppRegistryCursor(input: BackofficeAppPageInput) {
  if (input.cursor === null) {
    return undefined;
  }
  try {
    const cursor = decodeCursor(input.cursor);
    if (
      // Fragno normalizes the built-in primary index name in serialized cursors.
      cursor.indexName !== "_primary" ||
      cursor.orderDirection !== "asc" ||
      cursor.pageSize !== input.pageSize ||
      typeof cursor.indexValues.id !== "string"
    ) {
      throw new Error("Cursor does not match the app registry query.");
    }
    return cursor;
  } catch {
    throw new BackofficeAppDomainError(
      "APP_CURSOR_INVALID",
      "Backoffice app registry cursor is invalid.",
    );
  }
}

/**
 * Slugs are immutable. Action declarations change only through updateAppActions, or a trusted
 * publisher's publishAppActions, which bump the revision that installations approve; requested
 * permissions only through updateAppPermissions, trust only through updateAppTrust, and
 * publishers only through updateAppPublishers.
 */
export const appsFragmentDefinition = defineFragment("apps")
  .extend(withDatabase(appsFragmentSchema))
  .providesBaseService(({ defineService }) =>
    defineService({
      registerApp: function (input: BackofficeAppRegistrationInput) {
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("app", (b) =>
                b.whereIndex("idx_app_oauthClientId", (eb) =>
                  eb("oauthClientId", "=", input.oauthClientId),
                ),
              )
              .findFirst("app", (b) =>
                b.whereIndex("idx_app_slug", (eb) => eb("slug", "=", input.slug)),
              )
              // An app registered before slugs answers to its ID, so its ID is taken as a slug.
              .findFirst("app", (b) => b.whereIndex("primary", (eb) => eb("id", "=", input.slug))),
          )
          .mutate(
            ({
              uow,
              retrieveResult: [existing, bySlug, byId],
            }): BackofficeAppRegistrationResult => {
              if (existing) {
                if (existing.slug !== null && existing.slug !== input.slug) {
                  throw new BackofficeAppDomainError(
                    "APP_REGISTRATION_CONFLICT",
                    `Backoffice app OAuth client is already registered as app#${existing.slug}; slugs never change.`,
                  );
                }
                if (
                  !appPermissionsEqual(existing.requestedPermissions, input.requestedPermissions)
                ) {
                  throw new BackofficeAppDomainError(
                    "APP_REGISTRATION_CONFLICT",
                    "Backoffice app OAuth client is already registered with different requested permissions; change them with admin.apps.update-permissions.",
                  );
                }
                if (existing.requestedMemberReach !== input.requestedMemberReach.kind) {
                  throw new BackofficeAppDomainError(
                    "APP_REGISTRATION_CONFLICT",
                    "Backoffice app OAuth client is already registered with a different member reach; change it with admin.apps.update-permissions.",
                  );
                }
                if (!isDeepStrictEqual(existing.actions ?? { kind: "none" }, input.actions)) {
                  throw new BackofficeAppDomainError(
                    "APP_REGISTRATION_CONFLICT",
                    "Backoffice app OAuth client is already registered with different actions; change them with admin.apps.update-actions.",
                  );
                }
                if (!appTrustsEqual(toAppTrust(existing), input.trust)) {
                  throw new BackofficeAppDomainError(
                    "APP_REGISTRATION_CONFLICT",
                    "Backoffice app OAuth client is already registered with a different trust; change it with admin.apps.update-trust.",
                  );
                }
                if (existing.slug === null) {
                  // Naming an app registered before slugs is its one slug change.
                  assertSlugAvailable(input.slug, [bySlug, byId], existing);
                  uow.checkAbsent("app", "idx_app_slug", { slug: input.slug });
                  uow.update("app", existing.id, (b) => b.set({ slug: input.slug }).check());
                }
                return { appId: existing.id.externalId, created: false };
              }
              assertSlugAvailable(input.slug, [bySlug, byId], null);
              uow.checkAbsent("app", "idx_app_oauthClientId", {
                oauthClientId: input.oauthClientId,
              });
              uow.checkAbsent("app", "idx_app_slug", { slug: input.slug });
              const { trust, requestedMemberReach, ...registration } = input;
              const id = uow.create(
                "app",
                {
                  ...registration,
                  requestedMemberReach: requestedMemberReach.kind,
                  ...toStoredAppTrust(trust),
                },
                {
                  // A retry reads the concurrent registration and reports it.
                  retryOnUniqueConflict: ({ error }) =>
                    error.columns?.length === 1 &&
                    (error.columns[0] === "oauthClientId" || error.columns[0] === "slug"),
                },
              );
              return { appId: id.externalId, created: true };
            },
          )
          .build();
      },

      updateAppActions: function (input: BackofficeAppActionsUpdateInput) {
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow.findFirst("app", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", input.appId)),
            ),
          )
          .mutate(({ uow, retrieveResult: [app] }): BackofficeAppActionsUpdateResult => {
            if (!app) {
              throw new BackofficeAppDomainError("APP_NOT_FOUND", "Backoffice app was not found.");
            }
            if (isDeepStrictEqual(app.actions ?? { kind: "none" }, input.actions)) {
              return { actionsRevision: app.actionsRevision, changed: false };
            }
            const actionsRevision = app.actionsRevision + 1;
            uow.update("app", app.id, (b) =>
              b.set({ actions: input.actions, actionsRevision }).check(),
            );
            return { actionsRevision, changed: true };
          })
          .build();
      },

      /** As updateAppActions, for a trusted publisher, which never makes the changes administrators keep. */
      publishAppActions: function (input: BackofficeAppActionsPublishInput) {
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow.findFirst("app", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", input.appId)),
            ),
          )
          .mutate(({ uow, retrieveResult: [app] }): BackofficeAppActionsUpdateResult => {
            if (!app) {
              throw new BackofficeAppDomainError("APP_NOT_FOUND", "Backoffice app was not found.");
            }
            const current = app.actions ?? { kind: "none" };
            if (isDeepStrictEqual(current, input.actions)) {
              return { actionsRevision: app.actionsRevision, changed: false };
            }
            const reserved = reservedActionsChange(current, input.actions);
            if (reserved !== null) {
              throw new BackofficeAppDomainError("APP_ACTIONS_CHANGE_RESERVED", reserved);
            }
            const actionsRevision = app.actionsRevision + 1;
            uow.update("app", app.id, (b) =>
              b.set({ actions: input.actions, actionsRevision }).check(),
            );
            return { actionsRevision, changed: true };
          })
          .build();
      },

      /**
       * A third-party installation stores its own grants and member reach, so changing the request
       * never widens one.
       */
      updateAppPermissions: function (input: BackofficeAppPermissionsUpdateInput) {
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow.findFirst("app", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", input.appId)),
            ),
          )
          .mutate(({ uow, retrieveResult: [app] }): BackofficeAppPermissionsUpdateResult => {
            if (!app) {
              throw new BackofficeAppDomainError("APP_NOT_FOUND", "Backoffice app was not found.");
            }
            if (
              appPermissionsEqual(app.requestedPermissions, input.requestedPermissions) &&
              app.requestedMemberReach === input.requestedMemberReach.kind
            ) {
              return { changed: false };
            }
            uow.update("app", app.id, (b) =>
              b
                .set({
                  requestedPermissions: input.requestedPermissions,
                  requestedMemberReach: input.requestedMemberReach.kind,
                })
                .check(),
            );
            return { changed: true };
          })
          .build();
      },

      updateAppTrust: function (input: BackofficeAppTrustUpdateInput) {
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow.findFirst("app", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", input.appId)),
            ),
          )
          .mutate(({ uow, retrieveResult: [app] }): BackofficeAppTrustUpdateResult => {
            if (!app) {
              throw new BackofficeAppDomainError("APP_NOT_FOUND", "Backoffice app was not found.");
            }
            if (appTrustsEqual(toAppTrust(app), input.trust)) {
              return { changed: false };
            }
            uow.update("app", app.id, (b) => b.set(toStoredAppTrust(input.trust)).check());
            return { changed: true };
          })
          .build();
      },

      updateAppPublishers: function (input: BackofficeAppPublishersUpdateInput) {
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow.findFirst("app", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", input.appId)),
            ),
          )
          .mutate(({ uow, retrieveResult: [app] }): BackofficeAppPublishersUpdateResult => {
            if (!app) {
              throw new BackofficeAppDomainError("APP_NOT_FOUND", "Backoffice app was not found.");
            }
            if (appPublishersEqual(app.publishers ?? [], input.publishers)) {
              return { changed: false };
            }
            uow.update("app", app.id, (b) => b.set({ publishers: input.publishers }).check());
            return { changed: true };
          })
          .build();
      },

      listFirstPartyOAuthClientIds: function () {
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow.find("app", (b) =>
              b.whereIndex("idx_app_trust", (eb) => eb("trust", "=", "first-party")),
            ),
          )
          .transformRetrieve(([apps]): string[] =>
            apps
              .filter((app) => toAppTrust(app).kind === "first-party")
              .map(({ oauthClientId }) => oauthClientId),
          )
          .build();
      },

      getApp: function (input: BackofficeAppLookupInput) {
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow.findFirst("app", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", input.appId)),
            ),
          )
          .transformRetrieve(([app]): BackofficeApp | null => (app ? toBackofficeApp(app) : null))
          .build();
      },

      getAppByOAuthClientId: function (input: BackofficeAppOAuthClientLookupInput) {
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow.findFirst("app", (b) =>
              b.whereIndex("idx_app_oauthClientId", (eb) =>
                eb("oauthClientId", "=", input.oauthClientId),
              ),
            ),
          )
          .transformRetrieve(([app]): BackofficeApp | null => (app ? toBackofficeApp(app) : null))
          .build();
      },

      getAppBySlug: function (input: BackofficeAppSlugLookupInput) {
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("app", (b) =>
                b.whereIndex("idx_app_slug", (eb) => eb("slug", "=", input.slug)),
              )
              .findFirst("app", (b) => b.whereIndex("primary", (eb) => eb("id", "=", input.slug))),
          )
          .transformRetrieve(([bySlug, byId]): BackofficeApp | null => {
            const app = appAddressedBy(bySlug, byId);
            return app ? toBackofficeApp(app) : null;
          })
          .build();
      },

      getAppPublishing: function (input: BackofficeAppSlugLookupInput) {
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow
              .findFirst("app", (b) =>
                b.whereIndex("idx_app_slug", (eb) => eb("slug", "=", input.slug)),
              )
              .findFirst("app", (b) => b.whereIndex("primary", (eb) => eb("id", "=", input.slug))),
          )
          .transformRetrieve(([bySlug, byId]): BackofficeAppPublishing | null => {
            const app = appAddressedBy(bySlug, byId);
            return app ? { app: toBackofficeApp(app), publishers: app.publishers ?? [] } : null;
          })
          .build();
      },

      listApps: function (input: BackofficeAppPageInput) {
        const cursor = decodeAppRegistryCursor(input);
        return this.serviceTx(appsFragmentSchema)
          .retrieve((uow) =>
            uow.findWithCursor("app", (b) => {
              const query = b
                .whereIndex("primary")
                .orderByIndex("primary", "asc")
                .pageSize(input.pageSize);
              return cursor ? query.after(cursor) : query;
            }),
          )
          .transformRetrieve(
            ([page]): BackofficeAppPage => ({
              apps: page.items.map((app) => ({
                ...toBackofficeApp(app),
                publishers: app.publishers ?? [],
              })),
              nextCursor: page.cursor?.encode() ?? null,
              hasNextPage: page.hasNextPage,
            }),
          )
          .build();
      },
    }),
  )
  .build();
