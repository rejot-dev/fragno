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

// The status pills' pairs (theme.css): a pastel wash, and the deep colour of the same hue for
// the icon.
const TONE_COLORS: Record<BackofficeStatusTone, { wash: string; icon: string }> = {
  info: { wash: "bg-[var(--bo-pill-info-bg)]", icon: "text-[var(--bo-pill-info-fg)]" },
  live: { wash: "bg-[var(--bo-pill-live-bg)]", icon: "text-[var(--bo-pill-live-fg)]" },
  waiting: { wash: "bg-[var(--bo-pill-waiting-bg)]", icon: "text-[var(--bo-pill-waiting-fg)]" },
  failed: { wash: "bg-[var(--bo-pill-failed-bg)]", icon: "text-[var(--bo-pill-failed-fg)]" },
  muted: { wash: "bg-[var(--bo-pill-muted-bg)]", icon: "text-[var(--bo-pill-muted-fg)]" },
};

/**
 * A short note set apart from the content around it, such as a sync that is still running. A wash
 * of its tone, like the status pills, with the tone's icon beside the title; the text stays in the
 * page's ink, so the note reads as text and the colour only says what kind it is.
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
      className={`flex gap-space-150 rounded-[6px] px-space-200 py-space-150 ${TONE_COLORS[tone].wash}`}
    >
      {/* One line tall, so the icon sits level with the title. */}
      <span aria-hidden="true" className="flex h-6 shrink-0 items-center">
        <Icon
          name={TONE_ICONS[tone]}
          className={`size-4 ${TONE_COLORS[tone].icon}`}
          strokeWidth={2.5}
        />
      </span>
      <div className="min-w-0">
        <p className="text-sm leading-6 font-semibold text-[var(--bo-fg)]">{title}</p>
        <div className="mt-space-025 text-sm leading-6 text-pretty text-[var(--bo-muted)]">
          {children}
        </div>
      </div>
    </aside>
  );
}
