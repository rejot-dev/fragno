import { cn } from "../../cn";

export type StackedBarChartSeries = { id: string; label: string };

export type StackedBarChartBucket = {
  id: string;
  label: string;
  values: Readonly<Record<string, number>>;
};

// Series take the theme's series colors in this fixed order (theme.css), so a series keeps its
// color whatever else is shown. Past the eighth they repeat; fold the rest into "Other" first.
const SERIES_COLORS = [
  "var(--bo-series-1)",
  "var(--bo-series-2)",
  "var(--bo-series-3)",
  "var(--bo-series-4)",
  "var(--bo-series-5)",
  "var(--bo-series-6)",
  "var(--bo-series-7)",
  "var(--bo-series-8)",
] as const;

function seriesColor(index: number) {
  return SERIES_COLORS[index % SERIES_COLORS.length];
}

/** The axis's top: the peak rounded up to 1, 2, 2.5, or 5 of its power of ten. */
function niceCeiling(peak: number) {
  if (peak <= 0) {
    return 1;
  }
  const magnitude = 10 ** Math.floor(Math.log10(peak));
  const step = [1, 2, 2.5, 5, 10].find((factor) => factor * magnitude >= peak) ?? 10;
  return step * magnitude;
}

const NUMBER = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/**
 * Bars over time, each split by series, with a legend that totals every series when there is more
 * than one. Hovering a bar shows its values. Bars stay thin and centred in their slot, rounded at
 * the top and square at the baseline, and a gap in the surface color separates their segments.
 */
export function StackedBarChart({
  series,
  buckets,
  ariaLabel,
  className,
}: {
  series: readonly StackedBarChartSeries[];
  buckets: readonly StackedBarChartBucket[];
  ariaLabel: string;
  className?: string;
}) {
  const bucketTotal = (bucket: StackedBarChartBucket) =>
    series.reduce((total, entry) => total + (bucket.values[entry.id] ?? 0), 0);
  const ceiling = niceCeiling(Math.max(0, ...buckets.map(bucketTotal)));
  const seriesTotals = series.map((entry) =>
    buckets.reduce((total, bucket) => total + (bucket.values[entry.id] ?? 0), 0),
  );

  return (
    <figure className={cn("flex flex-col gap-space-100", className)}>
      <div className="flex gap-space-100">
        {/* Ticks at the top, middle, and baseline, level with the gridlines they name. */}
        <div
          aria-hidden="true"
          className="flex h-32 flex-col justify-between text-right text-[10px] leading-none text-[var(--bo-muted-2)] tabular-nums"
        >
          <span className="-translate-y-1/2">{NUMBER.format(ceiling)}</span>
          <span>{NUMBER.format(ceiling / 2)}</span>
          <span className="translate-y-1/2">0</span>
        </div>
        <div className="min-w-0 flex-1">
          <div
            role="img"
            aria-label={ariaLabel}
            className="relative flex h-32 items-end border-b border-[color:var(--bo-border)]"
          >
            {/* Hairline gridlines, painted first so the bars cover them. */}
            <span
              aria-hidden="true"
              className="absolute inset-x-0 top-0 border-t border-[color:var(--bo-border)]"
            />
            <span
              aria-hidden="true"
              className="absolute inset-x-0 top-1/2 border-t border-[color:var(--bo-border)]"
            />
            {buckets.map((bucket, bucketIndex) => (
              <ChartBar
                key={bucket.id}
                bucket={bucket}
                series={series}
                total={bucketTotal(bucket)}
                ceiling={ceiling}
                // Tooltips near the edges open inward, so they stay inside the chart.
                tooltipAlign={
                  bucketIndex < buckets.length / 4
                    ? "start"
                    : bucketIndex >= (buckets.length * 3) / 4
                      ? "end"
                      : "center"
                }
              />
            ))}
          </div>
          <div className="mt-space-100 flex justify-between text-[10px] text-[var(--bo-muted-2)] tabular-nums">
            <span>{buckets.at(0)?.label}</span>
            <span>{buckets.at(-1)?.label}</span>
          </div>
        </div>
      </div>
      {series.length > 1 ? (
        <figcaption>
          <ul className="flex flex-wrap gap-x-space-200 gap-y-space-050 text-xs text-[var(--bo-muted)]">
            {series.map((entry, index) => (
              <li key={entry.id} className="flex items-center gap-space-100">
                <Swatch color={seriesColor(index)} />
                <span>{entry.label}</span>
                <span className="text-[var(--bo-muted-2)] tabular-nums">{seriesTotals[index]}</span>
              </li>
            ))}
          </ul>
        </figcaption>
      ) : null}
    </figure>
  );
}

/** One bucket: its slot is the hover target, the bar inside it thin and centred. */
function ChartBar({
  bucket,
  series,
  total,
  ceiling,
  tooltipAlign,
}: {
  bucket: StackedBarChartBucket;
  series: readonly StackedBarChartSeries[];
  total: number;
  ceiling: number;
  tooltipAlign: "start" | "center" | "end";
}) {
  const shown = series
    .map((entry, index) => ({ entry, index, value: bucket.values[entry.id] ?? 0 }))
    .filter(({ value }) => value > 0);
  return (
    <div className="group/bar relative flex h-full min-w-0 flex-1 items-end justify-center px-px hover:bg-[var(--bo-panel-2)]">
      {total === 0 ? null : (
        // Each segment is the gap's height shorter at its top, so the surface shows between them;
        // the top segment's rounding makes the bar's data end round.
        <div
          className="flex w-full max-w-6 flex-col-reverse gap-space-025 overflow-hidden rounded-t-[4px]"
          style={{ height: `${(total / ceiling) * 100}%` }}
        >
          {shown.map(({ entry, index, value }) => (
            <div
              key={entry.id}
              style={{ flexGrow: value, backgroundColor: seriesColor(index) }}
              className="min-h-px basis-0"
            />
          ))}
        </div>
      )}
      <div
        role="tooltip"
        className={cn(
          "pointer-events-none invisible absolute bottom-full z-10 mb-space-100 min-w-36 rounded-[4px] border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-150 py-space-100 text-xs whitespace-nowrap opacity-0 shadow-[var(--bo-popover-shadow)] transition-opacity duration-150 ease-out group-hover/bar:visible group-hover/bar:opacity-100",
          tooltipAlign === "start"
            ? "left-0"
            : tooltipAlign === "end"
              ? "right-0"
              : "left-1/2 -translate-x-1/2",
        )}
      >
        <p className="font-semibold text-[var(--bo-fg)]">{bucket.label}</p>
        <ul className="mt-space-050 flex flex-col gap-space-025">
          {shown.map(({ entry, index, value }) => (
            <li key={entry.id} className="flex items-center gap-space-100 text-[var(--bo-muted)]">
              <Swatch color={seriesColor(index)} />
              <span className="flex-1">{entry.label}</span>
              <span className="text-[var(--bo-fg)] tabular-nums">{value}</span>
            </li>
          ))}
        </ul>
        {shown.length > 1 ? (
          <p className="mt-space-050 flex justify-between gap-space-200 border-t border-[color:var(--bo-border)] pt-space-050 text-[var(--bo-muted)]">
            Total
            <span className="font-semibold text-[var(--bo-fg)] tabular-nums">{total}</span>
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Swatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: color }}
      className="size-2.5 shrink-0 rounded-[2px]"
    />
  );
}
