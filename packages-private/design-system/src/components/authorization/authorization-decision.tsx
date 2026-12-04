import { Link } from "react-router";

import { Button } from "../controls/button";

/**
 * Approve and deny for an approval screen. They submit `intent=approve` or `intent=deny` through
 * the form the caller wraps them in, which owns where the decision goes.
 */
export function AuthorizationDecision({
  approveLabel,
  pendingLabel,
  pending,
}: {
  approveLabel: string;
  pendingLabel: string;
  pending: boolean;
}) {
  return (
    <div className="flex flex-col gap-space-100 sm:flex-row">
      <Button variant="accent" type="submit" name="intent" value="approve" disabled={pending}>
        {pending ? pendingLabel : approveLabel}
      </Button>
      <Button variant="secondary" type="submit" name="intent" value="deny" disabled={pending}>
        Deny
      </Button>
    </div>
  );
}

/** Where an approval can be undone later. */
export function AuthorizationRevokeHint({
  lead,
  authorizedApplicationsHref,
}: {
  lead: string;
  authorizedApplicationsHref: string;
}) {
  return (
    <p className="text-xs leading-5 text-[var(--bo-muted-2)]">
      {lead}{" "}
      <Link
        to={authorizedApplicationsHref}
        className="underline underline-offset-4 hover:text-[var(--bo-fg)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--bo-accent)]"
      >
        Settings → Authorized applications
      </Link>
      .
    </p>
  );
}
