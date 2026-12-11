import {
  type BackofficeApp,
  type BackofficeAppLookupInput,
  backofficeAppSchema,
} from "@leyway/api/v0/apps";
import {
  appActionsDeclarationSchema,
  appMemberReachSchema,
  appPermissionsSchema,
  appSlugSchema,
  appTrustSchema,
  backofficeAppLookupInputSchema,
} from "@leyway/api/v0/apps";
import {
  type AppPublisher,
  appActionsPublishInputSchema,
  appPublisherSchema,
  appPublishersSchema,
} from "@leyway/api/v0/publishing";
import { isPrincipalOnlyPermission } from "@leyway/api/v0/shared/permissions";
import { z } from "zod";

import type { BackofficeAppOperationResult } from "./errors";

/** An app would never receive a principal-only permission, so asking for one is a mistake. */
const requestedAppPermissionsSchema = z.lazy(() =>
  appPermissionsSchema.superRefine((permissions, ctx) => {
    for (const permission of permissions.filter(isPrincipalOnlyPermission)) {
      ctx.addIssue({
        code: "custom",
        message: `Apps cannot hold '${permission.namespace}.${permission.permission}'; only people acting directly do.`,
      });
    }
  }),
);

/** Registers an already-provisioned OAuth client; Auth owns its identity and metadata. */
export const backofficeAppRegistrationInputSchema = z.strictObject({
  slug: appSlugSchema,
  oauthClientId: z.string().min(1).max(191),
  requestedPermissions: requestedAppPermissionsSchema,
  requestedMemberReach: appMemberReachSchema,
  actions: appActionsDeclarationSchema,
  trust: appTrustSchema,
});
export type BackofficeAppRegistrationInput = z.infer<typeof backofficeAppRegistrationInputSchema>;

/** Replaces an app's action declaration; installations approve the new revision unless automatic. */
export const backofficeAppActionsUpdateInputSchema = z.lazy(() =>
  backofficeAppLookupInputSchema._zod.innerType.extend({ actions: appActionsDeclarationSchema }),
);
export type BackofficeAppActionsUpdateInput = z.infer<typeof backofficeAppActionsUpdateInputSchema>;

/** An unchanged declaration keeps its revision, so repeating an update needs no new approval. */
export const backofficeAppActionsUpdateResultSchema = z.strictObject({
  actionsRevision: z.number().int().positive(),
  changed: z.boolean(),
});
export type BackofficeAppActionsUpdateResult = z.infer<
  typeof backofficeAppActionsUpdateResultSchema
>;

/**
 * Replaces what an app asks installations for: permissions, and whether organizations' installations
 * reach members' personal workspaces. A first-party app's installations follow it; a third-party
 * app's keep the access their owner approved.
 */
export const backofficeAppPermissionsUpdateInputSchema = z.lazy(() =>
  backofficeAppLookupInputSchema._zod.innerType.extend({
    requestedPermissions: requestedAppPermissionsSchema,
    requestedMemberReach: appMemberReachSchema,
  }),
);
export type BackofficeAppPermissionsUpdateInput = z.infer<
  typeof backofficeAppPermissionsUpdateInputSchema
>;

export const backofficeAppPermissionsUpdateResultSchema = z.strictObject({ changed: z.boolean() });
export type BackofficeAppPermissionsUpdateResult = z.infer<
  typeof backofficeAppPermissionsUpdateResultSchema
>;

/** Trust is set in place, like actions and requested permissions. */
export const backofficeAppTrustUpdateInputSchema = z.lazy(() =>
  backofficeAppLookupInputSchema._zod.innerType.extend({ trust: appTrustSchema }),
);
export type BackofficeAppTrustUpdateInput = z.infer<typeof backofficeAppTrustUpdateInputSchema>;

export const backofficeAppTrustUpdateResultSchema = z.strictObject({ changed: z.boolean() });
export type BackofficeAppTrustUpdateResult = z.infer<typeof backofficeAppTrustUpdateResultSchema>;

/** Who may publish the app is set in place, like its trust. */
export const backofficeAppPublishersUpdateInputSchema = z.lazy(() =>
  backofficeAppLookupInputSchema._zod.innerType.extend({ publishers: appPublishersSchema }),
);
export type BackofficeAppPublishersUpdateInput = z.infer<
  typeof backofficeAppPublishersUpdateInputSchema
>;

export const backofficeAppPublishersUpdateResultSchema = z.strictObject({ changed: z.boolean() });
export type BackofficeAppPublishersUpdateResult = z.infer<
  typeof backofficeAppPublishersUpdateResultSchema
>;

/**
 * A publisher replaces the app's actions as an administrator would, except that it never adds or
 * moves their endpoint, nor makes later revisions apply without installations' approval.
 */
export const backofficeAppActionsPublishInputSchema = z.lazy(() =>
  backofficeAppLookupInputSchema._zod.innerType.extend(
    appActionsPublishInputSchema._zod.innerType.shape,
  ),
);
export type BackofficeAppActionsPublishInput = z.infer<
  typeof backofficeAppActionsPublishInputSchema
>;

/** The app a publishing request names, with the publishers it trusts. */
export type BackofficeAppPublishing = { app: BackofficeApp; publishers: AppPublisher[] };

/** Auth resolves the app behind a verified OAuth client; the client ID is never caller-chosen. */
export const backofficeAppOAuthClientLookupInputSchema = z.strictObject({
  oauthClientId: z.string().min(1).max(191),
});
export type BackofficeAppOAuthClientLookupInput = z.infer<
  typeof backofficeAppOAuthClientLookupInputSchema
>;

/** Integration addresses name apps by slug; the registry resolves it to the app. */
export const backofficeAppSlugLookupInputSchema = z.strictObject({ slug: appSlugSchema });
export type BackofficeAppSlugLookupInput = z.infer<typeof backofficeAppSlugLookupInputSchema>;

/** Registration returns the transaction-resolved identity, not unresolved database timestamps. */
export const backofficeAppRegistrationResultSchema = z.strictObject({
  appId: z.string().min(1),
  created: z.boolean(),
});
export type BackofficeAppRegistrationResult = z.infer<typeof backofficeAppRegistrationResultSchema>;

/** Registry pagination is ascending by app identity, with an explicit bounded page size. */
export const backofficeAppPageInputSchema = z.strictObject({
  pageSize: z.number().int().min(1).max(100),
  cursor: z.string().min(1).nullable(),
});
export type BackofficeAppPageInput = z.infer<typeof backofficeAppPageInputSchema>;

/**
 * App listings contain registrations, never OAuth credentials or organization grants. Who may
 * publish an app is for administrators, so only their listing includes it.
 */
export const backofficeAppPageSchema = z.strictObject({
  apps: z.array(
    z.lazy(() =>
      backofficeAppSchema._zod.innerType.extend({ publishers: z.array(appPublisherSchema) }),
    ),
  ),
  nextCursor: z.string().nullable(),
  hasNextPage: z.boolean(),
});
export type BackofficeAppPage = z.infer<typeof backofficeAppPageSchema>;

/** Singleton registry commands; callers must establish Auth identity and publisher authority. */
export type BackofficeAppsCommands = {
  registerApp(
    input: BackofficeAppRegistrationInput,
  ): Promise<BackofficeAppOperationResult<BackofficeAppRegistrationResult>>;
  updateAppActions(
    input: BackofficeAppActionsUpdateInput,
  ): Promise<BackofficeAppOperationResult<BackofficeAppActionsUpdateResult>>;
  updateAppPermissions(
    input: BackofficeAppPermissionsUpdateInput,
  ): Promise<BackofficeAppOperationResult<BackofficeAppPermissionsUpdateResult>>;
  updateAppTrust(
    input: BackofficeAppTrustUpdateInput,
  ): Promise<BackofficeAppOperationResult<BackofficeAppTrustUpdateResult>>;
  updateAppPublishers(
    input: BackofficeAppPublishersUpdateInput,
  ): Promise<BackofficeAppOperationResult<BackofficeAppPublishersUpdateResult>>;
  publishAppActions(
    input: BackofficeAppActionsPublishInput,
  ): Promise<BackofficeAppOperationResult<BackofficeAppActionsUpdateResult>>;
  /** Auth hides and protects the OAuth consents of these clients. */
  listFirstPartyOAuthClientIds(): Promise<string[]>;
  getApp(input: BackofficeAppLookupInput): Promise<BackofficeApp | null>;
  getAppByOAuthClientId(input: BackofficeAppOAuthClientLookupInput): Promise<BackofficeApp | null>;
  getAppBySlug(input: BackofficeAppSlugLookupInput): Promise<BackofficeApp | null>;
  getAppPublishing(input: BackofficeAppSlugLookupInput): Promise<BackofficeAppPublishing | null>;
  listApps(input: BackofficeAppPageInput): Promise<BackofficeAppOperationResult<BackofficeAppPage>>;
};
