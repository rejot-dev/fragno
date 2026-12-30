import { z } from "zod";

import type { BackofficeApiOperation } from "../api";
import { ACTION_HINTS } from "./shared/action-hints";
import { BACKOFFICE_PERMISSION } from "./shared/permissions";

export const externalIdentitySchema = z.lazy(() =>
  z.strictObject({
    scope: z.literal("external"),
    source: z.string().trim().min(1),
    type: z.string().trim().min(1),
    id: z.string().trim().min(1),
  }),
);

const createClaimInputSchema = z.lazy(() =>
  z.strictObject({
    ttlMinutes: z.number().int().positive().optional(),
  }),
);

const identityClaimRecordSchema = z.lazy(() =>
  z.object({
    url: z.string().trim().min(1),
    otpId: z.string().trim().min(1),
    externalId: z.string().trim().min(1),
    code: z.string().trim().min(1),
    actor: externalIdentitySchema,
    type: z.string().trim().min(1).optional(),
    expiresAt: z.string().trim().min(1).optional(),
  }),
);

export const otpOperations = {
  "otp.identity.create-claim": {
    description: "Create a short-lived identity claim URL for the trusted external initiator.",
    hints: ACTION_HINTS.adds,
    permissions: [BACKOFFICE_PERMISSION.otp.create],
    input: createClaimInputSchema,
    output: identityClaimRecordSchema,
  },
} satisfies Record<string, BackofficeApiOperation>;
