import { CALENDAR_STEP_RETRIES, calendar } from "./google-calendar.js";

/**
 * @typedef {{
 *   calendarId: string;
 *   calendarEventId: string;
 *   sendUpdates: "all" | "externalOnly" | "none";
 * }} CancelRequest
 */

export default defineWorkflow({ name: "google-meet-cancel-appointment" }, async (event, step) => {
  const request = /** @type {WorkflowEvent<CancelRequest>} */ (event).payload;
  return await step.do("delete calendar event", CALENDAR_STEP_RETRIES, async () => {
    // The connector answers success for an event already gone, such as by a retry whose first
    // answer was lost.
    await calendar("delete_event", {
      calendarId: request.calendarId,
      eventId: request.calendarEventId,
      sendUpdates: request.sendUpdates,
    });
    return { calendarId: request.calendarId, calendarEventId: request.calendarEventId };
  });
});
