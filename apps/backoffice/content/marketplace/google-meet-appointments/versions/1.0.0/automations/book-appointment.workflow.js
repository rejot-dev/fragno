import { tellSite } from "./booking-events.js";
import {
  BOOKING_ANSWERED,
  BOOKING_CLAIM_KEY_PREFIX,
  BOOKING_EMAIL_KEY_PREFIX,
  SLOT_TAKEN,
} from "./booking-keys.js";
import { readBookingHours } from "./booking.js";
import {
  CALENDAR_STEP_RETRIES,
  REQUEST_PROPERTY,
  calendar,
  eventOfRequest,
  nonRetryable,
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
  // The site learns the answer from an event, as it reads no runs: a run that fails answers too.
  /** @type {{ outcome: string; calendarEventId?: string; startsAt?: number; endsAt?: number; meetUrl?: string | null }} */
  let answer;
  try {
    answer = await book(event, step, request);
  } catch (error) {
    // The claim's mark stays: restarting the run finds the event it already created.
    await step.do("answer the visitor", async () => {
      await tellSite(
        BOOKING_ANSWERED,
        { requestId: event.id, outcome: "failed", startsAt: null, endsAt: null, meetUrl: null },
        // Its own key, so a restarted run's answer isn't taken for a repeat of this one.
        `${BOOKING_ANSWERED}:${event.id}:failed`,
        null,
      );
    });
    throw error;
  }
  await step.do("answer the visitor", async () => {
    await tellSite(
      BOOKING_ANSWERED,
      {
        requestId: event.id,
        outcome: answer.outcome,
        startsAt: answer.startsAt ?? null,
        endsAt: answer.endsAt ?? null,
        meetUrl: answer.meetUrl ?? null,
      },
      `${BOOKING_ANSWERED}:${event.id}`,
      null,
    );
    await store.delete({ key: `${BOOKING_CLAIM_KEY_PREFIX}${event.id}` });
  });
  return answer;
});

/**
 * Books the request's slot, or answers why not.
 *
 * @param {WorkflowEvent<unknown>} event
 * @param {WorkflowStep} step
 * @param {BookingRequest} request
 */
async function book(event, step, request) {
  const now = event.timestamp.getTime();

  const hours = await step.do("read booking hours", readBookingHours);
  if (hours === null) {
    throw nonRetryable(
      "No booking hours are set; set them with the google-meet-appointments skill.",
    );
  }
  // The site offers slots with enough notice when it is asked, but they are published hourly.
  if (request.startsAt < now + hours.noticeHours * 60 * 60 * 1000) {
    return { outcome: "slot_taken" };
  }
  const endsAt = request.startsAt + hours.slotMinutes * 60 * 1000;

  const claimKey = `${BOOKING_CLAIM_KEY_PREFIX}${event.id}`;
  const claim = await step.do("claim the slot", CALENDAR_STEP_RETRIES, async () => {
    // A step can run again after Google created its event but before the step saved the answer.
    // Looking for that event costs a Google call, so the step first marks, in the store, that it
    // is creating one: only a rerun, which finds the mark, looks.
    if ((await store.get({ key: claimKey })) === null) {
      await store.set({
        key: claimKey,
        value: String(request.startsAt),
        description: "A booking request creating its calendar event.",
        category: ["google-meet", "booking"],
      });
    } else {
      const existing = await eventOfRequest(hours.calendarId, event.id, request.startsAt);
      if (existing !== null) {
        return existing;
      }
    }
    return await calendar("create_event", {
      calendarId: hours.calendarId,
      sendUpdates: "none",
      event: {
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
        extendedProperties: {
          private: { bookingEmailKey: request.emailKey, [REQUEST_PROPERTY]: event.id },
        },
        conferenceData: {
          createRequest: { requestId: event.id, conferenceSolutionKey: { type: "hangoutsMeet" } },
        },
      },
    });
  });
  const calendarEventId = /** @type {string} */ (claim.id);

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
      // The connector answers success for an event already gone.
      await calendar("delete_event", {
        calendarId: hours.calendarId,
        eventId: calendarEventId,
        sendUpdates: "none",
      });
    });
    return { outcome };
  }

  // The site hides the start at once, before the next refresh publishes slots without it.
  await step.do("take the slot", async () => {
    await tellSite(SLOT_TAKEN, { startsAt: request.startsAt }, `${SLOT_TAKEN}:${event.id}`, null);
  });

  const invited = await step.do(
    "invite the visitor",
    CALENDAR_STEP_RETRIES,
    async () =>
      await calendar("patch_event", {
        calendarId: hours.calendarId,
        eventId: calendarEventId,
        sendUpdates: "all",
        event: { attendees: [{ email: request.email }] },
      }),
  );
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
}

/** The calendar's uncancelled events the query names, each occurrence of a series on its own. */
async function listEvents(
  /** @type {string} */ calendarId,
  /** @type {Record<string, string>} */ query,
) {
  const answer = await calendar("list_events", {
    ...query,
    calendarId,
    singleEvents: true,
    maxResults: 250,
  });
  return (
    /** @type {{ id: string; created: string; transparency?: string }[]} */ (answer.items ?? [])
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
