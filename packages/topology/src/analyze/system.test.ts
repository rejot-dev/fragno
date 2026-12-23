import { afterEach, describe, expect, test, assert } from "vitest";

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { cloudflare } from "../recognizers/cloudflare.ts";
import { fragno } from "../recognizers/fragno.ts";
import { reactRouter } from "../recognizers/react-router.ts";
import { renderEndpoint } from "../render/text.ts";
import type { TopologyDefinition } from "../topology.ts";
import type { Report } from "./report.ts";
import { analyzeTopology } from "./system.ts";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const WRANGLER = JSON.stringify({
  name: "shop",
  main: "src/worker.ts",
  durable_objects: {
    bindings: [
      { name: "ORDERS", class_name: "Orders" },
      { name: "STOCK", class_name: "Stock" },
    ],
  },
});

const SCHEMA = `
import { column, idColumn, schema } from "@fragno-dev/db/schema";

export const ORDER_STATUS_INDEX = "idx_order_status";

export const ordersSchema = schema("orders", (s) =>
  s
    .addTable("order", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("status", column("string"))
        .createIndex(ORDER_STATUS_INDEX, ["status"])
        .createIndex("idx_order_number", ["number"], { unique: true })
        .createIndex("idx_order_createdAt", ["createdAt"]),
    )
    .addTable("receipt", (t) => t.addColumn("id", idColumn())),
);
`;

const FRAGMENT = `
import { defineFragment } from "@fragno-dev/core";
import { withDatabase } from "@fragno-dev/db";

import { ORDER_STATUS_INDEX, ordersSchema } from "./schema.ts";

export const ordersFragment = defineFragment("orders")
  .extend(withDatabase(ordersSchema))
  .provideHooks(({ defineHook }) => ({
    onPlaced: defineHook(async function () {
      await this.handlerTx()
        .mutate(({ forSchema }) => {
          forSchema(ordersSchema).create("receipt", {});
        })
        .execute();
    }),
  }))
  .providesBaseService(({ defineService }) =>
    defineService({
      openOrders: function () {
        return this.serviceTx(ordersSchema)
          .retrieve((uow) => uow.find("order", (b) => b.whereIndex(ORDER_STATUS_INDEX)))
          .build();
      },
      place: function () {
        return this.serviceTx(ordersSchema)
          .mutate(({ uow }) => {
            uow.create("order", { status: "open" });
            uow.triggerHook("onPlaced", {});
          })
          .build();
      },
    }),
  )
  .build();
`;

const ORDERS = `
import { DurableObject } from "cloudflare:workers";

import type { OrdersRuntime } from "./runtime.ts";

export class Orders extends DurableObject {
  #runtime!: OrdersRuntime;

  async place(items: string[]) {
    const open = await this.#runtime.fragment.callServices(() => this.#runtime.fragment.services.openOrders());
    for (const item of items) {
      await this.env.STOCK.getByName(item).reserve(item);
    }
    await this.#runtime.fragment.callServices(() => this.#runtime.fragment.services.place());
    return open;
  }

  async status(cached: boolean) {
    if (cached) {
      return "cached";
    }
    return await this.env.STOCK.getByName("stock").count();
  }

  async forward() {
    return await this.env.STOCK.getByName("stock").reserve("all");
  }

  async marked(client: { send(): Promise<void> }) {
    // @topology call STOCK count
    await client.send();
    // @topology teleport
    await client.send();
  }
}
`;

const RUNTIME = `
export type OrdersRuntime = { fragment: { callServices(fn: () => unknown): Promise<unknown>; services: unknown } };
`;

const STOCK = `
import { DurableObject } from "cloudflare:workers";

export class Stock extends DurableObject {
  async reserve(item: string) {
    await this.ctx.storage.put(item, true);
  }

  async count() {
    return 1;
  }
}
`;

const WORKER = `
export { Orders } from "./orders.ts";
export { Stock } from "./stock.ts";

export default {
  async fetch(request: Request, env: Env) {
    const orders = env.ORDERS.getByName("orders");
    const [placed] = await Promise.all([orders.place([]), orders.status(false)]);
    return Response.json(placed);
  },
};
`;

function analyze(
  files: Record<string, string>,
  definition: Partial<TopologyDefinition> = {},
): Report {
  const root = mkdtempSync(join(tmpdir(), "topology-"));
  directories.push(root);
  const all = {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { module: "ESNext", moduleResolution: "bundler" },
    }),
    "wrangler.jsonc": WRANGLER,
    "src/schema.ts": SCHEMA,
    "src/fragment.ts": FRAGMENT,
    "src/orders.ts": ORDERS,
    "src/runtime.ts": RUNTIME,
    "src/stock.ts": STOCK,
    "src/worker.ts": WORKER,
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return analyzeTopology(
    {
      sources: ["src"],
      ignore: [],
      tsconfig: "tsconfig.json",
      recognizers: [
        fragno({ placement: { orders: "ORDERS" } }),
        cloudflare({ workers: ["wrangler.jsonc"] }),
      ],
      loci: {},
      descriptions: {},
      channels: {},
      externals: {},
      replicas: [],
      budgets: {},
      traces: { sources: [], readers: [] },
      ...definition,
    },
    join(root, "topology.ts"),
  );
}

function endpoint(report: Report, id: string) {
  const found = report.endpoints.find((candidate) => candidate.id === id);
  if (!found) {
    throw new Error(
      `No endpoint ${id}; endpoints: ${report.endpoints.map((candidate) => candidate.id).join(", ")}`,
    );
  }
  return found;
}

function rules(report: Report) {
  return report.findings.map(
    (finding) => `${finding.severity} ${finding.rule}: ${finding.message}`,
  );
}

describe("following a request", () => {
  test("crosses Durable Objects and keeps parallel calls one hop deep", () => {
    const report = analyze({});

    const fetch = endpoint(report, "worker:shop fetch");
    // place and status run in parallel; place's loop calls Stock once per item.
    expect(fetch.metrics).toEqual({ hops: 2, phases: 2, roundTrips: 2, unbounded: true });
    expect(renderEndpoint(fetch, { background: true, depth: 8 })).toMatchInlineSnapshot(`
      "worker:shop fetch  hops 2 · phases 2 · round trips 2 · ×n
        src/worker.ts:6
        └─ in parallel
           ├─ → durable-object:Orders place  (cloudflare.rpc)  src/worker.ts:8
           │  ├─ unit of work  src/orders.ts:10
           │  │  └─ retrieve: orders.order via idx_order_status
           │  ├─ for each (sequential)  src/orders.ts:11
           │  │  └─ → durable-object:Stock reserve  (cloudflare.rpc)  src/orders.ts:12
           │  └─ unit of work  src/orders.ts:14
           │     ├─ mutate: orders.order (create)
           │     └─ ⇢ orders hook onPlaced  (fragno.durable-hook)  src/fragment.ts:29
           │        └─ unit of work  src/fragment.ts:11
           │           └─ mutate: orders.receipt (create)
           └─ → durable-object:Orders status  (cloudflare.rpc)  src/worker.ts:8
              └─ sometimes
                 └─ → durable-object:Stock count  (cloudflare.rpc)  src/orders.ts:22"
    `);
  });

  test("reports loops, sequential units of work, forwarding, and schema drift", () => {
    const report = analyze({});

    expect(rules(report)).toEqual(
      expect.arrayContaining([
        "warning round-trips-in-loop: A sequential loop makes 1 hop, 0 phases for each element.",
        "warning sequential-units-of-work: `durable-object:Orders place` runs 2 units of work in sequence with no external call between them; one transaction with the service calls together takes one retrieve and one mutate.",
        "info forwarding-hop: `durable-object:Orders forward` only forwards to `durable-object:Stock reserve`; calling it directly saves a hop.",
        "info unused-index: No endpoint reads `orders.order` through `idx_order_createdAt`; it only costs writes, unless a reader the analysis does not see, like a replica, uses it.",
      ]),
    );
    // A unique index is worth its writes without reads.
    assert(!rules(report).some((rule) => rule.includes("idx_order_number")));
  });

  test("checks budgets by glob", () => {
    const report = analyze({}, { budgets: { "worker:shop *": { hops: 1, phases: 1 } } });

    expect(rules(report)).toContain(
      "error budget: `worker:shop fetch` takes 2 hops (budget 1) and 2 phases (budget 1) and round trips that grow with its data.",
    );
  });
});

describe("background work", () => {
  test("flags writes made in the background that clients read on request but never receive", () => {
    const withReader = ORDERS.replace(
      "async forward() {",
      `async receipts() {
    await this.#runtime.fragment.callServices(() => this.#runtime.fragment.services.listReceipts());
  }

  async forward() {`,
    );
    const fragmentWithReader = FRAGMENT.replace(
      "      place: function () {",
      `      listReceipts: function () {
        return this.serviceTx(ordersSchema)
          .retrieve((uow) => uow.find("receipt", (b) => b.whereIndex("primary")))
          .build();
      },
      place: function () {`,
    );
    const files = { "src/orders.ts": withReader, "src/fragment.ts": fragmentWithReader };

    const unsynced = analyze(files);
    expect(rules(unsynced)).toContain(
      "warning background-write-not-synced: `orders.receipt` in durable-object:Orders is written in the background and read on request, but no replica carries it to a client: clients see the change only when they ask again.",
    );

    const replicated = analyze(files, {
      loci: {
        browser: {
          kind: "client",
          placement: "user",
          partitioning: { kind: "none" },
          concurrency: "parallel",
          storage: "colocated",
          description: "A tab.",
        },
      },
      channels: {
        sync: {
          mode: "push",
          durability: "durable",
          delivery: "at-least-once",
          ordering: "total",
          enqueue: "transactional",
          description: "An outbox the tab follows.",
        },
      },
      replicas: [
        {
          source: { locus: "ORDERS", store: "orders", entities: ["receipt"] },
          target: "browser",
          channel: "sync",
        },
      ],
    });
    assert(!rules(replicated).some((rule) => rule.includes("background-write-not-synced")));
  });
});

const MAIL_FRAGMENT = `
import { defineFragment } from "@fragno-dev/core";
import { withDatabase } from "@fragno-dev/db";
import { Mailer } from "mailer-sdk";

import { ordersSchema } from "./schema.ts";

export const mailFragment = defineFragment("mail")
  .extend(withDatabase(ordersSchema))
  .withDependencies(({ config }) => ({ mailer: config.client ?? new Mailer(config.key) }))
  .provideHooks(({ defineHook, deps }) => ({
    sendReceipt: defineHook(async function () {
      await deps.mailer.webhooks.verify({});
      await this.handlerTx()
        .mutate(({ forSchema }) => {
          forSchema(ordersSchema).update("receipt", "1", (b) => b);
        })
        .execute();
      try {
        await deps.mailer.messages.send({});
      } catch {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            forSchema(ordersSchema).update("receipt", "1", (b) => b);
          })
          .execute();
        return;
      }
      await this.handlerTx()
        .mutate(({ forSchema }) => {
          forSchema(ordersSchema).update("receipt", "1", (b) => b);
        })
        .execute();
    }),
  }))
  .build();
`;

describe("external systems", () => {
  const mail = (fragment: string) =>
    analyze(
      { "src/mail.ts": fragment },
      {
        recognizers: [
          fragno({ placement: { orders: "ORDERS", mail: "ORDERS" } }),
          cloudflare({ workers: ["wrangler.jsonc"] }),
        ],
        externals: {
          mailer: {
            description: "Sends email.",
            packages: ["mailer-sdk"],
            hosts: [],
            local: ["webhooks.verify"],
          },
        },
      },
    );

  test("a claim and a record around a call to an external system are no needless sequence", () => {
    const report = mail(MAIL_FRAGMENT);

    // The SDK's client comes from the Fragment's dependencies; verifying a webhook stays local, and
    // a failed send records and returns.
    expect(endpoint(report, "durable-object:Orders mail hook sendReceipt").metrics).toEqual({
      hops: 1,
      phases: 2,
      roundTrips: 1,
      unbounded: false,
    });
    assert(!rules(report).some((rule) => rule.includes("mail hook sendReceipt` runs")));
  });

  test("transactions in sequence without one are a finding, unless a marker allows them", () => {
    const withoutSend = MAIL_FRAGMENT.replace("await deps.mailer.messages.send({});", "");
    expect(rules(mail(withoutSend))).toContain(
      "warning sequential-units-of-work: `durable-object:Orders mail hook sendReceipt` runs 2 units of work in sequence with no external call between them; one transaction with the service calls together takes one retrieve and one mutate.",
    );

    const allowed = mail(
      withoutSend.replace(
        "    sendReceipt:",
        "    /** @topology allow sequential-units-of-work the receipt is claimed before it is sent */\n    sendReceipt:",
      ),
    );
    assert(!rules(allowed).some((rule) => rule.includes("mail hook sendReceipt` runs")));

    const needless = mail(
      MAIL_FRAGMENT.replace(
        "    sendReceipt:",
        "    /** @topology allow sequential-units-of-work just in case */\n    sendReceipt:",
      ),
    );
    expect(rules(needless)).toContain(
      "warning drift: `@topology allow sequential-units-of-work just in case` allows no finding; remove it, or check the rule's name.",
    );
  });
});

describe("requests a Worker forwards", () => {
  /** A shop whose Worker puts the Orders object in the router context; `order` is the page. */
  const shop = (order: string) =>
    analyze(
      {
        "src/routes.ts": `
import { defineRoutes } from "@fragno-dev/core";

import { ordersFragment } from "./fragment.ts";
import { ORDER_STATUS_INDEX, ordersSchema } from "./schema.ts";

export const orderRoutes = defineRoutes(ordersFragment).create(({ defineRoute }) => [
  defineRoute({
    method: "GET",
    path: "/orders/:id",
    handler: async function () {
      await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(ordersSchema).find("order", (b) => b.whereIndex(ORDER_STATUS_INDEX)),
        )
        .execute();
    },
  }),
]);
`,
        "src/worker.ts": `
import { RouterContextProvider } from "react-router";

import { ShopContext } from "../app/context.ts";

export { Orders } from "./orders.ts";
export { Stock } from "./stock.ts";
export { orderRoutes } from "./routes.ts";

export default {
  async fetch(request: Request, env: Env) {
    const context = new RouterContextProvider();
    context.set(ShopContext, { orders: env.ORDERS.getByName("orders") });
    return await handle(request, context);
  },
};
`,
        "app/context.ts": `
import { createContext } from "react-router";

export const ShopContext = createContext<{ orders: Fetcher }>();
`,
        "app/routes.ts": `
import { route } from "@react-router/dev/routes";

export default [route("orders/:id", "order.tsx")];
`,
        "app/order.tsx": order,
      },
      {
        sources: ["src", "app"],
        recognizers: [
          fragno({ placement: { orders: "ORDERS" } }),
          cloudflare({ workers: ["wrangler.jsonc"] }),
          reactRouter({
            routes: "app/routes.ts",
            appDirectory: "app",
            locus: "worker:shop",
            requestHandler: { module: "src/worker.ts", export: ["default", "fetch"] },
          }),
        ],
      },
    );

  test("loaders read what the request handler puts in the router context, and route callers reach Fragment routes", () => {
    const report = shop(`
import { createRouteCaller } from "@fragno-dev/core/api";

import { ShopContext } from "./context.ts";

export async function loader({ context }: { context: RouterContextProvider }) {
  const { orders } = context.get(ShopContext);
  const callRoute = createRouteCaller({
    baseUrl: "https://orders.do",
    mountRoute: "/api/orders",
    fetch: (request: Request) => orders.fetch(request),
  });
  return await callRoute("GET", "/orders/:id", { pathParams: { id: "1" } });
}
`);

    expect(
      renderEndpoint(endpoint(report, "worker:shop navigate /orders/:id"), {
        background: false,
        depth: 8,
      }),
    ).toMatchInlineSnapshot(`
      "worker:shop navigate /orders/:id  hops 1 · phases 1 · round trips 1
        app/order.tsx:6
        └─ → durable-object:Orders orders GET /orders/:id  (cloudflare.rpc)  app/order.tsx:13
           └─ unit of work  src/routes.ts:12
              └─ retrieve: orders.order via idx_order_status"
    `);
  });

  test("a request whose path is known reaches the Fragment route it matches", () => {
    const report = shop(`
import { ShopContext } from "./context.ts";

export async function loader({ request, context }: { request: Request; context: RouterContextProvider }) {
  const { orders } = context.get(ShopContext);
  const url = new URL(request.url);
  url.pathname = "/api/orders/orders/1";
  return await orders.fetch(new Request(url.toString(), request));
}

export async function action({ request, context }: { request: Request; context: RouterContextProvider }) {
  return await context.get(ShopContext).orders.fetch(request);
}
`);

    expect(
      renderEndpoint(endpoint(report, "worker:shop navigate /orders/:id"), {
        background: false,
        depth: 1,
      }),
    ).toMatchInlineSnapshot(`
      "worker:shop navigate /orders/:id  hops 1 · phases 1 · round trips 1
        app/order.tsx:4
        └─ → durable-object:Orders orders GET /orders/:id  (cloudflare.rpc)  app/order.tsx:8
           …"
    `);
    // A request passed on as it came could be for any route; it stays the object's own.
    expect(
      renderEndpoint(endpoint(report, "worker:shop submit /orders/:id"), {
        background: false,
        depth: 1,
      }),
    ).toMatchInlineSnapshot(`
      "worker:shop submit /orders/:id  hops 1 · phases 0 · round trips 1
        app/order.tsx:11
        └─ → durable-object:Orders fetch  (cloudflare.rpc)  [unknown-endpoint]  app/order.tsx:12"
    `);
  });
});

describe("a Fragment's config", () => {
  test("is what the locus it is placed in instantiates it with", () => {
    // Both objects run the Fragment, each configured to reach the other.
    const object = (name: string, other: string) => `
import { createFragmentDurableObjectHost } from "@fragno-dev/db/dispatchers/cloudflare-do";
import { DurableObject } from "cloudflare:workers";

import { createNotices } from "./notices.ts";

export class ${name} extends DurableObject {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    createFragmentDurableObjectHost({
      createRuntime: () => createNotices({ recipient: (id) => env.${other}.getByName(id) }),
    });
  }

  async notify() {}
}
`;
    const report = analyze(
      {
        "src/notices.ts": `
import { defineFragment, defineRoutes, instantiate } from "@fragno-dev/core";

type NoticesConfig = { recipient: (id: string) => { notify(): Promise<void> } };

const definition = defineFragment<NoticesConfig>("notices").build();

const routes = defineRoutes(definition).create(({ defineRoute, config }) => [
  defineRoute({
    method: "POST",
    path: "/notices",
    handler: async function () {
      await config.recipient("one").notify();
    },
  }),
]);

export function createNotices(config: NoticesConfig) {
  return instantiate(definition).withConfig(config).withRoutes([routes]).build();
}
`,
        "src/orders.ts": object("Orders", "STOCK"),
        "src/stock.ts": object("Stock", "ORDERS"),
      },
      {
        recognizers: [
          fragno({ placement: { notices: "ORDERS" } }),
          cloudflare({ workers: ["wrangler.jsonc"] }),
        ],
      },
    );

    expect(
      renderEndpoint(endpoint(report, "durable-object:Orders notices POST /notices"), {
        background: false,
        depth: 1,
      }),
    ).toContain("→ durable-object:Stock notify");
  });
});

describe("distributed writes", () => {
  test("are those one path makes, not those of branches that exclude each other", () => {
    const place =
      "await this.#runtime.fragment.callServices(() => this.#runtime.fragment.services.place());";
    const report = analyze(
      {
        "src/orders.ts": ORDERS.replace(
          "  async forward() {",
          `  async note() {
    ${place}
  }

  async forward() {`,
        ),
        "src/stock-fragment.ts": FRAGMENT.replace(
          'defineFragment("orders")',
          'defineFragment("stock")',
        ),
        "src/stock.ts": STOCK.replace(
          "export class Stock extends DurableObject {",
          `import type { OrdersRuntime } from "./runtime.ts";

export class Stock extends DurableObject {
  #runtime!: OrdersRuntime;

  async either(here: boolean) {
    if (here) {
      ${place}
    } else {
      await this.env.ORDERS.getByName("orders").note();
    }
  }

  async both(here: boolean) {
    if (here) {
      ${place}
    }
    await this.env.ORDERS.getByName("orders").note();
  }

  async batch(items: boolean[]) {
    for (const here of items) {
      await this.either(here);
    }
  }
`,
        ),
      },
      {
        recognizers: [
          fragno({ placement: { orders: "ORDERS", stock: "STOCK" } }),
          cloudflare({ workers: ["wrangler.jsonc"] }),
        ],
      },
    );

    const writers = report.findings
      .filter(({ rule }) => rule === "distributed-write")
      .flatMap(({ endpoints }) => endpoints);
    expect(writers.toSorted()).toEqual(["durable-object:Stock batch", "durable-object:Stock both"]);
  });
});

describe("reaching other systems", () => {
  test("fetch reaches the system that serves its host, as far as the URL is known", () => {
    const report = analyze(
      {
        "src/catalog.ts": `
import { DurableObject } from "cloudflare:workers";

const API = "https://api.catalog.example/";
const normalize = (url: string) => url.replace(/\\/+$/, "");

export class Catalog extends DurableObject {
  #base = normalize(API);

  async sync(id: string) {
    await fetch(\`\${this.#base}/items/\${id}\`);
    await fetch(new URL("/v1/search", "https://search.example.org"));
    await fetch("/api/session");
  }
}
`,
        "wrangler.jsonc": JSON.stringify({
          name: "shop",
          main: "src/worker.ts",
          durable_objects: { bindings: [{ name: "CATALOG", class_name: "Catalog" }] },
        }),
        "src/worker.ts": `${WORKER}\nexport { Catalog } from "./catalog.ts";\n`,
      },
      {
        externals: {
          catalog: {
            description: "The catalog.",
            packages: [],
            hosts: ["catalog.example"],
            local: [],
          },
        },
      },
    );

    expect(
      renderEndpoint(endpoint(report, "durable-object:Catalog sync"), {
        background: false,
        depth: 1,
      }),
    ).toMatchInlineSnapshot(`
        "durable-object:Catalog sync  hops 2 · phases 0 · round trips 2
          src/catalog.ts:10
          ├─ ↗ catalog api.catalog.example  src/catalog.ts:11
          ├─ ↗ http search.example.org  src/catalog.ts:12
          └─ ? fetch of /api/session on its own origin, whichever serves it  src/catalog.ts:13"
      `);
  });

  test("a Durable Object's constructor sets the fields its methods call through", () => {
    const report = analyze({
      "src/stock.ts": STOCK.replace(
        "export class Stock extends DurableObject {",
        `export class Stock extends DurableObject {
  #orders: { status(cached: boolean): Promise<string> };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#orders = env.ORDERS.getByName("orders");
  }

  async audit() {
    return await this.#orders.status(true);
  }
`,
      ),
    });

    // Orders' status, and the Stock count it may call back.
    assert(endpoint(report, "durable-object:Stock audit").metrics.hops === 2);
  });
});

describe("markers", () => {
  test("declare calls the analysis cannot see, and invalid markers are errors", () => {
    const report = analyze({});

    assert(endpoint(report, "durable-object:Orders marked").metrics.hops === 1);
    expect(rules(report)).toContain(
      "error marker: Unknown marker `teleport`; use call, send, external, ignore, endpoint, budget, allow, or once.",
    );
  });

  test("a loop marked once, like a retry, costs its body once", () => {
    const report = analyze({
      "src/orders.ts": ORDERS.replace(
        "    for (const item of items) {",
        "    // @topology once retries a reservation only when Stock fails for a moment\n    for (const item of items) {",
      ).replace(
        "  async status(cached: boolean) {",
        "  async status(cached: boolean) {\n    // @topology once not a loop\n    void cached;",
      ),
    });

    expect(endpoint(report, "durable-object:Orders place").metrics).toMatchObject({
      hops: 1,
      unbounded: false,
    });
    expect(rules(report).filter((rule) => rule.includes("loop"))).toEqual([
      "error marker: `@topology once not a loop` must precede a `for`, `while`, or `do` loop.",
    ]);
  });

  test("ignore an if, and still follow one whose marker leaves its code alone", () => {
    const marked = (marker: string) =>
      endpoint(
        analyze({
          "src/stock.ts": STOCK.replace(
            "export class Stock extends DurableObject {",
            `export class Stock extends DurableObject {
  async audit(full: boolean) {
    // @topology ${marker}
    if (full) {
      await fetch("https://audit.example");
    }
  }
`,
          ),
        }),
        "durable-object:Stock audit",
      ).metrics.hops;

    assert(marked("ignore audits are rare") === 0);
    assert(marked("allow round-trips-in-loop not a loop") === 1);
  });

  test("attach budgets to the endpoint they precede", () => {
    const report = analyze({
      "src/stock.ts": STOCK.replace(
        "  async count() {",
        "  /** @topology budget hops=0 phases=0 */\n  async count() {",
      ).replace("return 1;", "return await this.env.ORDERS.getByName('orders').status(true);"),
    });

    expect(rules(report)).toContain(
      "error budget: `durable-object:Stock count` takes 1 hops (budget 0).",
    );
  });
});

describe("the topology file", () => {
  test("describes the loci recognizers derive, and says where each fact is declared", () => {
    const report = analyze(
      {
        "topology.ts": `import { defineTopology } from "@fragno-dev/topology";

export default defineTopology({
  sources: ["src"],
  recognizers: [],
  loci: {},
  descriptions: {
    ORDERS: "Takes orders.",
    "durable-object:Cart": "Holds carts.",
  },
});
`,
      },
      { descriptions: { ORDERS: "Takes orders.", "durable-object:Cart": "Holds carts." } },
    );

    expect(report.loci.get("durable-object:Orders")).toMatchObject({
      declaration: { description: "Takes orders." },
      declaredAt: { file: "wrangler.jsonc", line: 1 },
    });
    expect(report.stores.get("orders")?.declaredAt).toMatchObject({ file: "src/schema.ts" });
    expect(report.findings).toContainEqual(
      expect.objectContaining({
        rule: "drift",
        message:
          "The topology describes `durable-object:Cart`, which no recognizer or topology declares.",
        site: { file: "topology.ts", line: 9, column: 5 },
      }),
    );
  });
});

describe("React Router", () => {
  test("runs a navigation's middleware in order and its loaders in parallel", () => {
    const report = analyze(
      {
        "app/routes.ts": `
import { layout, route } from "@react-router/dev/routes";

export default [layout("layout.tsx", [route("orders/:id", "order.tsx")])];
`,
        "app/layout.tsx": `
export const middleware = [async ({ context }: { context: { env: Env } }) => {
  await context.env.STOCK.getByName("stock").count();
}];

export async function loader({ context }: { context: { env: Env } }) {
  return await context.env.ORDERS.getByName("orders").status(false);
}
`,
        "app/order.tsx": `
export async function loader({ context }: { context: { env: Env } }) {
  return await context.env.ORDERS.getByName("orders").status(true);
}

export async function action({ context }: { context: { env: Env } }) {
  await context.env.ORDERS.getByName("orders").place([]);
}
`,
      },
      {
        sources: ["src", "app"],
        recognizers: [
          fragno({ placement: {} }),
          cloudflare({ workers: ["wrangler.jsonc"] }),
          reactRouter({
            routes: "app/routes.ts",
            appDirectory: "app",
            locus: "worker:shop",
            requestHandler: { module: "src/worker.ts", export: ["default", "fetch"] },
          }),
        ],
      },
    );

    // Middleware (1 hop), then the layout's and the page's loaders side by side (at most 2 hops).
    assert(endpoint(report, "worker:shop navigate /orders/:id").metrics.hops === 3);
    expect(endpoint(report, "worker:shop submit /orders/:id").metrics).toMatchObject({
      hops: 3,
      unbounded: true,
    });
  });
});
