/** The connection every route of this package grants; its skill sets it up. */
const CONNECTION_ID = "api#google-calendar";

/**
 * Google answers 429 and 5xx for load and outages, which pass; a step retries them.
 *
 * @type {WorkflowStepConfig}
 */
export const CALENDAR_STEP_RETRIES = {
  retries: { limit: 5, delay: "10 seconds", backoff: "exponential" },
};

/**
 * @typedef {{ status: number; body: any }} CalendarResponse
 * @typedef {{
 *   calendarId: string;
 *   calendarEventId: string;
 *   status: string;
 *   meetUrl: string | null;
 *   eventUrl: string;
 *   startsAt: number;
 *   endsAt: number;
 *   attendeeEmails: string[];
 * }} Appointment
 */

/** Fails the run at once: retrying cannot change Google's answer. */
export function nonRetryable(/** @type {string} */ message) {
  const error = new Error(message);
  error.name = "NonRetryableError";
  return error;
}

/**
 * Sends one Calendar API request and answers Google's response. Throws, so the step retries, when
 * Google answers 429 or 5xx or the request got no answer.
 *
 * @param {{
 *   method: "GET" | "POST" | "PATCH" | "DELETE";
 *   path: string;
 *   query: Record<string, string>;
 *   headers: Record<string, string>;
 *   body: { type: "empty" } | { type: "json"; value: unknown };
 * }} request
 * @returns {Promise<CalendarResponse>}
 */
export async function calendarRequest(request) {
  const result = /** @type {any} */ (
    await integrations.execute({
      connectionId: CONNECTION_ID,
      actionId: "request",
      input: /** @type {any} */ ({
        ...request,
        headers: { Accept: "application/json", ...request.headers },
        timeoutMs: 30000,
      }),
    })
  );
  const response = result.response;
  if (response === null) {
    if (result.error.code === "REQUEST_ERROR") {
      throw new Error(`Google Calendar did not answer: ${result.error.message}`);
    }
    throw nonRetryable(
      `${CONNECTION_ID} cannot be used (${result.error.code}): ${result.error.message} Set it up with the google-meet-appointments skill.`,
    );
  }
  if (response.status === 429 || response.status >= 500) {
    throw new Error(`Google Calendar answered ${response.status}; retrying.`);
  }
  return { status: response.status, body: response.body.value };
}

/** Fails the run with Google's own explanation of a response the workflow cannot act on. */
export function refuse(/** @type {CalendarResponse} */ response) {
  const message = response.body?.error?.message ?? JSON.stringify(response.body);
  return nonRetryable(`Google Calendar answered ${response.status}: ${message}`);
}

export function calendarEventPath(
  /** @type {string} */ calendarId,
  /** @type {string} */ calendarEventId,
) {
  return `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(calendarEventId)}`;
}

/** What the run records about an appointment, as values for pages and agents to format. */
export function appointmentOf(/** @type {string} */ calendarId, /** @type {any} */ event) {
  /** @type {Appointment} */
  const appointment = {
    calendarId,
    calendarEventId: event.id,
    status: event.status,
    meetUrl: event.hangoutLink ?? null,
    eventUrl: event.htmlLink,
    // An all-day event, made outside this package, has dates without times.
    startsAt: Date.parse(event.start.dateTime ?? event.start.date),
    endsAt: Date.parse(event.end.dateTime ?? event.end.date),
    attendeeEmails: (event.attendees ?? []).map((/** @type {any} */ attendee) => attendee.email),
  };
  return appointment;
}

/**
 * The appointment once Google has made its Meet link. Google may make the conference after it
 * answered the insert; each retry of the step looks again.
 */
export async function withMeetLink(
  /** @type {WorkflowStep} */ step,
  /** @type {string} */ calendarId,
  /** @type {any} */ event,
) {
  if (conferenceStatus(event) === "success") {
    return appointmentOf(calendarId, event);
  }
  return await step.do("wait for the Meet link", CALENDAR_STEP_RETRIES, async () => {
    const current = await calendarRequest({
      method: "GET",
      path: calendarEventPath(calendarId, event.id),
      query: {},
      headers: {},
      body: { type: "empty" },
    });
    if (current.status !== 200) {
      throw refuse(current);
    }
    const statusCode = conferenceStatus(current.body);
    if (statusCode === "pending") {
      throw new Error("Google is still creating the Meet conference.");
    }
    if (statusCode === "failure") {
      throw nonRetryable("Google could not create the Meet conference.");
    }
    return appointmentOf(calendarId, current.body);
  });
}

/**
 * Whether Google has made the event's Meet conference. Google answers its creation request while it
 * is pending or failed, and leaves the request out once the conference exists, as `hangoutLink`.
 */
function conferenceStatus(/** @type {any} */ event) {
  const statusCode = event.conferenceData?.createRequest?.status?.statusCode;
  return statusCode ?? (event.hangoutLink === undefined ? "pending" : "success");
}

/** When the calendar is busy between the instants, as Google's free/busy query answers. */
export async function busyTimes(
  /** @type {string} */ calendarId,
  /** @type {number} */ from,
  /** @type {number} */ to,
) {
  const answer = await calendarRequest({
    method: "POST",
    path: "/freeBusy",
    query: {},
    headers: { "Content-Type": "application/json" },
    body: {
      type: "json",
      value: {
        timeMin: new Date(from).toISOString(),
        timeMax: new Date(to).toISOString(),
        items: [{ id: calendarId }],
      },
    },
  });
  if (answer.status !== 200) {
    throw refuse(answer);
  }
  const calendar = answer.body.calendars[calendarId];
  if (calendar.errors !== undefined) {
    throw nonRetryable(
      `Google Calendar cannot read when ${calendarId} is busy: ${JSON.stringify(calendar.errors)}`,
    );
  }
  return calendar.busy.map((/** @type {{ start: string; end: string }} */ time) => ({
    start: Date.parse(time.start),
    end: Date.parse(time.end),
  }));
}
