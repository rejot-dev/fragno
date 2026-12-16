import type { DatabaseHandlerTx, DatabaseServiceContext } from "@fragno-dev/db";
import { decodeCursor } from "@fragno-dev/db";

import { groupBy } from "@/lib/group-by";

import { EVENT_FOLD_REPLAY_ID, REPLAYED_EVENT_TYPES } from "./event-fold-replay";
import type { AutomationInternalHooks } from "./internal-hooks";
import { isRouteDispatchSettled, readRouteDispatchState } from "./route-dispatches-storage-runtime";
import { automationFragmentSchema, type EventExpiryPass } from "./schema";

/**
 * Events expire 30 days after they were stored. A sweep deletes them with the route dispatches
 * they matched, and the sync history of both, so browsers stop downloading them; what must outlast
 * them is kept in event states. Age counts from storage, not occurrence, so an event delivered late
 * is kept as long as any other, and outlives its completed ingestion hook, kept for seven days: a
 * redelivery recreating an expired event under that hook's ID would be rejected.
 *
 * The object starts a sweep when it starts or wakes for its hooks, once a day has passed since the
 * last one, rather than waking every scope daily: a scope nothing wakes takes no events either.
 * Passes delete only where the `event-expiry` flag is on. A pass that finds it off does nothing,
 * so its sweep counts as abandoned a day later, and the next wake starts one that reads it again.
 */
const EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** The `event_expiry` row's ID. */
const EVENT_EXPIRY_ID = "stored-events";

/** More than a day's arrivals for most scopes, and few rows for Durable Object SQLite's limits. */
const EVENTS_EXPIRED_PER_PASS = 50;

const EVENTS_BY_STORAGE_INDEX = "idx_automation_event_createdAt_id";

/** Their events are the only record of what they did until `event-fold-replay` read them. */
const REPLAYED_EVENT_SOURCES: ReadonlySet<string> = new Set(
  REPLAYED_EVENT_TYPES.map(({ source }) => source),
);

/**
 * Whether a sweep expects the pass, so a hook that runs again after its pass committed, or one of
 * an abandoned sweep, moves nothing. Shared by `run-step-expiry`'s sweeps.
 */
export function isPassOf(
  sweep: { status: "sweeping"; sweepAt: string; cursor: string | null } | { status: "swept" },
  pass: { sweepAt: string; cursor: string | null },
) {
  return (
    sweep.status === "sweeping" && sweep.sweepAt === pass.sweepAt && sweep.cursor === pass.cursor
  );
}

/**
 * Deletes one page of the events stored before the sweep's cutoff, oldest first, and queues the
 * next page, if any. The expiry row names the pass it expects, so a hook that runs again after its
 * pass committed does nothing. Events are kept past their expiry while a route on them may still
 * act, as it settles through its dispatch record, and while their routes are unmatched, as they
 * would stay unmatched for good. Pages skip what they keep, so only the cursor moves past it, and
 * the next sweep reads it again.
 */
export async function expireEvents(
  pass: EventExpiryPass,
  handlerTx: DatabaseHandlerTx<AutomationInternalHooks>,
) {
  const storedBefore = new Date(Date.parse(pass.sweepAt) - EVENT_RETENTION_MS);
  await handlerTx({ name: "automations.expireEvents" })
    .retrieve(({ forSchema }) =>
      forSchema(automationFragmentSchema)
        .findFirst("event_expiry", (b) =>
          b.whereIndex("primary", (eb) => eb("id", "=", EVENT_EXPIRY_ID)),
        )
        .findFirst("event_fold_replay", (b) =>
          b.whereIndex("primary", (eb) => eb("id", "=", EVENT_FOLD_REPLAY_ID)),
        )
        .findWithCursor("automation_event", (b) => {
          const query = b
            .whereIndex(EVENTS_BY_STORAGE_INDEX, (eb) => eb("createdAt", "<", storedBefore))
            .orderByIndex(EVENTS_BY_STORAGE_INDEX, "asc")
            .pageSize(EVENTS_EXPIRED_PER_PASS)
            // Payloads can be whole webhook bodies; deleting needs none of them.
            .select(["id", "source", "eventType", "routesMatched", "createdAt"])
            .withOutboxMutations()
            .joinMany("dispatches", "automation_route_dispatch", (dispatch) =>
              dispatch
                .onIndex("idx_automation_route_dispatch_eventId", (eb) =>
                  eb("eventId", "=", eb.parent("id")),
                )
                .select(["id", "routeId", "status", "outcome", "failedAttempts", "error"])
                .withOutboxMutations(),
            );
          return pass.cursor === null ? query : query.after(decodeCursor(pass.cursor));
        }),
    )
    .mutate(({ forSchema, retrieveResult: [expiry, replay, page] }) => {
      if (!expiry || !isPassOf(expiry.sweep, pass)) {
        return;
      }
      const uow = forSchema(automationFragmentSchema);
      const replayed = replay?.next === null;
      const expired = page.items.filter(
        (event) =>
          event.routesMatched &&
          event.dispatches.every((dispatch) =>
            isRouteDispatchSettled(readRouteDispatchState(dispatch)),
          ) &&
          (replayed || !REPLAYED_EVENT_SOURCES.has(event.source)),
      );
      const dispatches = expired.flatMap((event) => event.dispatches);
      if (expired.length > 0) {
        uow.deleteMany(
          "automation_event",
          expired.map((event) => event.id),
          (b) => b.check().omitOutbox(),
        );
        const byType = groupBy(expired, (event) => `${event.source}\n${event.eventType}`);
        for (const events of byType.values()) {
          uow.outbox.notifyTruncate("automation_event", {
            match: { source: events[0].source, eventType: events[0].eventType },
            externalIds: events.map((event) => event.id.externalId),
          });
        }
      }
      if (dispatches.length > 0) {
        // Checked, so a failed route retried since it was read keeps its event.
        uow.deleteMany(
          "automation_route_dispatch",
          dispatches.map((dispatch) => dispatch.id),
          (b) => b.check().omitOutbox(),
        );
        const byRoute = groupBy(dispatches, (dispatch) => dispatch.routeId);
        for (const routeDispatches of byRoute.values()) {
          uow.outbox.notifyTruncate("automation_route_dispatch", {
            match: { routeId: routeDispatches[0].routeId },
            externalIds: routeDispatches.map((dispatch) => dispatch.id.externalId),
          });
        }
      }
      uow.outbox.deleteMutations(
        [...expired, ...dispatches].flatMap((row) => row.$outboxMutations.map(({ id }) => id)),
      );

      if (page.hasNextPage && page.cursor) {
        const next = { sweepAt: pass.sweepAt, cursor: page.cursor.encode() };
        uow.update("event_expiry", expiry.id, (b) =>
          b.set({ sweep: { status: "sweeping", ...next } }).check(),
        );
        uow.triggerHook("internalExpireEvents", next);
        return;
      }
      uow.update("event_expiry", expiry.id, (b) =>
        b.set({ sweep: { status: "swept", sweepAt: pass.sweepAt } }).check(),
      );
    })
    .execute();
}

export function createEventExpiryServices(
  defineService: <TService>(
    service: TService & ThisType<DatabaseServiceContext<AutomationInternalHooks>>,
  ) => TService,
) {
  return defineService({
    /**
     * Starts a sweep of expired events once a day has passed since the last one started, if an
     * event has expired, so scopes with nothing to delete run no pass. A sweep still sweeping by
     * then was abandoned, as a pass of it failed for good or found expiry turned off, so a new one
     * starts over; the old pass, should it run again, no longer names the sweep and does nothing.
     */
    sweepExpiredEventsWhenDue({ now }: { now: Date }) {
      const storedBefore = new Date(now.getTime() - EVENT_RETENTION_MS);
      return this.serviceTx(automationFragmentSchema)
        .retrieve((uow) =>
          uow
            .findFirst("event_expiry", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", EVENT_EXPIRY_ID)),
            )
            .findFirst("automation_event", (b) =>
              b
                .whereIndex(EVENTS_BY_STORAGE_INDEX, (eb) => eb("createdAt", "<", storedBefore))
                .select(["id"]),
            ),
        )
        .mutate(({ uow, retrieveResult: [expiry, expired] }) => {
          const due =
            !expiry || Date.parse(expiry.sweep.sweepAt) + SWEEP_INTERVAL_MS <= now.getTime();
          if (!due || !expired) {
            return;
          }
          const first = { sweepAt: now.toISOString(), cursor: null };
          const sweep = { status: "sweeping", ...first } as const;
          if (expiry) {
            // Checked, so of two wakes that find the sweep due, one starts it.
            uow.update("event_expiry", expiry.id, (b) => b.set({ sweep }).check());
          } else {
            uow.create(
              "event_expiry",
              { id: EVENT_EXPIRY_ID, sweep },
              { retryOnUniqueConflict: () => true },
            );
          }
          uow.triggerHook("internalExpireEvents", first);
        })
        .build();
    },
  });
}
