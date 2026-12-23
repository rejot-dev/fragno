# @fragno-dev/topology

Maps a system statically: where its code runs, what each request waits for, and what happens in the
background. It parses the code with oxc and evaluates it abstractly, without running it.

## The model

- **Locus**: where code runs: a browser, a Worker, a Durable Object, an external system. Each has a
  kind, a placement, a partitioning (a Durable Object is keyed by its name), a concurrency, and how
  its storage relates to it (colocated, remote, none).
- **Store**: entities and their indexes, such as a Fragno schema. An access is placed in the locus
  that makes it, so the same schema in two Durable Objects is two stores of data.
- **Channel**: how work moves: `call` (the caller waits), `send` (it continues), `push`. Each
  declares durability, delivery, ordering, and whether enqueueing commits with a store write.
- **Replica**: entities of a locus's store copied to another locus, such as a browser.
- **Endpoint**: what a locus does when called: a Durable Object method, a Worker handler, a React
  Router navigation or submission, a Fragno route or hook.

What code does is an **effect**: `call`, `send`, `unit-of-work` (one retrieve phase and one mutate
phase), `access`, `external`, combined by `seq`, `par` (`Promise.all`), `alt` (branches), and
`loop`. The analysis expands calls into the endpoints they reach and measures each endpoint's
critical path: its hops, its database phases, and whether a loop makes them grow with the data.

## Pieces

- `topology.ts` of the analyzed app, made with `defineTopology`: sources, recognizers, and what the
  code cannot say, including `descriptions` of what the loci recognizers derive are for. Paths in it
  are relative to its directory, the analyzed root.
- **Recognizers** teach the analysis a technology. Built in: `cloudflare` (Wrangler configuration,
  `env` bindings, Durable Object stubs), `fragno` (schemas, transactions, services, hooks), and
  `reactRouter` (route config, middleware, loaders, actions, and the router context the request
  handler fills). The `fragno` recognizer also follows route callers (`createRouteCaller`) to the
  Fragment route they name, through whatever `fetch` they were made with. Apps add their own with
  `defineRecognizer`.
- **HTTP routes**: endpoints may declare the route they serve. A call that sends a request whose
  path the analysis knows, like `stub.fetch(new Request(new URL("/api/x/items", base)))`, reaches
  the route whose path matches the end of it, preferring routes whose mount the rest names. A
  request passed on unchanged reaches the locus' own `fetch`.
- **Externals**: systems outside, declared in the topology file with the npm packages of their SDKs
  and the hosts they serve. A call on an SDK's client that the code waits for, or a `fetch` to a
  host, is a round trip to the system; a `fetch` to a host no system declares is one to `http`.
- **Markers**: `@topology` comments for boundaries the recognizers miss, and for what the code
  cannot say about itself, like a retry loop that normally runs once (`once`).

- **Traces**: recorded requests, to hold the predictions against. A **source** (`TraceSource`)
  yields each trace's spans, shaped like OpenTelemetry's; a **reader** (`SpanReader`) says what a
  span shows: a request an endpoint serves, a call to another locus, or a call outside. They are
  apart so that requests recorded elsewhere need only another source.
  `@fragno-dev/topology/traces/cloudflare` has `cloudflareLocalTraces`, the store `vite dev` and
  `wrangler dev` keep; `cloudflareTraces`, a sample of what deployed Workers served; and
  `cloudflareSpans`, which reads Cloudflare's own spans. A source leaves out the data requests
  carry, like a query's bound values. Findings, budgets, and `check` never depend on traces.

The `topology` CLI loads a topology file and prints findings, endpoint trees, Mermaid diagrams, and
store usage; `topology --help` lists the commands.

`topology serve` explores the report in a browser: hotspots (the calls most endpoints wait for), the
system (each locus, channel, replica, and external system, and where each is declared), endpoints
and their trees, a map of the loci, findings, and stores. Findings and hotspots copy a prompt that
asks an agent to check them and propose a fix. Endpoints show what recorded requests did beside what
is predicted. It analyzes again when an input changes, and reads the traces again when asked to. The
app is in `web/`; `pnpm dev:web` serves it with hot reload against a running `topology serve`.

## Limits

The evaluation is a worst case over paths: an `if` costs its costlier branch, and a throwing branch
is not followed. It does not know loop counts, and cannot follow a library that calls a callback it
stored, a dispatch on a value only known at runtime, or code that exists only as data. Those show as
unresolved calls or nothing; markers state them.
