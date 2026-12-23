---
name: topology
description: >
  Map and check a system's topology with `@fragno-dev/topology`: its loci (Workers, Durable Objects,
  browsers), stores, and channels, statically from the code. Use when asked about round trips, data
  flow, N+1 calls, how many database phases a request takes, background work reaching clients,
  inefficient indexes, or when writing or fixing a `topology.ts` or `@topology` markers.
---

# Topology

`@fragno-dev/topology` evaluates a code base without running it and reports, for every endpoint, its
**critical path**: the cross-locus calls (**hops**) and database phases (a retrieve or a mutate) its
caller waits for. Background work (durable hooks, alarms, `waitUntil`) is off the critical path. The
goal it checks against: one round trip per thing that happens, and background work eventually
reaching the client.

Backoffice's topology is `apps/backoffice/topology.ts`. Run from `apps/backoffice`:

```bash
pnpm exec turbo build --filter=@fragno-dev/topology --output-logs=errors-only
pnpm topology serve                 # explore in a browser at http://127.0.0.1:5870; follows edits
pnpm topology check                 # summary and findings; fails on errors
pnpm topology endpoints automations # endpoints matching a filter, most round trips first
pnpm topology show "navigate /backoffice/dashboard/:scopeKind/:scopeId" --depth 3
pnpm topology sequence "<filter>"   # Mermaid sequence diagram
pnpm topology map                   # Mermaid flowchart of loci and channels
pnpm topology traces                # recorded requests against predictions; a filter lists each call
pnpm topology stores                # entities, who reads and writes them, index use
```

`--help` lists every option. Package code: `packages/topology` (its README explains the model).

## Who owns which fact

- **Recognizers** derive everything the code says: loci and endpoints from `wrangler.jsonc`, Durable
  Object classes, React Router routes, Fragno schemas, transactions, and hooks. A fact a recognizer
  derives is never written in `topology.ts`.
- **`topology.ts`** holds what the code cannot say: loci without code (the browser), channel
  properties of channels the code does not name, replicas (which entities reach which client),
  external systems (the npm packages of their SDKs, the hosts `fetch` reaches them at, and the SDK
  operations that stay local), Fragment placement (which Durable Object runs a Fragment's routes and
  hooks), `descriptions` of what each derived locus is for (add one for a new Durable Object), and
  budgets.
- **Markers** (`@topology` comments) cover the boundaries recognizers miss, where the code is.

## Writing or extending a topology

1. Run `check` and read `show` for a few endpoints you know. Compare the tree to what you would draw
   by hand.
2. For each gap, fix it at the lowest rung that works:
   - The code crosses a boundary through an API a recognizer could know: extend the recognizer
     (`packages/topology/src/recognizers/`, or an app recognizer like
     `apps/backoffice/topology/backoffice-objects.ts`).
   - A one-off boundary: a marker on the statement.
   - A fact no code states: `topology.ts`.
3. Done when `check` has no errors and every endpoint tree you checked matches your drawing.

## Markers

A marker precedes the statement or function it describes. `call`, `send`, `external`, and `ignore`
replace what the analysis derived for that statement. `allow` keeps it, and accepts one rule's
findings inside the code it precedes, for a reason; an `allow` that accepts nothing is drift. `once`
precedes a loop that runs its body once unless something fails, like a retry or a compare-and-swap
that tries again on a conflict: the body costs once, with no `×n` and no `round-trips-in-loop`.
Don't use it for pagination or batches, which do grow with the data, and not `ignore` for a retry:
that would drop the call it retries.

```ts
// @topology call AUTOMATIONS ingestEvent          (locus ID or alias, then endpoint)
// @topology send cloudflare.queue worker:mailer queue
// @topology external stripe charges.create        (system declared in topology externals)
// @topology ignore dev-only warmup
// @topology endpoint worker:rejot-backoffice-web warm   (before a top-level function)
/** @topology budget hops=1 phases=2 */            (before an endpoint's function)
/** @topology allow sequential-units-of-work <reason> */
// @topology once tries again only when Auth fails for a moment   (before a loop)
```

## Checking predictions against recorded requests

`pnpm topology traces "<endpoint>"` holds the requests the local dev server recorded in the last 24
hours (`--since <hours>`) against the analysis. Open the page first; the server records every
request in `apps/backoffice/.wrangler/state/v3/observability`. A server that was running when that
directory was deleted records nothing until it restarts.

- `seen`: predicted, and a request made it.
- `unpredicted`: a request made it and the analysis misses it. Extend a recognizer or add a marker.
- `not seen`: predicted, but no request made it. That is a path those requests did not take, or one
  that cannot happen; read the code before calling it an overcount.
- `calls` counts all a request led to, in parallel or in the background too, so fewer calls than the
  predicted hops in a row means those requests took a cheaper path than the worst one.

Endpoints are listed by the time spent in them: requests times median duration. Traces of one's own
clicks say nothing about how often a path runs, and local durations are no measure of production's.
For those, read production:

```bash
CLOUDFLARE_API_TOKEN=… pnpm topology traces --source cloudflare --since 168 worker:rejot-backoffice-web
```

It counts every kind of request in the window and reads the latest 5 of each in full; `(5 read)`
says how many the durations and calls come from. The token must be able to read Workers
Observability. A week's window scans about 100 GB of the account's query allowance, which the
dashboard shares, so do not run it in a loop.

## Reading findings

- `round-trips-in-loop`: hops or phases per element of a loop: an N+1. Batch the call or read the
  set in one retrieve.
- `sequential-units-of-work`: one locus runs transactions one after another; call the services
  inside one `handlerTx().withServiceCalls(...)` for one retrieve and one mutate. A call to an
  external system between two transactions splits them, since a side effect cannot run inside one:
  claim, send, record is fine. A call to another locus does not: needing its data between two
  transactions means the data is in the wrong place.
- `forwarding-hop`: a Durable Object method that only calls another; call the target directly.
  Durable hooks and alarms are exempt, since handing something on is their job.
- `distributed-write`: writes in several loci on the critical path commit separately.
- `background-write-not-synced`: background work writes an entity clients read on request, but no
  replica pushes it; add it to a replica or push it.
- `unknown-index`, `unused-index`: the schema and its queries disagree.

The analysis assumes the worst path: an `if` costs its costlier branch, and a branch that throws is
not followed. Code it cannot follow (a library calling a stored callback, a dispatch on a request
path) is a hop with no body (`[unknown-endpoint]`) or nothing; a marker states it.
