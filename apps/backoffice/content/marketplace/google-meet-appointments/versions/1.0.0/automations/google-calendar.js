/** The listing whose installation names the Google Calendar connection, as its install found it. */
const LISTING_ID = "system#google-meet-appointments";

/**
 * Google answers 429 and 5xx for load and outages, which pass; a step retries them.
 *
 * @type {WorkflowStepConfig}
 */
export const CALENDAR_STEP_RETRIES = {
  retries: { limit: 5, delay: "10 seconds", backoff: "exponential" },
};

/**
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

/** @type {string | null} */
let connectionId = null;

/** The person's Google Calendar connection, which the package's install found and recorded. */
async function calendarConnection() {
  if (connectionId === null) {
    const installation = await packages.get({ listingId: LISTING_ID });
    const recorded = installation?.settings.calendarConnectionId;
    if (typeof recorded !== "string") {
      throw nonRetryable(
        "This installation names no Google Calendar connection; install the package again once Google Calendar is connected.",
      );
    }
    connectionId = recorded;
  }
  return connectionId;
}

/**
 * Runs one Google Calendar action, such as `create_event`, through the person's connection, and
 * answers its output: Google's resource, with the fields the connector declares checked. A failure
 * that load or an outage explains throws an error the step retries; any other throws one that ends
 * the run, carrying Google's HTTP status, such as 404 for an event that is gone.
 *
 * @param {string} action
 * @param {Record<string, unknown>} input
 * @returns {Promise<any>}
 */
export async function calendar(action, input) {
  const connection = await calendarConnection();
  try {
    return await integrations.execute({
      connectionId: connection,
      actionId: `googlecalendar.${action}`,
      input: /** @type {any} */ (input),
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    // The connector names Google's own status only in its message, as `provider_error (HTTP 404)`.
    const googleStatus = /provider_error \(HTTP (\d{3})\)/u.exec(message)?.[1];
    const status = googleStatus === undefined ? null : Number(googleStatus);
    const passes =
      status === null
        ? // The connector's gateway itself failed, before Google answered.
          /returned 5\d\d/u.test(message) && !message.includes("must not be automatically retried")
        : status === 429 || status >= 500;
    const error = passes
      ? new Error(`Google Calendar ${action} failed; retrying: ${message}`)
      : nonRetryable(`Google Calendar ${action} failed: ${message}`);
    throw Object.assign(error, { googleStatus: status });
  }
}

/** Google's HTTP status of a failed `calendar` action, or null when Google gave none. */
export function googleStatusOf(/** @type {unknown} */ error) {
  const status = /** @type {{ googleStatus?: unknown }} */ (error).googleStatus;
  return typeof status === "number" ? status : null;
}

/**
 * Google takes no event ID from the creator through the connector, so an event created for a
 * request carries the request's ID as a private property, and an insert retried after its answer
 * was lost finds the event it already made.
 */
export const REQUEST_PROPERTY = "leywayRequest";

/**
 * The event created for the request, if an earlier attempt made one. Events around `startsAt` are
 * searched, as Google finds private properties only within a time range.
 */
export async function eventOfRequest(
  /** @type {string} */ calendarId,
  /** @type {string} */ requestId,
  /** @type {number} */ startsAt,
) {
  const day = 24 * 60 * 60 * 1000;
  const listed = await calendar("list_events", {
    calendarId,
    timeMin: new Date(startsAt - day).toISOString(),
    timeMax: new Date(startsAt + day).toISOString(),
    singleEvents: true,
    privateExtendedProperty: `${REQUEST_PROPERTY}=${requestId}`,
  });
  return /** @type {any[]} */ (listed.items ?? [])[0] ?? null;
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
    const current = await calendar("get_event", { calendarId, eventId: event.id });
    const statusCode = conferenceStatus(current);
    if (statusCode === "pending") {
      throw new Error("Google is still creating the Meet conference.");
    }
    if (statusCode === "failure") {
      throw nonRetryable("Google could not create the Meet conference.");
    }
    return appointmentOf(calendarId, current);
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
  const answer = await calendar("free_busy_query", {
    timeMin: new Date(from).toISOString(),
    timeMax: new Date(to).toISOString(),
    items: [{ id: calendarId }],
  });
  const busy = answer.calendars?.[calendarId];
  if (busy === undefined || busy.errors !== undefined) {
    throw nonRetryable(
      `Google Calendar cannot read when ${calendarId} is busy: ${JSON.stringify(busy?.errors ?? null)}`,
    );
  }
  return busy.busy.map((/** @type {{ start: string; end: string }} */ time) => ({
    start: Date.parse(time.start),
    end: Date.parse(time.end),
  }));
}
