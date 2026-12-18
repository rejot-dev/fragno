import { PageHeading } from "@leyway/design-system/layout/page-heading";
import { SegmentedNav } from "@leyway/design-system/navigation/segmented-nav";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";

import type { Severity } from "../../src/analyze/report.ts";
import { RULES, ruleTitle } from "../../src/analyze/rule-guide.ts";
import type { FindingView } from "../../src/explore/view.ts";
import { useReport } from "./data.tsx";
import { CopyPromptButton, EndpointLink, SiteLink, Tag } from "./parts.tsx";

const SEVERITIES = [
  { id: "error", label: "Errors" },
  { id: "warning", label: "Warnings" },
  { id: "info", label: "Notes" },
] as const;

const ENDPOINTS_SHOWN = 3;

/** Findings grouped by rule, with what each rule means. */
export function FindingsPage() {
  const report = useReport();
  const [params] = useSearchParams();
  const severity = SEVERITIES.find(({ id }) => id === params.get("severity"))?.id ?? null;
  const rule = params.get("rule");
  const shown = report.findings.filter(
    (finding) =>
      (severity === null || finding.severity === severity) &&
      (rule === null || finding.rule === rule),
  );
  const byRule = new Map<string, FindingView[]>();
  for (const finding of shown) {
    byRule.set(finding.rule, [...(byRule.get(finding.rule) ?? []), finding]);
  }
  const rules = [...new Set(report.findings.map((finding) => finding.rule))].sort();
  const withParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null) {
      next.delete(key);
    } else {
      next.set(key, value);
    }
    return `?${next}`;
  };

  return (
    <div className="gap-space-300 flex flex-col">
      <PageHeading
        eyebrow="Findings"
        title="What the checks found"
        meta={`${shown.length} of ${report.findings.length} findings`}
        actions={null}
      />
      <div className="gap-space-150 flex flex-col">
        <SegmentedNav
          label="Severity"
          options={[
            {
              id: "all",
              label: "All",
              to: withParam("severity", null),
              current: severity === null,
            },
            ...SEVERITIES.map(({ id, label }) => ({
              id,
              label: `${label} ${report.findings.filter((finding) => finding.severity === id).length}`,
              to: withParam("severity", id),
              current: severity === id,
            })),
          ]}
        />
        <div className="gap-space-100 flex flex-wrap">
          <RuleLink to={withParam("rule", null)} current={rule === null} label="Every rule" />
          {rules.map((candidate) => (
            <RuleLink
              key={candidate}
              to={withParam("rule", candidate)}
              current={rule === candidate}
              label={`${ruleTitle(candidate)} ${report.findings.filter((finding) => finding.rule === candidate).length}`}
            />
          ))}
        </div>
      </div>
      {[...byRule].map(([ruleId, findings]) => (
        <section key={ruleId} className="gap-space-100 flex flex-col">
          <div>
            <h2 className="text-lg font-semibold">
              {ruleTitle(ruleId)}{" "}
              <span className="font-normal text-[var(--bo-muted-2)] tabular-nums">
                {findings.length}
              </span>
            </h2>
            {RULES[ruleId] ? (
              <p className="mt-space-050 text-sm text-[var(--bo-muted)]">{RULES[ruleId].advice}</p>
            ) : null}
          </div>
          <ul className="divide-y divide-[color:var(--bo-border)] border-y border-[color:var(--bo-border)]">
            {findings.map((finding) => (
              <FindingItem key={finding.id} finding={finding} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function RuleLink({ to, current, label }: { to: string; current: boolean; label: string }) {
  return (
    <Link
      to={to}
      aria-current={current ? "page" : undefined}
      className={`px-space-100 py-space-050 rounded-[4px] border text-xs font-semibold ${current ? "border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]" : "border-[color:var(--bo-border)] text-[var(--bo-muted)] hover:text-[var(--bo-fg)]"}`}
    >
      {label}
    </Link>
  );
}

const TONES: Record<Severity, "failed" | "waiting" | "muted"> = {
  error: "failed",
  warning: "waiting",
  info: "muted",
};

function FindingItem({ finding }: { finding: FindingView }) {
  const [all, setAll] = useState(false);
  const endpoints = all ? finding.endpoints : finding.endpoints.slice(0, ENDPOINTS_SHOWN);
  return (
    <li className="gap-space-050 py-space-150 flex flex-col">
      <div className="gap-space-100 flex flex-wrap items-baseline">
        <Tag tone={TONES[finding.severity]} title={null}>
          {finding.severity}
        </Tag>
        <span className="min-w-0 flex-1 text-sm">{finding.message}</span>
        {finding.site ? <SiteLink site={finding.site} /> : null}
        <CopyPromptButton subject="finding" id={finding.id} />
      </div>
      {finding.endpoints.length > 0 ? (
        <div className="gap-x-space-200 gap-y-space-050 flex flex-wrap items-baseline text-xs text-[var(--bo-muted)]">
          <span>on</span>
          {endpoints.map((endpoint) => (
            <EndpointLink key={endpoint} id={endpoint} />
          ))}
          {finding.endpoints.length > ENDPOINTS_SHOWN ? (
            <button
              type="button"
              onClick={() => {
                setAll(!all);
              }}
              className="font-semibold hover:text-[var(--bo-fg)]"
            >
              {all ? "fewer" : `and ${finding.endpoints.length - ENDPOINTS_SHOWN} more`}
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
