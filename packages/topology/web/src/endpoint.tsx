import { Checkbox } from "@leyway/design-system/controls/checkbox";
import { CopyButton } from "@leyway/design-system/controls/copy-button";
import { Select } from "@leyway/design-system/controls/select";
import { EmptyState } from "@leyway/design-system/feedback/empty-state";
import { PageHeading } from "@leyway/design-system/layout/page-heading";
import { Panel } from "@leyway/design-system/layout/panel";
import { SegmentedNav } from "@leyway/design-system/navigation/segmented-nav";
import { use, useEffect, useId, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";

import { ruleTitle } from "../../src/analyze/rule-guide.ts";
import type { EndpointDetail } from "../../src/explore/view.ts";
import type { CallComparison } from "../../src/traces/observe.ts";
import { endpointDetail, useReport } from "./data.tsx";
import {
  CopyPromptButton,
  Cost,
  EndpointLink,
  LocusName,
  Recorded,
  SiteLink,
  Tag,
  TRIGGER_LABELS,
} from "./parts.tsx";
import { EndpointTree } from "./tree.tsx";

/** How deep "everything" follows calls; deeper trees are rare, and recursion stops anyway. */
const FOLLOW_ALL = 32;

export function EndpointPage() {
  const report = useReport();
  const [params, setParams] = useSearchParams();
  const id = params.get("id") ?? "";
  const detail = use(endpointDetail(report.version, id));
  if (!detail) {
    return (
      <EmptyState
        title="No such endpoint"
        description={`The report has no endpoint \`${id}\`; it may be gone since the code changed.`}
        action={<Link to="/endpoints">All endpoints</Link>}
      />
    );
  }

  const view = params.get("view") === "sequence" ? "sequence" : "tree";
  const follow = Number(params.get("follow") ?? "1");
  const background = params.has("background");
  const withParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null) {
      next.delete(key);
    } else {
      next.set(key, value);
    }
    return next;
  };
  const { endpoint } = detail;

  return (
    <div className="gap-space-300 flex flex-col">
      <PageHeading
        eyebrow={
          <span className="gap-space-100 inline-flex flex-wrap items-center">
            <LocusName id={endpoint.locus} />
            <Tag tone="muted" title="Trigger">
              {TRIGGER_LABELS[endpoint.trigger] ?? endpoint.trigger}
            </Tag>
          </span>
        }
        title={endpoint.name}
        meta={
          <span className="gap-space-150 inline-flex flex-wrap items-center">
            <Cost metrics={endpoint.metrics} quiet={false} />
            {endpoint.metrics.roundTrips !== endpoint.metrics.hops ? (
              <span>{endpoint.metrics.roundTrips} round trips</span>
            ) : null}
            {endpoint.budget ? (
              <Tag tone={endpoint.overBudget ? "failed" : "live"} title="Budget">
                {`budget ${[
                  endpoint.budget.hops === null ? null : `${endpoint.budget.hops} hops`,
                  endpoint.budget.phases === null ? null : `${endpoint.budget.phases} phases`,
                ]
                  .filter(Boolean)
                  .join(" · ")}`}
              </Tag>
            ) : null}
            <SiteLink site={endpoint.site} />
          </span>
        }
        actions={null}
      />

      {detail.findings.length > 0 ? <Findings detail={detail} /> : null}

      <div className="gap-space-300 grid xl:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="gap-space-150 flex min-w-0 flex-col">
          <div className="gap-gutter flex flex-wrap items-center justify-between">
            <SegmentedNav
              label="View"
              options={[
                {
                  id: "tree",
                  label: "Tree",
                  to: `?${withParam("view", null)}`,
                  current: view === "tree",
                },
                {
                  id: "sequence",
                  label: "Sequence",
                  to: `?${withParam("view", "sequence")}`,
                  current: view === "sequence",
                },
              ]}
            />
            {view === "tree" ? (
              <div className="gap-gutter flex flex-wrap items-center">
                <Select
                  aria-label="Open calls"
                  className="w-52"
                  density="compact"
                  options={[
                    { label: "Calls closed", value: 0 },
                    { label: "Open calls 1 deep", value: 1 },
                    { label: "Open calls 2 deep", value: 2 },
                    { label: "Open calls 3 deep", value: 3 },
                    { label: "Open every call", value: FOLLOW_ALL },
                  ]}
                  value={follow}
                  onValueChange={(value) => {
                    setParams(
                      withParam("follow", value === 1 || value === null ? null : String(value)),
                      {
                        replace: true,
                      },
                    );
                  }}
                />
                <Checkbox
                  checked={background}
                  onCheckedChange={(checked) => {
                    setParams(withParam("background", checked ? "1" : null), { replace: true });
                  }}
                >
                  Open background work
                </Checkbox>
              </div>
            ) : null}
          </div>
          {view === "tree" ? (
            <EndpointTree
              // Opening follows the options when a step first renders, so new options start over.
              key={`${id} ${follow} ${background} ${report.version}`}
              nodes={detail.tree}
              options={{ followDepth: follow, background }}
              ancestors={[id]}
            />
          ) : (
            <SequenceDiagram source={detail.sequence} />
          )}
        </section>
        <aside className="gap-space-300 flex min-w-0 flex-col">
          {report.traces ? <RecordedCalls detail={detail} /> : null}
          <Callers detail={detail} />
        </aside>
      </div>
    </div>
  );
}

function Findings({ detail }: { detail: EndpointDetail }) {
  return (
    <ul className="gap-space-100 flex flex-col">
      {detail.findings.map((finding) => (
        <li key={finding.id} className="gap-space-100 flex flex-wrap items-baseline text-sm">
          <Tag
            tone={
              finding.severity === "error"
                ? "failed"
                : finding.severity === "warning"
                  ? "waiting"
                  : "muted"
            }
            title={finding.severity}
          >
            {ruleTitle(finding.rule)}
          </Tag>
          <span className="min-w-0 flex-1 text-[var(--bo-muted)]">{finding.message}</span>
          {finding.site ? <SiteLink site={finding.site} /> : null}
          <CopyPromptButton subject="finding" id={finding.id} />
        </li>
      ))}
    </ul>
  );
}

/** The calls recorded requests made, against those the analysis predicts of the endpoint's code. */
function RecordedCalls({ detail }: { detail: EndpointDetail }) {
  const { observed } = detail;
  if (!observed) {
    return (
      <Panel title="Recorded requests" leading={null} footer={null}>
        <p className="py-space-150 text-sm text-[var(--bo-muted)]">
          None. Open the page or call the endpoint on a development server, then read the traces
          again from the endpoints page.
        </p>
      </Panel>
    );
  }
  return (
    <Panel title="Recorded requests" leading={null} footer={null}>
      <p className="py-space-100 text-sm">
        <Recorded observed={observed} />
      </p>
      <ul className="divide-y divide-[color:var(--bo-border)]">
        {observed.own.map((call) => (
          <li
            key={`${call.kind} ${call.to} ${call.operation}`}
            className="gap-space-025 py-space-100 flex flex-col text-sm"
          >
            {call.target ? (
              <EndpointLink id={call.target} />
            ) : (
              <span>
                <span className="text-xs">
                  <LocusName id={call.to} />
                </span>{" "}
                <span className="font-semibold">{call.operation}</span>
              </span>
            )}
            <span className="gap-space-100 flex flex-wrap items-center text-xs text-[var(--bo-muted-2)]">
              <CallVerdict call={call} />
              {call.requests > 0
                ? `${call.requests} of ${observed.requests}${call.most > 1 ? `, up to ${call.most} times` : ""}`
                : null}
            </span>
          </li>
        ))}
      </ul>
      {observed.unnamed > 0 ? (
        <p className="py-space-100 text-xs text-[var(--bo-muted)]">
          The traces leave out what {observed.unnamed} more{" "}
          {observed.unnamed === 1 ? "call" : "calls"} reached.
        </p>
      ) : null}
    </Panel>
  );
}

function CallVerdict({ call }: { call: CallComparison }) {
  if (call.requests === 0) {
    return (
      <Tag
        tone="muted"
        title="Predicted, but no recorded request made it: a path they did not take, or one that cannot happen."
      >
        not seen
      </Tag>
    );
  }
  return call.prediction === "none" ? (
    <Tag tone="waiting" title="Recorded requests made it, but the analysis does not predict it.">
      not predicted
    </Tag>
  ) : (
    <Tag tone="live" title="Predicted, and recorded requests made it.">
      seen
    </Tag>
  );
}

function Callers({ detail }: { detail: EndpointDetail }) {
  return (
    <Panel title={`Callers (${detail.callers.length})`} leading={null} footer={null}>
      {detail.callers.length === 0 ? (
        <p className="py-space-150 text-sm text-[var(--bo-muted)]">
          No endpoint the analysis follows calls it: it is an entry point.
        </p>
      ) : (
        <ul className="divide-y divide-[color:var(--bo-border)]">
          {detail.callers.map((caller) => (
            <li
              key={`${caller.endpoint} ${caller.site.file}:${caller.site.line}:${caller.site.column}`}
              className="gap-space-025 py-space-100 flex flex-col text-sm"
            >
              <EndpointLink id={caller.endpoint} />
              <span className="gap-space-100 flex flex-wrap items-center">
                {caller.background ? (
                  <Tag tone="violet" title="Runs it in the background">
                    background
                  </Tag>
                ) : null}
                <SiteLink site={caller.site} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Renders the Mermaid source; Mermaid is large, so it loads when a diagram is first shown. */
function SequenceDiagram({ source }: { source: string }) {
  const container = useRef<HTMLDivElement>(null);
  const id = useId().replaceAll(":", "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    const dark = document.documentElement.classList.contains("dark");
    void import("mermaid")
      .then(async ({ default: mermaid }) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: dark ? "dark" : "neutral",
        });
        const { svg } = await mermaid.render(`sequence-${id}`, source);
        if (current && container.current) {
          // Mermaid's own output, sanitized by its strict security level.
          container.current.innerHTML = svg;
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (current) {
          setError(String(cause));
        }
      });
    return () => {
      current = false;
    };
  }, [id, source]);

  return (
    <div className="gap-space-100 flex flex-col">
      <div className="flex justify-end">
        <CopyButton value={source} label="Copy the Mermaid source" text="Copy Mermaid" />
      </div>
      {error ? <pre className="text-xs text-[var(--bo-failed)]">{error}</pre> : null}
      <div
        ref={container}
        className="mermaid-diagram p-space-200 overflow-x-auto rounded-[6px] border border-[color:var(--bo-border)] bg-[var(--bo-panel)]"
      />
    </div>
  );
}
