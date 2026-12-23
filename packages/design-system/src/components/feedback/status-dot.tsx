import type { ReactNode } from "react";

import type { BackofficeStatusTone } from "./status-tone";

/**
 * A status as a dot in the tone's colour beside its label in the text colour, for rows of a table
 * where a pill per row would outweigh the data. The label carries the state, so the dot needs no
 * text of its own.
 */
export function BackofficeStatusDot({
  tone,
  children,
}: {
  tone: BackofficeStatusTone;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-space-100 whitespace-nowrap text-[var(--bo-fg)]">
      <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${DOT_COLORS[tone]}`} />
      {children}
    </span>
  );
}

const DOT_COLORS: Record<BackofficeStatusTone, string> = {
  info: "bg-[var(--bo-blue-1)]",
  live: "bg-[var(--bo-live)]",
  waiting: "bg-[var(--bo-waiting)]",
  failed: "bg-[var(--bo-failed)]",
  muted: "bg-[var(--bo-muted-2)]",
};
