import type { ReactNode } from "react";

import { Surface } from "../layout/surface";
import { AppPreviewComingUpPanel, AppPreviewRecentActivityPanel } from "./app-preview-pages";
import { AppPreviewShell } from "./app-preview-shell";

// Empty panels show no times, so any moment will do.
const NOW = 0;

/**
 * A page shown while someone sets up their account: their app as it will open, an empty dashboard
 * in their personal workspace, still and blurred behind a card holding the page, with who is signed
 * in at its foot. The app cannot open yet, as setting up decides where its data is kept, so the
 * picture stands in for it: it cannot be focused or clicked, and assistive technology skips it.
 */
export function AppSetupPage({ account, children }: { account: ReactNode; children: ReactNode }) {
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
            topBar={{
              scope: {
                label: "Personal",
                value: "Your workspace",
                tile: { mark: { kind: "icon", icon: "user" }, color: { kind: "primary" } },
                menu: null,
              },
              project: { value: null, menu: null },
              open: null,
            }}
            destination="Dashboard"
            tabs={[
              { label: "Overview", active: true },
              { label: "Activity", active: false },
              { label: "Workflows", active: false },
              { label: "Map", active: false },
            ]}
            tabsTrailing={null}
            drawer={{ open: false, draft: "", conversation: null }}
            focus="none"
            overlay={null}
          >
            <AppPreviewComingUpPanel entries={[]} now={NOW} />
            <AppPreviewRecentActivityPanel activity={[]} now={NOW} />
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
