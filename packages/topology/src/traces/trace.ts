import type { CallTarget } from "../model.ts";

/** One operation of a recorded request, shaped like an OpenTelemetry span. */
export type Span = {
  traceId: string;
  spanId: string;
  parentId: string | null;
  service: string | null;
  name: string;
  startMs: number;
  /** Null while the span runs, like a stream that is still open. */
  durationMs: number | null;
  attributes: Readonly<Record<string, string | number | boolean>>;
};

export type TraceWindow = { since: Date; until: Date };

export function lastHours(hours: number): TraceWindow {
  const until = new Date();
  return { since: new Date(until.getTime() - hours * 3_600_000), until };
}

/**
 * Where recorded requests come from, like a development server's trace store. A source leaves the
 * data requests carry out of the attributes, such as a query's bound values.
 */
export type TraceSource = {
  name: string;
  /** Traces that began in the window: all of them, or a sample. */
  traces(window: TraceWindow): AsyncIterable<RecordedTrace>;
};

export type RecordedTrace = {
  spans: readonly Span[];
  /** How many traces of the window it stands for: 1, unless the source reads a sample. */
  represents: number;
};

/** A trace's spans, by how they nest. */
export type Trace = {
  roots: readonly Span[];
  parent(span: Span): Span | null;
  children(span: Span): readonly Span[];
};

/**
 * What a span shows of the system:
 *
 * - `request`: a locus serves one of its endpoints.
 * - `call`: code calls another locus, whose endpoint does what is inside the span. The target is
 *   null when the span does not say which locus it reached.
 * - `external`: code calls a system outside.
 */
export type Observation =
  | { kind: "request"; target: CallTarget }
  | { kind: "call"; target: CallTarget | null }
  | { kind: "external"; host: string };

/** Teaches the comparison one technology's spans. Null leaves a span to the next reader. */
export type SpanReader = (span: Span, trace: Trace) => Observation | null;

export function traceOf(spans: readonly Span[]): Trace {
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  const parent = (span: Span) =>
    span.parentId === null ? null : (byId.get(span.parentId) ?? null);
  const children = new Map<Span, Span[]>();
  const roots: Span[] = [];
  for (const span of spans) {
    const above = parent(span);
    if (above) {
      children.set(above, [...(children.get(above) ?? []), span]);
    } else {
      roots.push(span);
    }
  }
  return { roots, parent, children: (span) => children.get(span) ?? [] };
}
