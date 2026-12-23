import {
  unitAccesses,
  unitSideEffects,
  type AccessEntry,
  type Expanded,
} from "../analyze/expand.ts";
import type { AnalyzedEndpoint, Finding, Report } from "../analyze/report.ts";
import type { Site } from "../model.ts";
import type { CallComparison, EndpointObservation, Observations } from "../traces/observe.ts";

export type TreeOptions = {
  /** Whether to expand what background work does. */
  background: boolean;
  /** How many hops deep to follow calls. */
  depth: number;
};

export function siteText(site: Site | null): string {
  return site ? `${site.file}:${site.line}` : "";
}

export function renderEndpointLine(endpoint: AnalyzedEndpoint): string {
  const { metrics, budget } = endpoint;
  const cost = [
    `hops ${metrics.hops}`,
    `phases ${metrics.phases}`,
    `round trips ${metrics.roundTrips}`,
    ...(metrics.unbounded ? ["×n"] : []),
  ].join(" · ");
  const budgetText = budget
    ? `  budget ${[
        Number.isFinite(budget.hops) ? `hops ${budget.hops}` : null,
        Number.isFinite(budget.phases) ? `phases ${budget.phases}` : null,
      ]
        .filter(Boolean)
        .join(" · ")}`
    : "";
  return `${endpoint.id}  ${cost}${budgetText}`;
}

export function renderEndpoint(endpoint: AnalyzedEndpoint, options: TreeOptions): string {
  const lines = [renderEndpointLine(endpoint), `  ${siteText(endpoint.site)}`];
  const rendered = new Set<Expanded>();
  renderChildren(flatten(endpoint.tree), "  ", lines, options, 0, rendered);
  return lines.join("\n");
}

/** A tree's items in order, with sequences flattened and empty nodes dropped. */
function flatten(node: Expanded): Expanded[] {
  if (node.kind === "none") {
    return [];
  }
  if (node.kind === "seq") {
    return node.items.flatMap(flatten);
  }
  return [node];
}

function renderChildren(
  items: readonly Expanded[],
  indent: string,
  lines: string[],
  options: TreeOptions,
  depth: number,
  rendered: Set<Expanded>,
) {
  const visible = items.filter((item) => hasContent(item, options));
  visible.forEach((item, index) => {
    const last = index === visible.length - 1;
    renderNode(item, indent, last, lines, options, depth, rendered);
  });
}

function renderNode(
  node: Expanded,
  indent: string,
  last: boolean,
  lines: string[],
  options: TreeOptions,
  depth: number,
  rendered: Set<Expanded>,
) {
  const branch = `${indent}${last ? "└─ " : "├─ "}`;
  const nextIndent = `${indent}${last ? "   " : "│  "}`;
  switch (node.kind) {
    case "seq":
      renderChildren(flatten(node), indent, lines, options, depth, rendered);
      return;
    case "par":
      lines.push(`${branch}in parallel`);
      renderChildren(
        node.items.flatMap((item) => (item.kind === "seq" ? [item] : flatten(item))),
        nextIndent,
        lines,
        options,
        depth,
        rendered,
      );
      return;
    case "alt": {
      const branches = node.items.filter((item) => hasContent(item, options));
      const optional = node.items.some((item) => !hasContent(item, options));
      if (branches.length === 1 && optional) {
        lines.push(`${branch}sometimes`);
        renderChildren(flatten(branches[0]), nextIndent, lines, options, depth, rendered);
        return;
      }
      lines.push(`${branch}one of${optional ? " (or nothing)" : ""}`);
      branches.forEach((item, index) => {
        const lastBranch = index === branches.length - 1;
        lines.push(`${nextIndent}${lastBranch ? "└─ " : "├─ "}case ${index + 1}`);
        renderChildren(
          flatten(item),
          `${nextIndent}${lastBranch ? "   " : "│  "}`,
          lines,
          options,
          depth,
          rendered,
        );
      });
      return;
    }
    case "loop":
      lines.push(`${branch}for each (${node.mode})  ${siteText(node.site)}`);
      renderChildren(flatten(node.body), nextIndent, lines, options, depth, rendered);
      return;
    case "hop": {
      const status = node.resolution === "resolved" ? "" : `  [${node.resolution}]`;
      lines.push(
        `${branch}→ ${node.to} ${node.endpoint ?? "?"}  (${node.channel})${status}  ${siteText(node.site)}`,
      );
      if (depth + 1 >= options.depth) {
        if (hasContent(node.body, options)) {
          lines.push(`${nextIndent}…`);
        }
        return;
      }
      if (rendered.has(node.body) && hasContent(node.body, options)) {
        lines.push(`${nextIndent}(as above)`);
        return;
      }
      rendered.add(node.body);
      renderChildren(flatten(node.body), nextIndent, lines, options, depth + 1, rendered);
      return;
    }
    case "background": {
      const target = node.to === node.from ? "" : ` → ${node.to}`;
      lines.push(`${branch}⇢ ${node.name}${target}  (${node.channel})  ${siteText(node.site)}`);
      if (!options.background) {
        return;
      }
      if (rendered.has(node.body) && hasContent(node.body, options)) {
        lines.push(`${nextIndent}(as above)`);
        return;
      }
      rendered.add(node.body);
      renderChildren(flatten(node.body), nextIndent, lines, options, depth, rendered);
      return;
    }
    case "unit-of-work": {
      lines.push(`${branch}unit of work  ${siteText(node.site)}`);
      const reads = unitAccesses(node.retrieve);
      const writes = unitAccesses(node.mutate);
      const rows: string[] = [];
      if (reads.length > 0) {
        rows.push(`retrieve: ${reads.map(describeAccess).join(", ")}`);
      }
      if (writes.length > 0) {
        rows.push(`mutate: ${writes.map(describeAccess).join(", ")}`);
      }
      const inner = [...unitSideEffects(node.retrieve), ...unitSideEffects(node.mutate)];
      rows.forEach((row, index) => {
        const lastRow =
          index === rows.length - 1 &&
          inner.filter((item) => hasContent(item, options)).length === 0;
        lines.push(`${nextIndent}${lastRow ? "└─ " : "├─ "}${row}`);
      });
      renderChildren(inner, nextIndent, lines, options, depth, rendered);
      return;
    }
    case "access":
      lines.push(
        `${branch}${node.access.operation} ${describeAccess({ access: node.access, repeated: false })}`,
      );
      return;
    case "external":
      lines.push(`${branch}↗ ${node.system} ${node.operation}  ${siteText(node.site)}`);
      return;
    case "opaque":
      lines.push(`${branch}? ${node.reason}  ${siteText(node.site)}`);
      return;
    case "none":
      return;
  }
}

function describeAccess({ access, repeated }: AccessEntry): string {
  const index = access.operation === "read" && access.index ? ` via ${access.index}` : "";
  const method = access.operation === "write" ? ` (${access.method})` : "";
  return `${access.store}.${access.entity}${index}${method}${repeated ? " ×n" : ""}`;
}

function hasContent(node: Expanded, options: TreeOptions): boolean {
  switch (node.kind) {
    case "none":
      return false;
    case "seq":
    case "par":
    case "alt":
      return node.items.some((item) => hasContent(item, options));
    case "loop":
      return hasContent(node.body, options);
    case "access":
    case "background":
    case "external":
    case "hop":
    case "opaque":
    case "unit-of-work":
      break;
  }
  return true;
}

export function renderFindings(findings: readonly Finding[]): string {
  if (findings.length === 0) {
    return "No findings.";
  }
  return findings
    .map((finding) => {
      const where = finding.site ? `  ${siteText(finding.site)}` : "";
      const endpoints =
        finding.endpoints.length === 0
          ? ""
          : `\n    on ${finding.endpoints.slice(0, 3).join(", ")}${finding.endpoints.length > 3 ? ` and ${finding.endpoints.length - 3} more` : ""}`;
      return `${finding.severity.padEnd(7)} ${finding.rule}${where}\n    ${finding.message}${endpoints}`;
    })
    .join("\n");
}

export function renderSummary(report: Report): string {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const finding of report.findings) {
    counts[finding.severity] += 1;
  }
  const byRule = new Map<string, number>();
  for (const finding of report.findings) {
    byRule.set(finding.rule, (byRule.get(finding.rule) ?? 0) + 1);
  }
  const worst = [...report.endpoints]
    .filter((endpoint) => endpoint.trigger !== "message" && endpoint.trigger !== "schedule")
    .sort(
      (a, b) => b.metrics.roundTrips - a.metrics.roundTrips || b.metrics.phases - a.metrics.phases,
    )
    .slice(0, 5);
  return [
    `${report.stats.modules} modules, ${report.loci.size} loci, ${report.endpoints.length} endpoints, ${report.stores.size} stores (${report.stats.durationMs} ms)`,
    `${counts.error} errors, ${counts.warning} warnings, ${counts.info} notes: ${[...byRule].map(([rule, count]) => `${rule} ${count}`).join(", ")}`,
    "",
    "Most round trips:",
    ...worst.map((endpoint) => `  ${renderEndpointLine(endpoint)}`),
  ].join("\n");
}

export function renderEndpointTable(endpoints: readonly AnalyzedEndpoint[]): string {
  return endpoints.map(renderEndpointLine).join("\n");
}

export function renderStores(report: Report): string {
  const usage = new Map<
    string,
    { reads: Set<string>; writes: Set<string>; loci: Set<string>; indexes: Set<string> }
  >();
  for (const endpoint of report.endpoints) {
    const visit = (node: Expanded, seen: Set<Expanded>) => {
      if (seen.has(node)) {
        return;
      }
      seen.add(node);
      switch (node.kind) {
        case "access": {
          const key = `${node.access.store}.${node.access.entity}`;
          let entry = usage.get(key);
          if (!entry) {
            entry = { reads: new Set(), writes: new Set(), loci: new Set(), indexes: new Set() };
            usage.set(key, entry);
          }
          (node.access.operation === "read" ? entry.reads : entry.writes).add(endpoint.id);
          entry.loci.add(node.locus);
          if (node.access.index) {
            entry.indexes.add(node.access.index);
          }
          return;
        }
        case "seq":
        case "par":
        case "alt":
          node.items.forEach((item) => {
            visit(item, seen);
          });
          return;
        case "loop":
        case "hop":
        case "background":
          visit(node.body, seen);
          return;
        case "unit-of-work":
          visit(node.retrieve, seen);
          visit(node.mutate, seen);
          return;
        case "external":
        case "none":
        case "opaque":
          return;
      }
    };
    visit(endpoint.tree, new Set());
  }
  const lines: string[] = [];
  for (const [storeId, store] of [...report.stores].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(storeId);
    for (const [entity, { indexes, uniqueIndexes }] of [...store.entities].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const entry = usage.get(`${storeId}.${entity}`);
      const used = entry?.indexes ?? new Set<string>();
      const indexText = indexes
        .map((index) =>
          used.has(index)
            ? index
            : uniqueIndexes.includes(index)
              ? `${index} (unique)`
              : `${index} (unused)`,
        )
        .join(", ");
      lines.push(
        `  ${entity}  read by ${entry?.reads.size ?? 0}, written by ${entry?.writes.size ?? 0} endpoints${entry ? ` in ${[...entry.loci].join(", ")}` : ""}`,
      );
      if (indexes.length > 0) {
        lines.push(`    indexes: ${indexText}`);
      }
    }
  }
  return lines.join("\n");
}

/** The endpoints recorded requests reached, those they spent most time in first. */
export function renderObservations(
  endpoints: readonly AnalyzedEndpoint[],
  observations: Observations,
  options: { calls: boolean },
): string {
  const lines = [
    `${observations.traces} traces since ${observations.since} from ${observations.source}`,
  ];
  const seen = endpoints
    .flatMap((endpoint) => {
      const observation = observations.endpoints.get(endpoint.id);
      return observation ? [{ endpoint, observation }] : [];
    })
    .toSorted(
      (a, b) =>
        totalMs(b.observation) - totalMs(a.observation) ||
        a.endpoint.id.localeCompare(b.endpoint.id),
    );
  for (const { endpoint, observation } of seen) {
    const { requests, represents, durationMs, calls, own, unnamed } = observation;
    lines.push(
      "",
      endpoint.id,
      `  ${represents} requests${represents === requests ? "" : ` (${requests} read)`} · ${durationText(durationMs)} · calls ${calls.median} median, ${calls.most} most · predicted ${endpoint.metrics.hops} hops in a row${endpoint.metrics.unbounded ? " ×n" : ""}`,
    );
    if (options.calls) {
      lines.push(...own.map((call) => `  ${renderComparison(call, requests)}`));
      if (unnamed > 0) {
        lines.push(`  unnamed      ${unnamed} calls whose callee the traces leave out`);
      }
    }
  }
  if (!options.calls && observations.unknown.size > 0) {
    lines.push("", "Endpoints the analysis does not know:");
    lines.push(...[...observations.unknown].map(([id, requests]) => `  ${requests}  ${id}`));
  }
  return lines.join("\n");
}

function totalMs({ represents, durationMs }: EndpointObservation): number {
  return represents * (durationMs ?? 0);
}

function durationText(durationMs: number | null): string {
  return durationMs === null ? "still running" : `${durationMs} ms`;
}

function renderComparison(call: CallComparison, requests: number): string {
  const name = `${call.to}${call.operation === null ? "" : ` ${call.operation}`}`;
  if (call.requests === 0) {
    return `not seen     ${name}${call.prediction === "background" ? " (background)" : ""}`;
  }
  const mark = call.prediction === "none" ? "unpredicted" : "seen       ";
  const times = call.most > 1 ? `, up to ${call.most} times` : "";
  return `${mark}  ${name} (${call.requests} of ${requests} requests${times}, ${durationText(call.durationMs)})`;
}
