import type { ReactNode } from "react";

/** A small caption over content, with room for one action beside the caption. */
export function LabeledSection({
  label,
  action,
  children,
}: {
  label: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="flex min-h-8 items-center justify-between gap-space-100">
        <p className="text-xs font-medium text-[var(--bo-muted)]">{label}</p>
        {action}
      </div>
      {children}
    </section>
  );
}
