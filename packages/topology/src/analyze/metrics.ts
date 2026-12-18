import type { Expanded } from "./expand.ts";
import type { LocusInfo } from "./report.ts";

/** The cost of a tree's critical path: what the caller waits for. Background work is free. */
export type Metrics = {
  /** Sequential network calls: to other loci and to external systems. */
  hops: number;
  /** Sequential database phases, wherever the database is. */
  phases: number;
  /** Hops plus the phases of stores across the network. */
  roundTrips: number;
  /** Whether a loop with hops or phases is on the critical path, so the cost grows with its data. */
  unbounded: boolean;
};

export const zeroMetrics: Metrics = { hops: 0, phases: 0, roundTrips: 0, unbounded: false };

export function addMetrics(a: Metrics, b: Metrics): Metrics {
  return {
    hops: a.hops + b.hops,
    phases: a.phases + b.phases,
    roundTrips: a.roundTrips + b.roundTrips,
    unbounded: a.unbounded || b.unbounded,
  };
}

function maxMetrics(items: readonly Metrics[]): Metrics {
  return items.reduce(
    (a, b) => ({
      hops: Math.max(a.hops, b.hops),
      phases: Math.max(a.phases, b.phases),
      roundTrips: Math.max(a.roundTrips, b.roundTrips),
      unbounded: a.unbounded || b.unbounded,
    }),
    zeroMetrics,
  );
}

/** Measures trees of a system, where phases are round trips in loci whose storage is remote. */
export function measurerFor(loci: ReadonlyMap<string, LocusInfo>): Measurer {
  return new Measurer((locus) => loci.get(locus)?.declaration.storage === "remote");
}

export class Measurer {
  readonly #remoteStorage: (locus: string) => boolean;
  readonly #memo = new Map<Expanded, Metrics>();

  constructor(remoteStorage: (locus: string) => boolean) {
    this.#remoteStorage = remoteStorage;
  }

  measure(node: Expanded): Metrics {
    const cached = this.#memo.get(node);
    if (cached) {
      return cached;
    }
    const metrics = this.#measure(node);
    this.#memo.set(node, metrics);
    return metrics;
  }

  #measure(node: Expanded): Metrics {
    switch (node.kind) {
      case "seq":
        return node.items.map((item) => this.measure(item)).reduce(addMetrics, zeroMetrics);
      case "par":
      case "alt":
        return maxMetrics(node.items.map((item) => this.measure(item)));
      case "loop": {
        const body = this.measure(node.body);
        return { ...body, unbounded: body.unbounded || body.hops > 0 || body.phases > 0 };
      }
      case "hop":
        return addMetrics(
          { hops: 1, phases: 0, roundTrips: 1, unbounded: false },
          this.measure(node.body),
        );
      case "external":
        return { hops: 1, phases: 0, roundTrips: 1, unbounded: false };
      case "unit-of-work": {
        const phases = (hasWork(node.retrieve) ? 1 : 0) + (hasWork(node.mutate) ? 1 : 0);
        const inner = addMetrics(this.measure(node.retrieve), this.measure(node.mutate));
        return addMetrics(inner, {
          hops: 0,
          phases,
          roundTrips: this.#remoteStorage(node.locus) ? phases : 0,
          unbounded: false,
        });
      }
      case "none":
      case "background":
      case "access":
      case "opaque":
        break;
    }
    return zeroMetrics;
  }
}

/** Whether a phase of a unit of work touches the database: an access, or a queued hook. */
function hasWork(node: Expanded): boolean {
  switch (node.kind) {
    case "access":
    case "background":
      return true;
    case "seq":
    case "par":
    case "alt":
      return node.items.some(hasWork);
    case "loop":
      return hasWork(node.body);
    case "external":
    case "hop":
    case "none":
    case "opaque":
    case "unit-of-work":
      break;
  }
  return false;
}
