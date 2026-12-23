import type { Expanded } from "../analyze/expand.ts";
import { externalSystemOfHost } from "../analyze/external-packages.ts";
import type { AnalyzedEndpoint, Report } from "../analyze/report.ts";
import { matchRoutes, type RoutedEndpoint } from "../analyze/routes.ts";
import {
  traceOf,
  type Observation,
  type Span,
  type SpanReader,
  type TraceSource,
  type TraceWindow,
} from "./trace.ts";

/** Recorded requests to hold the analysis against: where they are, and how to read their spans. */
export type TraceDefinition = {
  sources: readonly TraceSource[];
  readers: readonly SpanReader[];
};

/** What recorded requests did, by the endpoints that served them. */
export type Observations = {
  sources: readonly string[];
  since: string;
  until: string;
  traces: number;
  endpoints: ReadonlyMap<string, EndpointObservation>;
  /** Endpoints that served requests and the analysis does not know, by how many they served. */
  unknown: ReadonlyMap<string, number>;
};

export type EndpointObservation = {
  requests: number;
  /**
   * How many calls a request led to, in all the loci it reached. Calls may overlap or run in the
   * background, so at most this many ran one after another.
   */
  calls: { median: number; most: number };
  /** The calls its own code makes: the recorded ones, and the predicted ones no request made. */
  own: readonly CallComparison[];
  /**
   * How many calls its own code made, over all requests, that the traces do not say the callee of.
   * A predicted call no request made may be among them.
   */
  unnamed: number;
};

export type CallComparison = {
  kind: "hop" | "external";
  /** The locus or external system called. */
  to: string;
  /** The endpoint called. */
  operation: string | null;
  /** The ID of the endpoint called, when the analysis knows it. */
  target: string | null;
  /** What the analysis says of the call; `none` is a call it missed. */
  prediction: "waited" | "background" | "none";
  /** How many of the endpoint's requests made it; 0 for one that is only predicted. */
  requests: number;
  /** The most times one request made it. */
  most: number;
};

type Call = Pick<CallComparison, "kind" | "to" | "operation">;

/** One request an endpoint served: the calls its own code made, and all it led to. */
type Served = {
  own: Map<string, { call: Call; times: number }>;
  unnamed: number;
  calls: number;
};

/** Holds recorded requests against the report; null when the topology names no source of them. */
export async function observe(
  report: Report,
  { sources, readers }: TraceDefinition,
  window: TraceWindow,
): Promise<Observations | null> {
  if (sources.length === 0) {
    return null;
  }
  const calleeOf = calleeResolver(report);
  const served = new Map<string, Served[]>();
  let traces = 0;
  for (const source of sources) {
    for await (const spans of source.traces(window)) {
      traces += 1;
      const trace = traceOf(spans);
      const read = (span: Span): Observation | null => {
        for (const reader of readers) {
          const observation = reader(span, trace);
          if (observation) {
            return observation;
          }
        }
        return null;
      };
      const visit = (span: Span, serving: readonly Served[]) => {
        const observation = read(span);
        let within = serving;
        if (observation) {
          const callee = calleeOf(observation);
          if (observation.kind !== "request") {
            recordCall(callee, serving);
          }
          if (observation.kind !== "external") {
            const request: Served = { own: new Map(), unnamed: 0, calls: 0 };
            within = [...serving, request];
            if (callee) {
              const endpoint = `${callee.to} ${callee.operation}`;
              served.set(endpoint, [...(served.get(endpoint) ?? []), request]);
            }
          }
        }
        for (const child of trace.children(span)) {
          visit(child, within);
        }
      };
      for (const root of trace.roots) {
        visit(root, []);
      }
    }
  }

  const endpointsById = new Map(report.endpoints.map((endpoint) => [endpoint.id, endpoint]));
  const endpoints = new Map<string, EndpointObservation>();
  const unknown = new Map<string, number>();
  for (const [id, requests] of served) {
    const endpoint = endpointsById.get(id);
    if (endpoint) {
      const calls = requests.map((request) => request.calls).toSorted((a, b) => a - b);
      endpoints.set(id, {
        requests: requests.length,
        calls: { median: calls[Math.floor((calls.length - 1) / 2)], most: calls[calls.length - 1] },
        own: compareCalls(endpoint, requests, endpointsById),
        unnamed: requests.reduce((total, request) => total + request.unnamed, 0),
      });
    } else {
      unknown.set(id, requests.length);
    }
  }
  return {
    sources: sources.map(({ name }) => name),
    since: window.since.toISOString(),
    until: window.until.toISOString(),
    traces,
    endpoints,
    unknown,
  };
}

/** A call is the own code's of the innermost request being served; all around it led to it. */
function recordCall(call: Call | null, serving: readonly Served[]) {
  for (const request of serving) {
    request.calls += 1;
  }
  const caller = serving.at(-1);
  if (caller && !call) {
    caller.unnamed += 1;
  }
  if (caller && call) {
    const key = callKey(call);
    caller.own.set(key, { call, times: (caller.own.get(key)?.times ?? 0) + 1 });
  }
}

function callKey(call: Call): string {
  return `${call.kind} ${call.to} ${call.operation}`;
}

/** Names what a span reached as the report does: by locus ID, and by the route a request matches. */
function calleeResolver(report: Report): (observation: Observation) => Call | null {
  const externals = Object.fromEntries(
    [...report.externals].map(([name, { declaration }]) => [name, declaration]),
  );
  const loci = new Map(
    [...report.loci.values()].flatMap(({ id, aliases }) =>
      [id, ...aliases].map((name) => [name, id] as const),
    ),
  );
  const routes = new Map<string, RoutedEndpoint[]>();
  for (const { locus, name, route } of report.endpoints) {
    if (route) {
      routes.set(locus, [...(routes.get(locus) ?? []), { name, route }]);
    }
  }
  const routed = new Map<string, string | null>();
  return (observation) => {
    if (observation.kind === "external") {
      return {
        kind: "external",
        to: externalSystemOfHost(externals, observation.host),
        operation: null,
      };
    }
    const { target } = observation;
    if (!target) {
      return null;
    }
    const to = loci.get(target.locus) ?? target.locus;
    if (!target.request) {
      return { kind: "hop", to, operation: target.endpoint };
    }
    const key = `${to} ${target.request.method} ${target.request.path}`;
    let operation = routed.get(key);
    if (operation === undefined) {
      const matches = matchRoutes(target.request, routes.get(to) ?? []);
      operation = matches.length === 1 ? matches[0] : target.endpoint;
      routed.set(key, operation);
    }
    return { kind: "hop", to, operation };
  };
}

function compareCalls(
  endpoint: AnalyzedEndpoint,
  requests: readonly Served[],
  endpointsById: ReadonlyMap<string, AnalyzedEndpoint>,
): CallComparison[] {
  const predicted = predictedCalls(endpoint.tree, endpointsById);
  const matched = new Set<PredictedCall>();
  const recorded = new Map<string, { call: Call; requests: number; most: number }>();
  for (const { own } of requests) {
    for (const [key, { call, times }] of own) {
      const entry = recorded.get(key) ?? { call, requests: 0, most: 0 };
      entry.requests += 1;
      entry.most = Math.max(entry.most, times);
      recorded.set(key, entry);
    }
  }
  const target = ({ kind, to, operation }: Call) => {
    const id = `${to} ${operation}`;
    return kind === "hop" && endpointsById.has(id) ? id : null;
  };
  const seen = [...recorded.values()]
    .toSorted(
      (a, b) =>
        b.requests - a.requests ||
        b.most - a.most ||
        callKey(a.call).localeCompare(callKey(b.call)),
    )
    .map(({ call, ...counts }): CallComparison => {
      const predictions = predicted.filter((candidate) => predicts(candidate, call));
      for (const prediction of predictions) {
        matched.add(prediction);
      }
      return {
        ...call,
        ...counts,
        target: target(call),
        prediction:
          predictions.length === 0
            ? "none"
            : predictions.some(({ background }) => !background)
              ? "waited"
              : "background",
      };
    });
  const unseen = predicted
    .filter((prediction) => !matched.has(prediction))
    .map(
      ({ background, ...call }): CallComparison => ({
        ...call,
        target: target(call),
        prediction: background ? "background" : "waited",
        requests: 0,
        most: 0,
      }),
    );
  return [...seen, ...unseen];
}

type PredictedCall = Call & { background: boolean };

/** Whether a predicted call is the recorded one, as far as the analysis knows what it calls. */
function predicts(predicted: PredictedCall, recorded: Call): boolean {
  return (
    predicted.kind === recorded.kind &&
    predicted.to === recorded.to &&
    // Spans name an external system's host rather than the SDK operation, and the analysis does
    // not always know which route a request to a locus' `fetch` reaches.
    (predicted.kind === "external" ||
      predicted.operation === recorded.operation ||
      predicted.operation === null ||
      predicted.operation === "fetch")
  );
}

/** The calls an endpoint's own code makes. Those of the endpoints it reaches are theirs. */
function predictedCalls(
  tree: Expanded,
  endpointsById: ReadonlyMap<string, AnalyzedEndpoint>,
): PredictedCall[] {
  const calls = new Map<string, PredictedCall>();
  const add = (call: Call, background: boolean) => {
    const key = callKey(call);
    calls.set(key, { ...call, background: background && (calls.get(key)?.background ?? true) });
  };
  const visit = (node: Expanded, background: boolean) => {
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
        add({ kind: "hop", to: node.to, operation: node.endpoint }, background);
        return;
      case "external":
        add({ kind: "external", to: node.system, operation: node.operation }, background);
        return;
      case "background":
        // A job that is an endpoint, like a hook, runs when that endpoint is served.
        if (!endpointsById.has(`${node.to} ${node.name}`)) {
          visit(node.body, true);
        }
        return;
      case "access":
      case "none":
      case "opaque":
        return;
    }
  };
  visit(tree, false);
  return [...calls.values()];
}
