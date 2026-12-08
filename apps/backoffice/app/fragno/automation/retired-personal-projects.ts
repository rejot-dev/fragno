import type {
  BackofficeContextScope,
  BackofficeUserContextScope,
} from "@fragno-dev/backoffice-api/v0/shared/scope";

/**
 * Personal workspaces owned projects until projects became an organization's alone. Events and
 * route outcomes stored before still name those projects, though no current scope can; reads find
 * the personal workspace that owned them here, or `null` for any current scope.
 */
export function retiredPersonalProjectOwner(
  scope: BackofficeContextScope,
): BackofficeUserContextScope | null {
  // Stored scopes are cast rather than parsed, so the retired shape arrives typed as a current one.
  const stored = scope as unknown as { kind: string; owner?: { kind: string } };
  return stored.kind === "project" && stored.owner?.kind === "user"
    ? (stored.owner as unknown as BackofficeUserContextScope)
    : null;
}
