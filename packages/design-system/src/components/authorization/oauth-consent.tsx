import type { ReactNode } from "react";

import { AuthorizationScreen } from "../layout/authorization-screen";
import { AuthorizationRevokeHint } from "./authorization-decision";

/**
 * An OAuth client, such as an MCP client, asking for access to the signed-in person's account:
 * the scopes and resources it requests and where approval returns to.
 */
export function OAuthConsentReview({
  request,
  grantSummary,
  error,
  decision,
  authorizedApplicationsHref,
}: {
  request: {
    clientId: string;
    clientName: string;
    userEmail: string;
    scopes: readonly string[];
    redirectUri: string;
    resources: readonly string[];
    claimsRequest: string | null;
  };
  /** What approving the requested scopes allows, in words. */
  grantSummary: string;
  error: string | null;
  /** The form that submits the decision, usually around an `AuthorizationDecision`. */
  decision: ReactNode;
  authorizedApplicationsHref: string;
}) {
  return (
    <AuthorizationScreen
      title="Authorize application"
      description={`${request.clientName} is requesting access to your account.`}
      eyebrow="Leyway OAuth"
    >
      <div className="space-y-space-150">
        <p className="text-sm text-[var(--bo-muted)]">
          Signed in as <strong className="text-[var(--bo-fg)]">{request.userEmail}</strong>
        </p>
        <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-150">
          <p className="text-[11px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
            Requested OAuth scopes
          </p>
          <ul className="mt-space-100 space-y-space-050 text-sm text-[var(--bo-fg)]">
            {request.scopes.map((scope) => (
              <li key={scope} className="font-mono">
                {scope}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-sm leading-6 text-pretty text-[var(--bo-muted)]">{grantSummary}</p>
        {request.resources.length > 0 ? (
          <div className="text-xs text-[var(--bo-muted)]">
            <p>Requested resources</p>
            <ul className="mt-space-050 space-y-space-050 font-mono break-all">
              {request.resources.map((resource) => (
                <li key={resource}>{resource}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {request.claimsRequest !== null ? (
          <div className="text-xs text-[var(--bo-muted)]">
            <p>Additional OIDC claims request</p>
            <pre className="mt-space-050 break-all whitespace-pre-wrap">
              {request.claimsRequest}
            </pre>
          </div>
        ) : null}
        <dl className="space-y-space-100 text-xs text-[var(--bo-muted)]">
          <div>
            <dt>Client ID</dt>
            <dd className="mt-space-050 font-mono break-all">{request.clientId}</dd>
          </div>
          <div>
            <dt>Return to</dt>
            <dd className="mt-space-050 break-all">{request.redirectUri}</dd>
          </div>
        </dl>
        {error === null ? null : (
          <p role="alert" className="text-sm text-[var(--bo-failed)]">
            {error}
          </p>
        )}
        {decision}
        <AuthorizationRevokeHint
          lead="Review or revoke this authorization in"
          authorizedApplicationsHref={authorizedApplicationsHref}
        />
      </div>
    </AuthorizationScreen>
  );
}

/** A consent request that cannot be reviewed, such as an expired or tampered one. */
export function OAuthConsentUnavailable({ message }: { message: string }) {
  return (
    <AuthorizationScreen
      title="Authorization unavailable"
      description="Return to the application and start a new login."
      eyebrow="Leyway OAuth"
    >
      <p role="alert" className="text-sm text-[var(--bo-failed)]">
        {message}
      </p>
    </AuthorizationScreen>
  );
}
