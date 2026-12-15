// What the booking site's Worker and the booking workflows agree on; the Worker imports it too.

/** The opening hours the person sets, as the skill describes. */
export const BOOKING_HOURS_KEY = "google-meet/booking/hours";

/** The free slots the sync last found, as `{ timeZone, slotMinutes, slots: startsAt[] }`. */
export const BOOKING_SLOTS_KEY = "google-meet/booking/slots";

/** Each visitor's latest booking, by the SHA-256 of their email address in lowercase. */
export const BOOKING_EMAIL_KEY_PREFIX = "google-meet/booking/emails/";

/** The booking route names each request's run with this prefix and the request's event ID. */
export const BOOKING_RUN_PREFIX = "google-meet-booking-";
