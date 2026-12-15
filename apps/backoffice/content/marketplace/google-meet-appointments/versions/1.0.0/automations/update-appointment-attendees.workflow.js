import {
  CALENDAR_STEP_RETRIES,
  appointmentOf,
  calendarEventPath,
  calendarRequest,
  refuse,
} from "./google-calendar.js";

/**
 * @typedef {{
 *   calendarId: string;
 *   calendarEventId: string;
 *   addEmails: string[];
 *   removeEmails: string[];
 *   sendUpdates: "all" | "externalOnly" | "none";
 * }} AttendeesUpdateRequest
 */

export default defineWorkflow(
  { name: "google-meet-update-appointment-attendees" },
  async (event, step) => {
    const request = /** @type {WorkflowEvent<AttendeesUpdateRequest>} */ (event).payload;
    const path = calendarEventPath(request.calendarId, request.calendarEventId);
    // Google matches attendees by email address without regard to case.
    const removed = new Set(request.removeEmails.map((email) => email.toLowerCase()));

    return await step.do("change attendees", CALENDAR_STEP_RETRIES, async () => {
      const current = await calendarRequest({
        method: "GET",
        path,
        query: {},
        headers: {},
        body: { type: "empty" },
      });
      if (current.status !== 200) {
        throw refuse(current);
      }
      // Existing attendees keep their responses; only the named ones are added or removed.
      const kept = (current.body.attendees ?? []).filter(
        (/** @type {any} */ attendee) => !removed.has(attendee.email.toLowerCase()),
      );
      const keptEmails = new Set(
        kept.map((/** @type {any} */ attendee) => attendee.email.toLowerCase()),
      );
      const added = request.addEmails
        .filter((email) => !keptEmails.has(email.toLowerCase()))
        .map((email) => ({ email }));

      // The list replaces Google's whole; If-Match refuses it when someone changed the event since
      // it was read, and the step retries from a fresh read.
      const changed = await calendarRequest({
        method: "PATCH",
        path,
        query: { sendUpdates: request.sendUpdates },
        headers: { "Content-Type": "application/json", "If-Match": current.body.etag },
        body: { type: "json", value: { attendees: [...kept, ...added] } },
      });
      if (changed.status === 412) {
        throw new Error("The appointment changed while its attendees were updated; retrying.");
      }
      if (changed.status !== 200) {
        throw refuse(changed);
      }
      return appointmentOf(request.calendarId, changed.body);
    });
  },
);
