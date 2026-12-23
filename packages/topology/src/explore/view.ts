import {
  unitAccesses,
  unitSideEffects,
  type AccessEntry,
  type Expanded,
  type HopResolution,
} from "../analyze/expand.ts";
import { measurerFor, type Measurer, type Metrics } from "../analyze/metrics.ts";
import type {
  AnalyzedEndpoint,
  ChannelInfo,
  Finding,
  LocusInfo,
  ReplicaInfo,
  Report,
} from "../analyze/report.ts";
import { readIndexes } from "../analyze/rules.ts";
import type { Access, Budget, Site } from "../model.ts";
import type { EndpointTrigger } from "../recognizer.ts";
import { renderSequence } from "../render/mermaid.ts";
import type { ExternalDeclaration } from "../topology.ts";
import type { EndpointObservation, Observations } from "../traces/observe.ts";
import { findingPrompt, hotspotPrompt } from "./prompt.ts";

/** What the explorer shows of a report: plain data, with endpoint trees cut at each hop. */
export type ExplorerReport = {
  version: number;
  analyzedAt: string;
  /** Absolute; sites are relative to it. */
  root: string;
  stats: Report["stats"];
  loci: readonly LocusView[];
  /** External systems the code calls, by name. */
  systems: readonly string[];
  /** External systems the topology declares or the code calls. */
  externals: readonly ExternalView[];
  channels: readonly ChannelView[];
  replicas: readonly ReplicaView[];
  endpoints: readonly EndpointRow[];
  findings: readonly FindingView[];
  hotspots: readonly Hotspot[];
  edges: readonly MapEdge[];
  stores: readonly StoreView[];
  /** The recorded requests endpoints were held against; null without a source of them. */
  traces: TracesView | null;
};

export type TracesView = Pick<Observations, "sources" | "since" | "until" | "traces"> & {
  /** Endpoints that served requests and the analysis does not know. */
  unknown: readonly { endpoint: string; requests: number }[];
};

export type LocusView = LocusInfo & {
  endpoints: number;
  /** Stores its endpoints read or write. */
  stores: readonly string[];
  findings: number;
};

/** A channel, and at how many sites the code uses it, within a locus or between two. */
export type ChannelView = ChannelInfo & { sites: number };

/** A finding, with its index in the report to ask the explorer about it by. */
export type FindingView = Finding & { id: number };

/**
 * An external system. A system a recognizer brings, like a storage binding, or `http` for hosts no
 * declared system serves, has no declaration.
 */
export type ExternalView = {
  name: string;
  declaration: ExternalDeclaration | null;
  declaredAt: Site | null;
};

export type ReplicaView = ReplicaInfo & {
  /** The source's locus ID, or null when no locus has the ID or alias. */
  sourceLocus: string | null;
};

/** Budgets leave a dimension unlimited with Infinity, which JSON cannot carry. */
export type BudgetView = { hops: number | null; phases: number | null };

export type EndpointRow = {
  id: string;
  locus: string;
  name: string;
  trigger: EndpointTrigger;
  group: string | null;
  site: Site;
  budget: BudgetView | null;
  metrics: Metrics;
  overBudget: boolean;
  findings: number;
  callers: number;
  /** What recorded requests to it did; null when there are none. */
  observed: Pick<EndpointObservation, "requests" | "calls"> | null;
};

/**
 * A step of an endpoint, as the explorer draws it. Lists are sequences. A hop names the endpoint it
 * reaches instead of containing it, so a tree holds only what its endpoint's own code does.
 */
export type TreeNode =
  | { kind: "parallel"; cost: Metrics; lanes: readonly (readonly TreeNode[])[] }
  | {
      kind: "branches";
      cost: Metrics;
      /** Whether a path does none of the branches. */
      optional: boolean;
      branches: readonly (readonly TreeNode[])[];
    }
  | {
      kind: "loop";
      cost: Metrics;
      mode: "sequential" | "parallel";
      site: Site;
      body: readonly TreeNode[];
    }
  | {
      kind: "hop";
      cost: Metrics;
      channel: string;
      from: string;
      to: string;
      endpoint: string | null;
      /** The ID of the endpoint reached, when the analysis followed it. */
      target: string | null;
      resolution: HopResolution;
      site: Site;
    }
  | {
      kind: "background";
      /** What the work costs where it runs; the caller does not wait for it. */
      cost: Metrics;
      channel: string;
      from: string;
      to: string;
      name: string;
      site: Site;
      /** The endpoint the work runs, like a hook's or an alarm's; its body is that endpoint's. */
      target: string | null;
      body: readonly TreeNode[];
    }
  | {
      kind: "unit-of-work";
      cost: Metrics;
      locus: string;
      site: Site;
      reads: readonly AccessEntry[];
      writes: readonly AccessEntry[];
      /** What it queues, like hooks. */
      effects: readonly TreeNode[];
    }
  | { kind: "access"; cost: Metrics; locus: string; access: Access; site: Site }
  | {
      kind: "external";
      cost: Metrics;
      locus: string;
      system: string;
      operation: string;
      site: Site;
    }
  | { kind: "opaque"; cost: Metrics; locus: string; reason: string; site: Site };

export type Caller = {
  endpoint: string;
  site: Site;
  channel: string;
  /** Whether the caller runs it in the background rather than waiting for it. */
  background: boolean;
};

export type EndpointDetail = {
  endpoint: EndpointRow;
  tree: readonly TreeNode[];
  callers: readonly Caller[];
  findings: readonly FindingView[];
  observed: EndpointObservation | null;
  /** A Mermaid sequence diagram. */
  sequence: string;
};

/** A call site on the critical path of many endpoints: where one change speeds up all of them. */
export type Hotspot = {
  /** Its rank, to ask the explorer about it by. */
  id: number;
  kind: "hop" | "external";
  site: Site;
  from: string;
  /** The locus or external system called. */
  to: string;
  /** The endpoint or operation called. */
  operation: string | null;
  target: string | null;
  cost: Metrics;
  /** Whether a loop repeats it on some endpoint's critical path. */
  inLoop: boolean;
  endpoints: number;
  examples: readonly string[];
};

export type MapCall = { caller: string; target: string | null; site: Site; channel: string };

export type MapEdge = {
  id: string;
  kind: "call" | "send" | "external" | "replica";
  from: string;
  to: string;
  channels: readonly string[];
  /** The code behind the edge; none for a replica. */
  calls: readonly MapCall[];
  /** For a replica: the entities it carries. */
  entities: readonly string[] | "all";
};

export type EntityUse = { endpoint: string; locus: string; background: boolean };

export type IndexView = { name: string; unique: boolean; used: boolean };

export type EntityView = {
  name: string;
  indexes: readonly IndexView[];
  reads: readonly EntityUse[];
  writes: readonly EntityUse[];
  /** Whether a replica carries it to a client. */
  replicated: boolean;
};

export type StoreView = {
  id: string;
  declaredAt: Site;
  /** Loci whose endpoints use it. */
  loci: readonly string[];
  entities: readonly EntityView[];
};

/** What to write a prompt for an agent about. */
export type PromptSubject = { kind: "finding"; id: number } | { kind: "hotspot"; id: number };

export type Explorer = {
  report: ExplorerReport;
  endpoint(id: string): EndpointDetail | null;
  /** A prompt for an agent to investigate a finding or a hotspot; null when there is no such one. */
  prompt(subject: PromptSubject): string | null;
};

const HOTSPOT_LIMIT = 100;
const HOTSPOT_EXAMPLES = 5;

/** Builds what the explorer serves from a report. Endpoint details are built on request. */
export function buildExplorer(
  report: Report,
  observations: Observations | null,
  version: number,
): Explorer {
  const observedOf = (id: string) => observations?.endpoints.get(id) ?? null;
  const measurer = measurerFor(report.loci);
  const endpointsById = new Map(report.endpoints.map((endpoint) => [endpoint.id, endpoint]));
  const own = ownUsage(report, endpointsById);
  const findings = report.findings.map((finding, id): FindingView => ({ ...finding, id }));
  const findingsByEndpoint = new Map<string, FindingView[]>();
  for (const finding of findings) {
    for (const endpoint of finding.endpoints) {
      findingsByEndpoint.set(endpoint, [...(findingsByEndpoint.get(endpoint) ?? []), finding]);
    }
  }
  const rows = new Map(
    report.endpoints.map((endpoint) => [
      endpoint.id,
      endpointRow(
        endpoint,
        findingsByEndpoint.get(endpoint.id)?.length ?? 0,
        own,
        observedOf(endpoint.id),
      ),
    ]),
  );
  const replicas = report.replicas.map((replica) => ({
    ...replica,
    sourceLocus: resolveLocus(report.loci, replica.source.locus),
  }));

  const ranked = hotspots(report, measurer, endpointsById);
  const details = new Map<string, EndpointDetail>();
  return {
    report: {
      version,
      analyzedAt: new Date().toISOString(),
      root: report.root,
      stats: report.stats,
      loci: [...report.loci.values()].map((locus) => ({
        ...locus,
        endpoints: report.endpoints.filter((endpoint) => endpoint.locus === locus.id).length,
        stores: [...(own.storesByLocus.get(locus.id) ?? [])].sort(),
        findings: report.findings.filter((finding) =>
          finding.endpoints.some((endpoint) => endpointsById.get(endpoint)?.locus === locus.id),
        ).length,
      })),
      systems: [...own.systems].sort(),
      externals: [
        ...[...report.externals.values()].map(({ name, declaration, declaredAt }) => ({
          name,
          declaration,
          declaredAt,
        })),
        ...[...own.systems]
          .filter((name) => !report.externals.has(name))
          .map((name) => ({ name, declaration: null, declaredAt: null })),
      ].toSorted((a, b) => a.name.localeCompare(b.name)),
      channels: [...report.channels.values()].map((channel) => ({
        ...channel,
        sites: own.channelSites.get(channel.id)?.size ?? 0,
      })),
      replicas,
      endpoints: [...rows.values()],
      findings,
      hotspots: ranked.map(({ hotspot }) => hotspot),
      edges: [...own.edges.values(), ...replicaEdges(replicas)],
      stores: storeViews(report, own, replicas),
      traces: observations && {
        sources: observations.sources,
        since: observations.since,
        until: observations.until,
        traces: observations.traces,
        unknown: [...observations.unknown].map(([endpoint, requests]) => ({ endpoint, requests })),
      },
    },
    endpoint(id) {
      const cached = details.get(id);
      if (cached) {
        return cached;
      }
      const endpoint = endpointsById.get(id);
      const row = rows.get(id);
      if (!endpoint || !row) {
        return null;
      }
      const detail: EndpointDetail = {
        endpoint: row,
        tree: treeList(endpoint.tree, { measurer, endpointsById }),
        callers: own.callers.get(id) ?? [],
        findings: findingsByEndpoint.get(id) ?? [],
        observed: observedOf(id),
        sequence: renderSequence(endpoint),
      };
      details.set(id, detail);
      return detail;
    },
    prompt(subject) {
      switch (subject.kind) {
        case "finding": {
          const finding = report.findings[subject.id];
          return finding ? findingPrompt(report, finding) : null;
        }
        case "hotspot": {
          const entry = ranked[subject.id];
          return entry ? hotspotPrompt(report, entry.hotspot, entry.waiting) : null;
        }
      }
      return null;
    },
  };
}

function endpointRow(
  endpoint: AnalyzedEndpoint,
  findings: number,
  own: OwnUsage,
  observed: EndpointObservation | null,
): EndpointRow {
  const { budget, metrics } = endpoint;
  return {
    id: endpoint.id,
    locus: endpoint.locus,
    name: endpoint.name,
    trigger: endpoint.trigger,
    group: endpoint.group,
    site: endpoint.site,
    budget: budget ? budgetView(budget) : null,
    metrics,
    overBudget: budget !== null && (metrics.hops > budget.hops || metrics.phases > budget.phases),
    findings,
    callers: own.callers.get(endpoint.id)?.length ?? 0,
    observed: observed && { requests: observed.requests, calls: observed.calls },
  };
}

function budgetView(budget: Budget): BudgetView {
  return {
    hops: Number.isFinite(budget.hops) ? budget.hops : null,
    phases: Number.isFinite(budget.phases) ? budget.phases : null,
  };
}

function resolveLocus(loci: ReadonlyMap<string, LocusInfo>, idOrAlias: string): string | null {
  if (loci.has(idOrAlias)) {
    return idOrAlias;
  }
  return [...loci.values()].find((locus) => locus.aliases.includes(idOrAlias))?.id ?? null;
}

type TreeContext = {
  measurer: Measurer;
  endpointsById: ReadonlyMap<string, AnalyzedEndpoint>;
};

/** The endpoint a background job runs, when it is one: then the job is drawn as a link to it. */
function backgroundTarget(
  node: Extract<Expanded, { kind: "background" }>,
  endpointsById: ReadonlyMap<string, AnalyzedEndpoint>,
): string | null {
  const id = `${node.to} ${node.name}`;
  return endpointsById.has(id) ? id : null;
}

function treeList(node: Expanded, context: TreeContext): TreeNode[] {
  const cost = () => context.measurer.measure(node);
  switch (node.kind) {
    case "none":
      return [];
    case "seq":
      return node.items.flatMap((item) => treeList(item, context));
    case "par": {
      const lanes = node.items
        .map((item) => treeList(item, context))
        .filter((lane) => lane.length > 0);
      if (lanes.length <= 1) {
        return lanes[0] ?? [];
      }
      return [{ kind: "parallel", cost: cost(), lanes }];
    }
    case "alt": {
      const branches = node.items.map((item) => treeList(item, context));
      const taken = branches.filter((branch) => branch.length > 0);
      const optional = taken.length < branches.length;
      if (taken.length === 0) {
        return [];
      }
      if (taken.length === 1 && !optional) {
        return taken[0];
      }
      return [{ kind: "branches", cost: cost(), optional, branches: taken }];
    }
    case "loop": {
      const body = treeList(node.body, context);
      return body.length === 0
        ? []
        : [{ kind: "loop", cost: cost(), mode: node.mode, site: node.site, body }];
    }
    case "hop":
      return [
        {
          kind: "hop",
          cost: cost(),
          channel: node.channel,
          from: node.from,
          to: node.to,
          endpoint: node.endpoint,
          target: node.resolution === "resolved" ? `${node.to} ${node.endpoint}` : null,
          resolution: node.resolution,
          site: node.site,
        },
      ];
    case "background": {
      const target = backgroundTarget(node, context.endpointsById);
      return [
        {
          kind: "background",
          cost: context.measurer.measure(node.body),
          channel: node.channel,
          from: node.from,
          to: node.to,
          name: node.name,
          site: node.site,
          target,
          body: target ? [] : treeList(node.body, context),
        },
      ];
    }
    case "unit-of-work":
      return [
        {
          kind: "unit-of-work",
          cost: cost(),
          locus: node.locus,
          site: node.site,
          reads: unitAccesses(node.retrieve),
          writes: unitAccesses(node.mutate),
          effects: [...unitSideEffects(node.retrieve), ...unitSideEffects(node.mutate)].flatMap(
            (effect) => treeList(effect, context),
          ),
        },
      ];
    case "access":
      return [
        { kind: "access", cost: cost(), locus: node.locus, access: node.access, site: node.site },
      ];
    case "external":
      return [
        {
          kind: "external",
          cost: cost(),
          locus: node.locus,
          system: node.system,
          operation: node.operation,
          site: node.site,
        },
      ];
    case "opaque":
      break;
  }
  return [
    { kind: "opaque", cost: cost(), locus: node.locus, reason: node.reason, site: node.site },
  ];
}

type OwnUsage = {
  callers: ReadonlyMap<string, Caller[]>;
  edges: ReadonlyMap<string, MapEdge & { calls: MapCall[] }>;
  storesByLocus: ReadonlyMap<string, Set<string>>;
  systems: ReadonlySet<string>;
  /** The sites using each channel, by channel. */
  channelSites: ReadonlyMap<string, ReadonlySet<string>>;
  /** By `<store>.<entity>`. */
  entities: ReadonlyMap<string, { reads: EntityUse[]; writes: EntityUse[] }>;
};

/**
 * What each endpoint's own code does: whom it calls, which entities it touches. Calls are not
 * followed, since the endpoint they reach is counted for itself; background work that is no
 * endpoint of its own is counted, as background, for the endpoint that starts it.
 */
function ownUsage(report: Report, endpointsById: ReadonlyMap<string, AnalyzedEndpoint>): OwnUsage {
  const callers = new Map<string, Caller[]>();
  const edges = new Map<string, MapEdge & { calls: MapCall[] }>();
  const storesByLocus = new Map<string, Set<string>>();
  const systems = new Set<string>();
  const channelSites = new Map<string, Set<string>>();
  const entities = new Map<string, { reads: EntityUse[]; writes: EntityUse[] }>();

  const addCall = (
    kind: MapEdge["kind"],
    from: string,
    to: string,
    call: MapCall,
    background: boolean,
  ) => {
    if (call.target) {
      const list = callers.get(call.target) ?? [];
      if (
        !list.some((caller) => caller.endpoint === call.caller && sameSite(caller.site, call.site))
      ) {
        list.push({ endpoint: call.caller, site: call.site, channel: call.channel, background });
      }
      callers.set(call.target, list);
    }
    if (kind !== "external") {
      const sites = channelSites.get(call.channel) ?? new Set();
      sites.add(`${call.site.file}:${call.site.line}:${call.site.column}`);
      channelSites.set(call.channel, sites);
    }
    if (from === to) {
      return;
    }
    const id = `${kind} ${from} ${to}`;
    let edge = edges.get(id);
    if (!edge) {
      edge = { id, kind, from, to, channels: [], calls: [], entities: [] };
      edges.set(id, edge);
    }
    if (!edge.channels.includes(call.channel)) {
      edge.channels = [...edge.channels, call.channel];
    }
    if (
      !edge.calls.some(
        (existing) =>
          existing.caller === call.caller &&
          existing.target === call.target &&
          sameSite(existing.site, call.site),
      )
    ) {
      edge.calls.push(call);
    }
  };

  for (const endpoint of report.endpoints) {
    // Messages and schedules, like hooks and alarms, are themselves background work: what they
    // read and write, no request waits for.
    const backgroundEndpoint = endpoint.trigger === "message" || endpoint.trigger === "schedule";
    const seen = new Set<Expanded>();
    const visit = (node: Expanded, background: boolean) => {
      if (seen.has(node)) {
        return;
      }
      seen.add(node);
      switch (node.kind) {
        case "seq":
        case "par":
        case "alt":
          for (const item of node.items) {
            visit(item, background);
          }
          return;
        case "loop":
          visit(node.body, background);
          return;
        case "unit-of-work":
          visit(node.retrieve, background);
          visit(node.mutate, background);
          return;
        case "hop":
          if (node.resolution !== "unknown-locus") {
            addCall(
              "call",
              node.from,
              node.to,
              {
                caller: endpoint.id,
                target: node.resolution === "resolved" ? `${node.to} ${node.endpoint}` : null,
                site: node.site,
                channel: node.channel,
              },
              background,
            );
          }
          return;
        case "background": {
          const target = backgroundTarget(node, endpointsById);
          addCall(
            "send",
            node.from,
            node.to,
            { caller: endpoint.id, target, site: node.site, channel: node.channel },
            true,
          );
          if (!target) {
            visit(node.body, true);
          }
          return;
        }
        case "external":
          systems.add(node.system);
          addCall(
            "external",
            node.locus,
            node.system,
            { caller: endpoint.id, target: null, site: node.site, channel: node.operation },
            background,
          );
          return;
        case "access": {
          const { access } = node;
          const stores = storesByLocus.get(node.locus) ?? new Set();
          stores.add(access.store);
          storesByLocus.set(node.locus, stores);
          const key = `${access.store}.${access.entity}`;
          const entry = entities.get(key) ?? { reads: [], writes: [] };
          const uses = access.operation === "read" ? entry.reads : entry.writes;
          const inBackground = background || backgroundEndpoint;
          if (
            !uses.some((use) => use.endpoint === endpoint.id && use.background === inBackground)
          ) {
            uses.push({ endpoint: endpoint.id, locus: node.locus, background: inBackground });
          }
          entities.set(key, entry);
          return;
        }
        case "none":
        case "opaque":
          return;
      }
    };
    visit(endpoint.tree, false);
  }
  return { callers, edges, storesByLocus, systems, channelSites, entities };
}

function sameSite(a: Site, b: Site): boolean {
  return a.file === b.file && a.line === b.line && a.column === b.column;
}

function replicaEdges(replicas: readonly ReplicaView[]): MapEdge[] {
  return replicas.flatMap((replica) =>
    replica.sourceLocus
      ? [
          {
            id: `replica ${replica.sourceLocus} ${replica.target} ${replica.source.store}`,
            kind: "replica" as const,
            from: replica.sourceLocus,
            to: replica.target,
            channels: [replica.channel],
            calls: [],
            entities:
              replica.source.entities === "all"
                ? ("all" as const)
                : replica.source.entities.map((entity) => `${replica.source.store}.${entity}`),
          },
        ]
      : [],
  );
}

function storeViews(report: Report, own: OwnUsage, replicas: readonly ReplicaView[]): StoreView[] {
  const read = readIndexes(report.endpoints);
  return [...report.stores]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, store]) => {
      const loci = new Set<string>();
      const entities = [...store.entities]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, declaration]): EntityView => {
          const usage = own.entities.get(`${id}.${name}`);
          const readThrough = read.get(`${id}\0${name}`) ?? new Set<string>();
          for (const use of [...(usage?.reads ?? []), ...(usage?.writes ?? [])]) {
            loci.add(use.locus);
          }
          return {
            name,
            indexes: declaration.indexes.map((index) => ({
              name: index,
              unique: declaration.uniqueIndexes.includes(index),
              used: readThrough === "any" || readThrough.has(index),
            })),
            reads: usage?.reads ?? [],
            writes: usage?.writes ?? [],
            replicated: replicas.some(
              (replica) =>
                replica.source.store === id &&
                (replica.source.entities === "all" || replica.source.entities.includes(name)),
            ),
          };
        });
      return { id, declaredAt: store.declaredAt, loci: [...loci].sort(), entities };
    });
}

/**
 * Ranks the calls on endpoints' critical paths by how many endpoints wait for them, weighed by
 * what each costs. Calls are followed here, since a call deep in a shared helper is on the path of
 * every endpoint that reaches it.
 */
function hotspots(
  report: Report,
  measurer: Measurer,
  endpointsById: ReadonlyMap<string, AnalyzedEndpoint>,
): { hotspot: Hotspot; waiting: string[] }[] {
  type Entry = Omit<Hotspot, "id" | "endpoints" | "examples"> & { endpoints: Set<string> };
  const entries = new Map<string, Entry>();

  for (const endpoint of report.endpoints) {
    const seen = new Map<Expanded, boolean>();
    const visit = (node: Expanded, inLoop: boolean) => {
      const before = seen.get(node);
      // A node seen in a loop has been counted at its worst; one seen outside may be in one too.
      if (before === true || (before === false && !inLoop)) {
        return;
      }
      seen.set(node, inLoop);
      switch (node.kind) {
        case "seq":
        case "par":
        case "alt":
          for (const item of node.items) {
            visit(item, inLoop);
          }
          return;
        case "loop":
          visit(node.body, true);
          return;
        case "unit-of-work":
          visit(node.retrieve, inLoop);
          visit(node.mutate, inLoop);
          return;
        case "hop":
        case "external": {
          const hop = node.kind === "hop";
          const to = hop ? node.to : node.system;
          const operation = hop ? node.endpoint : node.operation;
          const key = `${node.site.file}:${node.site.line}:${node.site.column} ${to} ${operation}`;
          const cost = measurer.measure(node);
          const entry = entries.get(key) ?? {
            kind: node.kind,
            site: node.site,
            from: hop ? node.from : node.locus,
            to,
            operation,
            target: hop && node.resolution === "resolved" ? `${node.to} ${node.endpoint}` : null,
            cost,
            inLoop,
            endpoints: new Set<string>(),
          };
          if (cost.roundTrips > entry.cost.roundTrips) {
            entry.cost = cost;
          }
          entry.inLoop ||= inLoop;
          entry.endpoints.add(endpoint.id);
          entries.set(key, entry);
          if (hop) {
            visit(node.body, inLoop);
          }
          return;
        }
        case "background":
        case "access":
        case "none":
        case "opaque":
          return;
      }
    };
    visit(endpoint.tree, false);
  }

  const score = (entry: Entry) => entry.endpoints.size * Math.max(1, entry.cost.roundTrips);
  return [...entries.values()]
    .filter((entry) => entry.endpoints.size > 1 || entry.inLoop)
    .sort(
      (a, b) =>
        score(b) - score(a) ||
        b.endpoints.size - a.endpoints.size ||
        a.site.file.localeCompare(b.site.file),
    )
    .slice(0, HOTSPOT_LIMIT)
    .map(({ endpoints, ...entry }, id) => ({
      hotspot: {
        ...entry,
        id,
        endpoints: endpoints.size,
        // The cheapest endpoints first: where the call is most of the cost.
        examples: [...endpoints]
          .sort(
            (a, b) =>
              (endpointsById.get(a)?.metrics.roundTrips ?? 0) -
              (endpointsById.get(b)?.metrics.roundTrips ?? 0),
          )
          .slice(0, HOTSPOT_EXAMPLES),
      },
      waiting: [...endpoints],
    }));
}
