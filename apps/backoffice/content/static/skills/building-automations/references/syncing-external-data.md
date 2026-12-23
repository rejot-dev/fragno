# Syncing External Data

A **feed** keeps a connected service's data current inside Backoffice as events, so pages, routes,
and agents read it like any other event. A scheduled route starts one run per occurrence; the run
fetches what may have changed and fires an event for each thing that **happened**, once.

## Steps

1. **Define the events.** Name a `source` for the service, and create one **keyed type** per kind of
   record, a kind being what the service's ids are unique within: a bank whose account and card
   transactions may share an id has a type for each. Every payload holds the service's id, which the
   key path names, and the record, which names its `kind`:

   ```js
   async () => {
     for (const [eventType, label] of [
       ["balance.updated", "Balance updated"],
       ["account-transaction.changed", "Account transaction changed"],
       ["card-transaction.changed", "Card transaction changed"],
     ]) {
       await events.catalogCreate({
         source: "bank",
         eventType,
         label,
         keyPath: "$.entityId",
         payloadSchema: {
           type: "object",
           required: ["entityId", "record"],
           properties: { entityId: { type: "string" }, record: { type: "object" } },
         },
       });
     }
   };
   ```

   Pages then read each record as it is now from event state, which
   `/static/skills/building-automations/references/event-state.md` describes. **Complete when**
   `events.catalogGet` returns each type with its `keyPath`.

2. **Save the workflow** in `/workspace/automations/`, with a step per kind of data. Each step
   fetches and fires, so the run saves only counts:

   ```js
   import { fetchBalances, fetchTransactions } from "/workspace/automations/bank-feed.js";

   // The bank's ids are unique within a kind of record, so each kind has a type of its own.
   const TRANSACTION_TYPES = {
     account: "account-transaction.changed",
     card: "card-transaction.changed",
   };
   const RETRY = { retries: { limit: 3, delay: "30 seconds" } };

   export default defineWorkflow({ name: "bank-feed" }, async (event, step) => {
     // The first import names its days; scheduled runs look back three weeks.
     const { days = 21 } = /** @type {{ days?: number }} */ (event.payload);

     await step.do("sync transactions", RETRY, async () => {
       const transactions = await fetchTransactions({ days });
       for (const { id, updatedAt, record } of transactions) {
         await events.fire({
           source: "bank",
           eventType: TRANSACTION_TYPES[record.kind],
           payload: { entityId: id, record },
           idempotencyKey: `${record.kind}:${id}:${updatedAt}`,
           occurredAt: new Date(updatedAt).toISOString(),
         });
       }
       return { transactions: transactions.length };
     });

     await step.do("sync balances", RETRY, async () => {
       const balances = await fetchBalances();
       // At most 50 keys per call.
       const { states } = await events.stateGet({
         source: "bank",
         eventType: "balance.updated",
         keys: balances.map(({ id }) => id),
       });
       const last = new Map(
         states.map(({ key, payload }) => [key, JSON.stringify(payload.record)]),
       );
       const changed = balances.filter(({ id, record }) => last.get(id) !== JSON.stringify(record));
       for (const { id, record } of changed) {
         await events.fire({
           source: "bank",
           eventType: "balance.updated",
           payload: { entityId: id, record },
           idempotencyKey: `balance:${id}:${event.instanceId}`,
         });
       }
       return { changed: changed.length };
     });
   });
   ```

   **The idempotency key names what happened**, so firing it again, on a retry or the next run,
   stores nothing more. Choose it by what the record is:
   - **A record the service versions**, such as a transaction with an update time: its kind, its id,
     and that version. Its update time is the event's `occurredAt`, so event state holds the newest
     version in whatever order they arrive.
   - **Any other record**, such as a balance: its id and the run. Fire it only when it differs from
     its event state, as the run makes every key new; it may return to an earlier value.

   Build a record from the fields something reads, in one order, so only their changes count.

   **Fetch window**: scheduled runs look back long enough for a record to settle, and under 30 days:
   an event's idempotency key goes when the event does, so a record fetched after that fires again.

   **Complete when** `js.check` reports no diagnostics.

3. **Import the history** the page needs by starting the workflow once, such as for the last year.
   Where a history is too long for one step, have the payload and `fetchTransactions` take a range
   of dates instead, and start a run per range, each with an instance ID naming its range.

   ```js
   async () =>
     await workflow.createInstance({
       path: "/workspace/automations/bank-feed.workflow.js",
       instanceId: "bank-feed-import",
       payload: { days: 365 },
     });
   ```

   **Complete when** the run is `complete` and `events.stateList` holds each type's records.

4. **Schedule it** with a `schedule` route, such as `bank-feed-hourly`, whose `start_workflow`
   action renders a fresh instance ID per occurrence, such as `bank-feed-${event.id}`, as the
   skill's schedule example shows. Its grants are `events.read`, `events.emit`, and execute on the
   service's connection. Choose a cadence longer than a run takes. **Complete when** `router.get`
   returns the route.
5. **Verify.** Run the route twice with `router.triggerNow`, following the skill's verification
   step. **Complete when** `events.list({ ofType: { source, eventType }, limit: 100 })` returns the
   same events for each type after the second run as after the first.

## Pages over a feed

`/static/skills/building-pages/examples/bank-accounts.page.js` reads this feed: each account and
transaction as it is now from `event_state`, and what the feed fired recently from `events`. The
feed's health comes from the relations too: its latest run from `runs` by `remoteWorkflowName`, and
its next occurrence from `route_schedules` by the route's id.
