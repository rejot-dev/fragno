import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Span, SpanReader, Trace, TraceSource } from "./trace.ts";

/** The class of the Durable Object a call reaches; Cloudflare records only the object's ID. */
const OBJECT_CLASS = "cloudflare.durable_object.class";

/** What requests carry rather than do: values bound to queries, and keys, which name people. */
const DATA_ATTRIBUTES = [
  "cloudflare.durable_object.query.bindings",
  "cloudflare.durable_object.kv.query.keys",
  "url.query",
];

type SpanRow = {
  span_id: string;
  parent_id: string | null;
  service: string | null;
  name: string | null;
  start_ms: number;
  duration_ms: number | null;
  attributes: string | null;
};

/**
 * The requests `vite dev`, `vite preview`, and `wrangler dev` served, from the store they keep in
 * their state directory, like `/app/.wrangler/state/v3`. Its durations are whole milliseconds, and
 * the span of a call can outlast the caller's wait for it.
 */
export function cloudflareLocalTraces(options: { stateDirectory: string }): TraceSource {
  const { stateDirectory } = options;
  return {
    name: "cloudflare-local",
    async *traces({ since, until }) {
      const store = join(stateDirectory, "observability", "miniflare-wobs-trace-store");
      if (!existsSync(store)) {
        return;
      }
      const classes = objectClasses(stateDirectory);
      for (const file of readdirSync(store)) {
        if (!file.endsWith(".sqlite") || file === "metadata.sqlite") {
          continue;
        }
        const database = new DatabaseSync(join(store, file), { readOnly: true });
        try {
          const roots = database
            .prepare(
              `SELECT DISTINCT trace_id FROM spans
               WHERE parent_id IS NULL AND start_ms BETWEEN ? AND ?`,
            )
            .all(since.getTime(), until.getTime()) as { trace_id: string }[];
          const spans = database.prepare(
            `SELECT span_id, parent_id, service, name, start_ms, duration_ms,
                    json(attributes) AS attributes
             FROM spans WHERE trace_id = ? ORDER BY start_ms`,
          );
          for (const { trace_id: traceId } of roots) {
            const rows = spans.all(traceId) as SpanRow[];
            yield { spans: rows.map((row) => spanOf(traceId, row, classes)), represents: 1 };
          }
        } finally {
          database.close();
        }
      }
    },
  };
}

/** Classes by object ID: an object's storage is the file `do/<worker>-<Class>/<object ID>.sqlite`. */
function objectClasses(stateDirectory: string): ReadonlyMap<string, string> {
  const objects = join(stateDirectory, "do");
  if (!existsSync(objects)) {
    return new Map();
  }
  return new Map(
    readdirSync(objects).flatMap((directory) => {
      // Worker names have hyphens; class names cannot.
      const className = directory.slice(directory.lastIndexOf("-") + 1);
      return readdirSync(join(objects, directory))
        .filter((file) => file.endsWith(".sqlite"))
        .map((file) => [file.slice(0, -".sqlite".length), className] as const);
    }),
  );
}

function spanOf(traceId: string, row: SpanRow, classes: ReadonlyMap<string, string>): Span {
  const attributes = (row.attributes === null ? {} : JSON.parse(row.attributes)) as Record<
    string,
    string | number | boolean
  >;
  withoutData(attributes);
  const className = classes.get(String(attributes["objectId"]));
  if (className) {
    attributes[OBJECT_CLASS] = className;
  }
  return {
    traceId,
    spanId: row.span_id,
    parentId: row.parent_id,
    service: row.service,
    name: row.name ?? "",
    startMs: row.start_ms,
    durationMs: row.duration_ms,
    attributes,
  };
}

function withoutData(attributes: Record<string, string | number | boolean>) {
  for (const key of DATA_ATTRIBUTES) {
    delete attributes[key];
  }
  if (typeof attributes["url.full"] === "string") {
    attributes["url.full"] = attributes["url.full"].replace(/[?#].*$/, "");
  }
}

type TelemetryFilter = {
  key: string;
  operation: "eq" | "exists" | "in";
  type: "string";
  value?: string;
};

type TelemetryCalculations = {
  calculations: readonly {
    alias: string;
    aggregates: readonly { groups: readonly { value: string }[]; value: number }[];
  }[];
};

/** Requests alike, by the values of the attributes that tell kinds of requests apart. */
type RequestKind = { values: readonly string[]; count: number };

type RecordedRequest = { traceId: string; startMs: number; endMs: number };

type TelemetryEvent = {
  source: Record<string, unknown>;
  $metadata: {
    id: string;
    type: string;
    spanId: string;
    parentSpanId?: string;
    spanName?: string;
    service?: string;
    startTime: number;
    endTime?: number;
  };
};

/** The most events or groups the telemetry API returns at once. */
const PAGE = 2000;

/** How long after a request its background work may still begin, to be read with it. */
const BACKGROUND_MS = 5000;

/** How many traces are read at once. */
const READERS = 6;

/**
 * Requests deployed Workers served, from Cloudflare's Workers Observability. There are too many to
 * read them all, so this reads a few recent ones of each kind of request in full, each standing for
 * its share of how many there were.
 *
 * What a query costs depends on its timeframe alone, whatever it filters, and an account may only
 * read so much at a time. So a few queries cover the window, and each trace's reads just its own.
 */
export function cloudflareTraces(options: {
  accountId: string;
  /** An API token that may read Workers Observability, asked for only when traces are read. */
  apiToken: () => string;
  /** The span each request has one of, and the attributes that tell kinds of requests apart. */
  requests: { span: string; kind: readonly string[] };
  samplesPerKind: number;
}): TraceSource {
  const { accountId, apiToken, requests, samplesPerKind } = options;
  const query = async <T>(from: number, to: number, body: Record<string, unknown>): Promise<T> => {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/observability/telemetry/query`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${apiToken()}`, "content-type": "application/json" },
        body: JSON.stringify({ queryId: "topology", timeframe: { from, to }, ...body }),
      },
    );
    if (!response.ok) {
      throw new Error(
        `Cloudflare's telemetry answered HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`,
      );
    }
    return ((await response.json()) as { result: T }).result;
  };
  const requestSpan: TelemetryFilter = {
    key: "$metadata.spanName",
    operation: "eq",
    type: "string",
    value: requests.span,
  };

  const calculate = async (
    from: number,
    to: number,
    input: {
      filters: readonly TelemetryFilter[];
      calculations: readonly Record<string, string>[];
      groupBy: readonly string[];
    },
  ) =>
    await query<TelemetryCalculations>(from, to, {
      view: "calculations",
      chartType: "aggregate",
      ignoreSeries: true,
      limit: PAGE,
      parameters: {
        filters: [requestSpan, ...input.filters],
        calculations: input.calculations,
        groupBys: input.groupBy.map((value) => ({ type: "string", value })),
        limit: PAGE,
      },
    });

  /** Every kind of request there was. Those without the attributes, like of no route, are of none. */
  const requestKinds = async (from: number, to: number): Promise<RequestKind[]> => {
    const { calculations } = await calculate(from, to, {
      filters: requests.kind.map((key) => ({ key, operation: "exists", type: "string" })),
      calculations: [{ operator: "count", alias: "count" }],
      groupBy: requests.kind,
    });
    return calculations[0].aggregates.map(({ groups, value }) => ({
      values: groups.map((group) => group.value),
      count: value,
    }));
  };

  /** The latest requests of each of the kinds. */
  const latestRequests = async (from: number, to: number, kinds: readonly RequestKind[]) => {
    const { calculations } = await calculate(from, to, {
      filters: requests.kind.map((key, index) => ({
        key,
        operation: "in",
        type: "string",
        value: [...new Set(kinds.map(({ values }) => values[index]))].join(","),
      })),
      calculations: [
        { operator: "min", key: "startTime", keyType: "number", alias: "start" },
        { operator: "max", key: "endTime", keyType: "number", alias: "end" },
      ],
      groupBy: [...requests.kind, "$metadata.traceId"],
    });
    const byKind = new Map<string, Map<string, RecordedRequest>>();
    for (const { alias, aggregates } of calculations) {
      for (const { groups, value } of aggregates) {
        const values = groups.map((group) => group.value);
        const traceId = values.pop() ?? "";
        const kind = byKind.get(values.join("\0")) ?? new Map<string, RecordedRequest>();
        const request = kind.get(traceId) ?? { traceId, startMs: value, endMs: value };
        kind.set(traceId, { ...request, [alias === "start" ? "startMs" : "endMs"]: value });
        byKind.set(values.join("\0"), kind);
      }
    }
    return kinds.flatMap(({ values, count }) => {
      const latest = [...(byKind.get(values.join("\0"))?.values() ?? [])]
        .toSorted((a, b) => b.startMs - a.startMs)
        .slice(0, samplesPerKind);
      return latest.map((request) => ({ request, represents: count / latest.length }));
    });
  };

  const readSpans = async ({ traceId, startMs, endMs }: RecordedRequest) => {
    const spans: Span[] = [];
    let offset: string | null = null;
    do {
      const result: { events: { events: TelemetryEvent[] } } = await query(
        startMs - 1000,
        endMs + BACKGROUND_MS,
        {
          view: "events",
          limit: PAGE,
          ...(offset === null ? {} : { offset, offsetDirection: "next" }),
          parameters: {
            filters: [
              { key: "$metadata.traceId", operation: "eq", type: "string", value: traceId },
            ],
            limit: PAGE,
          },
        },
      );
      const { events } = result.events;
      spans.push(
        ...events
          .filter(({ $metadata }) => $metadata.type === "span")
          .map((event) => telemetrySpan(traceId, event)),
      );
      offset = events.length < PAGE ? null : events[events.length - 1].$metadata.id;
    } while (offset !== null);
    return spans;
  };

  return {
    name: "cloudflare",
    async *traces({ since, until }) {
      const [from, to] = [since.getTime(), until.getTime()];
      const rarestFirst = (await requestKinds(from, to)).toSorted((a, b) => a.count - b.count);
      const sampled: { request: RecordedRequest; represents: number }[] = [];
      // One query lists at most a page of requests. The rarest kinds fit in one together; busier
      // ones fit in one over a shorter time, which has enough of them.
      for (let shorter = 1; rarestFirst.length > 0; shorter *= 10) {
        let total = 0;
        const fitting = rarestFirst.findIndex(({ count }) => (total += count) > PAGE * shorter);
        const kinds = rarestFirst.splice(0, fitting < 0 ? rarestFirst.length : fitting);
        if (kinds.length > 0) {
          sampled.push(...(await latestRequests(to - (to - from) / shorter, to, kinds)));
        }
      }
      yield* await concurrently(sampled, async ({ request, represents }) => ({
        spans: await readSpans(request),
        represents,
      }));
    },
  };
}

/** What `run` makes of each item, a few at a time. */
async function concurrently<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const work = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(Array.from({ length: READERS }, work));
  return results;
}

function telemetrySpan(traceId: string, { source, $metadata }: TelemetryEvent): Span {
  const attributes: Record<string, string | number | boolean> = {};
  // Attributes are nested here, where the local store has their dotted names.
  const flatten = (values: Record<string, unknown>, prefix: string) => {
    for (const [name, value] of Object.entries(values)) {
      if (typeof value === "object" && value !== null) {
        flatten(value as Record<string, unknown>, `${prefix}${name}.`);
      } else if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      ) {
        attributes[`${prefix}${name}`] = value;
      }
    }
  };
  flatten(source, "");
  withoutData(attributes);
  return {
    traceId,
    spanId: $metadata.spanId,
    parentId: $metadata.parentSpanId ?? null,
    service: $metadata.service ?? null,
    name: $metadata.spanName ?? "",
    startMs: $metadata.startTime,
    durationMs: $metadata.endTime === undefined ? null : $metadata.endTime - $metadata.startTime,
    attributes,
  };
}

/** Calls between Workers and Durable Objects, and to systems outside, in Cloudflare's own spans. */
export function cloudflareSpans(): SpanReader {
  return (span, trace) => {
    const outer = trace.parent(span);
    if (span.name === "jsRpcCall") {
      const { "jsrpc.method": method } = span.attributes;
      // The callee records the call again around its method, outside any session.
      if (outer?.name !== "jsRpcSession" || typeof method !== "string") {
        return null;
      }
      const callee = calledLocus(span, trace.parent(outer), trace);
      return {
        kind: "call",
        target:
          callee.kind === "locus" ? { locus: callee.id, endpoint: method, request: null } : null,
      };
    }
    const { "url.full": href, "http.request.method": method } = span.attributes;
    if (span.name !== "fetch" || typeof href !== "string" || typeof method !== "string") {
      return null;
    }
    const url = new URL(href);
    const callee = calledLocus(span, outer, trace);
    switch (callee.kind) {
      case "locus":
        return {
          kind: "call",
          target: { locus: callee.id, endpoint: "fetch", request: { method, path: url.pathname } },
        };
      case "unnamed-object":
        return { kind: "call", target: null };
      case "outside":
        break;
    }
    return { kind: "external", host: url.hostname };
  };
}

type Callee = { kind: "locus"; id: string } | { kind: "unnamed-object" } | { kind: "outside" };

/** The Durable Object or Worker a call reaches. */
function calledLocus(call: Span, outer: Span | null, trace: Trace): Callee {
  // A Worker or object that answers continues the trace inside the call.
  const served = trace.children(call).find(({ service }) => service !== null);
  if (outer?.name === "durable_object_subrequest") {
    // Deployed objects name their class. Locally, Cloudflare leaves the object's ID out of some
    // spans, and objects that store nothing have no file to tell their class by.
    const className = served?.attributes["cloudflare.entrypoint"] ?? outer.attributes[OBJECT_CLASS];
    return typeof className === "string"
      ? { kind: "locus", id: `durable-object:${className}` }
      : { kind: "unnamed-object" };
  }
  return served ? { kind: "locus", id: `worker:${served.service}` } : { kind: "outside" };
}
