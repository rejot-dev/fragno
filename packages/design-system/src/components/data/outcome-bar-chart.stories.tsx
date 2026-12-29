import { CardFigure, DashboardCard } from "../layout/dashboard-card";
import { OutcomeBarChart, type OutcomeBarBucket } from "./outcome-bar-chart";

export default { title: "Data/Outcome bar chart" };

const HOURLY = [0, 0, 0, 0, 1, 2, 4, 9, 14, 18, 22, 17, 12, 15];
const NOW = 13;

const hours: OutcomeBarBucket[] = Array.from({ length: 24 }, (_, hour) => {
  const total = HOURLY[hour] ?? 0;
  const failed = hour % 5 === 0 && total > 0 ? 2 : 0;
  return {
    id: String(hour),
    label: `${String(hour).padStart(2, "0")}:00`,
    axisLabel: hour % 6 === 0 || hour === 23 ? `${String(hour).padStart(2, "0")}:00` : null,
    succeeded: Math.max(0, total - failed),
    failed,
    time: hour < NOW ? "past" : hour === NOW ? "current" : "future",
  };
});

export function HoursToday() {
  return (
    <div className="max-w-3xl">
      <DashboardCard
        label="Runs today"
        meta={null}
        icon={null}
        help={null}
        actions={null}
        footer={null}
      >
        <OutcomeBarChart
          ariaLabel="Succeeded and failed runs per hour today"
          buckets={hours}
          note="Busiest 10:00 · 22 runs"
        />
      </DashboardCard>
    </div>
  );
}

export function Figure() {
  return (
    <div className="max-w-xs">
      <DashboardCard
        label="Schedules"
        meta={null}
        icon="calendar"
        help={null}
        actions={null}
        footer={null}
      >
        <CardFigure value="9" detail="Next run in 4 min" />
      </DashboardCard>
    </div>
  );
}
