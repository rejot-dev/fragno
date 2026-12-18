import type { Access, Effect, LazyEffect, Site } from "../model.ts";
import { matchRoutes, type RoutedEndpoint } from "./routes.ts";

/** An effect placed in loci: calls are followed into the endpoint they reach. */
export type Expanded =
  | { kind: "none" }
  | { kind: "seq" | "par" | "alt"; items: readonly Expanded[] }
  | { kind: "loop"; mode: "sequential" | "parallel"; body: Expanded; site: Site }
  | {
      kind: "hop";
      channel: string;
      from: string;
      to: string;
      endpoint: string | null;
      resolution: HopResolution;
      body: Expanded;
      site: Site;
    }
  | {
      kind: "background";
      channel: string;
      from: string;
      to: string;
      name: string;
      body: Expanded;
      site: Site;
    }
  | { kind: "unit-of-work"; locus: string; retrieve: Expanded; mutate: Expanded; site: Site }
  | { kind: "access"; locus: string; access: Access; site: Site }
  | { kind: "external"; locus: string; system: string; operation: string; site: Site }
  | { kind: "opaque"; locus: string; reason: string; site: Site };

/**
 * - `resolved`: the endpoint's code was followed.
 * - `unknown-endpoint`: the locus is known, the endpoint is not.
 * - `unknown-locus`: no locus has the ID or alias.
 * - `recursive`: the endpoint is already being followed further up.
 */
export type HopResolution = "resolved" | "unknown-endpoint" | "unknown-locus" | "recursive";

export type EndpointBodies = {
  locus(idOrAlias: string): string | null;
  body(locus: string, endpoint: string): LazyEffect | null;
  /** A locus' endpoints that serve HTTP routes. */
  routes(locus: string): readonly RoutedEndpoint[];
};

const none: Expanded = { kind: "none" };

/** Expands effects across loci, memoizing what each endpoint and background job expands to. */
export class Expander {
  readonly #endpoints: EndpointBodies;
  readonly #expanded = new Map<string, Expanded>();
  readonly #inProgress = new Set<string>();
  readonly #background = new Map<LazyEffect, Map<string, Expanded>>();

  constructor(endpoints: EndpointBodies) {
    this.#endpoints = endpoints;
  }

  endpoint(locus: string, name: string): Expanded {
    const key = `${locus}\0${name}`;
    const cached = this.#expanded.get(key);
    if (cached) {
      return cached;
    }
    const body = this.#endpoints.body(locus, name);
    if (!body || this.#inProgress.has(key)) {
      return none;
    }
    this.#inProgress.add(key);
    const expanded = this.expand(body.resolve(), locus);
    this.#inProgress.delete(key);
    this.#expanded.set(key, expanded);
    return expanded;
  }

  expand(effect: Effect, locus: string): Expanded {
    switch (effect.kind) {
      case "none":
        return none;
      case "seq":
      case "par":
      case "alt": {
        const items = effect.items.map((item) => this.expand(item, locus));
        if (effect.kind !== "alt" && items.every((item) => item.kind === "none")) {
          return none;
        }
        return { kind: effect.kind, items };
      }
      case "loop":
        return {
          kind: "loop",
          mode: effect.mode,
          body: this.expand(effect.body, locus),
          site: effect.site,
        };
      case "call": {
        const target = this.#endpoints.locus(effect.target.locus);
        if (!target) {
          return {
            kind: "hop",
            channel: effect.channel,
            from: locus,
            to: effect.target.locus,
            endpoint: effect.target.endpoint,
            resolution: "unknown-locus",
            body: none,
            site: effect.site,
          };
        }
        // A request reaches the route it matches rather than the locus' generic handler.
        const routed = effect.target.request
          ? matchRoutes(effect.target.request, this.#endpoints.routes(target))
          : [];
        const endpoints = routed.length > 0 ? routed : [effect.target.endpoint];
        const hops = endpoints.map((endpoint) =>
          this.#hop(effect.channel, locus, target, endpoint, effect.site),
        );
        return hops.length === 1 ? hops[0] : { kind: "alt", items: hops };
      }
      case "send": {
        const target =
          effect.target.locus === "self"
            ? locus
            : (this.#endpoints.locus(effect.target.locus) ?? effect.target.locus);
        return {
          kind: "background",
          channel: effect.channel,
          from: locus,
          to: target,
          name: effect.target.name,
          // A send that names its receiver's endpoint, like an alarm, runs that endpoint.
          body: effect.target.body
            ? this.#expandBackground(effect.target.body, target)
            : this.endpoint(target, effect.target.name),
          site: effect.site,
        };
      }
      case "unit-of-work":
        return {
          kind: "unit-of-work",
          locus,
          retrieve: this.expand(effect.retrieve, locus),
          mutate: this.expand(effect.mutate, locus),
          site: effect.site,
        };
      case "access":
        return { kind: "access", locus, access: effect.access, site: effect.site };
      case "external":
        return {
          kind: "external",
          locus,
          system: effect.system,
          operation: effect.operation,
          site: effect.site,
        };
      case "opaque":
        break;
    }
    return { kind: "opaque", locus, reason: effect.reason, site: effect.site };
  }

  #hop(channel: string, from: string, to: string, endpoint: string | null, site: Site): Expanded {
    const base = { kind: "hop" as const, channel, from, to, endpoint, site };
    if (endpoint === null || !this.#endpoints.body(to, endpoint)) {
      return { ...base, resolution: "unknown-endpoint", body: none };
    }
    if (this.#inProgress.has(`${to}\0${endpoint}`)) {
      return { ...base, resolution: "recursive", body: none };
    }
    return { ...base, resolution: "resolved", body: this.endpoint(to, endpoint) };
  }

  #expandBackground(body: LazyEffect, locus: string): Expanded {
    let byLocus = this.#background.get(body);
    if (!byLocus) {
      byLocus = new Map();
      this.#background.set(body, byLocus);
    }
    const cached = byLocus.get(locus);
    if (cached) {
      return cached;
    }
    // A job that schedules itself again would expand forever; it expands to nothing inside itself.
    byLocus.set(locus, none);
    const expanded = this.expand(body.resolve(), locus);
    byLocus.set(locus, expanded);
    return expanded;
  }
}

/**
 * Visits each node of a tree once per context: on the critical path, and in background work.
 * Endpoints reached from several places share their subtree.
 */
export function visitExpanded(
  node: Expanded,
  visit: (node: Expanded, inBackground: boolean) => void,
  inBackground = false,
  seen = { foreground: new Set<Expanded>(), background: new Set<Expanded>() },
): void {
  const visited = inBackground ? seen.background : seen.foreground;
  if (visited.has(node)) {
    return;
  }
  visited.add(node);
  visit(node, inBackground);
  switch (node.kind) {
    case "seq":
    case "par":
    case "alt":
      for (const item of node.items) {
        visitExpanded(item, visit, inBackground, seen);
      }
      return;
    case "loop":
    case "hop":
      visitExpanded(node.body, visit, inBackground, seen);
      return;
    case "background":
      visitExpanded(node.body, visit, true, seen);
      return;
    case "unit-of-work":
      visitExpanded(node.retrieve, visit, inBackground, seen);
      visitExpanded(node.mutate, visit, inBackground, seen);
      return;
    case "access":
    case "external":
    case "none":
    case "opaque":
      return;
  }
}

/** The accesses of a phase of a unit of work; `repeated` when a loop makes them. */
export type AccessEntry = { access: Access; repeated: boolean };

export function unitAccesses(node: Expanded, repeated = false): AccessEntry[] {
  switch (node.kind) {
    case "access":
      return [{ access: node.access, repeated }];
    case "seq":
    case "par":
    case "alt":
      return node.items.flatMap((item) => unitAccesses(item, repeated));
    case "loop":
      return unitAccesses(node.body, true);
    case "background":
    case "external":
    case "hop":
    case "none":
    case "opaque":
    case "unit-of-work":
      break;
  }
  return [];
}

/** What a phase of a unit of work does besides its accesses: the hooks it queues. */
export function unitSideEffects(node: Expanded): Expanded[] {
  switch (node.kind) {
    case "access":
    case "none":
      return [];
    case "seq":
    case "par":
    case "alt":
      return node.items.flatMap(unitSideEffects);
    case "loop": {
      const inner = unitSideEffects(node.body);
      return inner.length > 0 ? [{ ...node, body: { kind: "seq", items: inner } }] : [];
    }
    case "background":
    case "external":
    case "hop":
    case "opaque":
    case "unit-of-work":
      break;
  }
  return [node];
}
