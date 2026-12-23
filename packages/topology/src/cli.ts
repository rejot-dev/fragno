import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { parseSync } from "oxc-parser";
import { tsImport } from "tsx/esm/api";

import type { AnalyzedEndpoint, Report } from "./analyze/report.ts";
import { analyzeTopology } from "./analyze/system.ts";
import { serveExplorer, type LoadedTopology } from "./explore/server.ts";
import { renderMap, renderSequence } from "./render/mermaid.ts";
import {
  renderEndpoint,
  renderEndpointTable,
  renderFindings,
  renderObservations,
  renderStores,
  renderSummary,
} from "./render/text.ts";
import { globToRegExp } from "./source/project.ts";
import type { TopologyDefinition } from "./topology.ts";
import { observe } from "./traces/observe.ts";
import { lastHours } from "./traces/trace.ts";

const USAGE = `Usage: topology <command> [filter] [options]

Commands:
  check              Summarize, list findings, and fail on errors.
  endpoints [filter] List endpoints and their critical path, most round trips first.
  show <filter>      Show what matching endpoints do, across loci.
  sequence <filter>  Print a Mermaid sequence diagram of the first matching endpoint.
  map                Print a Mermaid flowchart of the loci and channels.
  stores             List each store's entities, who reads and writes them, and their indexes.
  traces [filter]    Hold recorded requests against the analysis: the calls each endpoint made and
                     the calls predicted, those that took most time in all first. With a filter,
                     call by call.
  json               Print the report as JSON.
  serve              Explore the report in a browser; analyzes again when the code changes.

A filter matches endpoint IDs (\`<locus> <name>\`) by substring, or as a glob when it has \`*\`.

Options:
  --config <path>    The topology file (default: ./topology.ts).
  --severity <level> check: the least severe findings to list: error, warning, or info (default: warning).
  --rule <rule>      check: list only findings of this rule.
  --background       show: expand background work too.
  --depth <n>        show: how many hops deep to follow calls (default: 8).
  --since <hours>    traces, serve: how far back to read recorded requests (default: 24).
  --source <name>    traces: the topology's trace source to read (default: its first).
  --limit <n>        endpoints, show: how many endpoints to print (default: 20 for show).
  --port <n>         serve: the port (default: 5870; 0 picks a free one).
  --host <host>      serve: the host (default: 127.0.0.1).
`;

export async function run(argv: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      config: { type: "string", default: "topology.ts" },
      severity: { type: "string", default: "warning" },
      rule: { type: "string" },
      background: { type: "boolean", default: false },
      depth: { type: "string", default: "8" },
      limit: { type: "string" },
      since: { type: "string", default: "24" },
      source: { type: "string" },
      port: { type: "string", default: "5870" },
      host: { type: "string", default: "127.0.0.1" },
      help: { type: "boolean", default: false },
    },
  });
  const [command, filter] = positionals;
  if (values.help || !command) {
    process.stdout.write(USAGE);
    return command ? 0 : 1;
  }

  const traceHours = Number(values.since);
  if (!(traceHours > 0)) {
    process.stderr.write(`--since takes a number of hours, not \`${values.since}\`.\n`);
    return 1;
  }
  const configPath = resolve(values.config);
  if (!existsSync(configPath)) {
    process.stderr.write(`No topology file at ${configPath}.\n`);
    return 1;
  }
  if (command === "serve") {
    const explorer = await serveExplorer({
      load: () => loadTopology(configPath),
      host: values.host,
      port: Number(values.port),
      traceHours,
      webRoot: fileURLToPath(new URL("web", import.meta.url)),
      pollMs: 500,
    });
    process.stdout.write(`Exploring ${configPath} at ${explorer.url}\n`);
    // Serves until the process is stopped.
    await new Promise<never>(() => {});
  }

  const loaded = await loadTopology(configPath);
  const report = analyzeTopology(loaded.definition, loaded.file);
  const matching = filterEndpoints(report, filter);
  const limit = values.limit ? Number(values.limit) : null;

  switch (command) {
    case "check": {
      const order = { error: 0, warning: 1, info: 2 } as const;
      const threshold = order[values.severity as keyof typeof order] ?? 1;
      const findings = report.findings.filter(
        (finding) =>
          order[finding.severity] <= threshold && (!values.rule || finding.rule === values.rule),
      );
      process.stdout.write(`${renderSummary(report)}\n\n${renderFindings(findings)}\n`);
      return report.findings.some((finding) => finding.severity === "error") ? 1 : 0;
    }
    case "endpoints": {
      const sorted = [...matching].sort(
        (a, b) =>
          b.metrics.roundTrips - a.metrics.roundTrips ||
          b.metrics.phases - a.metrics.phases ||
          a.id.localeCompare(b.id),
      );
      process.stdout.write(`${renderEndpointTable(limit ? sorted.slice(0, limit) : sorted)}\n`);
      return 0;
    }
    case "show": {
      if (!filter) {
        process.stderr.write("show needs a filter.\n");
        return 1;
      }
      const shown = matching.slice(0, limit ?? 20);
      const options = { background: values.background, depth: Number(values.depth) };
      process.stdout.write(
        `${shown.map((endpoint) => renderEndpoint(endpoint, options)).join("\n\n")}\n`,
      );
      if (matching.length > shown.length) {
        process.stdout.write(
          `\n…and ${matching.length - shown.length} more; narrow the filter or raise --limit.\n`,
        );
      }
      return matching.length > 0 ? 0 : 1;
    }
    case "sequence": {
      const [endpoint] = matching;
      if (!filter || !endpoint) {
        process.stderr.write("sequence needs a filter that matches an endpoint.\n");
        return 1;
      }
      process.stdout.write(`${renderSequence(endpoint)}\n`);
      return 0;
    }
    case "map":
      process.stdout.write(`${renderMap(report)}\n`);
      return 0;
    case "stores":
      process.stdout.write(`${renderStores(report)}\n`);
      return 0;
    case "traces": {
      const { sources, readers } = loaded.definition.traces;
      const source = values.source
        ? sources.find(({ name }) => name === values.source)
        : sources[0];
      if (!source) {
        const names = sources.map(({ name }) => name).join(", ") || "none";
        process.stderr.write(`No such trace source; the topology has ${names}.\n`);
        return 1;
      }
      const observations = await observe(report, source, readers, lastHours(traceHours));
      process.stdout.write(
        `${renderObservations(matching, observations, { calls: filter !== undefined })}\n`,
      );
      return 0;
    }
    case "json":
      process.stdout.write(`${JSON.stringify(toJson(report), null, 2)}\n`);
      return 0;
    default:
      process.stderr.write(`Unknown command \`${command}\`.\n\n${USAGE}`);
      return 1;
  }
}

/** Imports the topology file afresh, with the local modules it imports, such as app recognizers. */
async function loadTopology(configPath: string): Promise<LoadedTopology> {
  const loaded = (await tsImport(pathToFileURL(configPath).href, import.meta.url)) as {
    default: TopologyDefinition;
  };
  return { definition: loaded.default, file: configPath, files: localImports(configPath) };
}

/** A module and the modules it imports by relative path, transitively. */
function localImports(entry: string): string[] {
  const files = [entry];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const { module } = parseSync(file, readFileSync(file, "utf8"));
    for (const { moduleRequest } of module.staticImports) {
      if (!moduleRequest.value.startsWith(".")) {
        continue;
      }
      const base = resolve(dirname(file), moduleRequest.value);
      const found = [base, `${base}.ts`, `${base}/index.ts`].find(
        (candidate) => candidate.endsWith(".ts") && existsSync(candidate),
      );
      if (found && !files.includes(found)) {
        files.push(found);
      }
    }
  }
  return files;
}

function filterEndpoints(report: Report, filter: string | undefined): readonly AnalyzedEndpoint[] {
  if (!filter) {
    return report.endpoints;
  }
  // An endpoint's whole ID names it alone, though it is the start of others' IDs too.
  const exact = report.endpoints.filter((endpoint) => endpoint.id === filter);
  if (exact.length > 0) {
    return exact;
  }
  if (filter.includes("*")) {
    const pattern = globToRegExp(filter);
    return report.endpoints.filter((endpoint) => pattern.test(endpoint.id));
  }
  const needle = filter.toLowerCase();
  return report.endpoints.filter((endpoint) => endpoint.id.toLowerCase().includes(needle));
}

function toJson(report: Report) {
  return {
    loci: [...report.loci.values()],
    channels: [...report.channels.values()],
    stores: [...report.stores].map(([id, store]) => ({
      id,
      entities: Object.fromEntries(store.entities),
    })),
    replicas: report.replicas,
    endpoints: report.endpoints.map(({ tree: _tree, ...endpoint }) => endpoint),
    findings: report.findings,
    stats: report.stats,
  };
}
