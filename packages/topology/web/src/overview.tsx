import { Metric } from "@leyway/design-system/data/metric";
import { StackedBarChart } from "@leyway/design-system/data/stacked-bar-chart";
import { PageHeading } from "@leyway/design-system/layout/page-heading";
import { Panel } from "@leyway/design-system/layout/panel";
import { useState } from "react";
import { Link } from "react-router";

import { ruleTitle } from "../../src/analyze/rule-guide.ts";
import type { ExplorerReport } from "../../src/explore/view.ts";
import { useReport } from "./data.tsx";
import {
  CopyPromptButton,
  Cost,
  EndpointLink,
  GrowsBadge,
  LocusName,
  SiteLink,
  Table,
  TRIGGER_LABELS,
  endpointPath,
} from "./parts.tsx";

const HOTSPOTS_SHOWN = 12;
const WORST_SHOWN = 10;
/** What people wait for; messages and schedules run in the background. */
const WAITED_FOR = ["navigation", "submission", "http", "rpc"];

export function OverviewPage() {
  const report = useReport();
  const counts = { error: 0, warning: 0, info: 0 };
  for (const finding of report.findings) {
    counts[finding.severity] += 1;
  }
  const navigations = report.endpoints.filter((endpoint) => endpoint.trigger === "navigation");
  const growing = navigations.filter((endpoint) => endpoint.metrics.unbounded).length;

  return (
    <div className="gap-space-500 flex flex-col">
      <PageHeading
        eyebrow="Overview"
        title="Where requests wait"
        meta={`${report.stats.modules} modules · analyzed in ${report.stats.durationMs} ms`}
        actions={null}
      />
      <div className="gap-space-300 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
        <Metric tone={null} label="Endpoints" value={String(report.endpoints.length)} />
        <Metric tone={null} label="Loci" value={String(report.loci.length)} />
        <Metric tone={null} label="Stores" value={String(report.stores.length)} />
        <Metric
          tone={counts.error > 0 ? "failed" : null}
          label="Errors"
          value={String(counts.error)}
        />
        <Metric
          tone={counts.warning > 0 ? "waiting" : null}
          label="Warnings"
          value={String(counts.warning)}
        />
        <Metric tone={null} label="Notes" value={String(counts.info)} />
      </div>

      <div className="gap-space-300 grid lg:grid-cols-2">
        <Panel title="Hops on the critical path" leading={null} footer={null}>
          <div className="pt-space-200">
            <HopHistogram report={report} />
            {navigations.length > 0 ? (
              <p className="mt-space-150 text-sm text-[var(--bo-muted)]">
                {growing} of {navigations.length} navigations grow with their data <GrowsBadge />
              </p>
            ) : null}
          </div>
        </Panel>
        <Panel title="Findings" leading={null} footer={null}>
          <FindingsByRule report={report} />
        </Panel>
      </div>

      <Hotspots report={report} />
      <WorstEndpoints report={report} />
    </div>
  );
}

function HopHistogram({ report }: { report: ExplorerReport }) {
  const waited = report.endpoints.filter((endpoint) => WAITED_FOR.includes(endpoint.trigger));
  const triggers = WAITED_FOR.filter((trigger) =>
    waited.some((endpoint) => endpoint.trigger === trigger),
  );
  const most = Math.max(0, ...waited.map((endpoint) => endpoint.metrics.hops));
  const buckets = Array.from({ length: most + 1 }, (_, hops) => ({
    id: String(hops),
    label: `${hops} ${hops === 1 ? "hop" : "hops"}`,
    values: Object.fromEntries(
      triggers.map((trigger) => [
        trigger,
        waited.filter((endpoint) => endpoint.trigger === trigger && endpoint.metrics.hops === hops)
          .length,
      ]),
    ),
  }));
  return (
    <StackedBarChart
      ariaLabel="Endpoints by hops on their critical path"
      series={triggers.map((trigger) => ({
        id: trigger,
        label: TRIGGER_LABELS[trigger] ?? trigger,
      }))}
      buckets={buckets}
    />
  );
}

function FindingsByRule({ report }: { report: ExplorerReport }) {
  const byRule = new Map<string, { count: number; worst: "error" | "warning" | "info" }>();
  const order = { error: 0, warning: 1, info: 2 } as const;
  for (const finding of report.findings) {
    const entry = byRule.get(finding.rule) ?? { count: 0, worst: finding.severity };
    entry.count += 1;
    if (order[finding.severity] < order[entry.worst]) {
      entry.worst = finding.severity;
    }
    byRule.set(finding.rule, entry);
  }
  const rules = [...byRule].sort(
    ([, a], [, b]) => order[a.worst] - order[b.worst] || b.count - a.count,
  );
  if (rules.length === 0) {
    return <p className="py-space-200 text-sm text-[var(--bo-muted)]">No findings.</p>;
  }
  return (
    <ul className="divide-y divide-[color:var(--bo-border)]">
      {rules.map(([rule, { count, worst }]) => (
        <li key={rule}>
          <Link
            to={`/findings?rule=${rule}`}
            className="gap-space-200 py-space-100 flex items-center justify-between text-sm hover:underline"
          >
            <span className="gap-space-100 flex items-center">
              <span
                className={`size-2 rounded-full ${worst === "error" ? "bg-[var(--bo-failed)]" : worst === "warning" ? "bg-[var(--bo-waiting)]" : "bg-[var(--bo-muted-2)]"}`}
              />
              {ruleTitle(rule)}
            </span>
            <span className="text-[var(--bo-muted)] tabular-nums">{count}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const HOTSPOT_COLUMNS = [
  { label: "Call", align: "start" },
  { label: "Endpoints", align: "end" },
  { label: "Adds", align: "end" },
  { label: "Agent", align: "end" },
] as const;

/** The calls that most endpoints wait for: one change there speeds up all of them. */
function Hotspots({ report }: { report: ExplorerReport }) {
  const [all, setAll] = useState(false);
  const shown = all ? report.hotspots : report.hotspots.slice(0, HOTSPOTS_SHOWN);
  return (
    <div className="gap-space-100 flex flex-col">
      <div>
        <h2 className="text-lg font-semibold">Hotspots</h2>
        <p className="mt-space-050 text-sm text-[var(--bo-muted)]">
          Calls on the critical path of many endpoints, weighed by what they cost. Fix one, and
          every endpoint that waits for it gets faster.
        </p>
      </div>
      <Table
        columns={HOTSPOT_COLUMNS}
        empty="No call is shared by several endpoints."
        rows={shown.map((hotspot) => ({
          key: String(hotspot.id),
          cells: [
            <span key="call" className="flex min-w-0 flex-col">
              <span>
                {hotspot.kind === "hop" ? "→ " : "↗ "}
                {hotspot.target ? (
                  <Link to={endpointPath(hotspot.target)} className="hover:underline">
                    <LocusName id={hotspot.to} />{" "}
                    <span className="font-semibold">{hotspot.operation}</span>
                  </Link>
                ) : (
                  <>
                    <LocusName id={hotspot.to} />{" "}
                    <span className="font-semibold">{hotspot.operation ?? "?"}</span>
                  </>
                )}
              </span>
              <span className="gap-x-space-100 flex flex-wrap items-baseline text-xs text-[var(--bo-muted-2)]">
                <span>
                  from <LocusName id={hotspot.from} />
                </span>
                <SiteLink site={hotspot.site} />
              </span>
            </span>,
            <span key="endpoints" title={hotspot.examples.join("\n")}>
              {hotspot.endpoints}
            </span>,
            <span key="cost" className="gap-space-050 inline-flex items-center">
              <Cost metrics={hotspot.cost} quiet={false} />
              {hotspot.inLoop && !hotspot.cost.unbounded ? <GrowsBadge /> : null}
            </span>,
            <CopyPromptButton key="prompt" subject="hotspot" id={hotspot.id} />,
          ],
        }))}
      />
      {report.hotspots.length > HOTSPOTS_SHOWN ? (
        <button
          type="button"
          onClick={() => {
            setAll(!all);
          }}
          className="self-start text-xs font-semibold text-[var(--bo-muted)] hover:text-[var(--bo-fg)]"
        >
          {all ? "Show fewer" : `Show all ${report.hotspots.length}`}
        </button>
      ) : null}
    </div>
  );
}

const WORST_COLUMNS = [
  { label: "Endpoint", align: "start" },
  { label: "Critical path", align: "end" },
] as const;

function WorstEndpoints({ report }: { report: ExplorerReport }) {
  const worst = report.endpoints
    .filter((endpoint) => WAITED_FOR.includes(endpoint.trigger))
    .toSorted(
      (a, b) => b.metrics.roundTrips - a.metrics.roundTrips || b.metrics.phases - a.metrics.phases,
    )
    .slice(0, WORST_SHOWN);
  return (
    <div className="gap-space-100 flex flex-col">
      <h2 className="text-lg font-semibold">Most round trips</h2>
      <Table
        columns={WORST_COLUMNS}
        empty="No endpoints."
        rows={worst.map((endpoint) => ({
          key: endpoint.id,
          cells: [
            <EndpointLink key="endpoint" id={endpoint.id} />,
            <Cost key="cost" metrics={endpoint.metrics} quiet={false} />,
          ],
        }))}
      />
      <Link
        to="/endpoints"
        className="self-start text-xs font-semibold text-[var(--bo-muted)] hover:text-[var(--bo-fg)]"
      >
        All endpoints
      </Link>
    </div>
  );
}
