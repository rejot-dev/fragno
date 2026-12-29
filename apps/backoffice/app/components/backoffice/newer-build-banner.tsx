import { backofficePageColumnClassName } from "@leyway/design-system/navigation/tab-header";
import { useSyncExternalStore } from "react";

import { $supersededByNewerBuild } from "@/fragno/lofi/browser-replica";

function notSuperseded() {
  return false;
}

/**
 * Asks for a reload once another tab opened a newer build of Leyway: this page's views stopped
 * updating, and it reads its data again only once it loads the new build.
 */
export function NewerBuildBanner() {
  const superseded = useSyncExternalStore(
    (listener) => $supersededByNewerBuild.listen(listener),
    () => $supersededByNewerBuild.get(),
    notSuperseded,
  );
  if (!superseded) {
    return null;
  }
  return (
    <aside role="status" data-tone="waiting" className="bo-status-tone bo-status-surface border-b">
      {/* Shares the page column, so the note starts where the page's tabs do. */}
      <div
        className={`${backofficePageColumnClassName} flex flex-wrap items-center gap-x-space-150 gap-y-space-050 px-pane py-space-100 text-xs leading-5`}
      >
        <p className="min-w-0 flex-1 text-[var(--bo-fg)]">
          <span className="font-semibold">Leyway was updated in another tab.</span> This page no
          longer shows new activity until you reload it. If it still does not after a reload, close
          Leyway&rsquo;s other tabs.
        </p>
        <button
          type="button"
          onClick={() => {
            window.location.reload();
          }}
          className="shrink-0 font-semibold underline-offset-2 hover:underline"
        >
          Reload
        </button>
      </div>
    </aside>
  );
}
