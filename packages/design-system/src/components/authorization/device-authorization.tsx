import type { ReactNode } from "react";

import { Callout } from "../feedback/callout";
import type { BackofficeStatusTone } from "../feedback/status-tone";
import { Icon, type IconName } from "../icon";
import { Surface } from "../layout/surface";
import { AuthorizationRevokeHint } from "./authorization-decision";

/** What approving lets the application do; a scope without a description shows its name. */
export type DeviceAuthorizationPermission = { scope: string; description: string | null };

/**
 * The body of a device sign-in review, such as the CLI's: who is signing in, the code to match
 * against the device, and what the application may do once approved.
 */
export function DeviceAuthorizationReview({
  account,
  clientName,
  userCode,
  permissions,
  error,
  decision,
  authorizedApplicationsHref,
}: {
  /** `name` is null for people who never gave one. */
  account: { name: string | null; email: string };
  clientName: string;
  userCode: string;
  permissions: readonly DeviceAuthorizationPermission[];
  error: string | null;
  /** The form that submits the decision, usually around an `AuthorizationDecision`. */
  decision: ReactNode;
  authorizedApplicationsHref: string;
}) {
  const displayName = account.name ?? account.email;
  return (
    <DeviceColumn>
      <DeviceHeading
        title={`Sign in to ${clientName}?`}
        description={`${clientName} on another device is asking to sign in to your account.`}
      />
      <Surface variant="screen" element="section" aria-label="Sign-in request">
        <div className="flex items-center gap-space-100 p-space-150">
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-[6px] bg-[var(--primary)] text-base font-semibold text-[var(--primary-foreground)]"
          >
            {displayName.charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0">
            <DeviceCaption>Signing in as</DeviceCaption>
            <p className="mt-space-025 truncate text-base font-semibold text-[var(--bo-fg)]">
              {displayName}
            </p>
            {account.name === null ? null : (
              <p className="truncate text-sm text-[var(--bo-muted)]">{account.email}</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-x-space-200 gap-y-space-100 border-t border-[color:var(--bo-border)] p-space-150">
          <div>
            <DeviceCaption>Code</DeviceCaption>
            <p className="mt-space-050 font-mono text-2xl tracking-[0.18em] text-[var(--bo-fg)] tabular-nums">
              {userCode}
            </p>
          </div>
          <p className="max-w-56 text-xs leading-5 text-pretty text-[var(--bo-muted)]">
            Check that it matches the code on your device.
          </p>
        </div>
        <div className="border-t border-[color:var(--bo-border)] p-space-150">
          <DeviceCaption>{`${clientName} will be able to`}</DeviceCaption>
          <ul className="mt-space-100 space-y-space-100 text-sm text-[var(--bo-fg)]">
            {permissions.map(({ scope, description }) => (
              <li key={scope} className="flex gap-space-100">
                <Icon
                  name="check"
                  className="mt-space-025 size-4 shrink-0 text-[var(--bo-accent-text)]"
                  strokeWidth={2.25}
                />
                {description ?? <span className="font-mono">{scope}</span>}
              </li>
            ))}
          </ul>
        </div>
      </Surface>
      <Callout tone="waiting" title="Only approve your own sign-in">
        Anyone can send you a sign-in link. If you did not just start this sign-in yourself, deny
        this request.
      </Callout>
      {error === null ? null : (
        <Callout tone="failed" title="Request not updated">
          {error}
        </Callout>
      )}
      {decision}
      <AuthorizationRevokeHint
        lead="Review or revoke access in"
        authorizedApplicationsHref={authorizedApplicationsHref}
      />
    </DeviceColumn>
  );
}

/** How a device sign-in ended, or why it cannot go on, with what to do next. */
export function DeviceAuthorizationOutcome({
  tone,
  icon,
  title,
  description,
  action,
}: {
  tone: BackofficeStatusTone;
  icon: IconName;
  title: string;
  description: string;
  action: ReactNode;
}) {
  return (
    <DeviceColumn>
      <span
        data-tone={tone}
        className="bo-status-tone bo-status-surface flex size-11 items-center justify-center rounded-full border"
      >
        <Icon name={icon} className="size-5" strokeWidth={2.25} />
      </span>
      <DeviceHeading title={title} description={description} />
      {action === null ? null : <div>{action}</div>}
    </DeviceColumn>
  );
}

function DeviceColumn({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-space-200 px-space-200 py-space-400">
      {children}
    </div>
  );
}

function DeviceHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="space-y-space-100">
      <h1 className="text-3xl leading-tight font-semibold text-balance">{title}</h1>
      <p className="text-sm leading-6 text-pretty text-[var(--bo-muted)]">{description}</p>
    </div>
  );
}

function DeviceCaption({ children }: { children: ReactNode }) {
  return (
    <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">{children}</p>
  );
}
