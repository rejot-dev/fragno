import type { ReactNode } from "react";

import { Icon, type IconName } from "../icon";
import type { BackofficeStatusTone } from "./status-tone";

const TONE_ICONS: Record<BackofficeStatusTone, IconName> = {
  info: "info",
  live: "check-circle",
  waiting: "alert-circle",
  failed: "alert-triangle",
  muted: "minus-circle",
};

/**
 * A short note set apart from the content around it, such as a sync that is still running. A quiet
 * card in the ink and stone of the rest of the page; only the badge carries the tone, so a
 * warning stands out without tinting everything around it.
 */
export function Callout({
  tone,
  title,
  children,
}: {
  tone: BackofficeStatusTone;
  title: string;
  children: ReactNode;
}) {
  return (
    <aside
      role={tone === "failed" ? "alert" : "status"}
      data-tone={tone}
      className="bo-status-tone flex gap-space-100 rounded-[10px] border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150"
    >
      <span className="bo-status-surface flex size-8 shrink-0 items-center justify-center rounded-full">
        <Icon name={TONE_ICONS[tone]} className="size-4" strokeWidth={2.25} />
      </span>
      <div className="min-w-0 pt-space-050">
        <p className="text-sm leading-6 font-semibold text-[var(--bo-fg)]">{title}</p>
        <div className="text-sm leading-6 text-pretty text-[var(--bo-muted)]">{children}</div>
      </div>
    </aside>
  );
}
