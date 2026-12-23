import { afterEach, assert, expect, test, vi } from "vitest";

import { cloudflareSpans, cloudflareTraces } from "./cloudflare.ts";
import { traceOf, type RecordedTrace } from "./trace.ts";

const HOUR = 3_600_000;
const until = new Date("2026-01-02T00:00:00Z");
const since = new Date(until.getTime() - 20 * HOUR);

afterEach(() => {
  vi.unstubAllGlobals();
});

type Query = {
  view: string;
  timeframe: { from: number; to: number };
  parameters: { groupBys?: { value: string }[]; filters: { value?: string }[] };
};

/** Workers Observability with 4 requests for a rare page and 4,000 for a busy one. */
function telemetry(queries: Query[]) {
  const counts = [
    ["/rare", 4],
    ["/busy", 4_000],
  ] as const;
  const span = (
    spanId: string,
    parentSpanId: string | null,
    name: string,
    source: Record<string, unknown>,
  ) => ({
    source,
    $metadata: {
      id: spanId,
      type: "span",
      spanId,
      ...(parentSpanId === null ? {} : { parentSpanId }),
      spanName: name,
      service: "shop",
      startTime: until.getTime() - 5_000,
      endTime: until.getTime() - 4_980,
    },
  });
  return async (_url: string, init: { body: string }) => {
    const query = JSON.parse(init.body) as Query;
    queries.push(query);
    const { groupBys, filters } = query.parameters;
    if (query.view === "events") {
      return Response.json({
        result: {
          events: {
            events: [
              span("1", null, "request", { http: { route: "/rare" } }),
              span("2", "1", "durable_object_subrequest", {}),
              span("3", "2", "jsRpcSession", {}),
              span("4", "3", "jsRpcCall", { jsrpc: { method: "place" } }),
              span("5", "4", "jsrpc", {
                jsrpc: { method: "place" },
                cloudflare: { entrypoint: "Orders" },
                url: { full: "https://shop.example/a?email=ada", query: "email=ada" },
              }),
            ],
          },
        },
      });
    }
    if (groupBys?.length === 1) {
      const aggregates = counts.map(([route, value]) => ({ groups: [{ value: route }], value }));
      return Response.json({ result: { calculations: [{ alias: "count", aggregates }] } });
    }
    const routes = filters.flatMap(({ value }) => value?.split(",") ?? []);
    const timed = (offset: number) =>
      counts
        .filter(([route]) => routes.includes(route))
        .flatMap(([route]) =>
          [1, 2, 3, 4].map((age) => ({
            groups: [{ value: route }, { value: `${route}-${age}` }],
            value: until.getTime() - age * 1_000 + offset,
          })),
        );
    return Response.json({
      result: {
        calculations: [
          { alias: "start", aggregates: timed(0) },
          { alias: "end", aggregates: timed(20) },
        ],
      },
    });
  };
}

test("reads the latest requests of each kind, which stand for the rest, in few wide queries", async () => {
  const queries: Query[] = [];
  vi.stubGlobal("fetch", telemetry(queries));
  const source = cloudflareTraces({
    accountId: "account",
    apiToken: () => "token",
    requests: { span: "request", kind: ["http.route"] },
    samplesPerKind: 2,
  });

  const traces: RecordedTrace[] = [];
  for await (const trace of source.traces({ since, until })) {
    traces.push(trace);
  }

  expect(traces.map(({ represents }) => represents)).toEqual([2, 2, 2_000, 2_000]);
  // The busy page is looked up over a tenth of the window; what each trace reads is seconds long.
  const hours = queries.map(({ timeframe }) => (timeframe.to - timeframe.from) / HOUR);
  expect(hours.slice(0, 3)).toEqual([20, 20, 2]);
  assert(hours.slice(3).every((length) => length < 0.01));

  const { spans } = traces[0];
  const call = spans.find(({ name }) => name === "jsRpcCall");
  assert(call);
  expect(cloudflareSpans()(call, traceOf(spans))).toEqual({
    kind: "call",
    target: { locus: "durable-object:Orders", endpoint: "place", request: null },
  });
  assert(!JSON.stringify(spans).includes("ada"));
});
