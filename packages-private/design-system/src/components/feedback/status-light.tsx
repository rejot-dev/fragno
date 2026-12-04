import type { ReactNode } from "react";

import { cn } from "../../cn";
import type { BackofficeStatusTone } from "./status-tone";

export function BackofficeStatusLight({
  children,
  tone = "info",
  dot = true,
  wrap = false,
  role,
}: {
  children: ReactNode;
  tone?: BackofficeStatusTone;
  dot?: boolean;
  /** Wraps within the container instead of keeping one line, for labels of unbounded length. */
  wrap?: boolean;
  /** Announces text changes to screen readers, for statuses that update in place. */
  role?: "status";
}) {
  return (
    <span
      data-tone={tone}
      role={role}
      className={cn(
        // w-fit keeps the light its label's width where flex columns and grids stretch children.
        "bo-status-tone bo-status-light inline-flex w-fit min-h-6 items-center gap-space-050 rounded-[4px] px-space-100 text-xs font-semibold",
        wrap ? "max-w-full py-space-050 [overflow-wrap:anywhere]" : "shrink-0 whitespace-nowrap",
      )}
    >
      {dot ? <span className="bo-status-light-dot size-1.5 shrink-0" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}
