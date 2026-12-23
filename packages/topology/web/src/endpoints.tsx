import { Checkbox } from "@leyway/design-system/controls/checkbox";
import { Input } from "@leyway/design-system/controls/input";
import { Select } from "@leyway/design-system/controls/select";
import { PageHeading } from "@leyway/design-system/layout/page-heading";
import { useSearchParams } from "react-router";

import type { EndpointRow } from "../../src/explore/view.ts";
import { useReport } from "./data.tsx";
import {
  Cost,
  EndpointLink,
  Recorded,
  RecordedRequests,
  Table,
  Tag,
  TRIGGER_LABELS,
} from "./parts.tsx";

const SORTS = {
  roundTrips: {
    label: "Most round trips",
    compare: (a: EndpointRow, b: EndpointRow) =>
      b.metrics.roundTrips - a.metrics.roundTrips || b.metrics.phases - a.metrics.phases,
  },
  hops: {
    label: "Most hops",
    compare: (a: EndpointRow, b: EndpointRow) => b.metrics.hops - a.metrics.hops,
  },
  phases: {
    label: "Most phases",
    compare: (a: EndpointRow, b: EndpointRow) => b.metrics.phases - a.metrics.phases,
  },
  findings: {
    label: "Most findings",
    compare: (a: EndpointRow, b: EndpointRow) => b.findings - a.findings,
  },
  overestimated: {
    label: "Most overestimated",
    compare: (a: EndpointRow, b: EndpointRow) => overestimate(b) - overestimate(a),
  },
  callers: {
    label: "Most callers",
    compare: (a: EndpointRow, b: EndpointRow) => b.callers - a.callers,
  },
  name: { label: "Name", compare: (a: EndpointRow, b: EndpointRow) => a.id.localeCompare(b.id) },
} as const;

/** How many more hops are predicted in a row than any recorded request made in all. */
function overestimate({ metrics, observed }: EndpointRow): number {
  return observed ? metrics.hops - observed.calls.most : -Infinity;
}

type Sort = keyof typeof SORTS;

const COLUMNS = [
  { label: "Endpoint", align: "start" },
  { label: "Trigger", align: "start" },
  { label: "Critical path", align: "end" },
  { label: "Recorded", align: "end" },
  { label: "Findings", align: "end" },
  { label: "Callers", align: "end" },
] as const;

const ALL = "";

/** Every endpoint, filtered and sorted in the URL so a view can be shared. */
export function EndpointsPage() {
  const report = useReport();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const trigger = params.get("trigger") ?? ALL;
  const locus = params.get("locus") ?? ALL;
  const grows = params.has("grows");
  const withFindings = params.has("findings");
  const overBudget = params.has("over");
  const recorded = params.has("recorded");
  const sortParam = params.get("sort");
  const sort: Sort = sortParam !== null && sortParam in SORTS ? (sortParam as Sort) : "roundTrips";

  const update = (key: string, value: string | null) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value === null || value === "") {
          next.delete(key);
        } else {
          next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );
  };

  const needles = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = report.endpoints
    .filter(
      (endpoint) =>
        needles.every((needle) => endpoint.id.toLowerCase().includes(needle)) &&
        (trigger === ALL || endpoint.trigger === trigger) &&
        (locus === ALL || endpoint.locus === locus) &&
        (!grows || endpoint.metrics.unbounded) &&
        (!withFindings || endpoint.findings > 0) &&
        (!overBudget || endpoint.overBudget) &&
        (!recorded || endpoint.observed !== null),
    )
    .toSorted((a, b) => SORTS[sort].compare(a, b) || a.id.localeCompare(b.id));

  const triggers = [...new Set(report.endpoints.map((endpoint) => endpoint.trigger))].sort();
  const loci = [...new Set(report.endpoints.map((endpoint) => endpoint.locus))].sort();

  return (
    <div className="gap-space-300 flex flex-col">
      <PageHeading
        eyebrow="Endpoints"
        title="What each endpoint waits for"
        meta={`${shown.length} of ${report.endpoints.length} endpoints`}
        actions={report.traces ? <RecordedRequests traces={report.traces} /> : null}
      />
      <div className="gap-gutter flex flex-wrap items-center">
        <Input
          type="search"
          aria-label="Filter endpoints"
          placeholder="Filter, like navigate dashboard"
          value={query}
          onChange={(event) => {
            update("q", event.target.value);
          }}
          className="w-72"
        />
        <Select
          aria-label="Trigger"
          className="w-40"
          options={[
            { label: "Any trigger", value: ALL },
            ...triggers.map((value) => ({ label: TRIGGER_LABELS[value] ?? value, value })),
          ]}
          value={trigger}
          onValueChange={(value) => {
            update("trigger", value);
          }}
        />
        <Select
          aria-label="Locus"
          className="w-64"
          options={[
            { label: "Any locus", value: ALL },
            ...loci.map((value) => ({ label: value, value })),
          ]}
          value={locus}
          onValueChange={(value) => {
            update("locus", value);
          }}
        />
        <Select
          aria-label="Sort"
          className="w-44"
          options={Object.entries(SORTS).map(([value, { label }]) => ({ label, value }))}
          value={sort}
          onValueChange={(value) => {
            update("sort", value === "roundTrips" ? null : value);
          }}
        />
        <Checkbox
          checked={grows}
          onCheckedChange={(checked) => {
            update("grows", checked ? "1" : null);
          }}
        >
          Grows with data
        </Checkbox>
        <Checkbox
          checked={withFindings}
          onCheckedChange={(checked) => {
            update("findings", checked ? "1" : null);
          }}
        >
          Has findings
        </Checkbox>
        {report.endpoints.some((endpoint) => endpoint.budget !== null) ? (
          <Checkbox
            checked={overBudget}
            onCheckedChange={(checked) => {
              update("over", checked ? "1" : null);
            }}
          >
            Over budget
          </Checkbox>
        ) : null}
        {report.traces ? (
          <Checkbox
            checked={recorded}
            onCheckedChange={(checked) => {
              update("recorded", checked ? "1" : null);
            }}
          >
            Has recorded requests
          </Checkbox>
        ) : null}
      </div>
      <Table
        columns={COLUMNS}
        empty="No endpoint matches."
        rows={shown.map((endpoint) => ({
          key: endpoint.id,
          cells: [
            <EndpointLink key="endpoint" id={endpoint.id} />,
            <Tag key="trigger" tone="muted" title={null}>
              {endpoint.trigger}
            </Tag>,
            <span key="cost" className="gap-space-100 inline-flex items-center">
              {endpoint.overBudget ? (
                <Tag tone="failed" title="Over its budget">
                  over budget
                </Tag>
              ) : null}
              <Cost metrics={endpoint.metrics} quiet={false} />
            </span>,
            endpoint.observed ? <Recorded key="recorded" observed={endpoint.observed} /> : "",
            endpoint.findings || "",
            endpoint.callers || "",
          ],
        }))}
      />
    </div>
  );
}
