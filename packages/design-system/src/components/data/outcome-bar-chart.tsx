import { useState } from "react";

import { cn } from "../../cn";

/** Where a bucket lies against now: done, the one now falls in, or still to come. */
export type OutcomeBarTime = "past" | "current" | "future";

export type OutcomeBarBucket = {
  id: string;
  /** Names the bucket in its label, such as "14:00" or "Mon 28 Dec". */
  label: string;
  /** Under the bar, or null to leave it unlabeled so the axis does not crowd. */
  axisLabel: string | null;
  succeeded: number;
  failed: number;
  time: OutcomeBarTime;
};

const COUNT = new Intl.NumberFormat("en");

function describeBucket({ succeeded, failed }: OutcomeBarBucket): string {
  const total = succeeded + failed;
  const runs = `${COUNT.format(total)} ${total === 1 ? "run" : "runs"}`;
  return failed === 0 ? runs : `${runs} · ${COUNT.format(failed)} failed`;
}

/**
 * How runs ended over time, one bar a bucket: the succeeded part below, the failed part on top.
 * The current bucket stands out in full color; hovering a bar floats its label above it. Done
 * buckets without runs leave a stub on the baseline, and buckets still to
 * come a dashed one, so the time the chart covers always reads.
 */
export function OutcomeBarChart({
  ariaLabel,
  buckets,
  note,
}: {
  ariaLabel: string;
  buckets: readonly OutcomeBarBucket[];
  /** A line beside the legend, such as the busiest bucket. */
  note: string | null;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const peak = Math.max(1, ...buckets.map((bucket) => bucket.succeeded + bucket.failed));
  const succeeded = buckets.reduce((total, bucket) => total + bucket.succeeded, 0);
  const failed = buckets.reduce((total, bucket) => total + bucket.failed, 0);

  return (
    <figure className="flex flex-1 flex-col">
      {/* The room above the bars holds the floating label, so it never covers the card's head. The
          bars grow with a taller card, so a card beside taller ones leaves no gap. */}
      <div
        role="img"
        aria-label={ariaLabel}
        className="flex min-h-64 flex-1 items-end gap-space-050 pt-space-800"
        onMouseLeave={() => {
          setHovered(null);
        }}
      >
        {buckets.map((bucket, index) => (
          <OutcomeBar
            key={bucket.id}
            bucket={bucket}
            peak={peak}
            emphasized={bucket.time === "current" || bucket.id === hovered}
            labeled={bucket.id === hovered}
            // Labels near the edges open inward, so they stay inside the card.
            labelAlign={
              index < buckets.length / 6
                ? "start"
                : index >= (buckets.length * 5) / 6
                  ? "end"
                  : "center"
            }
            onHover={() => {
              setHovered(bucket.id);
            }}
          />
        ))}
      </div>
      {/* The bars' counts show on hover alone, so screen readers get them as a table. */}
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Succeeded</th>
            <th scope="col">Failed</th>
          </tr>
        </thead>
        <tbody>
          {buckets
            .filter((bucket) => bucket.time !== "future")
            .map((bucket) => (
              <tr key={bucket.id}>
                <th scope="row">{bucket.label}</th>
                <td>{COUNT.format(bucket.succeeded)}</td>
                <td>{COUNT.format(bucket.failed)}</td>
              </tr>
            ))}
        </tbody>
      </table>
      <div
        aria-hidden="true"
        className="mt-space-150 flex gap-space-050 font-mono text-[10px] leading-none text-[var(--bo-chrome-muted-2)] tabular-nums"
      >
        {buckets.map((bucket) => (
          <span key={bucket.id} className="flex min-w-0 flex-1 justify-center whitespace-nowrap">
            {bucket.axisLabel}
          </span>
        ))}
      </div>
      <figcaption className="mt-space-300 flex flex-wrap items-center justify-between gap-x-space-300 gap-y-space-100 text-xs text-[var(--bo-muted)]">
        <span>{note}</span>
        <span className="flex items-center gap-space-200">
          <span className="flex items-center gap-space-100">
            <Swatch className="bg-[var(--bo-chart-succeeded)]" />
            Succeeded <span className="text-[var(--bo-fg)] tabular-nums">{succeeded}</span>
          </span>
          <span className="flex items-center gap-space-100">
            <Swatch className="bg-[var(--bo-chart-failed)]" />
            Failed <span className="text-[var(--bo-fg)] tabular-nums">{failed}</span>
          </span>
        </span>
      </figcaption>
    </figure>
  );
}

function OutcomeBar({
  bucket,
  peak,
  emphasized,
  labeled,
  labelAlign,
  onHover,
}: {
  bucket: OutcomeBarBucket;
  peak: number;
  emphasized: boolean;
  labeled: boolean;
  labelAlign: "start" | "center" | "end";
  onHover: () => void;
}) {
  const total = bucket.succeeded + bucket.failed;
  const height = (total / peak) * 100;
  return (
    <div
      className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-end"
      onMouseEnter={onHover}
    >
      {total === 0 ? (
        <span
          className={cn(
            "h-1.5 w-full max-w-9 rounded-full",
            // An empty current bucket reads as quiet as a past one; only a bar with runs stands out.
            bucket.time === "future"
              ? "border border-dashed border-[color:var(--bo-border)]"
              : "bg-[var(--bo-border)]",
          )}
        />
      ) : (
        // Done buckets recede in a tint of their colors; the current and hovered ones show them full.
        <div
          className={cn(
            "flex w-full max-w-9 flex-col-reverse gap-space-025 overflow-hidden rounded-[6px] transition-[filter] duration-150 ease-out",
          )}
          style={{ height: `${height}%` }}
        >
          {bucket.succeeded > 0 ? (
            <div
              style={{ flexGrow: bucket.succeeded }}
              className={cn(
                "min-h-1 basis-0 transition-colors duration-150 ease-out",
                emphasized
                  ? "bg-[var(--bo-chart-succeeded)]"
                  : "bg-[color-mix(in_srgb,var(--bo-chart-succeeded)_45%,var(--bo-selected-bg))]",
              )}
            />
          ) : null}
          {bucket.failed > 0 ? (
            <div
              style={{ flexGrow: bucket.failed }}
              className={cn(
                "min-h-1 basis-0 transition-colors duration-150 ease-out",
                emphasized
                  ? "bg-[var(--bo-chart-failed)]"
                  : "bg-[color-mix(in_srgb,var(--bo-chart-failed)_50%,var(--bo-selected-bg))]",
              )}
            />
          ) : null}
        </div>
      )}
      {labeled ? (
        <div
          role="tooltip"
          style={{ bottom: `${Math.max(height, 3)}%` }}
          className={cn(
            "pointer-events-none absolute z-10 mb-space-150 rounded-[4px] border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-150 py-space-100 whitespace-nowrap",
            labelAlign === "start"
              ? "left-0"
              : labelAlign === "end"
                ? "right-0"
                : "left-1/2 -translate-x-1/2",
          )}
        >
          <p className="text-xs font-semibold text-[var(--bo-fg)]">
            {bucket.label}
            {bucket.time === "current" ? " · Now" : null}
          </p>
          <p className="mt-space-050 text-xs text-[var(--bo-muted)] tabular-nums">
            {bucket.time === "future" ? "Still to come" : describeBucket(bucket)}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function Swatch({ className }: { className: string }) {
  return <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", className)} />;
}
