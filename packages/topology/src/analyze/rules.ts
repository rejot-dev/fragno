import type { ReplicaDeclaration, Site, StoreDeclaration } from "../model.ts";
import { visitExpanded, type Expanded } from "./expand.ts";
import type { Measurer, Metrics } from "./metrics.ts";
import type { AnalyzedEndpoint, Finding, LocusInfo, Severity } from "./report.ts";

/** Collects findings, merging the same finding seen from several endpoints. */
export class Findings {
  readonly #findings = new Map<string, Finding & { endpoints: string[] }>();

  add(
    finding: { rule: string; severity: Severity; message: string; site: Site | null },
    endpoint: string | null,
  ) {
    const key = `${finding.rule}\0${finding.message}\0${siteKey(finding.site)}`;
    let existing = this.#findings.get(key);
    if (!existing) {
      existing = { ...finding, endpoints: [] };
      this.#findings.set(key, existing);
    }
    if (endpoint && !existing.endpoints.includes(endpoint)) {
      existing.endpoints.push(endpoint);
    }
  }

  all(): Finding[] {
    const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
    return [...this.#findings.values()].sort(
      (a, b) =>
        order[a.severity] - order[b.severity] ||
        a.rule.localeCompare(b.rule) ||
        siteKey(a.site).localeCompare(siteKey(b.site)),
    );
  }
}

function siteKey(site: Site | null): string {
  return site ? `${site.file}:${String(site.line).padStart(6, "0")}:${site.column}` : "";
}

export type RuleContext = {
  measurer: Measurer;
  loci: ReadonlyMap<string, LocusInfo>;
  replicas: readonly ReplicaDeclaration[];
  stores: ReadonlyMap<string, StoreDeclaration>;
  endpointSite(locus: string, endpoint: string): Site | null;
  resolveLocus(idOrAlias: string): string | null;
};

export function describeMetrics(metrics: Metrics): string {
  const parts = [
    `${metrics.hops} ${metrics.hops === 1 ? "hop" : "hops"}`,
    `${metrics.phases} ${metrics.phases === 1 ? "phase" : "phases"}`,
  ];
  return metrics.unbounded ? `${parts.join(", ")} per element` : parts.join(", ");
}

export function checkEndpoints(
  endpoints: readonly AnalyzedEndpoint[],
  context: RuleContext,
  findings: Findings,
) {
  const foregroundReads = new Set<string>();
  const backgroundWrites = new Map<string, { site: Site; endpoint: string }>();
  const knownWrites: KnownWrites = new Map();

  for (const endpoint of endpoints) {
    checkBudget(endpoint, findings);
    checkSequence(endpoint.tree, endpoint.id, endpoint.site, findings, endpoint.id);
    // Work that nobody called for, like a durable hook, may be there just to hand something on.
    if (endpoint.trigger !== "message" && endpoint.trigger !== "schedule") {
      checkForwarding(
        endpoint.tree,
        endpoint.id,
        endpoint.locus,
        endpoint.site,
        context,
        findings,
        endpoint.id,
      );
    }

    visitExpanded(endpoint.tree, (node, inBackground) => {
      if (node.kind === "loop" && !inBackground) {
        const body = context.measurer.measure(node.body);
        if (body.hops > 0 || body.phases > 0) {
          findings.add(
            {
              rule: "round-trips-in-loop",
              severity: "warning",
              message: `A ${node.mode} loop makes ${describeMetrics({ ...body, unbounded: false })} for each element.`,
              site: node.site,
            },
            endpoint.id,
          );
        }
      }
      if (node.kind === "hop") {
        if (node.resolution === "resolved" && !inBackground) {
          const label = `${node.to} ${node.endpoint ?? "?"}`;
          const site = context.endpointSite(node.to, node.endpoint ?? "") ?? node.site;
          checkSequence(node.body, label, site, findings, endpoint.id);
          checkForwarding(node.body, label, node.to, site, context, findings, endpoint.id);
        }
        if (node.resolution === "unknown-locus") {
          findings.add(
            {
              rule: "unknown-locus",
              severity: "warning",
              message: `Calls \`${node.to}\`, which no recognizer or topology declares.`,
              site: node.site,
            },
            endpoint.id,
          );
        }
        if (node.resolution === "unknown-endpoint") {
          findings.add(
            {
              rule: "unresolved-endpoint",
              severity: "info",
              message: `Calls \`${node.to} ${node.endpoint ?? "?"}\`, whose code the analysis cannot follow.`,
              site: node.site,
            },
            endpoint.id,
          );
        }
      }
      if (node.kind === "access") {
        const key = entityKey(node.locus, node.access.store, node.access.entity);
        if (node.access.operation === "read" && !inBackground) {
          foregroundReads.add(key);
        }
        if (node.access.operation === "write") {
          if (inBackground) {
            if (!backgroundWrites.has(key)) {
              backgroundWrites.set(key, { site: node.site, endpoint: endpoint.id });
            }
          }
        }
        checkAccess(node, context, findings, endpoint.id);
      }
    });

    const { together } = writtenLoci(endpoint.tree, knownWrites);
    if (together) {
      findings.add(
        {
          rule: "distributed-write",
          severity: "warning",
          message: `Writes in ${together.join(" and ")} on the critical path; they commit separately, so a failure leaves some written. Write in one and send the rest through a transactional channel.`,
          site: endpoint.site,
        },
        endpoint.id,
      );
    }
  }

  const replicated = (key: string) => {
    const [locus, store, entity] = key.split("\0");
    return context.replicas.some((replica) => {
      const source = context.resolveLocus(replica.source.locus);
      return (
        source === locus &&
        replica.source.store === store &&
        (replica.source.entities === "all" || replica.source.entities.includes(entity))
      );
    });
  };
  for (const [key, write] of backgroundWrites) {
    if (!foregroundReads.has(key) || replicated(key)) {
      continue;
    }
    const [locus, store, entity] = key.split("\0");
    findings.add(
      {
        rule: "background-write-not-synced",
        severity: "warning",
        message: `\`${store}.${entity}\` in ${locus} is written in the background and read on request, but no replica carries it to a client: clients see the change only when they ask again.`,
        site: write.site,
      },
      write.endpoint,
    );
  }

  checkUnusedIndexes(endpoints, context, findings);
}

/**
 * The loci a node may write to before it answers, and two that one path through it writes to.
 * Two are enough to report, and finding them takes no list of every path.
 */
type WrittenLoci = {
  any: ReadonlySet<string>;
  together: readonly [string, string] | null;
};

type KnownWrites = Map<Expanded, WrittenLoci>;

const writesNowhere: WrittenLoci = { any: new Set(), together: null };

function writtenLoci(node: Expanded, known: KnownWrites): WrittenLoci {
  const cached = known.get(node);
  if (cached) {
    return cached;
  }
  let written = writesNowhere;
  switch (node.kind) {
    case "seq":
    case "par":
      written = writtenByAll(node.items.map((item) => writtenLoci(item, known)));
      break;
    case "alt": {
      const branches = node.items.map((item) => writtenLoci(item, known));
      written = {
        any: new Set(branches.flatMap(({ any }) => [...any])),
        together: branches.find(({ together }) => together)?.together ?? null,
      };
      break;
    }
    case "loop": {
      // Each iteration may take another branch, so a loop writes like its body run twice.
      const body = writtenLoci(node.body, known);
      written = writtenByAll([body, body]);
      break;
    }
    case "hop":
      written = writtenLoci(node.body, known);
      break;
    case "unit-of-work":
      written = writtenByAll([writtenLoci(node.retrieve, known), writtenLoci(node.mutate, known)]);
      break;
    case "access":
      if (node.access.operation === "write") {
        written = { any: new Set([node.locus]), together: null };
      }
      break;
    case "background":
    case "external":
    case "none":
    case "opaque":
      break;
  }
  known.set(node, written);
  return written;
}

/** What steps that all run write to: any locus of one step goes together with any of another. */
function writtenByAll(steps: readonly WrittenLoci[]): WrittenLoci {
  const any = new Set<string>();
  let together: WrittenLoci["together"] = null;
  for (const step of steps) {
    together ??= step.together ?? differingLoci(any, step.any);
    for (const locus of step.any) {
      any.add(locus);
    }
  }
  return { any, together };
}

function differingLoci(
  earlier: ReadonlySet<string>,
  later: ReadonlySet<string>,
): WrittenLoci["together"] {
  for (const first of earlier) {
    for (const second of later) {
      if (first !== second) {
        return [first, second];
      }
    }
  }
  return null;
}

function checkBudget(endpoint: AnalyzedEndpoint, findings: Findings) {
  const { budget, metrics } = endpoint;
  if (!budget) {
    return;
  }
  const over: string[] = [];
  if (metrics.hops > budget.hops) {
    over.push(`${metrics.hops} hops (budget ${budget.hops})`);
  }
  if (metrics.phases > budget.phases) {
    over.push(`${metrics.phases} phases (budget ${budget.phases})`);
  }
  if (metrics.unbounded) {
    over.push("round trips that grow with its data");
  }
  if (over.length > 0) {
    findings.add(
      {
        rule: "budget",
        severity: "error",
        message: `\`${endpoint.id}\` takes ${over.join(" and ")}.`,
        site: endpoint.site,
      },
      endpoint.id,
    );
  }
}

/** Checks the units of work one locus runs in sequence for one call. */
function checkSequence(
  body: Expanded,
  label: string,
  site: Site,
  findings: Findings,
  endpoint: string,
) {
  const units = sequentialUnits(body);
  if (units > 1) {
    findings.add(
      {
        rule: "sequential-units-of-work",
        severity: "warning",
        message: `\`${label}\` runs ${units} units of work in sequence with no external call between them; one transaction with the service calls together takes one retrieve and one mutate.`,
        site,
      },
      endpoint,
    );
  }
}

/** Checks whether a locus only forwards a call. */
function checkForwarding(
  body: Expanded,
  label: string,
  locus: string,
  site: Site,
  context: RuleContext,
  findings: Findings,
  endpoint: string,
) {
  const declaration = context.loci.get(locus)?.declaration;
  const local = localWork(body);
  if (
    declaration?.kind === "actor" &&
    local.hops.length === 1 &&
    local.units === 0 &&
    local.accesses === 0 &&
    local.externals === 0
  ) {
    const [hop] = local.hops;
    findings.add(
      {
        rule: "forwarding-hop",
        severity: "info",
        message: `\`${label}\` only forwards to \`${hop}\`; calling it directly saves a hop.`,
        site,
      },
      endpoint,
    );
  }
}

/**
 * The most units of work a locus runs one after another with no external call between them, not
 * counting those of the loci it calls. An external call splits the sequence: a side effect, like
 * sending an email, cannot run inside a transaction, so a claim before it and a record after it are
 * two transactions however the schema looks. Calls to other loci do not split it: needing another
 * locus' data between two transactions is the data in the wrong place.
 */
function sequentialUnits(node: Expanded): number {
  return unitRuns(node, 0).longest;
}

/** `carried` units precede the node in its run; `open` are those the run ends with after it. */
function unitRuns(node: Expanded, carried: number): { longest: number; open: number } {
  switch (node.kind) {
    case "unit-of-work":
      return { longest: carried + 1, open: carried + 1 };
    case "external":
      return { longest: carried, open: 0 };
    case "seq": {
      let longest = carried;
      let open = carried;
      for (const item of node.items) {
        const runs = unitRuns(item, open);
        longest = Math.max(longest, runs.longest);
        open = runs.open;
      }
      return { longest, open };
    }
    case "par":
    case "alt": {
      // Parallel units are no sequence, and branches are alternatives: each continues the run
      // alone, and the run goes on from the longest.
      const runs = node.items.map((item) => unitRuns(item, carried));
      return {
        longest: Math.max(carried, ...runs.map((run) => run.longest)),
        open: runs.length === 0 ? carried : Math.max(...runs.map((run) => run.open)),
      };
    }
    case "loop":
      // Units repeated by a loop are the round-trips-in-loop rule's.
      return unitRuns(node.body, carried);
    case "access":
    case "background":
    case "hop":
    case "none":
    case "opaque":
      break;
  }
  return { longest: carried, open: carried };
}

function localWork(node: Expanded): {
  hops: string[];
  units: number;
  accesses: number;
  externals: number;
} {
  const work = { hops: [] as string[], units: 0, accesses: 0, externals: 0 };
  const visit = (current: Expanded) => {
    switch (current.kind) {
      case "hop":
        work.hops.push(`${current.to} ${current.endpoint ?? "?"}`);
        return;
      case "unit-of-work":
        work.units += 1;
        return;
      case "access":
        work.accesses += 1;
        return;
      case "external":
        work.externals += 1;
        return;
      case "seq":
      case "par":
      case "alt":
        current.items.forEach(visit);
        return;
      case "loop":
        work.hops.push("(loop)");
        visit(current.body);
        return;
      case "background":
      case "none":
      case "opaque":
        return;
    }
  };
  visit(node);
  return work;
}

function checkAccess(
  node: Extract<Expanded, { kind: "access" }>,
  context: RuleContext,
  findings: Findings,
  endpoint: string,
) {
  const store = context.stores.get(node.access.store);
  if (!store) {
    return;
  }
  const entity = store.entities.get(node.access.entity);
  if (!entity) {
    findings.add(
      {
        rule: "unknown-entity",
        severity: "warning",
        message: `\`${node.access.store}\` has no entity \`${node.access.entity}\`.`,
        site: node.site,
      },
      endpoint,
    );
    return;
  }
  for (const index of [node.access.index, node.access.orderIndex]) {
    if (index === null || index === "?" || index === "primary" || entity.indexes.includes(index)) {
      continue;
    }
    findings.add(
      {
        rule: "unknown-index",
        severity: "warning",
        message: `\`${node.access.store}.${node.access.entity}\` has no index \`${index}\`.`,
        site: node.site,
      },
      endpoint,
    );
  }
}

/**
 * The indexes each entity is read through, by `<store>\0<entity>`; `any` when a read names an
 * index the analysis cannot tell, which may be any of them.
 */
export function readIndexes(
  endpoints: readonly AnalyzedEndpoint[],
): Map<string, ReadonlySet<string> | "any"> {
  const used = new Map<string, Set<string> | "any">();
  for (const endpoint of endpoints) {
    visitExpanded(endpoint.tree, (node) => {
      if (node.kind !== "access" || node.access.operation !== "read") {
        return;
      }
      const key = `${node.access.store}\0${node.access.entity}`;
      const indexes = used.get(key) ?? new Set<string>();
      if (indexes === "any") {
        return;
      }
      if (node.access.index === "?") {
        used.set(key, "any");
        return;
      }
      for (const index of [node.access.index, node.access.orderIndex]) {
        if (index) {
          indexes.add(index);
        }
      }
      used.set(key, indexes);
    });
  }
  return used;
}

function checkUnusedIndexes(
  endpoints: readonly AnalyzedEndpoint[],
  context: RuleContext,
  findings: Findings,
) {
  const used = readIndexes(endpoints);
  for (const [storeId, store] of context.stores) {
    for (const [entity, declaration] of store.entities) {
      const usedIndexes = used.get(`${storeId}\0${entity}`) ?? new Set();
      if (usedIndexes === "any") {
        continue;
      }
      for (const index of declaration.indexes) {
        if (!usedIndexes.has(index) && !declaration.uniqueIndexes.includes(index)) {
          findings.add(
            {
              rule: "unused-index",
              severity: "info",
              message: `No endpoint reads \`${storeId}.${entity}\` through \`${index}\`; it only costs writes, unless a reader the analysis does not see, like a replica, uses it.`,
              site: null,
            },
            null,
          );
        }
      }
    }
  }
}

function entityKey(locus: string, store: string, entity: string): string {
  return `${locus}\0${store}\0${entity}`;
}
