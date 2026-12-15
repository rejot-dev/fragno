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
      const moved = await calendarRequest({
        method: "PATCH",
        path: calendarEventPath(request.calendarId, request.calendarEventId),
        query: { sendUpdates: request.sendUpdates },
        headers: { "Content-Type": "application/json" },
        body: {
          type: "json",
          value: {
            start: { dateTime: request.start, timeZone: request.timeZone },
            end: { dateTime: request.end, timeZone: request.timeZone },
          },
        },
      });
      if (moved.status !== 200) {
        throw refuse(moved);
      }
      return appointmentOf(request.calendarId, moved.body);
    });
  },
);
