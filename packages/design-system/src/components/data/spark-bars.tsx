import { cn } from "../../cn";

/**
 * A word-sized bar series for trends inside tables and lists; empty slots keep a baseline tick.
 * A neutral grey, the ink faded, so a trend beside a row stays quiet next to the row's status
 * marks; the muted text colours lean blue.
 */
export function SparkBars({
  values,
  ariaLabel,
  className,
}: {
  values: readonly number[];
  ariaLabel: string;
  className?: string;
}) {
  const max = Math.max(0, ...values);
  return (
    <span
      role="img"
      aria-label={ariaLabel}
      className={cn("inline-flex h-5 items-end gap-px", className)}
    >
      {values.map((value, index) => (
        <span
          // A position is the identity of its time slot.
          key={index}
          style={{ height: value === 0 ? "1px" : `${Math.max(15, (value / max) * 100)}%` }}
          className={cn(
            "w-[3px] shrink-0",
            value === 0
              ? "bg-[var(--bo-border)]"
              : "bg-[color-mix(in_srgb,var(--bo-fg)_30%,transparent)]",
          )}
        />
      ))}
    </span>
  );
}
