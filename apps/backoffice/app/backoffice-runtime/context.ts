import {
  automationActorsSchema,
  type AutomationActors,
} from "@fragno-dev/backoffice-api/v0/automation";
import {
  type BackofficeAllocation,
  storedBackofficeAllocationSchema,
  UNALLOCATED,
} from "@fragno-dev/backoffice-api/v0/shared/allocation";
import {
  type BackofficeContextScope,
  backofficeContextScopeSchema,
  backofficeOrganizationScopeSchema,
  backofficeUserScopeSchema,
} from "@fragno-dev/backoffice-api/v0/shared/scope";
import { z } from "zod";

import { AUTOMATION_SYSTEM_INITIATOR } from "@/fragno/automation/actors";

import type {
  BackofficeInternalServiceAuthorityRole,
  BackofficeUserAuthority,
} from "./authority-roles";

export const backofficeContextScopeLabel = (scope: BackofficeContextScope): string => {
  switch (scope.kind) {
    case "system":
      return "System";
    case "org":
      return scope.orgId;
    case "user":
      return scope.userId;
    case "app":
      return `${backofficeContextScopeLabel(scope.owner)} / ${scope.appId}`;
    case "project":
      return `${backofficeContextScopeLabel(scope.owner)} / ${scope.projectId}`;
    default:
      throw new Error("Unsupported Backoffice context scope kind.", {
        cause: scope satisfies never,
      });
  }
};

/**
 * Short-lived user authority established by authenticating a Backoffice JWT request. Its
 * administered member is the other user whose personal scope the request names, verified by the
 * request's execution boundary to belong to an organization this user owns or administers.
 */
export type BackofficeVerifiedRequestAuthority = BackofficeUserAuthority &
  Readonly<{
    kind: "verified-request-authority";
    expiresAtEpochMs: number;
    scopeRestriction: BackofficeContextScope | null;
  }>;

export const backofficeVerifiedRequestAuthoritySchema: z.ZodType<BackofficeVerifiedRequestAuthority> =
  z.strictObject({
    kind: z.literal("verified-request-authority"),
    userId: z.string().min(1),
    personalScope: backofficeUserScopeSchema.nullable(),
    role: z.enum(["user", "admin"]),
    organization: backofficeOrganizationScopeSchema.nullable(),
    administeredMember: backofficeUserScopeSchema.nullable(),
    expiresAtEpochMs: z.number().int().positive(),
    scopeRestriction: backofficeContextScopeSchema.nullable(),
  });

/**
 * Deferred execution persists provenance, never a request's authority snapshot. Its allocation
 * labels the usage of the work and everything that follows from it; see `BackofficeAllocation`.
 */
export type BackofficeDeferredExecution = {
  kind: "deferred";
  scope: BackofficeContextScope;
  scopeRestriction: BackofficeContextScope | null;
  actors: AutomationActors;
  allocation: BackofficeAllocation;
};

/** Request authority is required and cannot be combined with delegated actors. */
export type BackofficeRequestExecution = {
  kind: "request";
  scope: BackofficeContextScope;
  actors: AutomationActors & {
    principal: { scope: "internal"; type: "user"; id: string; role: "principal" };
    delegation: [];
  };
  userAuthority: BackofficeVerifiedRequestAuthority;
  allocation: BackofficeAllocation;
};

export type BackofficeExecutionContext = BackofficeRequestExecution | BackofficeDeferredExecution;

/** Deferred execution retains scope ceilings and provenance, never request authority. */
export const backofficeDeferredExecutionSchema = z.strictObject({
  kind: z.literal("deferred"),
  scope: backofficeContextScopeSchema,
  scopeRestriction: backofficeContextScopeSchema.nullable(),
  actors: automationActorsSchema,
  // Executions deferred before allocations existed, such as saved work, carry none.
  allocation: storedBackofficeAllocationSchema,
}) satisfies z.ZodType<BackofficeDeferredExecution>;

/** Validates execution variants when crossing a serialized trust boundary. */
export const backofficeExecutionContextSchema: z.ZodType<BackofficeExecutionContext> =
  z.discriminatedUnion("kind", [
    backofficeDeferredExecutionSchema,
    z.strictObject({
      kind: z.literal("request"),
      scope: backofficeContextScopeSchema,
      actors: automationActorsSchema.and(
        z.object({
          principal: z.strictObject({
            scope: z.literal("internal"),
            type: z.literal("user"),
            id: z.string().min(1),
            role: z.literal("principal"),
          }),
          delegation: z.tuple([]),
        }),
      ),
      userAuthority: backofficeVerifiedRequestAuthoritySchema,
      allocation: storedBackofficeAllocationSchema,
    }),
  ]);

/** Scope ceilings survive deferral even though request snapshots and token expiry do not. */
export function backofficeExecutionScopeRestriction(
  execution: BackofficeExecutionContext,
): BackofficeContextScope | null {
  return execution.kind === "request"
    ? execution.userAuthority.scopeRestriction
    : execution.scopeRestriction;
}

/** Scheduling retains the caller's scope ceiling, but resolves user and delegate permissions live. */
export function deferBackofficeExecution(
  execution: BackofficeExecutionContext,
): BackofficeDeferredExecution {
  return {
    kind: "deferred",
    scope: execution.scope,
    actors: execution.actors,
    scopeRestriction: backofficeExecutionScopeRestriction(execution),
    allocation: execution.allocation,
  };
}

export const BACKOFFICE_SYSTEM_ACTORS = {
  initiator: AUTOMATION_SYSTEM_INITIATOR,
  principal: null,
  delegation: [],
} as const satisfies AutomationActors;

const BACKOFFICE_INTERACTIVE_INITIATOR = {
  scope: "internal",
  type: "backoffice",
  id: "interactive",
  role: "initiator",
} as const satisfies AutomationActors["initiator"];

/** Names a user for deferred work; permissions are resolved from current identity state. */
export function createBackofficeUserExecution({
  scope,
  userId,
}: {
  scope: BackofficeContextScope;
  userId: string;
}): BackofficeDeferredExecution {
  return {
    kind: "deferred",
    scope,
    scopeRestriction: null,
    actors: {
      initiator: BACKOFFICE_INTERACTIVE_INITIATOR,
      principal: { scope: "internal", type: "user", id: userId, role: "principal" },
      delegation: [],
    },
    allocation: UNALLOCATED,
  };
}

/** Only authentication boundaries may construct a verified request execution. */
export function createBackofficeRequestExecution({
  scope,
  verifiedRequestAuthority,
}: {
  scope: BackofficeContextScope;
  verifiedRequestAuthority: BackofficeUserAuthority &
    Readonly<{
      expiresAt: Date;
      scopeRestriction: BackofficeContextScope | null;
    }>;
}): BackofficeRequestExecution {
  const { expiresAt, ...authority } = verifiedRequestAuthority;
  return {
    kind: "request",
    scope,
    actors: {
      initiator: BACKOFFICE_INTERACTIVE_INITIATOR,
      principal: {
        scope: "internal",
        type: "user",
        id: authority.userId,
        role: "principal",
      },
      delegation: [],
    },
    userAuthority: {
      kind: "verified-request-authority",
      ...authority,
      expiresAtEpochMs: expiresAt.getTime(),
    },
    allocation: UNALLOCATED,
  };
}

/** Creates principal-free provenance for a trusted Backoffice system operation. */
export const createBackofficeSystemExecution = (
  scope: BackofficeContextScope,
): BackofficeDeferredExecution => ({
  kind: "deferred",
  scope,
  scopeRestriction: null,
  actors: BACKOFFICE_SYSTEM_ACTORS,
  allocation: UNALLOCATED,
});

/** Creates trusted provenance for an internal service operating as the current principal. */
export const createBackofficeServiceExecution = ({
  scope,
  service,
}: {
  scope: BackofficeContextScope;
  service: { type: BackofficeInternalServiceAuthorityRole; id: string };
}): BackofficeDeferredExecution => ({
  kind: "deferred",
  scope,
  scopeRestriction: null,
  actors: {
    initiator: AUTOMATION_SYSTEM_INITIATOR,
    principal: {
      scope: "internal",
      type: service.type,
      id: service.id,
      role: "principal",
    },
    delegation: [],
  },
  allocation: UNALLOCATED,
});
