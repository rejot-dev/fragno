import { z } from "zod";

import type { BackofficeApiOperation } from "../api";
import { organizationMembershipRecordSchema, organizationRecordSchema } from "./organization";
import { ACTION_HINTS } from "./shared/action-hints";
import { directoryPageInputSchema } from "./shared/pagination";
import { BACKOFFICE_PERMISSION } from "./shared/permissions";

/** The signed-in user's own profile; it never describes another user. */
const accountProfileSchema = z
  .lazy(() =>
    z.strictObject({
      userId: z.string().min(1),
      name: z.string(),
      email: z.string().min(1),
      emailVerified: z.boolean(),
      systemRole: z.enum(["user", "admin"]),
    }),
  )
  .meta({ id: "AccountProfile" });
export type AccountProfile = z.output<typeof accountProfileSchema>;

/** A pending invitation addressed to the signed-in user's email. */
const accountInvitationRecordSchema = z
  .lazy(() =>
    z.strictObject({
      invitationId: z.string().min(1),
      organization: organizationRecordSchema,
      roles: z.array(z.string().min(1)).min(1),
      expiresAt: z.iso.datetime(),
    }),
  )
  .meta({ id: "AccountInvitationRecord" });
export type AccountInvitationRecord = z.output<typeof accountInvitationRecordSchema>;

/** User-facing authorizations contain no access tokens, refresh tokens, or client secrets. */
export const oauthConsentPageSchema = z
  .lazy(() =>
    z.object({
      consents: z.array(
        z.object({
          id: z.string(),
          clientId: z.string(),
          clientName: z.string(),
          scopes: z.array(z.string()),
          resources: z.array(z.string()),
          requestedUserInfoClaims: z.array(z.string()),
          createdAt: z.string(),
          updatedAt: z.string(),
        }),
      ),
      nextCursor: z.string().nullable(),
      hasNextPage: z.boolean(),
    }),
  )
  .meta({ id: "OAuthConsentPage" });
export type OAuthConsentPage = z.output<typeof oauthConsentPageSchema>;

/** Account operations act on the calling user only; no operation can target another account. */
export const accountOperations = {
  "account.me": {
    description: "Read your own Backoffice account profile.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.account.read],
    input: z.void(),
    output: accountProfileSchema,
  },
  "account.profile.update": {
    description: "Change the display name on your own Backoffice account.",
    hints: ACTION_HINTS.replaces,
    permissions: [BACKOFFICE_PERMISSION.account.manage],
    input: z.lazy(() => z.strictObject({ name: z.string().trim().min(1) })),
    output: accountProfileSchema,
  },
  "account.orgs.list": {
    description: "List the organizations you belong to and your roles in each.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.account.read],
    input: z.void(),
    output: z.lazy(() =>
      z.strictObject({ organizations: z.array(organizationMembershipRecordSchema) }),
    ),
  },
  "account.invitations.list": {
    description: "List pending, unexpired organization invitations addressed to your email.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.account.read],
    input: z.void(),
    output: z.lazy(() => z.strictObject({ invitations: z.array(accountInvitationRecordSchema) })),
  },
  "account.invitations.accept": {
    description: "Accept a pending organization invitation addressed to your email.",
    hints: ACTION_HINTS.ensures,
    permissions: [BACKOFFICE_PERMISSION.account.manage],
    input: z.lazy(() => z.strictObject({ invitationId: z.string().trim().min(1) })),
    output: organizationMembershipRecordSchema,
  },
  "account.orgs.leave": {
    description:
      "Leave an organization you belong to, which ends its owners' and admins' access to your personal workspace, and its managing organization's. An organization's only owner cannot leave it, unless another organization manages it.",
    hints: ACTION_HINTS.replaces,
    permissions: [BACKOFFICE_PERMISSION.account.manage],
    input: z.lazy(() => z.strictObject({ organizationSlug: z.string().trim().min(1) })),
    output: organizationRecordSchema,
  },
  "account.applications.list": {
    description:
      "List OAuth applications you have authorized and their granted scopes, using cursor pagination. Never exposes tokens.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.account.read],
    input: directoryPageInputSchema,
    output: oauthConsentPageSchema,
  },
} satisfies Record<string, BackofficeApiOperation>;
