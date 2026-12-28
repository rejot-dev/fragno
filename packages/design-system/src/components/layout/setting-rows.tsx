import type { ReactNode } from "react";

/** A settings page's rows, ruled apart but not boxed, so they sit flat on the page. */
export function SettingRows({ children }: { children: ReactNode }) {
  return <div className="flex max-w-2xl flex-col">{children}</div>;
}

/**
 * One setting: its name and what it changes on the left, and the control that changes it on the
 * right; on a phone the control drops below. The description may carry links, such as to a policy.
 */
export function SettingRow({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="grid gap-space-150 border-b border-[color:var(--bo-border)] py-space-200 first:pt-0 last:border-b-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-center sm:gap-space-400"
    >
      <div className="min-w-0">
        <h2 id={id} className="text-sm font-semibold text-[var(--bo-fg)]">
          {title}
        </h2>
        <div className="mt-space-050 space-y-space-100 text-sm text-pretty text-[var(--bo-muted)]">
          {description}
        </div>
      </div>
      {children}
    </section>
  );
}
