// External identities bound to users. Read when a workflow acts for an external sender.
type IdentityCodemodeProvider = {
  /**
   * Resolve an active external identity binding so the workflow can choose its internal user.
   * Requires `identity.resolve`.
   * @remarks Read-only.
   */
  resolveExternal(input: IdentityResolveExternalInput): Promise<IdentityResolveExternalOutput>;
  /**
   * List external identities bound to users in the current scope, active and revoked, ordered by source, type, and id.
   * Requires `identity.read`.
   * @remarks Read-only.
   */
  listExternal(input: IdentityListExternalInput): Promise<IdentityListExternalOutput>;
};
declare const identity: IdentityCodemodeProvider;

type IdentityResolveExternalInput = {
  source: string;
  type: string;
  id: string;
};
type IdentityResolveExternalOutput = {
  userId: string;
} | null;
type IdentityListExternalInput = {
  limit?: number;
  cursor?: string;
};
type IdentityListExternalOutput = {
  bindings: {
    id: string;
    source: string;
    type: string;
    externalId: string;
    userId: string;
    verifiedByClaimId: string;
    status: "active" | "revoked";
    /** ISO 8601 datetime string. */
    boundAt: string;
    revokedAt: string | null;
  }[];
  nextCursor: string | null;
};
