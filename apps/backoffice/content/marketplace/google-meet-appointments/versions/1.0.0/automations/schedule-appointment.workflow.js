import {
  CALENDAR_STEP_RETRIES,
  calendarEventPath,
  calendarRequest,
  refuse,
  withMeetLink,
} from "./google-calendar.js";

/**
 * @typedef {{
 *   calendarId: string;
 *   summary: string;
 *   description: string;
 *   start: string;
 *   end: string;
 *   timeZone: string;
 *   attendeeEmails: string[];
 *   sendUpdates: "all" | "externalOnly" | "none";
 * }} ScheduleRequest
 */

/**
 * Google takes an event ID chosen by its creator, in lowercase base32hex, so this one is made from
 * the request: an insert retried after its answer was lost finds the appointment it already made.
 */
function calendarEventIdOf(/** @type {string} */ requestEventId) {
  return Array.from(requestEventId, (char) =>
    char.charCodeAt(0).toString(16).padStart(2, "0"),
  ).join("");
}

export default defineWorkflow({ name: "google-meet-schedule-appointment" }, async (event, step) => {
  const request = /** @type {WorkflowEvent<ScheduleRequest>} */ (event).payload;
  const calendarEventId = calendarEventIdOf(event.id);
  const path = calendarEventPath(request.calendarId, calendarEventId);

  const scheduled = await step.do("create calendar event", CALENDAR_STEP_RETRIES, async () => {
    const created = await calendarRequest({
      method: "POST",
      path: `/calendars/${encodeURIComponent(request.calendarId)}/events`,
      query: { conferenceDataVersion: "1", sendUpdates: request.sendUpdates },
      headers: { "Content-Type": "application/json" },
      body: {
        type: "json",
        value: {
          id: calendarEventId,
          summary: request.summary,
          description: request.description,
          start: { dateTime: request.start, timeZone: request.timeZone },
          end: { dateTime: request.end, timeZone: request.timeZone },
          attendees: request.attendeeEmails.map((email) => ({ email })),
          conferenceData: {
            createRequest: {
              requestId: event.id,
              conferenceSolutionKey: { type: "hangoutsMeet" },
            },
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

  return await withMeetLink(step, request.calendarId, scheduled);
});
