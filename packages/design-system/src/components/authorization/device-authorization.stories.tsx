import type { ReactNode } from "react";

import { Button } from "../controls/button";
import { StandalonePage, StandalonePageAccount } from "../layout/standalone-page";
import { AuthorizationDecision } from "./authorization-decision";
import { DeviceAuthorizationOutcome, DeviceAuthorizationReview } from "./device-authorization";

export default { title: "Authorization/Device sign-in", parameters: { frame: "page" } };

const email = "ada@example.com";
const authorizedApplicationsHref = "/backoffice/settings/authorized-applications";

// Backoffice frames these screens with its standalone page and the site's footer.
function DevicePage({ headerAction, children }: { headerAction: string; children: ReactNode }) {
  return (
    <StandalonePage
      headerEnd={
        <StandalonePageAccount
          email={email}
          signOut={
            <Button variant="ghost" type="button">
              {headerAction}
            </Button>
          }
        />
      }
      footer={
        <footer className="border-t border-[color:var(--bo-border)] px-space-500 py-space-200 text-xs text-[var(--bo-muted-2)]">
          © 2026 ReJot
        </footer>
      }
    >
      {children}
    </StandalonePage>
  );
}

function Review({
  name,
  clientName,
  permissions,
  error,
  pending,
}: {
  name: string | null;
  clientName: string;
  permissions: Parameters<typeof DeviceAuthorizationReview>[0]["permissions"];
  error: string | null;
  pending: boolean;
}) {
  return (
    <DevicePage headerAction="Use another account">
      <DeviceAuthorizationReview
        account={{ name, email }}
        clientName={clientName}
        userCode="WDJB-MJHT"
        permissions={permissions}
        error={error}
        decision={
          <form
            onSubmit={(event) => {
              event.preventDefault();
            }}
          >
            <AuthorizationDecision
              approveLabel="Approve sign-in"
              pendingLabel="Updating…"
              pending={pending}
            />
          </form>
        }
        authorizedApplicationsHref={authorizedApplicationsHref}
      />
    </DevicePage>
  );
}

const leywayCliPermissions = [
  {
    scope: "backoffice",
    description: "Act as you in your workspace and every organization you belong to",
  },
  { scope: "offline_access", description: "Stay signed in until you revoke it" },
  { scope: "openid", description: "See your name and email address" },
];

export function LeywayCli() {
  return (
    <Review
      name="Ada Lovelace"
      clientName="Leyway CLI"
      permissions={leywayCliPermissions}
      error={null}
      pending={false}
    />
  );
}

export function ThirdPartyApplication() {
  return (
    <Review
      name="Ada Lovelace"
      clientName="Bookkeeping"
      permissions={[
        { scope: "backoffice", description: "Act as you in organizations that installed its app" },
        { scope: "openid", description: "See your name and email address" },
        { scope: "ledger:write", description: null },
      ]}
      error={null}
      pending={false}
    />
  );
}

export function WithoutName() {
  return (
    <Review
      name={null}
      clientName="Leyway CLI"
      permissions={leywayCliPermissions}
      error={null}
      pending={false}
    />
  );
}

export function Approving() {
  return (
    <Review
      name="Ada Lovelace"
      clientName="Leyway CLI"
      permissions={leywayCliPermissions}
      error={null}
      pending
    />
  );
}

export function NotUpdated() {
  return (
    <Review
      name="Ada Lovelace"
      clientName="Leyway CLI"
      permissions={leywayCliPermissions}
      error="The device code has expired."
      pending={false}
    />
  );
}

export function Denied() {
  return (
    <DevicePage headerAction="Sign out">
      <DeviceAuthorizationOutcome
        tone="muted"
        icon="x"
        title="Sign-in denied"
        description="Leyway CLI was not signed in and received no access. You can close this page."
        action={null}
      />
    </DevicePage>
  );
}

export function SwitchingAccount() {
  return (
    <DevicePage headerAction="Sign out">
      <DeviceAuthorizationOutcome
        tone="muted"
        icon="log-out"
        title="Start the sign-in again"
        description={`Opening this request linked it to ${email}, so it was cancelled. Sign out, sign in with the account you want, then start the sign-in again on your device.`}
        action={
          <Button variant="accent" type="button">
            Sign out
          </Button>
        }
      />
    </DevicePage>
  );
}

export function LinkExpired() {
  return (
    <DevicePage headerAction="Go to dashboard">
      <DeviceAuthorizationOutcome
        tone="failed"
        icon="alert-triangle"
        title="This sign-in link no longer works"
        description="This device authorization request is invalid or expired. Start the sign-in again on your device for a new code."
        action={null}
      />
    </DevicePage>
  );
}
