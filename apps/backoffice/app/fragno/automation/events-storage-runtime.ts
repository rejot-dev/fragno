import { automationEventListInputSchema } from "@leyway/api/v0/events";

import { decodeCursor, type Cursor, type DatabaseServiceContext } from "@fragno-dev/db";

import { automationFragmentSchema } from "./schema";

type AutomationEventServiceContext = DatabaseServiceContext<Record<string, never>>;

const EVENTS_OF_TYPE_INDEX = "idx_automation_event_source_type_occurredAt";
const EVENTS_OF_TYPE_PAGE_SIZE = 100;
const EVENTS_BY_TIME_INDEX = "idx_automation_event_occurredAt_id";

/** One source's events of one type. */
type EventsOfType = { source: string; eventType: string };

/** Whether a cursor was read from one type's events, newest first. */
function isEventsOfTypeCursor(cursor: Cursor, { source, eventType }: EventsOfType): boolean {
  return (
    cursor.indexName === EVENTS_OF_TYPE_INDEX &&
    cursor.orderDirection === "desc" &&
    cursor.indexValues.source === source &&
    cursor.indexValues.eventType === eventType
  );
}

/**
 * Whether a cursor continues a `listEvents` listing of `ofType`, within the page size callers may
 * ask for. Cursors come back through callers.
 */
export function isEventsListCursor(cursor: Cursor, ofType: EventsOfType | null): boolean {
  const continuesListing =
    ofType === null
      ? cursor.indexName === EVENTS_BY_TIME_INDEX && cursor.orderDirection === "desc"
      : isEventsOfTypeCursor(cursor, ofType);
  return continuesListing && cursor.pageSize > 0 && cursor.pageSize <= 500;
}

/** Our own cursors come back through callers, so one for another source or type is rejected. */
function decodeEventsOfTypeCursor(input: { source: string; eventType: string; cursor: string }) {
  const cursor = decodeCursor(input.cursor);
  if (!isEventsOfTypeCursor(cursor, input)) {
    throw new Error("Cursor is not valid for these automation events.");
  }
  return cursor;
}

export const createAutomationEventServices = (
  defineService: <TService>(
    service: TService & ThisType<AutomationEventServiceContext>,
  ) => TService,
) =>
  defineService({
    getEvent(input: { id: string }) {
      return this.serviceTx(automationFragmentSchema)
        .retrieve((uow) =>
          uow.findFirst("automation_event", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", input.id)),
          ),
        )
        .transformRetrieve(([event]) => event ?? null)
        .build();
    },
    /** One source's events of one type, newest first. */
    listEventsOfType(input: { source: string; eventType: string; cursor: string | null }) {
      const cursor =
        input.cursor === null ? null : decodeEventsOfTypeCursor({ ...input, cursor: input.cursor });
      return this.serviceTx(automationFragmentSchema)
        .retrieve((uow) =>
          uow.findWithCursor("automation_event", (b) => {
            const query = b
              .whereIndex(EVENTS_OF_TYPE_INDEX, (eb) =>
                eb.and(eb("source", "=", input.source), eb("eventType", "=", input.eventType)),
              )
              .orderByIndex(EVENTS_OF_TYPE_INDEX, "desc")
              .pageSize(EVENTS_OF_TYPE_PAGE_SIZE);
            return cursor ? query.after(cursor) : query;
          }),
        )
        .transformRetrieve(([page]) => ({
          events: page.items,
          cursor: page.hasNextPage && page.cursor ? page.cursor.encode() : null,
        }))
        .build();
    },
    /** Events newest first, all of them or one source's of one type, with their matched routes. */
    listEvents(input: { limit?: number; cursor?: Cursor; ofType: EventsOfType | null }) {
      const { limit = 100 } = automationEventListInputSchema.parse({ limit: input.limit });
      const { cursor, ofType } = input;
      const effectiveLimit = cursor?.pageSize ?? limit;

      return this.serviceTx(automationFragmentSchema)
        .retrieve((uow) =>
          uow.findWithCursor("automation_event", (b) => {
            const ordered =
              ofType === null
                ? b.whereIndex(EVENTS_BY_TIME_INDEX).orderByIndex(EVENTS_BY_TIME_INDEX, "desc")
                : b
                    .whereIndex(EVENTS_OF_TYPE_INDEX, (eb) =>
                      eb.and(
                        eb("source", "=", ofType.source),
                        eb("eventType", "=", ofType.eventType),
                      ),
                    )
                    .orderByIndex(EVENTS_OF_TYPE_INDEX, "desc");
            const query = ordered
              .pageSize(effectiveLimit)
              // Each event's matched routes come with it, so one read lists both.
              .joinMany("routes", "automation_route_dispatch", (route) =>
                route.onIndex("idx_automation_route_dispatch_eventId", (eb) =>
                  eb("eventId", "=", eb.parent("id")),
                ),
              );

            return cursor ? query.after(cursor) : query;
          }),
        )
        .transformRetrieve(([entries]) => ({
          events: entries.items,
          cursor: entries.cursor,
          hasNextPage: entries.hasNextPage,
        }))
        .build();
    },
  });
