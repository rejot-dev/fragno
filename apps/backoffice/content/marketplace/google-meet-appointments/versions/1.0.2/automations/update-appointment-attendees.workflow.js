import { CALENDAR_STEP_RETRIES, appointmentOf, calendar } from "./google-calendar.js";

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
    // Google matches attendees by email address without regard to case.
    const removed = new Set(request.removeEmails.map((email) => email.toLowerCase()));

    return await step.do("change attendees", CALENDAR_STEP_RETRIES, async () => {
      const current = await calendar("get_event", {
        calendarId: request.calendarId,
        eventId: request.calendarEventId,
      });
      // Existing attendees keep their responses; only the named ones are added or removed.
      const kept = (current.attendees ?? []).filter(
        (/** @type {any} */ attendee) => !removed.has(attendee.email.toLowerCase()),
      );
      const keptEmails = new Set(
        kept.map((/** @type {any} */ attendee) => attendee.email.toLowerCase()),
      );
      const added = request.addEmails
        .filter((email) => !keptEmails.has(email.toLowerCase()))
        .map((email) => ({ email }));

      // The list replaces Google's whole. The connector cannot make the write conditional on the
      // read, so an attendee someone adds in between is lost; the step reads just before it writes.
      const changed = await calendar("patch_event", {
        calendarId: request.calendarId,
        eventId: request.calendarEventId,
        sendUpdates: request.sendUpdates,
        event: { attendees: [...kept, ...added] },
      });
      return appointmentOf(request.calendarId, changed);
    });
  },
);
