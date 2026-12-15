import { BOOKING_EMAIL_KEY_PREFIX } from "./booking-keys.js";
import { readBookingHours } from "./booking.js";
import {
  CALENDAR_STEP_RETRIES,
  calendarEventPath,
  calendarRequest,
  nonRetryable,
  refuse,
  withMeetLink,
} from "./google-calendar.js";

/**
 * What a visitor sent through the booking site, which checked it.
 *
 * @typedef {{
 *   emailKey: string;
 *   firstName: string;
 *   lastName: string;
 *   company: string | null;
 *   email: string;
 *   description: string | null;
 *   startsAt: number;
 * }} BookingRequest
 */

/**
 * Books a visitor's appointment in the slot they chose. Two visitors may ask for one slot, or one
 * visitor for two slots, at once, and runs share no lock: each claims its slot with an event that
 * invites no one, then keeps it only if no earlier claim holds the slot or the visitor's email.
 * Earliest created wins, so a later claim always sees an earlier one and gives way, and claims that
 * see each other agree which won. Only the winner invites the visitor. A claim that gives way to
 * one rival may already have made another give way, such as a visitor's two requests where the
 * first loses its slot: then neither books, and the visitor asks again. None ever books twice.
 */
export default defineWorkflow({ name: "google-meet-book-appointment" }, async (event, step) => {
  const request = /** @type {WorkflowEvent<BookingRequest>} */ (event).payload;
  const now = event.timestamp.getTime();

  const hours = await step.do("read booking hours", readBookingHours);
  if (hours === null) {
    throw nonRetryable(
      "No booking hours are set; set them with the google-meet-appointments skill.",
    );
  }
  const endsAt = request.startsAt + hours.slotMinutes * 60 * 1000;
  // Made from the request, so a claim retried after its answer was lost finds itself.
  const calendarEventId = Array.from(event.id, (char) =>
    char.charCodeAt(0).toString(16).padStart(2, "0"),
  ).join("");
  const path = calendarEventPath(hours.calendarId, calendarEventId);

  const claim = await step.do("claim the slot", CALENDAR_STEP_RETRIES, async () => {
    const created = await calendarRequest({
      method: "POST",
      path: `/calendars/${encodeURIComponent(hours.calendarId)}/events`,
      query: { conferenceDataVersion: "1", sendUpdates: "none" },
      headers: { "Content-Type": "application/json" },
      body: {
        type: "json",
        value: {
          id: calendarEventId,
          summary: `${hours.title}: ${request.firstName} ${request.lastName}`,
          description: [
            `Name: ${request.firstName} ${request.lastName}`,
            `Email: ${request.email}`,
            ...(request.company === null ? [] : [`Company: ${request.company}`]),
            ...(request.description === null ? [] : ["", request.description]),
          ].join("\n"),
          start: { dateTime: new Date(request.startsAt).toISOString(), timeZone: hours.timeZone },
          end: { dateTime: new Date(endsAt).toISOString(), timeZone: hours.timeZone },
          transparency: "opaque",
          extendedProperties: { private: { bookingEmailKey: request.emailKey } },
          conferenceData: {
            createRequest: { requestId: event.id, conferenceSolutionKey: { type: "hangoutsMeet" } },
          },
        },
      },
    });
    if (created.status === 200) {
      return created.body;
    }
    if (created.status !== 409) {
      throw refuse(created);
    }
    const existing = await calendarRequest({
      method: "GET",
      path,
      query: {},
      headers: {},
      body: { type: "empty" },
    });
    if (existing.status !== 200) {
      throw refuse(existing);
    }
    return existing.body;
  });

  const outcome = await step.do("check for earlier claims", CALENDAR_STEP_RETRIES, async () => {
    const [slot, email] = await Promise.all([
      listEvents(hours.calendarId, {
        timeMin: new Date(request.startsAt).toISOString(),
        timeMax: new Date(endsAt).toISOString(),
      }),
      listEvents(hours.calendarId, {
        timeMin: new Date(now).toISOString(),
        privateExtendedProperty: `bookingEmailKey=${request.emailKey}`,
      }),
    ]);
    // Free events, such as reminders, take no time.
    if (
      !isFirst(
        claim,
        slot.filter((other) => other.transparency !== "transparent"),
      )
    ) {
      return "slot_taken";
    }
    return isFirst(claim, email) ? "booked" : "email_has_booking";
  });
  if (outcome !== "booked") {
    await step.do("release the slot", CALENDAR_STEP_RETRIES, async () => {
      const released = await calendarRequest({
        method: "DELETE",
        path,
        query: { sendUpdates: "none" },
        headers: {},
        body: { type: "empty" },
      });
      if (released.status !== 204 && released.status !== 410) {
        throw refuse(released);
      }
    });
    return { outcome };
  }

  const invited = await step.do("invite the visitor", CALENDAR_STEP_RETRIES, async () => {
    const answer = await calendarRequest({
      method: "PATCH",
      path,
      query: { conferenceDataVersion: "1", sendUpdates: "all" },
      headers: { "Content-Type": "application/json" },
      body: { type: "json", value: { attendees: [{ email: request.email }] } },
    });
    if (answer.status !== 200) {
      throw refuse(answer);
    }
    return answer.body;
  });
  const appointment = await withMeetLink(step, hours.calendarId, invited);
  await step.do("record the booking", async () => {
    await store.set({
      key: `${BOOKING_EMAIL_KEY_PREFIX}${request.emailKey}`,
      value: JSON.stringify({ calendarEventId, startsAt: request.startsAt, endsAt }),
      description: "A booking site visitor's latest appointment.",
      category: ["google-meet", "booking"],
    });
  });
  return {
    outcome: "booked",
    calendarEventId,
    startsAt: request.startsAt,
    endsAt,
    meetUrl: appointment.meetUrl,
  };
});

/** The calendar's uncancelled events the query names, each occurrence of a series on its own. */
async function listEvents(
  /** @type {string} */ calendarId,
  /** @type {Record<string, string>} */ query,
) {
  const answer = await calendarRequest({
    method: "GET",
    path: `/calendars/${encodeURIComponent(calendarId)}/events`,
    query: { ...query, singleEvents: "true", maxResults: "250" },
    headers: {},
    body: { type: "empty" },
  });
  if (answer.status !== 200) {
    throw refuse(answer);
  }
  return /** @type {{ id: string; created: string; transparency?: string }[]} */ (
    answer.body.items
  );
}

/** Whether the claim was created before every other event, its own ID breaking a tie. */
function isFirst(
  /** @type {{ id: string; created: string }} */ claim,
  /** @type {{ id: string; created: string }[]} */ events,
) {
  const at = Date.parse(claim.created);
  return events.every(
    (other) =>
      other.id === claim.id ||
      at < Date.parse(other.created) ||
      (at === Date.parse(other.created) && claim.id < other.id),
  );
}
