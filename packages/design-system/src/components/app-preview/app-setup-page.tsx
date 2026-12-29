import { type ReactNode, useState } from "react";

import { ClientOnly } from "../client-only";
import { Surface } from "../layout/surface";
import { APP_PREVIEW_NEW_DASHBOARD_TABS, appPreviewPersonalTopBar } from "./app-preview-chrome";
import { AppPreviewAddPageMenu, AppPreviewNewDashboard } from "./app-preview-pages";
import { AppPreviewShell } from "./app-preview-shell";

/**
 * A page shown while someone sets up their account: their app as it will open, the new dashboard
 * of their personal workspace, still and blurred behind a card holding the page, with who is signed
 * in at its foot. The app cannot open yet, as setting up decides where its data is kept, so the
 * picture stands in for it: it cannot be focused or clicked, and assistive technology skips it.
 * `personName` is who its greeting welcomes.
 */
export function AppSetupPage({
  personName,
  account,
  children,
}: {
  personName: string;
  account: ReactNode;
  children: ReactNode;
}) {
  // Read once, so the greeting holds still behind the card. The server's clock and time zone are
  // not the person's, so only the browser draws what depends on them.
  const [now] = useState(() => Date.now());
  return (
    <div
      data-backoffice-root
      className="relative isolate min-h-screen bg-[var(--bo-bg)] text-[var(--bo-fg)]"
    >
      <div inert aria-hidden="true" className="fixed inset-0 -z-10 overflow-hidden">
        {/* Never narrower than a small desktop, so a phone shows a corner of the app rather than
            a crushed one. */}
        <div className="h-full min-w-[1000px] blur-[3px]">
          <AppPreviewShell
            topBar={appPreviewPersonalTopBar()}
            destination="Dashboard"
            tabs={APP_PREVIEW_NEW_DASHBOARD_TABS}
            tabsTrailing={<AppPreviewAddPageMenu />}
            drawer={{ open: false, draft: "", conversation: null, composer: null }}
            focus="none"
            overlay={null}
          >
            <ClientOnly>
              <AppPreviewNewDashboard
                now={now}
                personName={personName}
                organization={null}
                connections={0}
              />
            </ClientOnly>
          </AppPreviewShell>
        </div>
        {/* Dims the app as the dialog backdrop does, so the card is what reads. */}
        <div className="absolute inset-0 bg-[rgba(15,23,42,0.28)]" />
      </div>
      <main className="flex min-h-screen items-center justify-center p-space-200">
        <Surface variant="screen" element="div" className="flex w-full max-w-xl flex-col">
          <div className="p-card">{children}</div>
          <div className="border-t border-[color:var(--bo-border)] bg-[var(--bo-sidebar-bg)] px-card py-space-200">
            {account}
          </div>
        </Surface>
      </main>
    </div>
  );
}
