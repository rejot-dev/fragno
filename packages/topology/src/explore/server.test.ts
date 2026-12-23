import { afterEach, describe, expect, test, assert } from "vitest";

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { cloudflare } from "../recognizers/cloudflare.ts";
import { cloudflareLocalTraces, cloudflareSpans } from "../traces/cloudflare.ts";
import type { SpanReader } from "../traces/trace.ts";
import type { ExplorerStatus, RunningExplorer } from "./server.ts";
import { serveExplorer } from "./server.ts";
import type { EndpointDetail, ExplorerReport } from "./view.ts";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

const FILES = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: { module: "ESNext", moduleResolution: "bundler" },
  }),
  "wrangler.jsonc": JSON.stringify({
    name: "shop",
    main: "src/worker.ts",
    durable_objects: {
      bindings: [
        { name: "ORDERS", class_name: "Orders" },
        { name: "STOCK", class_name: "Stock" },
      ],
    },
  }),
  "src/orders.ts": `
import { DurableObject } from "cloudflare:workers";

export class Orders extends DurableObject {
  async place(items: string[]) {
    for (const item of items) {
      await this.env.STOCK.getByName(item).reserve(item);
    }
  }
}
`,
  "src/stock.ts": `
import { DurableObject } from "cloudflare:workers";

export class Stock extends DurableObject {
  async reserve(item: string) {
    await this.ctx.storage.put(item, true);
  }

  async count() {
    return 1;
  }
}
`,
  "src/worker.ts": `
export { Orders } from "./orders.ts";
export { Stock } from "./stock.ts";

export default {
  async fetch(request: Request, env: Env) {
    await env.ORDERS.getByName("orders").place([]);
    return new Response("ok");
  },
};
`,
};

const STATE = ".wrangler/state/v3";

/** The shop's Worker names its requests' spans itself, as an app's own instrumentation does. */
const shopRequests: SpanReader = (span) =>
  span.name === "shop.request"
    ? { kind: "request", target: { locus: "worker:shop", endpoint: "fetch", request: null } }
    : null;

type RecordedSpan = {
  id: string;
  parent: string | null;
  service: string;
  name: string;
  attributes: Record<string, string>;
};

/** Records a request as Cloudflare's local development store does, which has no writer to import. */
function recordTrace(root: string, traceId: string, spans: readonly RecordedSpan[]) {
  const store = join(root, STATE, "observability/miniflare-wobs-trace-store");
  mkdirSync(store, { recursive: true });
  const database = new DatabaseSync(join(store, "traces.sqlite"));
  database.exec(`CREATE TABLE IF NOT EXISTS spans (
    trace_id TEXT NOT NULL, span_id TEXT NOT NULL, parent_id TEXT, service TEXT, name TEXT,
    kind TEXT, start_ms INTEGER, duration_ms INTEGER, outcome TEXT, error TEXT, attributes BLOB,
    PRIMARY KEY (trace_id, span_id)
  )`);
  const insert = database.prepare(
    `INSERT INTO spans (trace_id, span_id, parent_id, service, name, start_ms, duration_ms, attributes)
     VALUES (?, ?, ?, ?, ?, ?, 1, jsonb(?))`,
  );
  for (const { id, parent, service, name, attributes } of spans) {
    insert.run(traceId, id, parent, service, name, Date.now(), JSON.stringify(attributes));
  }
  database.close();
}

/** An object's storage, whose file is how its ID tells its class. */
function storeObject(root: string, className: string, objectId: string) {
  const directory = join(root, STATE, "do", `shop-${className}`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${objectId}.sqlite`), "");
}

/** A call to a Durable Object's method, with the callee's own record of it inside. */
function objectCall(
  id: string,
  parent: string,
  object: Record<string, string>,
  method: string,
): RecordedSpan[] {
  const attributes = { "jsrpc.method": method };
  return [
    { id, parent, service: "shop", name: "durable_object_subrequest", attributes: object },
    { id: `${id}-session`, parent: id, service: "shop", name: "jsRpcSession", attributes: {} },
    { id: `${id}-call`, parent: `${id}-session`, service: "shop", name: "jsRpcCall", attributes },
    { id: `${id}-served`, parent: `${id}-call`, service: "shop", name: "jsrpc", attributes },
    { id: `${id}-method`, parent: `${id}-served`, service: "shop", name: "jsRpcCall", attributes },
  ];
}

async function startShop(): Promise<{ root: string; explorer: RunningExplorer }> {
  const root = mkdtempSync(join(tmpdir(), "topology-explorer-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const webRoot = join(root, "web");
  mkdirSync(webRoot);
  writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>Topology</title>");

  const explorer = await serveExplorer({
    // Recognizers keep state while they run, so each analysis gets new ones, as a reimported
    // topology file would give.
    load: async () => ({
      definition: {
        sources: ["src"],
        ignore: [],
        tsconfig: "tsconfig.json",
        recognizers: [cloudflare({ workers: ["wrangler.jsonc"] })],
        loci: {},
        descriptions: {},
        channels: {},
        externals: {},
        replicas: [],
        budgets: {},
        traces: {
          sources: [cloudflareLocalTraces({ stateDirectory: join(root, STATE) })],
          readers: [shopRequests, cloudflareSpans()],
        },
      },
      file: join(root, "topology.ts"),
      files: [],
    }),
    host: "127.0.0.1",
    port: 0,
    webRoot,
    traceHours: 24,
    pollMs: 20,
  });
  cleanups.push(() => explorer.close());
  return { root, explorer };
}

async function getJson<T>(explorer: RunningExplorer, path: string): Promise<T> {
  const response = await fetch(`${explorer.url}${path}`);
  assert(response.status === 200);
  return (await response.json()) as T;
}

/** Reads the status stream until an analysis newer than `version` is done. */
async function nextAnalysis(explorer: RunningExplorer, version: number): Promise<ExplorerStatus> {
  const controller = new AbortController();
  const response = await fetch(`${explorer.url}/api/events`, { signal: controller.signal });
  assert(response.body, "The status stream has no body.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        throw new Error("The status stream ended.");
      }
      buffer += value;
      for (const event of buffer.split("\n\n").slice(0, -1)) {
        const status = JSON.parse(event.replace(/^data: /, "")) as ExplorerStatus;
        if (status.version > version && !status.analyzing) {
          return status;
        }
      }
      buffer = buffer.slice(buffer.lastIndexOf("\n\n") + 2);
    }
  } finally {
    controller.abort();
  }
}

describe("exploring a system", () => {
  test("serves the report, endpoint trees cut at each call, and the app for any page", async () => {
    const { explorer } = await startShop();

    const report = await getJson<ExplorerReport>(explorer, "/api/report");
    expect(report.edges.map((edge) => edge.id).sort()).toEqual([
      "call durable-object:Orders durable-object:Stock",
      "call worker:shop durable-object:Orders",
    ]);
    // Orders' loop calls Stock once per item, on the path of every request that places an order.
    expect(report.hotspots[0]).toMatchObject({
      to: "durable-object:Stock",
      operation: "reserve",
      inLoop: true,
      endpoints: 2,
    });

    const fetchDetail = await getJson<EndpointDetail>(
      explorer,
      `/api/endpoint?id=${encodeURIComponent("worker:shop fetch")}`,
    );
    expect(fetchDetail.tree).toMatchObject([
      { kind: "hop", target: "durable-object:Orders place", cost: { hops: 2, unbounded: true } },
    ]);
    const placeDetail = await getJson<EndpointDetail>(
      explorer,
      `/api/endpoint?id=${encodeURIComponent("durable-object:Orders place")}`,
    );
    expect(placeDetail.callers.map((caller) => caller.endpoint)).toEqual(["worker:shop fetch"]);

    const page = await fetch(`${explorer.url}/endpoint?id=x`);
    expect(await page.text()).toContain("<title>Topology</title>");
  });

  test("writes prompts for agents about findings and hotspots of the analysis shown", async () => {
    const { explorer } = await startShop();
    const report = await getJson<ExplorerReport>(explorer, "/api/report");
    const prompt = async (query: string) => {
      const response = await fetch(`${explorer.url}/api/prompt?${query}`);
      return { status: response.status, text: await response.text() };
    };

    const loop = report.findings.find((finding) => finding.rule === "round-trips-in-loop");
    assert(loop, "Orders' loop over Stock is no finding.");
    const finding = await prompt(`version=${report.version}&finding=${loop.id}`);
    assert(finding.status === 200);
    expect(finding.text).toContain(
      "Round trips in a loop (warning, rule `round-trips-in-loop`): A sequential loop makes 1 hop, 0 phases for each element.",
    );
    expect(finding.text).toContain("At src/orders.ts:6.");
    expect(finding.text).toContain("pnpm exec topology check --rule round-trips-in-loop");

    const hotspot = await prompt(`version=${report.version}&hotspot=0`);
    assert(hotspot.status === 200);
    expect(hotspot.text).toContain(
      "a call from `durable-object:Orders` to `durable-object:Stock reserve` is on the critical path of 2 endpoints. It costs 1 hop and 0 phases, and a loop repeats it on some of them.",
    );

    // Findings are numbered per analysis: a prompt for an older one's would be about another.
    expect(await prompt(`version=${report.version + 1}&finding=${loop.id}`)).toMatchObject({
      status: 409,
    });
  });

  test("holds recorded requests against the calls the analysis predicts", async () => {
    const { root, explorer } = await startShop();
    const before = await getJson<ExplorerReport>(explorer, "/api/report");
    expect(before.traces).toMatchObject({ traces: 0 });

    storeObject(root, "Orders", "orders-id");
    storeObject(root, "Stock", "stock-id");
    const request = { id: "request", parent: null, service: "shop", name: "shop.request" };
    // An order of two items, whose first call to Stock Cloudflare lost the object's ID of.
    recordTrace(root, "order", [
      { ...request, attributes: {} },
      ...objectCall("place", "request", { objectId: "orders-id" }, "place"),
      ...objectCall("reserve-1", "place-method", {}, "reserve"),
      ...objectCall("reserve-2", "place-method", { objectId: "stock-id" }, "reserve"),
    ]);
    // A request that counts stock, which the Worker's code does not say it does.
    recordTrace(root, "count", [
      { ...request, attributes: {} },
      ...objectCall("count", "request", { objectId: "stock-id" }, "count"),
    ]);

    const analyzed = nextAnalysis(explorer, before.version);
    const refreshed = await fetch(`${explorer.url}/api/refresh`, { method: "POST" });
    assert(refreshed.status === 202);
    expect(await analyzed).toMatchObject({ error: null });

    const report = await getJson<ExplorerReport>(explorer, "/api/report");
    expect(report.traces).toMatchObject({ traces: 2, unknown: [] });
    const observed = async (id: string) =>
      (await getJson<EndpointDetail>(explorer, `/api/endpoint?id=${encodeURIComponent(id)}`))
        .observed;
    expect(await observed("worker:shop fetch")).toEqual({
      requests: 2,
      represents: 2,
      durationMs: 1,
      calls: { median: 1, most: 3 },
      own: [
        {
          kind: "hop",
          to: "durable-object:Orders",
          operation: "place",
          target: "durable-object:Orders place",
          prediction: "waited",
          requests: 1,
          most: 1,
          durationMs: 1,
        },
        {
          kind: "hop",
          to: "durable-object:Stock",
          operation: "count",
          target: "durable-object:Stock count",
          prediction: "none",
          requests: 1,
          most: 1,
          durationMs: 1,
        },
      ],
      unnamed: 0,
    });
    // The calls inside `place` are its own, not the Worker's.
    expect(await observed("durable-object:Orders place")).toMatchObject({
      requests: 1,
      calls: { median: 2, most: 2 },
      own: [{ operation: "reserve", prediction: "waited", requests: 1, most: 1 }],
      unnamed: 1,
    });
  });

  test("analyzes again when the code changes", async () => {
    const { root, explorer } = await startShop();
    const before = await getJson<ExplorerReport>(explorer, "/api/report");

    const analyzed = nextAnalysis(explorer, before.version);
    writeFileSync(
      join(root, "src/worker.ts"),
      FILES["src/worker.ts"].replace(
        `await env.ORDERS.getByName("orders").place([]);`,
        `await env.STOCK.getByName("stock").count();`,
      ),
    );
    expect(await analyzed).toMatchObject({ error: null });

    const after = await getJson<ExplorerReport>(explorer, "/api/report");
    expect(after.edges.map((edge) => edge.id).sort()).toEqual([
      "call durable-object:Orders durable-object:Stock",
      "call worker:shop durable-object:Stock",
    ]);
  });
});
