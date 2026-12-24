import type { ReactNode } from "react";

import type { BackofficeStatusTone } from "../feedback/status-tone";

/**
 * A group of related content, tinted by the state it reports on. A muted group reports no state,
 * so it draws no surface: its label heads it, and its content sits flat beneath, which keeps a
 * reply from stacking box inside box.
 */
export function TonedPanel({
  tone,
  label,
  children,
}: {
  tone: BackofficeStatusTone;
  label?: string;
  children: ReactNode;
}) {
  if (tone === "muted") {
    return (
      <section aria-label={label} className="min-w-0">
        {label ? (
          <p className="mb-space-050 text-xs font-semibold text-[var(--bo-muted-2)]">{label}</p>
        ) : null}
        <div className="min-w-0">{children}</div>
      </section>
    );
  }
  return (
    <section
      aria-label={label}
      data-tone={tone}
      className="bo-status-tone bo-status-surface min-w-0 border p-space-100"
    >
      {label ? <p className="mb-space-100 text-xs font-medium opacity-80">{label}</p> : null}
      <div className="min-w-0">{children}</div>
    </section>
  );
}
