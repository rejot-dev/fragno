import type { AutomationRouteDefinition } from "@fragno-dev/backoffice-api/v0/automation";
import {
  type AutomationEvent,
  automationEventParentOf,
  type AutomationEventRouteDispatch,
  automationEventRootId,
  type AutomationRouteDispatchOutcome,
  type AutomationRouteDispatchState,
} from "@fragno-dev/backoffice-api/v0/events";

import type { Cursor, DatabaseServiceContext, TxResult } from "@fragno-dev/db";

import { installedAppAsDelegate } from "@/fragno/app-installations/authority";

import { AUTOMATION_SYSTEM_INITIATOR } from "./actors";
import { STATE_INDEX } from "./event-state";
import type { AutomationHookUnitOfWork } from "./internal-hooks";
import { retiredPersonalProjectOwner } from "./retired-personal-projects";
import { automationFragmentSchema } from "./schema";

type AutomationRouteDispatchStateColumns = {
  status: string;
  outcome: AutomationRouteDispatchOutcome | null;
  failedAttempts: number;
  error: string | null;
};

function routeDispatchStateColumns(
  state: AutomationRouteDispatchState,
): AutomationRouteDispatchStateColumns {
  switch (state.status) {
    case "pending":
      return { status: state.status, outcome: null, failedAttempts: 0, error: null };
    case "retrying":
    case "failed":
      return {
        status: state.status,
        outcome: null,
        failedAttempts: state.failedAttempts,
        error: state.error,
      };
    case "completed":
      return {
        status: state.status,
        outcome: state.outcome,
        failedAttempts: state.failedAttempts,
        error: null,
      };
  }
  throw new Error("Unsupported automation route dispatch state.");
}

/** Dispatch rows are only written through `routeDispatchStateColumns`, so their columns agree. */
export function readRouteDispatchState(
  row: AutomationRouteDispatchStateColumns,
): AutomationRouteDispatchState {
  switch (row.status) {
    case "pending":
      return { status: "pending" };
    case "retrying":
    case "failed":
      return { status: row.status, failedAttempts: row.failedAttempts, error: row.error! };
    case "completed":
      return {
        status: "completed",
        outcome: readStoredOutcome(row.outcome!),
        failedAttempts: row.failedAttempts,
      };
  }
  throw new Error(`Unknown automation route dispatch status '${row.status}'.`);
}

/** A forward into a retired personal project reads as one into the workspace that owned it. */
function readStoredOutcome(
  outcome: AutomationRouteDispatchOutcome,
): AutomationRouteDispatchOutcome {
  if (outcome.kind !== "event_forwarded") {
    return outcome;
  }
  const owner = retiredPersonalProjectOwner(outcome.scope);
  return owner ? { ...outcome, scope: owner } : outcome;
}

/** A settled route has acted or given up, so a replayed dispatch must not act again. */
export function isRouteDispatchSettled(state: AutomationRouteDispatchState): boolean {
  return state.status === "completed" || state.status === "failed";
}

type RouteDispatchSubject = {
  event: Pick<AutomationEvent, "id" | "causation">;
  route: Pick<AutomationRouteDefinition, "id" | "name">;
};

/** Names both a route's dispatch row and the durable hook that runs the route. */
export function routeDispatchId({
  eventId,
  routeId,
}: {
  eventId: string;
  routeId: string;
}): string {
  // Both ids may contain colons; the route id's length says where it ends.
  return `${routeId.length}:${routeId}:${eventId}`;
}

function subjectDispatchId({ event, route }: RouteDispatchSubject): string {
  return routeDispatchId({ eventId: event.id, routeId: route.id });
}

/** The routes an event matched, as `events.get` and `events.list` return them. */
export function eventRouteDispatchesOfRows(
  rows: readonly Parameters<typeof routeDispatchOfRow>[0][],
): AutomationEventRouteDispatch[] {
  return rows
    .map(routeDispatchOfRow)
    .sort((left, right) => left.routeId.localeCompare(right.routeId));
}

function routeDispatchOfRow(row: {
  routeId: string;
  routeName: string;
  dispatchedAt: Date;
  status: string;
  outcome: AutomationRouteDispatchOutcome | null;
  failedAttempts: number;
  error: string | null;
}): AutomationEventRouteDispatch {
  return {
    ...readRouteDispatchState(row),
    routeId: row.routeId,
    routeName: row.routeName,
    matchedAt: row.dispatchedAt.toISOString(),
  };
}

/**
 * Whether a route was queued to act on its event again. `not_found` also covers a route whose hook
 * is gone, so no retry can run it.
 */
export type AutomationRouteRetry =
  | { status: "retried"; route: AutomationEventRouteDispatch }
  | { status: "not_failed" }
  | { status: "not_found" };

/** Records that an event matched a route, before the route acts. */
export function recordMatchedRoute(uow: AutomationHookUnitOfWork, subject: RouteDispatchSubject) {
  uow.create("automation_route_dispatch", {
    id: subjectDispatchId(subject),
    eventId: subject.event.id,
    rootEventId: automationEventRootId(subject.event),
    routeId: subject.route.id,
    routeName: subject.route.name,
    ...routeDispatchStateColumns({ status: "pending" }),
    dispatchedAt: uow.now(),
  });
}

type AutomationRouteDispatchServiceContext = DatabaseServiceContext<Record<string, never>>;

export const AUTOMATION_ROUTE_FAILED_SOURCE = "automations" as const;
export const AUTOMATION_ROUTE_FAILED_EVENT_TYPE = "route.failed" as const;
/**
 * Each route's latest failure is its state, which outlives the events and dispatch records that
 * retention deletes, until the route is retried on that event or the state is deleted.
 */
export const ROUTE_FAILED_KEY_PATH = "$.route.id";

type RouteFailedPayload = {
  route: { id: string; name: string };
  event: { id: string; source: string; eventType: string };
  error: string;
  failedAttempts: number;
};

export function isRouteFailedEvent(event: Pick<AutomationEvent, "source" | "eventType">) {
  return (
    event.source === AUTOMATION_ROUTE_FAILED_SOURCE &&
    event.eventType === AUTOMATION_ROUTE_FAILED_EVENT_TYPE
  );
}

/**
 * Announces that a route failed for good on an event, as an event the route caused, so other
 * routes can act on it and traces show it under the route.
 */
export function buildRouteFailedEvent({
  event,
  route,
  failedAttempts,
  error,
}: {
  event: AutomationEvent;
  route: Pick<AutomationRouteDefinition, "id" | "name">;
  failedAttempts: number;
  error: string;
}): AutomationEvent {
  return {
    // A retried route can fail again, and each failure is its own event.
    id: `route-failed:${route.id}:${crypto.randomUUID()}`,
    scope: event.scope,
    scopeRestriction: event.scopeRestriction,
    source: AUTOMATION_ROUTE_FAILED_SOURCE,
    eventType: AUTOMATION_ROUTE_FAILED_EVENT_TYPE,
    occurredAt: new Date().toISOString(),
    sequence: null,
    payload: {
      route: { id: route.id, name: route.name },
      event: { id: event.id, source: event.source, eventType: event.eventType },
      error,
      failedAttempts,
    } satisfies RouteFailedPayload,
    // Keeps whom the failed event acted through, so neither an agent nor an installed app is told
    // of failures it caused. An app acting as itself was the event's principal; as a delegate it
    // only narrows what routes acting on the failure may do, as when it acts for a user.
    allocation: event.allocation,
    actors: {
      initiator: AUTOMATION_SYSTEM_INITIATOR,
      principal: null,
      delegation: [
        ...event.actors.delegation,
        ...[installedAppAsDelegate(event.actors.principal)].filter((actor) => actor !== null),
      ],
    },
    subject: null,
    causation: { kind: "route", routeId: route.id, parent: automationEventParentOf(event) },
  };
}

/** Cursors of `listRoutesWithStatus` name this index. */
export const ROUTES_BY_STATUS_INDEX = "idx_automation_route_dispatch_status_dispatchedAt";

export const createAutomationRouteDispatchServices = (
  defineService: <TService>(
    service: TService & ThisType<AutomationRouteDispatchServiceContext>,
  ) => TService,
) =>
  defineService({
    /** The routes an event matched, by route id. */
    listEventRouteDispatches({ eventId }: { eventId: string }) {
      return this.serviceTx(automationFragmentSchema)
        .retrieve((uow) =>
          uow.find("automation_route_dispatch", (b) =>
            b.whereIndex("idx_automation_route_dispatch_eventId", (eb) =>
              eb("eventId", "=", eventId),
            ),
          ),
        )
        .transformRetrieve(([rows]) => eventRouteDispatchesOfRows(rows))
        .build();
    },
    /** The routes in `status`, each with the event it matched, by when it matched, newest first. */
    listRoutesWithStatus(input: {
      status: AutomationRouteDispatchState["status"];
      limit: number;
      cursor?: Cursor;
    }) {
      const { status, cursor } = input;
      return this.serviceTx(automationFragmentSchema)
        .retrieve((uow) =>
          uow.findWithCursor("automation_route_dispatch", (b) => {
            const query = b
              .whereIndex(ROUTES_BY_STATUS_INDEX, (eb) => eb("status", "=", status))
              .orderByIndex(ROUTES_BY_STATUS_INDEX, "desc")
              .pageSize(cursor?.pageSize ?? input.limit);
            return cursor ? query.after(cursor) : query;
          }),
        )
        .transformRetrieve(([page]) => ({
          routes: page.items.map((row) => ({
            eventId: row.eventId,
            route: routeDispatchOfRow(row),
          })),
          cursor: page.cursor,
          hasNextPage: page.hasNextPage,
        }))
        .build();
    },
    /**
     * Runs a route that failed for good on an event again. `retryHook` queues the route's durable
     * hook again; the route reads as pending only when its hook will run, so a hook that already
     * runs or completed is left alone, even when recording its failure did not commit. Retrying the
     * route's latest failure deletes its failure state; failing again records it again.
     */
    retryRouteDispatch<
      THookRetry,
      THookRetryIntent extends { status: "retried" | "not_failed" | "not_found" },
    >({
      eventId,
      routeId,
      retryHook,
    }: {
      eventId: string;
      routeId: string;
      retryHook: (hookId: string) => TxResult<THookRetry, THookRetryIntent>;
    }) {
      const id = routeDispatchId({ eventId, routeId });
      return this.serviceTx(automationFragmentSchema)
        .withServiceCalls(() => [retryHook(id)] as const)
        .retrieve((uow) =>
          uow
            .findFirst("automation_route_dispatch", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", id)),
            )
            .findFirst("automation_event_state", (b) =>
              b.whereIndex(STATE_INDEX, (eb) =>
                eb.and(
                  eb("source", "=", AUTOMATION_ROUTE_FAILED_SOURCE),
                  eb("eventType", "=", AUTOMATION_ROUTE_FAILED_EVENT_TYPE),
                  eb("key", "=", routeId),
                ),
              ),
            ),
        )
        .mutate(
          ({
            uow,
            retrieveResult: [row, failure],
            serviceIntermediateResult: [hookRetry],
          }): AutomationRouteRetry => {
            if (!row || hookRetry.status === "not_found") {
              return { status: "not_found" };
            }
            if (hookRetry.status === "not_failed") {
              return { status: "not_failed" };
            }
            const pending = routeDispatchStateColumns({ status: "pending" });
            uow.update("automation_route_dispatch", row.id, (b) => b.set(pending).check());
            // Only `buildRouteFailedEvent` fires route.failed events, so states hold its payload.
            const failedEvent = (failure?.payload as RouteFailedPayload | undefined)?.event;
            if (failure && failedEvent?.id === eventId) {
              uow.delete("automation_event_state", failure.id, (b) => b.check());
            }
            return { status: "retried", route: routeDispatchOfRow({ ...row, ...pending }) };
          },
        )
        .build();
    },
    /**
     * A replayed route, such as one whose completion committed before its hook did, keeps the
     * state it settled with first. Reads whether this update is the one that settles the route.
     */
    updateRouteDispatch({
      state,
      ...subject
    }: RouteDispatchSubject & {
      state: Exclude<AutomationRouteDispatchState, { status: "pending" }>;
    }) {
      return this.serviceTx(automationFragmentSchema)
        .retrieve((uow) =>
          uow.findFirst("automation_route_dispatch", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", subjectDispatchId(subject))),
          ),
        )
        .transformRetrieve(([row]) => ({
          row,
          settles: !!row && !isRouteDispatchSettled(readRouteDispatchState(row)),
        }))
        .mutate(({ uow, retrieveResult: { row, settles } }) => {
          if (!row) {
            throw new Error(
              `Automation route ${subject.route.id} has no dispatch for event ${subject.event.id}.`,
            );
          }
          if (!settles) {
            return;
          }
          uow.update("automation_route_dispatch", row.id, (b) =>
            b.set(routeDispatchStateColumns(state)).check(),
          );
        })
        .build();
    },
    /**
     * Acts for a route and completes it in one transaction, with the outcome that what the action
     * read names, such as whether the workflow run it starts exists already.
     */
    completeRouteDispatch<TResult, TRead>({
      effect,
      outcomeOf,
      failedAttempts,
      ...subject
    }: RouteDispatchSubject & {
      effect: () => TxResult<TResult, TRead>;
      outcomeOf: (read: TRead) => AutomationRouteDispatchOutcome;
      failedAttempts: number;
    }) {
      return this.serviceTx(automationFragmentSchema)
        .withServiceCalls(() => [effect()] as const)
        .retrieve((uow) =>
          uow.findFirst("automation_route_dispatch", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", subjectDispatchId(subject))),
          ),
        )
        .mutate(({ uow, retrieveResult: [row], serviceIntermediateResult: [read] }) => {
          if (!row) {
            throw new Error(
              `Automation route ${subject.route.id} has no dispatch for event ${subject.event.id}.`,
            );
          }
          // A replayed route keeps the state it settled with first, as `updateRouteDispatch` does.
          if (isRouteDispatchSettled(readRouteDispatchState(row))) {
            return;
          }
          const state = { status: "completed", outcome: outcomeOf(read), failedAttempts } as const;
          uow.update("automation_route_dispatch", row.id, (b) =>
            b.set(routeDispatchStateColumns(state)).check(),
          );
        })
        .build();
    },
  });
