import { BOOKING_EVENT_SOURCE } from "./booking-keys.js";

/**
 * Tells the booking site something, as an event of the package's own source. The key names it, so
 * a step retried after its answer was lost fires nothing more. `occurredAt` dates what the event
 * reports, when that was earlier than now; null dates it now.
 */
export async function tellSite(
  /** @type {string} */ eventType,
  /** @type {Record<string, unknown>} */ payload,
  /** @type {string} */ idempotencyKey,
  /** @type {number | null} */ occurredAt,
) {
  await events.fire({
    source: BOOKING_EVENT_SOURCE,
    eventType,
    payload,
    idempotencyKey,
    ...(occurredAt === null ? {} : { occurredAt: new Date(occurredAt).toISOString() }),
  });
}
