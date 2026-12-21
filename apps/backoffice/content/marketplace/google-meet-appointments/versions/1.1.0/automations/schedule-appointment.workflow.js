import {
  CALENDAR_STEP_RETRIES,
  REQUEST_PROPERTY,
  calendar,
  eventOfRequest,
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

export default defineWorkflow({ name: "google-meet-schedule-appointment" }, async (event, step) => {
  const request = /** @type {WorkflowEvent<ScheduleRequest>} */ (event).payload;

  const scheduled = await step.do("create calendar event", CALENDAR_STEP_RETRIES, async () => {
    // A retry whose first answer was lost finds the event it already made.
    const existing = await eventOfRequest(request.calendarId, event.id, Date.parse(request.start));
    if (existing !== null) {
      return existing;
    }
    return await calendar("create_event", {
      calendarId: request.calendarId,
      sendUpdates: request.sendUpdates,
      event: {
        summary: request.summary,
        description: request.description,
        start: { dateTime: request.start, timeZone: request.timeZone },
        end: { dateTime: request.end, timeZone: request.timeZone },
        attendees: request.attendeeEmails.map((email) => ({ email })),
        extendedProperties: { private: { [REQUEST_PROPERTY]: event.id } },
        conferenceData: {
          createRequest: { requestId: event.id, conferenceSolutionKey: { type: "hangoutsMeet" } },
        },
      },
    });
  });

  return await withMeetLink(step, request.calendarId, scheduled);
});
