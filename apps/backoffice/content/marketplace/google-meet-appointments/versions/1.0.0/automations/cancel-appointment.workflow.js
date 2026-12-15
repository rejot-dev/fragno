import {
  CALENDAR_STEP_RETRIES,
  calendarEventPath,
  calendarRequest,
  refuse,
} from "./google-calendar.js";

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
    const deleted = await calendarRequest({
      method: "DELETE",
      path: calendarEventPath(request.calendarId, request.calendarEventId),
      query: { sendUpdates: request.sendUpdates },
      headers: {},
      body: { type: "empty" },
    });
    // 410 means it is already cancelled, such as by a retry whose first answer was lost.
    if (deleted.status !== 204 && deleted.status !== 410) {
      throw refuse(deleted);
    }
    return { calendarId: request.calendarId, calendarEventId: request.calendarEventId };
  });
});
