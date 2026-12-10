import type { ReactNode } from "react";

import { backofficePageColumnClassName } from "../navigation/tab-header";

/**
 * The head of an agent's page, under the breadcrumb that leads back to the agents: who the agent
 * is and what it is doing. `actions` end it, such as the toggle that shows its profile on narrow
 * screens.
 */
export function AgentDetailHeader({
  mark,
  displayName,
  listing,
  status,
  actions,
}: {
  /** Its face or monogram. */
  mark: ReactNode;
  displayName: string;
  /**
   * What it is listed as, such as "Assistant" or its category, "Finance", and who keeps it; null
   * until they are known.
   */
  listing: { group: string; maintainer: string } | null;
  /** Its status lights or last activity; null until they are known. */
  status: ReactNode | null;
  actions: ReactNode | null;
}) {
  return (
    // The divider spans the page; the content keeps to the page's column, padded as a page's body.
    <header className="flex-none border-b border-[color:var(--bo-border)]">
      <div
        className={`${backofficePageColumnClassName} flex items-center gap-space-150 px-space-150 py-space-200 sm:px-space-200`}
      >
        {mark}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold tracking-[-0.02em] text-[var(--bo-fg)]">
            {displayName}
          </h1>
          {listing === null ? null : (
            <p className="truncate text-sm text-[var(--bo-muted-2)]">
              {listing.group}
              <span aria-hidden="true" className="mx-space-100 text-[var(--bo-border-strong)]">
                /
              </span>
              {listing.maintainer}
            </p>
          )}
        </div>
        {status === null ? null : (
          <div className="hidden shrink-0 items-center gap-space-150 text-xs sm:flex">{status}</div>
        )}
        {actions}
      </div>
    </header>
  );
}
