import type { ReactNode } from "react";

import { LandingHeader } from "./landing-header";

/**
 * A Backoffice page outside its shell, such as setting up an account or approving a sign-in: the
 * public pages' header with whatever the page shows at its end, the page's body, and its footer.
 */
export function StandalonePage({
  headerEnd,
  footer,
  children,
}: {
  headerEnd: ReactNode;
  footer: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-backoffice-root
      className="relative isolate flex min-h-screen flex-col bg-[var(--bo-bg)] text-[var(--bo-fg)]"
    >
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(0deg,rgba(var(--bo-overlay),0.96),rgba(var(--bo-overlay),0.96)),linear-gradient(90deg,rgba(var(--bo-grid),0.45)_1px,transparent_1px),linear-gradient(0deg,rgba(var(--bo-grid),0.45)_1px,transparent_1px)] bg-[size:100%_100%,28px_28px,28px_28px]" />
      <LandingHeader startsOverDark={false} nav={{ end: headerEnd }} />
      <main className="flex flex-1 flex-col">{children}</main>
      {footer}
    </div>
  );
}

/** Who is signed in, with the control that signs them out, for a standalone page's header. */
export function StandalonePageAccount({ email, signOut }: { email: string; signOut: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-space-100 text-sm">
      <p className="min-w-0 truncate text-[var(--bo-muted)]">
        {/* A phone's header keeps room for the address and the sign-out control. */}
        <span className="max-sm:sr-only">Signed in as </span>
        <span className="font-semibold text-[var(--bo-fg)]">{email}</span>
      </p>
      <div className="shrink-0">{signOut}</div>
    </div>
  );
}
