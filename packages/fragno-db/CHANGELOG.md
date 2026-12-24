# @fragno-dev/db

## 0.5.2

### Patch Changes

- d041ec7: feat!: hooks can call `this.defer(delayMs)` to run again later without counting an
  attempt, and the Cloudflare Durable Object dispatcher keeps claiming hooks while long ones run.
  Migrate: custom `DurableHooksProcessor` runs must return `attempts` and `nextDueAt`, and attempt
  observers must handle the new `{ status: "deferred" }` outcome.
- 717d32f: feat: add `omitOutbox()` and `publishAsCreate(row)` to updates, which record nothing in
  the outbox, or a create of the whole row for replicas that dropped it

## 0.5.1

### Patch Changes

- e2d915a: feat: `hookService.failHook` stops a pending or processing durable hook for good, with a
  reason, and `hookService.getHooksByStatusPage` pages through one status, most recently attempted
  first. Hook pages (`getHooksByNamespacePage`, `getHooksByStatusPage`) now leave out each hook's
  payload, which can be large; to migrate, read a hook's payload with `getHookById`.
- 1fc5866: feat: `observeStuckProcessingHooks` may return a promise, which the re-claimed hooks wait
  for before they run, so an observer can report them before they take the runtime down again.
- d8f7f88: fix: a checked update, delete, bulk delete or `check` finds its row by internal ID when
  the `FragnoId` carries one, as every ID read from the database does. A row deleted and replaced
  under the same external ID could reach the version a writer had read, and a checked write then
  changed the replacement; now it conflicts.
- 7cf9c08: fix: claiming a durable hook counts its attempt, so `attempts` is the number of attempts
  started. A hook whose attempt never records an outcome, because it takes its runtime down, is
  claimed again as stuck only until its attempts are used up; then it fails, with an `error` saying
  its previous attempt did not finish. Before, such a hook was claimed again every stuck timeout,
  forever, at zero attempts. A hook claimed again as stuck records the same `error` while it runs.
- 8187bcf: fix: cursor pagination no longer skips rows that tie on a non-unique index or hold nulls
  in it. Queries ordered by such an index sort tied rows by their internal ID, which cursors now
  carry.
- 73f9e4c: fix: each durable hook's outcome is recorded in its own transaction as soon as its
  attempt settles, instead of once for the whole claimed batch. A hook that finished is no longer
  run again when another in its batch crashes the runtime, and a hook stopped with `failHook`,
  claimed again, or replaced under the same ID during its attempt keeps that state without
  discarding the outcomes of the others. Recording an outcome is one write; only a conflict, from a
  changed hook or database contention, rereads the hook, so contention retries the outcome instead
  of dropping it, and an outcome that fails to record fails the run once the other attempts have
  recorded theirs. The runner frees each hook's capacity as it finishes, so one slow hook no longer
  holds back new claims. `observeAttemptOutcome` reports only outcomes that were recorded.
- 132f524: feat: joined rows can carry their outbox mutations too: call `withOutboxMutations()` in a
  `joinOne` or `joinMany` builder, so one retrieval finds the history to delete with a row and the
  rows joined to it.
- 2b0682d: feat: `outbox.tables` also takes `{ exclude: [...] }`, recording every table but the
  excluded ones, so server-only bookkeeping stays out of what clients download without listing every
  other table.

## 0.5.0

### Minor Changes

- d2da73f: feat: add atomic bulk deletes with optimistic concurrency and bounded SQL statements.
- 867bc9d: feat: `alterTable()` can drop regular columns (`dropColumn`), keeping the table's rows.
  Drop a column's indexes first; ID, system, and reference columns cannot be dropped. A SQLite
  rebuild now keeps a column renamed to a name dropped or renamed away in the same step.
- 187d67e: feat: replace bare outbox streaming with protocol-1 frames and migrate built-in
  consumers.

### Patch Changes

- 0d4cbe8: feat: support additional isolated fragment runtimes in database tests
- 2797663: perf: use fixed 50-entry, versionstamp-aligned outbox catch-up pages, bound stream
  snapshot retention, and align Lofi with the canonical outbox page size.
- fcecfed: fix: await async transformRetrieve callbacks before mutation
- cff3b99: feat: add Auth-owned email verification requests, resend APIs, and database-time checks.
- fcd0179: fix: batch normalized outbox mutations to stay within Durable Object SQLite binding
  limits.
- 4db850e: perf: stream bounded outbox pages item by item with database backpressure, isolate
  bounded catch-up work, share one live polling loop across active stream observers, reuse one UTF-8
  frame encoding across observers receiving the same entry, and keep normalized SQL mutation
  payloads as opaque JSON through entry assembly and framing.
- 766f977: perf: bound live workflow emission memory and remove snapshot APIs.
- 27b7db5: fix: support no-op migrations for the in-memory adapter.
- 9419f78: feat: add a reusable buffered pump registry for async stream delivery.
- 73e14d7: feat: add `uow.checkAbsent()` for complete, non-null unique-index keys.
- a8010b8: fix: await stream pumps and SQLite persistence writes before closing their resources.
- 26a21e3: feat: expose request-source and Durable Object initialization instrumentation.
- eb6ea3e: fix: handle concurrent adapter identity initialization without failing cold-start
  requests.
- 71b0233: feat: delete completed durable hooks once their last attempt is older than
  `completedHookRetentionMinutes` (default 7 days; `false` keeps them). A hook `id` now rejects
  duplicate triggers only while its hook is kept.
- 4fd5010: fix: preserve application Date values when serializing database cursors.
- 2ab64f4: feat: export SQL naming from `@fragno-dev/db/naming` without `node:crypto`, and the
  `/_internal` description call from `@fragno-dev/db/outbox`. fix: derive `/_internal` URLs
  correctly from a base URL without a path.
- 3f9d1bb: fix: normalize database constraint errors for duplicate handling.
- 8b651fe: fix: dropping an index works on SQLite and Postgres, and drops a unique index by its own
  name instead of silently doing nothing.
- b79e697: fix: migrations that create and drop a table with a foreign key in one run, such as a new
  database migrating a schema that dropped the table, no longer fail on PostgreSQL and MySQL.
- c1314be: feat: schemas can drop a table with `dropTable()`. Its migration drops the table only if
  it exists, so a schema can restore an `addTable()` an earlier release replaced with `noOp()` and
  drop it. Lofi skips the outbox rows of tables a registered schema dropped instead of failing on
  them.
- 767c934: feat: expose durable hook dispatcher idle waiting and instrumentation overrides.
- b854e42: feat!: each durable hook owns its retry policy, passed as
  `defineHook(fn, { retryPolicy })`, with `isRetryable(error)` to fail at once and jittered backoff;
  the default now retries for about half an hour instead of about 3 seconds. Migrate by moving
  `TriggerHookOptions.retryPolicy` onto the hook definition and declaring hook map types as
  `HookFn<Payload>` instead of plain functions.
- c13b6c7: fix: an empty `in` list now matches no rows, and an empty `not in` list every row,
  instead of failing with a syntax error on PostgreSQL and MySQL.
- e6d80bb: fix: A query-tree join that compares a row's `id` with a plain string column of its
  parent now matches on the external id the column holds. It compared the internal id instead, so
  such joins, such as `onIndex("primary", (eb) => eb("id", "=", eb.parent("eventId")))`, never
  matched.
- d9a5ffe: fix: include db-now defaults in create outbox payloads.
- a15bcc2: fix: decode binary columns of joined rows as bytes on PostgreSQL and MySQL.
- 719ac3b: refactor!: remove `markHookFailed` from the durable hooks service. Hook processing
  already settles failed attempts; let a hook throw instead of marking it failed yourself.
- d1b4bd9: refactor!: remove `SchemaBuilder.mergeWithExistingSchema()`, which Fragno no longer used.
  Define each table in the schema that owns it; fragments keep their schemas apart under their own
  namespaces.
- 83bea0b: feat: `alterTable()` can rename columns (`renameColumn`) and drop indexes (`dropIndex`),
  keeping the table's rows. Lofi keys its IndexedDB indexes by the schema's current indexes.
- 9a01df4: feat: Retry a durable hook that failed for good with
  `hookService.retryFailedHook(namespace, hookId)`, which queues it again with a fresh set of
  attempts and wakes its dispatcher. Fragment routes and services reach their own hook service
  through `getFragmentDurableHooks(deps)` from `@fragno-dev/db/durable-hooks`.
- d92f4ce: feat: let create and update operations classify selected unique constraints as retryable
  conflicts.
- 1d2125e: fix: parse prefixed SQLite unique constraint errors from SQLocal.
- fc794d7: fix: `starts with` and `not starts with` now match a literal, case-sensitive prefix on
  every database, compiled to index range bounds instead of `LIKE`. `%` and `_` in the prefix are no
  longer wildcards, SQLite no longer ignores ASCII case, and prefixes longer than Durable Object
  SQLite's 50-byte `LIKE` limit work. Code that relied on case-insensitive matching on SQLite must
  normalize case itself.
- 0cf8414: fix: Stop polling idle workflow steps while preserving event delivery, lifecycle writes,
  and failed-flush retries. Pass `polling: "interval"` to `BufferedDatabasePump` for existing
  polling behavior or `polling: "on-demand"` for writer-only scheduling; observer leases require
  interval mode. Migrate scope and log metrics from `successfulFlushCount` and `emptyFlushCount` to
  `flushCount`, `eventPollCount`, and `applicationEmissionsFlushed`.
- 20324e7: fix: preserve earlier durable hook alarms when scheduling new work.
- 6b028b6: feat: report each committed durable-hook attempt outcome (`completed`, `retry-scheduled`,
  or `failed`) to `DurableHooksInstrumentation.observeAttemptOutcome()`
- c1255e4: fix: await durable hook alarm handoff after mutations, fail runtime initialization when
  dispatcher alarm setup fails, await async error observers, and keep hook processing owned by alarm
  invocations.
- 318921d: fix: process durable hooks concurrently with bounded backpressure.
- 92adef0: feat: recover durable hooks from lost Cloudflare alarms; add `wake()` and their observers
- 7e2d989: refactor: reject Durable Object SQLite introspection explicitly.
- d62cc57: feat: include execution duration in Durable Object query metrics.
- 8c1069d: feat: refuse Durable Object SQLite queries binding more than 100 parameters, or a value
  over 2 MB, with an error naming the query, and export `DURABLE_OBJECT_MAX_BOUND_PARAMETERS` from
  `@fragno-dev/db/drivers`.
- ae415ff: fix: retry workflow step inserts when Durable Object query errors wrap SQLite unique
  conflicts.
- 204bbb7: feat: expose final Durable Object SQLite row counters through explicit query
  instrumentation.
- 8a60280: feat: add handler transaction early returns after retrieve.
- 2b8f4b7: perf: assemble outbox stream entries without scanning payload strings character by
  character.
- a7bf719: refactor: remove the legacy relation-key join API and execution path.
- 9ea7170: feat: add named transaction and durable-hook instrumentation with direct package exports.
- aff91d1: fix: harden cursor pagination metadata, in-memory unique create rollback, and SQL
  reference filtering.
- a28094e: feat: add query-tree find APIs with nested joins and count support.
- 75dc7ea: feat: add `order` to the durable hook context, so hooks can be ordered by creation

  Hooks created in the same millisecond share a `createdAt`, so handlers could not tell which came
  first. `HookContext.order` is an opaque string: a hook created by a later transaction, or later in
  the same transaction, has a greater `order`. On databases that commit transactions concurrently,
  such as Postgres and MySQL, it follows creation rather than commit order.

- b4fc242: fix: a forked in-memory adapter no longer restarts internal row ids, which let a write
  from the fork overwrite an existing row in a shared table.
- 385361f: perf: seek to the rows an index's leading equalities select in the in-memory adapter,
  instead of scanning the whole index
- 033a643: fix: snapshot mutable column values at the in-memory database boundary so writes and
  reads match persisted database value semantics.
- c41c1e2: fix: preserve JSON value types in joined query-tree projections.
- f42c8c6: fix materialize db-now values before serializing outbox payloads.
- 9cd79f3: fix: Preserve MySQL DATE calendar values through query projections.
- 7a625f6: fix: preserve ordered join-many results when MySQL JSON aggregation discards row order.
- d689267: fix: number the first outbox entry correctly on MySQL, so it no longer sorts after later
  entries.
- 49ca4fb: fix: Quote MySQL outbox reservation settings identifiers.
- 0e63275: fix: align MySQL string defaults, serialization, and affected-row handling
- 4e5d611: fix: preserve outer handlerTx mutations when executing nested transactions
- 2dbc550: fix: let Node durable-hook wake calls return when a processor claims no hooks.
- 2dbc550: fix: serialize Node durable-hook polling and await active polls during dispatcher
  shutdown.
- 7405040: feat: store outbox mutation payloads on indexed mutation rows for granular compaction.
- 04fac88: fix: SQL adapters read a null reference column as `null` instead of a reference without
  an ID
- b40a129: fix: include materialized create defaults in durable outbox payloads.
- 5256cee: fix: add bounded diagnostics for non-retryable outbox insert failures
- 6c0de3b: perf: read outbox stream mutations as stored text instead of re-encoding them as JSON in
  SQL.
- f297b5d: feat: add streaming outbox transport for Lofi clients.
- caf581b: feat: allow database fragments to restrict outbox writes to selected tables.
- 02e29d4: fix: keep outbox streams open while clients catch up, and serve others past a slow one.
- 7de0078: feat: add buffered pump observation waits for live workflow coordination.
- d7236a2: feat: expose standalone mutation recording through a canonical package subpath.
- 1e1088b: fix: reduce default durable hooks logging noise during tests
- 9e2ee05: fix: serialize referenced ids in generic SQL where clauses.
- 3734573: fix: treat same-process buffered pump scope collisions as workflow runner contention
- 1c57f29: perf: reduce idle outbox polling and name internal database transaction spans.
- f510d32: feat: `referenceColumn({ table })` types its values as `FragnoReferenceTo<table>`, a
  `FragnoReference` that names the referenced table in its type, so consumers can type relationships
- 48c0094: refactor: remove deprecated query engine, hook scheduler, and processor compatibility
  APIs
- 7a60491: fix: bind buffered pump schedulers to active actors so polling work drains with its
  owner.
- 6649e1f: feat: add request-scoped read query policies for middleware authorization.
- 2d729a4: feat: expose Fragment Durable Object host definitions separately from runtime
  infrastructure.
- 85be413: fix: Resolve default outbox targets through Fragno's sanitized physical database
  namespace.
- 92902c5: perf: schedule Cloudflare durable hook alarms without reading the hooks on every request

  `HookNotifyContext` gains `dueAt`: when the earliest hook a notification announces is due, or
  `null` when it only asks the dispatcher to check its alarm. The Durable Object dispatcher
  remembers the next wake time it read, moves it earlier for each announced hook, and reads the
  hooks again only after processing them.

- fa21507: fix: restore interrupted Pi agent turns from live step emissions and publish commit
  markers.
- 79055dd: feat: add a reusable Cloudflare Durable Object fragment host.
- e7b36e1: fix: normalize SQLite result-code constraint errors.
- a61b3a5: fix: parse Cloudflare SQLite unique-constraint columns without trailing result metadata.
- 4191070: feat: bind `in` lists of any length on SQLite as JSON, so lookups by many values stay
  within Durable Object SQLite's 100 bound parameters without splitting them by hand.
- 4dc14bf: fix: round-trip SQLite BLOB values in joined query-tree results.
- a64dc64: feat: add text columns and map string columns to index-safe varchar storage.
- ea8ea88: feat: allow scoping the database roundtrip guard to selected routes.
- 5599183: feat: persist and restore durable hook propagation context, and enforce exactly-once hook
  execution by attempt instrumentation.
- e2cad8d: feat: add typed application request context and trusted W3C propagation extraction.
- 93bc657: fix: verify resumed outbox checkpoints without replaying old entries.
- 9919fdd: feat: add schema-bound FragnoDatabase APIs and explicit unit-of-work query flows.
- Updated dependencies [a8010b8]
- Updated dependencies [0186a7a]
- Updated dependencies [fe0e92d]
- Updated dependencies [9ea7170]
- Updated dependencies [03d5a5c]
- Updated dependencies [bfe589e]
- Updated dependencies [6cc8f36]
- Updated dependencies [4944ecf]
- Updated dependencies [d9ac2a3]
- Updated dependencies [ff3673f]
- Updated dependencies [2e7263b]
- Updated dependencies [801e6ab]
- Updated dependencies [7a60491]
- Updated dependencies [3570c2a]
- Updated dependencies [d125074]
- Updated dependencies [8afaf3d]
- Updated dependencies [3328fe3]
- Updated dependencies [e2cad8d]
- Updated dependencies [5e0cfe8]
  - @fragno-dev/core@0.2.3

## 0.4.1

### Patch Changes

- Updated dependencies [0020e39]
  - @fragno-dev/core@0.2.2

## 0.4.0

### Minor Changes

- 8a96998: feat: allow altering existing columns to become nullable

### Patch Changes

- 3e2ff94: feat: register schemas via adapter registry and mount internal routes
- f34d7d7: fix: ensure cross-schema durable hook enqueuing works reliably
- 4d141f8: fix: remove development exports from published packages
- c8841b5: feat: add callServices helper with implicit request context
- ae54a60: fix: add browser-safe db entry and rewrite sync command imports for browser builds
- 7dd7055: feat: remove deps.db and add db-time helpers on builders
- e178bf4: fix: treat missing left-joined relations as null/[]
- d2f68ba: feat: add db now offsets and interval helpers
- 75191db: fix: return fresh DO SQL connections per acquire
- d395ad2: fix: improve durable hook claiming and wake scheduling
- 75407f3: feat: add durable hook pagination and newest-first indexing
- bfdd4b1: fix: skip better-sqlite3 fallback in Cloudflare workers
- 3ffa711: fix: align dev browser exports to avoid server entry in clients
- c2c3229: fix: ignore join-only relations in in-memory FK enforcement
- e559425: feat: add serviceCalls helper to preserve tuple inference for service deps
- fc5c256: fix(fragno-db): decode bigint values from SQLite blob columns
- 93fa469: fix: replace cuid2 with a shared Web Crypto id generator
- 14e00b1: feat: expose hook event metadata in HookContext
- f33286c: feat: add join-only addReference foreignKey:false support
- 95cdf95: feat: add browser-safe client exports entrypoint
- eabdb9c: feat(db): add in-memory outbox support
- 9eeba53: feat: add internal fragment describe metadata and adapter identity
- 49a9f4f: feat: add internal outbox mutation log and sync request tables
- dcba383: fix: write outbox mutation log rows during commits
- c895c07: feat(db): add internal sync submit endpoint and idempotency
- ed4b4a0: fix: add workerd/worker export conditions for server entry resolution
- 1102ce0: fix: support multi-column cursor pagination for SQL adapters
- ad2ef56: feat: move outbox opt-in to fragment options
- 0f9b7ef: refactor: replace linked fragments with internal routes
- 6d043ea: feat: add durable hooks runtime and dispatcher helpers
- fe55a13: feat(db): add read tracking hooks and plan mode support
- 01fc2cb: fix: scope db roundtrip guard to route handlers and enable by default in tests
- 0176aa8: fix: coerce join-only left-side ids and join where aliases
- 00f2631: feat: allow triggerHook to accept explicit hook ids
- c13c1c1: fix: handle sqlite FK preprocessing when FK columns are added in alter-table
- 0a6c8da: fix: stabilize sqlite recreate-table migrations
- 7a40517: fix: stabilize schema output ordering by schema name
- 91a2ac0: feat: add WorkflowStepTx API for step-scoped mutations
- 7bda0b2: feat(db): add sync command registry, registration, and sync entrypoint
- c115600: feat: widen external ids to 128 chars
- Updated dependencies [3e2ff94]
- Updated dependencies [f34d7d7]
- Updated dependencies [4d141f8]
- Updated dependencies [c8841b5]
- Updated dependencies [83f6223]
- Updated dependencies [567c3b3]
- Updated dependencies [8a2da9d]
- Updated dependencies [93fa469]
- Updated dependencies [b3ad7eb]
- Updated dependencies [9eeba53]
- Updated dependencies [2ae432c]
- Updated dependencies [9f87189]
- Updated dependencies [0f9b7ef]
- Updated dependencies [f4aedad]
- Updated dependencies [f042c9d]
- Updated dependencies [7bda0b2]
- Updated dependencies [b84a3d0]
  - @fragno-dev/core@0.2.1

## 0.3.0

### Minor Changes

- 8e9b6cd: feat(db,cli): add SqlAdapter and explicit schema output formats

  BREAKING CHANGE: The database adapter API now requires SqlAdapter with explicit schema output
  formats.

### Patch Changes

- dbbbf60: fix: ensure unit-of-work after-phase hooks run on errors
- 3e07799: fix: allow durable hook processing to bypass wrapper adapters and widen drain helpers
- 20a98f8: feat: expose internal outbox route under /\_internal when outbox is enabled
- 1902f30: fix(db): normalize postgres timestamp decoding for timezone-less values.
- 15e3263: feat(db): require schema names and support namespace-aware SQL naming
- 208cb8e: feat: add runtime validation for table inserts
- 33f671b: fix(db): add dbNow value support, cursor pagination, and retry conflict handling
- fc803fc: fix(db): ensure Drizzle SQLite external ids are enforced as unique indexes.
- 0628c1f: fix(db): requeue durable hooks stuck in processing after a timeout
- 7e1eb47: feat(db): add processAt scheduling and reusable durable hooks dispatchers.
- 1dc4e7f: fix: disable handlerTx retries when no retrieve ops and reject explicit retry policies
- 3c9fbac: fix(db): align GenericSQL migration defaults and constraint names with Drizzle output.
- a5ead11: feat(db): add Prisma adapter and SQLite Prisma profile support.
- c4d4cc6: feat: default to sqlite adapter when databaseAdapter is omitted (better-sqlite3
  installed)
- d4baad3: fix: explicit databaseNamespace values are now used as-is without sanitization; default
  namespace (from schema.name) is still sanitized
- 548bf37: feat(db): expose handlerTx in durable hook context and deprecate direct query engines.
- 3041732: fix: run durable hooks off-request and relax pending task leases
- 7e179d1: feat(db): remove workflows dispatcher packages in favor of db dispatchers.
- 0013fa6: fix(db): store outbox versionstamps as strings.
- 69b9a79: fix: harden durable hook claiming and wake scheduling
- 5cef16e: feat(db,test): add SQL outbox support and adapter testing configuration.

## 0.2.2

### Patch Changes

- aca5990: breaking: remove executeUnitOfWork helper in favor of executeTx
- f150db9: feat: add `generateId(schema, tableName)` utility for pre-generating table IDs without
  creating records. Also available as `TypedUnitOfWork.generateId(tableName)` convenience method.
- 0b373fc: refactor: Rename `nonce` to `idempotencyKey` in public APIs

  Rename the `nonce` property to `idempotencyKey` in `HookContext` and `UnitOfWork` interfaces for
  better clarity and consistency. The database column name remains `nonce` for backward
  compatibility.

  **Breaking change**: Users accessing `this.nonce` in hook functions or `uow.nonce` in unit of work
  operations must update to `this.idempotencyKey` and `uow.idempotencyKey` respectively.

- fe27e33: feat: add new builder pattern for combining UOWs
- 9753f15: feat: Add unified transaction API with createServiceTx and executeTx

  Introduce a new unified transaction API that consolidates multiple transaction execution patterns
  into a single `executeTx` function with `TxResult` pattern. This provides better type safety,
  clearer composition patterns, and support for nested dependencies.

  New APIs:
  - `createServiceTx`: Create service-level transactions with dependency support
  - `executeTx`: Handler-level transaction execution with unified callback pattern
  - `TxResult` type: Branded type for transaction results with dependency tracking
  - `handlerTx` method: Added to fragment definitions for convenient access

  The old APIs (`executeTxCallbacks`, `executeTxWithDeps`, `executeTxArray`) are deprecated but
  remain available for backward compatibility.

## 0.2.1

### Patch Changes

- aecfa70: feat(db): allow user callbacks in uow options
- 3faac77: fix(db): child UOWs not reflecting parent's state after execution
- 01a9c6d: feat(db): add tx() API for simplified transaction handling

  Add new tx() method to both service and handler contexts that provides a simpler API for
  transaction handling with automatic retry support. Supports two syntaxes: array syntax for
  multiple service calls and callback syntax for direct UOW access. Also enhances restrict() to
  accept options for controlling readiness signaling.

- 5028ad3: fix(db): remove dependency on `node:inspect`
- 20d824a: fix(db): preserve internal IDs in child UOWs when using two-phase pattern with
  mutationPhase

## 0.2.0

### Minor Changes

- 4d897c9: Add durable hooks system for database fragments. Hooks are automatically persisted and
  retried on failure, allowing fragment authors to define side effects that execute after successful
  transaction commits.

### Patch Changes

- 8429960: Refactor DrizzleAdapter to extend GenericSQLAdapter
- a46b59c: Add Cloudflare Durable Objects SQL dialect support
- fcce048: feat: use "dry run" mode when searching for database schemas to be more lenient when
  instantiating a Fragment
- 147bdd6: Add migrate() helper and fragment type utilities
- f9ae2d3: fix: database namespace generation
- f3b7084: Simplify PreparedMigrations API to auto-execute migrations
- c3870ec: fix: use RETURNING clause for version conflict detection when affected rows unavailable

  Enable version conflict detection for drivers that support RETURNING but don't report affected
  rows (e.g., SQLocal). When version checking is enabled, UPDATE/DELETE queries now use RETURNING 1
  to detect if a row was modified, falling back to affected rows when available.

## 0.1.15

### Patch Changes

- d6a7ff5: feat: support standalone check() operation on UOWs
- e848208: feat: restrict Unit of Work in service contexts
- e9b2e7d: feat: add 'nonce' to Unit of Work for idempotent excecution
- 5e185bc: feat: add `withUnitOfWork` helper method to `deps` on Fragment instance
- ec622bc: fix: problem with serialization of cursor values
- 219ce35: fix: surface Database-driver level errors in executeMutation/executeRetrieve
- b34917f: feat: add `executeUnitOfWork` utility of retrying transactions, including support for
  retry policies.
- 7276378: feat: add providesPrivateService method to Fragment definition

  This allows the Fragment author to define private services that are only accessible within the
  Fragment's own code.

- 462004f: Add `hasNextPage` field to cursor pagination results. The `CursorResult` interface now
  includes an explicit `hasNextPage: boolean` field that accurately indicates whether more results
  are available.
- 5ea24d2: refactor: improve Fragment builder and instatiator
- f22c503: fix: make unit of work available in middleware
- 3474006: feat: add findFirst convenience method to UOWs

## 0.1.14

### Patch Changes

- acb0877: feat: add instantiateFragment helper function

## 0.1.13

### Patch Changes

- b54ff8b: Refactor cursor-based pagination API to make it more consistent and easier to use.

## 0.1.12

### Patch Changes

- 2900bfa: fix: improve typing on query results
- 059a249: Properly construct return type for `find` and `findFirst` with `select()`. The return
  type now correctly infers only the selected columns from the builder function, providing better
  type safety when using `.select()` to specify a subset of columns.
- f3f7bc2: feat: allow creating and referencing an object in a single unit of work
- fdb5aaf: Fix timestamp deserialization for PostgreSQL, MySQL, and CockroachDB. Previously,
  timestamp and date columns were returned as strings instead of JavaScript Date objects. Now they
  are properly converted to Date objects with full timezone support.

## 0.1.11

### Patch Changes

- 9a58d8c: fix: automatically create subqueries when filtering on FragnoReference objects

## 0.1.10

### Patch Changes

- ad3e63b: fix: workaround Drizzle limitation around relationships

## 0.1.9

### Patch Changes

- 8fcceb6: fix: Properly support inverse relations in Drizzle

## 0.1.8

### Patch Changes

- f3cdb1d: fix: properly generate subqueries in Postgres/Drizzle when inserting using external IDs

## 0.1.7

### Patch Changes

- e36dbcd: fix: allow async lazy initialization of `db` in adapters
- ab6c4bf: fix: make Fragment loading in the CLI more robust
- d1feecd: fix: allow lazy initialization of `db` in adapters

## 0.1.6

### Patch Changes

- 70bdcb2: feat: allow lazy initialization of `db` in adapters

## 0.1.5

### Patch Changes

- 8b2859c: fix(SQLite + Kysely): fix migrations hanging in some cases

## 0.1.4

### Patch Changes

- 5d56f48: fix(SQLite + Kysely): foreign key references now generate valid migrations
- fd3ddd2: fix(Drizzle): properly sanitize table references in foreign keys

## 0.1.3

### Patch Changes

- 0723f84: Fix transactions for Drizzle sync SQLite dialects

## 0.1.2

### Patch Changes

- e7122f2: DrizzleAdapter: now export Fragment schema version from generate schema file
- 921ef11: Schema definition: redesign the default value API to more clearly distinguish between
  database-level and runtime defaults
- be17727: Added support for generating migrations in multi-Fragment applications
- 8362d9a: Added support for using multiple database Fragments in a single application
- 8362d9a: DrizzleAdapter: support collecting schemas of multiple Fragments into a single Drizzle
  schema

## 0.1.1

### Patch Changes

- 4c1c806: Support tree shaking Fragno database dependencies from frontend bundle

## 0.1.0

### Minor Changes

- 2c583a9: Initial release of @fragno-dev/db
