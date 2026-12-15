import { CALENDAR_STEP_RETRIES, appointmentOf, calendar } from "./google-calendar.js";

/**
 * @typedef {{
 *   calendarId: string;
 *   calendarEventId: string;
 *   start: string;
 *   end: string;
 *   timeZone: string;
 *   sendUpdates: "all" | "externalOnly" | "none";
 * }} RescheduleRequest
 */

export default defineWorkflow(
  { name: "google-meet-reschedule-appointment" },
  async (event, step) => {
    const request = /** @type {WorkflowEvent<RescheduleRequest>} */ (event).payload;
    return await step.do("move calendar event", CALENDAR_STEP_RETRIES, async () => {
      const moved = await calendar("patch_event", {
        calendarId: request.calendarId,
        eventId: request.calendarEventId,
        sendUpdates: request.sendUpdates,
        event: {
          start: { dateTime: request.start, timeZone: request.timeZone },
          end: { dateTime: request.end, timeZone: request.timeZone },
        },
      });
      return appointmentOf(request.calendarId, moved);
    });
  },
);
