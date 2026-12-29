import { useSearchParams } from "react-router";

import { DashboardCard } from "../layout/dashboard-card";
import { SegmentedNav } from "../navigation/segmented-nav";
import { OutcomeBarChart, type OutcomeBarBucket } from "./outcome-bar-chart";

/** How many runs that started at `start` succeeded and failed, for one hour or one day. */
export type RunOutcomeBucket = { start: number; succeeded: number; failed: number };

// The search parameter that switches the runs chart from the last days to today's hours.
const RUNS_RANGE_PARAM = "runs";

const HOUR_LABEL = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const DAY_LABEL = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const DAY_AXIS_LABEL = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const PERCENT = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });

/** Today's hours as bars: the hour now falls in is current, the hours after it still to come. */
function hourBuckets(hours: readonly RunOutcomeBucket[], now: number): OutcomeBarBucket[] {
  return hours.map((hour, index) => {
    const end = hours[index + 1]?.start ?? Number.POSITIVE_INFINITY;
    return {
      id: String(hour.start),
      label: HOUR_LABEL.format(hour.start),
      // Every sixth hour and the last name the axis, as a clock face would.
      axisLabel:
        index % 6 === 0 || index === hours.length - 1 ? HOUR_LABEL.format(hour.start) : null,
      succeeded: hour.succeeded,
      failed: hour.failed,
      time: hour.start > now ? "future" : now < end ? "current" : "past",
    };
  });
}

/** The last days as bars, today current; every third day back from today names the axis. */
function dayBuckets(days: readonly RunOutcomeBucket[]): OutcomeBarBucket[] {
  return days.map((day, index) => {
    const today = index === days.length - 1;
    return {
      id: String(day.start),
      label: today ? "Today" : DAY_LABEL.format(day.start),
      axisLabel: today
        ? "Today"
        : (days.length - 1 - index) % 3 === 0
          ? DAY_AXIS_LABEL.format(day.start)
          : null,
      succeeded: day.succeeded,
      failed: day.failed,
      time: today ? "current" : "past",
    };
  });
}

/** The bucket most runs finished in, as a note, or null when none finished. */
function busiestNote(buckets: readonly OutcomeBarBucket[]): string | null {
  const busiest = buckets.reduce<OutcomeBarBucket | null>(
    (most, bucket) =>
      most === null || bucket.succeeded + bucket.failed > most.succeeded + most.failed
        ? bucket
        : most,
    null,
  );
  const total = busiest === null ? 0 : busiest.succeeded + busiest.failed;
  return busiest === null || total === 0
    ? null
    : `Busiest ${busiest.label} · ${total} ${total === 1 ? "run" : "runs"}`;
}

/**
 * How runs ended, by day over the last days or by hour today, headed by their total and the
 * current bucket's. The range lives in the URL, so a reload or a shared link keeps it.
 */
export function RunOutcomesCard({
  now,
  hours,
  days,
  help,
}: {
  now: number;
  hours: readonly RunOutcomeBucket[];
  days: readonly RunOutcomeBucket[];
  /** Which runs the chart counts, in a tooltip beside its title. */
  help: string;
}) {
  const [searchParams] = useSearchParams();
  const range = searchParams.get(RUNS_RANGE_PARAM) === "today" ? "today" : "days";
  const buckets = range === "today" ? hourBuckets(hours, now) : dayBuckets(days);
  const current = buckets.find((bucket) => bucket.time === "current") ?? null;
  const succeeded = buckets.reduce((total, bucket) => total + bucket.succeeded, 0);
  const failed = buckets.reduce((total, bucket) => total + bucket.failed, 0);
  const rangePath = (next: "today" | "days") => {
    const params = new URLSearchParams(searchParams);
    if (next === "days") {
      params.delete(RUNS_RANGE_PARAM);
    } else {
      params.set(RUNS_RANGE_PARAM, next);
    }
    return `?${params.toString()}`;
  };

  return (
    <DashboardCard
      label={range === "today" ? "Runs today" : `Runs in the last ${days.length} days`}
      meta={null}
      icon="bar-chart-2"
      help={help}
      actions={
        <SegmentedNav
          label="Runs chart range"
          options={[
            {
              id: "days",
              label: `${days.length} days`,
              to: rangePath("days"),
              current: range === "days",
            },
            { id: "today", label: "Today", to: rangePath("today"), current: range === "today" },
          ]}
        />
      }
      footer={null}
    >
      <div className="flex flex-wrap items-end justify-between gap-space-300">
        <p className="flex flex-wrap items-baseline gap-x-space-200">
          <span className="text-5xl leading-none font-medium tracking-tight text-[var(--bo-fg)] tabular-nums">
            {succeeded + failed}
          </span>
          <span className="text-sm text-[var(--bo-muted)]">
            {succeeded + failed === 0
              ? "None finished yet"
              : `${PERCENT.format(succeeded / (succeeded + failed))} succeeded`}
          </span>
        </p>
        {current === null ? null : (
          <div className="text-right">
            <p className="text-[13px] font-semibold text-[var(--bo-fg)]">
              {range === "today" ? "This hour" : "Today"}
            </p>
            <p className="mt-space-100 text-2xl leading-none font-medium tracking-tight text-[var(--bo-fg)] tabular-nums">
              {current.succeeded + current.failed}
            </p>
            <p className="mt-space-100 text-xs text-[var(--bo-muted)] tabular-nums">
              {current.failed === 0 ? "None failed" : `${current.failed} failed`}
            </p>
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col">
        <OutcomeBarChart
          ariaLabel={
            range === "today"
              ? "Succeeded and failed workflow runs per hour today"
              : `Succeeded and failed workflow runs per day over the last ${days.length} days`
          }
          buckets={buckets}
          note={busiestNote(buckets)}
        />
      </div>
    </DashboardCard>
  );
}
