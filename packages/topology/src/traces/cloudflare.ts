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
            yield rows.map((row) => spanOf(traceId, row, classes));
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
  for (const key of DATA_ATTRIBUTES) {
    delete attributes[key];
  }
  if (typeof attributes["url.full"] === "string") {
    attributes["url.full"] = attributes["url.full"].replace(/[?#].*$/, "");
  }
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
  if (outer?.name === "durable_object_subrequest") {
    // Cloudflare leaves the object's ID out of some spans, and objects that store nothing have no
    // file to tell their class by.
    const className = outer.attributes[OBJECT_CLASS];
    return typeof className === "string"
      ? { kind: "locus", id: `durable-object:${className}` }
      : { kind: "unnamed-object" };
  }
  // A Worker that answers continues the trace inside the call.
  const served = trace.children(call).find(({ service }) => service !== null);
  return served ? { kind: "locus", id: `worker:${served.service}` } : { kind: "outside" };
}
