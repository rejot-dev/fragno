// What the booking site's Worker and the booking workflows agree on; the Worker imports it too.

/** The opening hours the person sets, as the skill describes. */
export const BOOKING_HOURS_KEY = "google-meet/booking/hours";

/**
 * Each visitor's latest booking, by the SHA-256 of their email address in lowercase. Only the
 * workflows read it: it names the visitor's event, which the site has no need to see.
 */
export const BOOKING_EMAIL_KEY_PREFIX = "google-meet/booking/emails/";

/**
 * Each booking run's claim on its slot, by request ID, holding the slot's start: written before the
 * run creates its calendar event, so a rerun or a restart finds that event instead of creating
 * another. A run that answers removes it; the sync removes those whose slot has started.
 */
export const BOOKING_CLAIM_KEY_PREFIX = "google-meet/booking/claims/";

/**
 * The source of what the workflows tell the booking site: the package's own, which only its
 * installation's routes may fire, so nothing else in the workspace can show the page other slots
 * or answers. The site reads each type's latest event per key from the workspace's event state,
 * and nothing else, so the payloads hold only what the page shows: slot times, outcomes, and Meet
 * links, never a visitor's details.
 */
export const BOOKING_EVENT_SOURCE = "package:system#google-meet-appointments";

/**
 * The free slots the sync found, as `{ calendarId, timeZone, slotMinutes, noticeHours, slots:
 * startsAt[] }`; the site applies the notice again when asked, as the slots age for an hour.
 */
export const SLOTS_PUBLISHED = "booking.slots_published";

/** A start the booking workflow booked since the slots were published, as `{ startsAt }`. */
export const SLOT_TAKEN = "booking.slot_taken";

/** How a visitor's request went, as `{ requestId, outcome, startsAt, endsAt, meetUrl }`. */
export const BOOKING_ANSWERED = "booking.answered";
