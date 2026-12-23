import { cn } from "@leyway/design-system/cn";
import { Button } from "@leyway/design-system/controls/button";
import { CopyButton } from "@leyway/design-system/controls/copy-button";
import type { ReactNode } from "react";
import { Link } from "react-router";

import type { Metrics } from "../../src/analyze/metrics.ts";
import type { EndpointRow, TracesView } from "../../src/explore/view.ts";
import type { Site } from "../../src/model.ts";
import { useReport } from "./data.tsx";

export function endpointPath(id: string): string {
  return `/endpoint?id=${encodeURIComponent(id)}`;
}

/** Opens a site in VS Code; sites are relative to the analyzed root. */
export function SiteLink({ site }: { site: Site }) {
  const { root } = useReport();
  const path = new URL(site.file, `file://${root}/`).pathname;
  return (
    <a
      href={`vscode://file${path}:${site.line}:${site.column + 1}`}
      title={`Open ${path} in VS Code`}
      className="font-mono text-[11px] whitespace-nowrap text-[var(--bo-muted-2)] hover:text-[var(--bo-fg)] hover:underline"
    >
      {site.file}:{site.line}
    </a>
  );
}

/**
 * Copies a prompt for an agent to investigate a finding or a hotspot. The server writes it, from
 * the analysis the page shows.
 */
export function CopyPromptButton({ subject, id }: { subject: "finding" | "hotspot"; id: number }) {
  const { version } = useReport();
  return (
    <CopyButton
      label="Copy a prompt that asks an agent to check this and propose a fix"
      text="Copy prompt"
      value={async () => {
        const response = await fetch(`/api/prompt?version=${version}&${subject}=${id}`);
        const body = await response.text();
        if (!response.ok) {
          throw new Error(body);
        }
        return body;
      }}
    />
  );
}

/** A locus ID with its kind, such as `durable-object:`, quieter than its name. */
export function LocusName({ id }: { id: string }) {
  const colon = id.indexOf(":");
  return (
    <span className="font-mono">
      {colon > 0 ? (
        <span className="text-[var(--bo-muted-2)]">{id.slice(0, colon + 1)}</span>
      ) : null}
      {colon > 0 ? id.slice(colon + 1) : id}
    </span>
  );
}

/** An endpoint's locus and name, linking to it. */
export function EndpointLink({ id }: { id: string }) {
  const report = useReport();
  const endpoint = report.endpoints.find((candidate) => candidate.id === id);
  return (
    <Link to={endpointPath(id)} className="min-w-0 hover:underline">
      {endpoint ? (
        <>
          <span className="text-xs">
            <LocusName id={endpoint.locus} />
          </span>{" "}
          <span className="font-semibold">{endpoint.name}</span>
        </>
      ) : (
        id
      )}
    </Link>
  );
}

/** The critical path of a step or endpoint, in the words of the CLI. */
/** `quiet` leaves out a cost of nothing, where most steps cost nothing. */
export function Cost({ metrics, quiet }: { metrics: Metrics; quiet: boolean }) {
  const parts = [
    metrics.hops > 0 ? `${metrics.hops} ${metrics.hops === 1 ? "hop" : "hops"}` : null,
    metrics.phases > 0 ? `${metrics.phases} ${metrics.phases === 1 ? "phase" : "phases"}` : null,
  ].filter((part) => part !== null);
  if (parts.length === 0 && !metrics.unbounded) {
    return quiet ? null : <span className="text-xs text-[var(--bo-muted-2)]">free</span>;
  }
  return (
    <span className="gap-space-050 inline-flex items-center text-xs whitespace-nowrap text-[var(--bo-muted)] tabular-nums">
      {parts.join(" · ")}
      {metrics.unbounded ? <GrowsBadge /> : null}
    </span>
  );
}

/** What recorded requests to an endpoint did, beside what the analysis predicts of them. */
export function Recorded({ observed }: { observed: NonNullable<EndpointRow["observed"]> }) {
  const { requests, calls } = observed;
  const range = calls.median === calls.most ? `${calls.most}` : `${calls.median}–${calls.most}`;
  return (
    <span
      title="Calls a request led to, in all: the median and the most. At most this many ran in a row."
      className="text-xs whitespace-nowrap text-[var(--bo-muted)] tabular-nums"
    >
      {range} {range === "1" ? "call" : "calls"}
      <span className="text-[var(--bo-muted-2)]">
        {" "}
        in {requests} {requests === 1 ? "request" : "requests"}
      </span>
    </span>
  );
}

/** How many recorded requests the report was held against, and a way to read them again. */
export function RecordedRequests({ traces }: { traces: TracesView }) {
  return (
    <div className="gap-gutter flex flex-wrap items-center text-xs text-[var(--bo-muted)]">
      <span title={`From ${traces.sources.join(", ")}`}>
        {traces.traces} traces since {new Date(traces.since).toLocaleString()}
      </span>
      <Button
        variant="ghost"
        onClick={() => {
          void fetch("/api/refresh", { method: "POST" });
        }}
      >
        Read again
      </Button>
    </div>
  );
}

export function GrowsBadge() {
  return (
    <span
      title="A loop on the critical path makes hops or phases: the cost grows with the data."
      className="px-space-050 rounded-[3px] bg-[var(--bo-waiting-bg)] font-semibold text-[var(--bo-waiting)]"
    >
      ×n
    </span>
  );
}

export function Tag({
  children,
  tone,
  title,
}: {
  children: string;
  tone: "muted" | "waiting" | "failed" | "live" | "violet";
  title: string | null;
}) {
  const tones = {
    muted: "bg-[var(--bo-panel-2)] text-[var(--bo-muted)] border-[color:var(--bo-border)]",
    waiting: "bg-[var(--bo-waiting-bg)] text-[var(--bo-waiting)] border-transparent",
    failed: "bg-[var(--bo-failed-bg)] text-[var(--bo-failed)] border-transparent",
    live: "bg-[var(--bo-live-bg)] text-[var(--bo-live)] border-transparent",
    violet: "bg-[var(--bo-violet-bg)] text-[var(--bo-violet)] border-transparent",
  };
  return (
    <span
      title={title ?? undefined}
      className={cn(
        "inline-flex items-center rounded-[3px] border px-space-050 font-mono text-[11px] whitespace-nowrap",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

export const TRIGGER_LABELS: Record<string, string> = {
  navigation: "Navigation",
  submission: "Submission",
  http: "HTTP",
  rpc: "RPC",
  message: "Message",
  schedule: "Schedule",
};

export type Column = { label: string; align: "start" | "end" };

/**
 * Rows of cells under labelled columns, like the design system's panel tables, but the first
 * column takes the room it needs: endpoint names are long, and what a reader scans for.
 */
export function Table({
  columns,
  rows,
  empty,
}: {
  columns: readonly Column[];
  rows: readonly { key: string; cells: readonly ReactNode[] }[];
  empty: string;
}) {
  if (rows.length === 0) {
    return <p className="py-space-200 text-sm text-[var(--bo-muted)]">{empty}</p>;
  }
  return (
    <div className="backoffice-scroll overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-[color:var(--bo-border)]">
            {columns.map((column) => (
              <th
                key={column.label}
                scope="col"
                className={cn(
                  "h-9 px-space-100 text-[10px] font-normal tracking-[0.2em] whitespace-nowrap text-[var(--bo-muted-2)] uppercase first:pl-0 last:pr-0",
                  column.align === "end" ? "text-right" : "text-left",
                )}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[color:var(--bo-border)]">
          {rows.map((row) => (
            <tr key={row.key} className="hover:bg-[var(--bo-panel-2)]">
              {row.cells.map((cell, index) => (
                <td
                  // Cells are positional, so their index is their identity.
                  // oxlint-disable-next-line no-array-index-key
                  key={index}
                  className={cn(
                    "px-space-100 py-space-100 align-top first:pl-0 last:pr-0",
                    columns[index]?.align === "end" ? "text-right tabular-nums" : "text-left",
                    index === 0 ? "w-full" : "whitespace-nowrap",
                  )}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
