import { Link } from "react-router";

import type { AutomationRouteDetailRow } from "./route-action";

export function AutomationDetailRows({
  rows,
  layout,
  compact = false,
}: {
  rows: AutomationRouteDetailRow[];
  layout: "route" | "inspector";
  compact?: boolean;
}) {
  const rowClassName =
    layout === "inspector"
      ? "grid grid-cols-[7rem_minmax(0,1fr)] gap-space-100 px-space-100 py-space-100"
      : `grid gap-space-050 px-space-100 py-space-100 ${compact ? "grid-cols-[6rem_minmax(0,1fr)]" : "md:grid-cols-[9rem_1fr] md:px-space-150 md:py-space-100"}`;

  return (
    <dl className="divide-y divide-[color:var(--bo-border)]">
      {rows.map((row) => (
        <div key={row.label} className={rowClassName}>
          <dt className="text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
            {row.label}
          </dt>
          <dd className="min-w-0 font-mono text-[11px] break-all whitespace-pre-wrap text-[var(--bo-fg)]">
            {row.to ? (
              <Link
                to={row.to}
                className="inline-flex min-h-10 items-center text-sky-700 transition-colors hover:text-sky-900 hover:underline dark:text-sky-300 dark:hover:text-sky-100"
              >
                {row.value}
              </Link>
            ) : (
              row.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
