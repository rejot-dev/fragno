import type { Metrics } from "../analyze/metrics.ts";
import type { AnalyzedEndpoint, Finding, Report } from "../analyze/report.ts";
import { RULES, ruleTitle } from "../analyze/rule-guide.ts";
import { renderEndpoint, renderEndpointLine, siteText } from "../render/text.ts";
import type { Hotspot } from "./view.ts";

const ENDPOINTS_LISTED = 5;
const TREE_LINES = 60;

/**
 * A prompt for an agent to investigate a finding and propose a fix: what the analysis saw, where,
 * what the system aims for, and how to tell whether the finding is real.
 */
export function findingPrompt(report: Report, finding: Finding): string {
  const endpoints = cheapestFirst(report, finding.endpoints);
  const rule = RULES[finding.rule];
  return [
    `Investigate a finding of the topology analysis of ${report.root}, then propose a fix. Don't change code yet. Paths are relative to that directory.`,
    section("The finding", [
      `${ruleTitle(finding.rule)} (${finding.severity}, rule \`${finding.rule}\`): ${finding.message}`,
      finding.site ? `At ${siteText(finding.site)}.` : null,
      rule ? `What the rule means: ${rule.advice}` : null,
    ]),
    endpointsSection(endpoints, finding.endpoints.length),
    endpoints[0]
      ? section(`The critical path of \`${endpoints[0].id}\``, [tree(endpoints[0], 2)])
      : null,
    AIMS,
    steps(report.root, [
      `pnpm exec topology check --rule ${finding.rule}`,
      ...showCommand(endpoints[0]),
    ]),
  ]
    .filter((part) => part !== null)
    .join("\n\n");
}

/**
 * A prompt for an agent to make a call many endpoints wait for cheaper, or take it off their path.
 * `waiting` are the endpoints that wait for it, all of them.
 */
export function hotspotPrompt(
  report: Report,
  hotspot: Hotspot,
  waiting: readonly string[],
): string {
  const endpoints = cheapestFirst(report, waiting);
  const target = hotspot.target
    ? report.endpoints.find((endpoint) => endpoint.id === hotspot.target)
    : undefined;
  const call =
    hotspot.kind === "hop"
      ? `a call from \`${hotspot.from}\` to \`${hotspot.to} ${hotspot.operation ?? "?"}\``
      : `a call from \`${hotspot.from}\` to the external system \`${hotspot.to}\` (${hotspot.operation ?? "?"})`;
  return [
    `Investigate a hotspot the topology analysis of ${report.root} found, then propose how to make it cheaper or take it off the critical path. Don't change code yet. Paths are relative to that directory.`,
    section("The hotspot", [
      `At ${siteText(hotspot.site)}, ${call} is on the critical path of ${waiting.length} endpoints. It costs ${costText(hotspot.cost)}${hotspot.inLoop ? ", and a loop repeats it on some of them" : ""}.`,
    ]),
    target ? section("What the call does", [tree(target, 1)]) : null,
    endpointsSection(endpoints, waiting.length),
    endpoints[0]
      ? section(`Where it sits: the critical path of \`${endpoints[0].id}\``, [
          tree(endpoints[0], 1),
        ])
      : null,
    AIMS,
    steps(report.root, showCommand(endpoints[0])),
  ]
    .filter((part) => part !== null)
    .join("\n\n");
}

const AIMS = section("What the system aims for", [
  "- One round trip per thing that happens: a request waits for at most one hop to the locus that holds its data, and one retrieve and one mutate there.",
  "- Data lives where it is used. A hop between two transactions means the data is in the wrong place: colocate it, or replicate it, rather than call across. Only an external call justifies transactions in sequence (claim, send, record).",
  "- Work nobody waits for runs in the background, and reaches clients through a replica.",
]);

function steps(root: string, commands: readonly string[]): string {
  return section("How to go about it", [
    "1. Read the code at the sites above and decide whether what the analysis reports is real. It is static and pessimistic, and some of what it reports isn't so:",
    "   - It does not know a request's path, so code that runs only for some routes, like a check of `url.pathname`, looks like it runs on every route.",
    "   - It adds up `if`s that never run together: a run of conditions costs as if every one of them ran.",
    "   - It counts a lookup again even when the request caches it.",
    "   - It does not know how often a loop runs: `×n` means a loop repeats hops or phases on the critical path.",
    "   If it isn't real, say which of these it is, and propose how to make the analysis see it: a `@topology` marker such as `allow <rule> <reason>`, a change to `topology.ts`, or a fix to the analysis in `packages/topology`.",
    "2. If it is real, propose a fix that removes round trips rather than hides them: read the set in one retrieve, batch the calls, run the services in one unit of work, or move or replicate the data to where it is used. Say how the critical path changes.",
    `3. Check your reading with the topology CLI, from ${root}:`,
    ...commands.map((command) => `   ${command}`),
    "",
    "Use the topology skill if you have it: it explains the analysis, its markers, and its findings.",
  ]);
}

function showCommand(endpoint: AnalyzedEndpoint | undefined): string[] {
  return endpoint ? [`pnpm exec topology show '${endpoint.id}' --depth 3`] : [];
}

function endpointsSection(endpoints: readonly AnalyzedEndpoint[], total: number): string | null {
  if (endpoints.length === 0) {
    return null;
  }
  const listed = endpoints.slice(0, ENDPOINTS_LISTED);
  return section(
    total === 1 ? "The endpoint it is seen on" : `The endpoints it is seen on (${total})`,
    [
      "Cheapest first: there it weighs most. `hops` are calls to other loci, `phases` database round trips, both on the critical path.",
      ...listed.map((endpoint) => `- ${renderEndpointLine(endpoint)}`),
      total > listed.length ? `- and ${total - listed.length} more` : null,
    ],
  );
}

function tree(endpoint: AnalyzedEndpoint, depth: number): string {
  const lines = renderEndpoint(endpoint, { background: false, depth }).split("\n");
  const shown =
    lines.length > TREE_LINES
      ? [...lines.slice(0, TREE_LINES), `  … cut at ${TREE_LINES} lines; \`show\` prints all of it`]
      : lines;
  return ["```text", ...shown, "```"].join("\n");
}

function section(title: string, lines: readonly (string | null)[]): string {
  return [`## ${title}`, ...lines.filter((line) => line !== null)].join("\n");
}

function costText(metrics: Metrics): string {
  const parts = [
    `${metrics.hops} ${metrics.hops === 1 ? "hop" : "hops"}`,
    `${metrics.phases} ${metrics.phases === 1 ? "phase" : "phases"}`,
  ];
  return metrics.unbounded ? `${parts.join(" and ")}, growing with the data` : parts.join(" and ");
}

function cheapestFirst(report: Report, ids: readonly string[]): AnalyzedEndpoint[] {
  const wanted = new Set(ids);
  return report.endpoints
    .filter((endpoint) => wanted.has(endpoint.id))
    .toSorted(
      (a, b) =>
        a.metrics.roundTrips - b.metrics.roundTrips ||
        a.metrics.phases - b.metrics.phases ||
        a.id.localeCompare(b.id),
    );
}
