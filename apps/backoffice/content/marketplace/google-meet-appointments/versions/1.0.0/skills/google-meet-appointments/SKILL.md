---
name: google-meet-appointments
description:
  Connect Google Calendar and schedule, reschedule, re-invite, or cancel appointments with a Google
  Meet link, or set up the booking page visitors book calls on, embedded on a website. Use when
  someone asks to book, plan, move, or cancel a meeting, call, or appointment on Google Meet or
  Google Calendar, to invite people to one or remove them, to connect Google Calendar for
  appointments, or to let website visitors book calls.
---

# Google Meet appointments

This package schedules appointments as Google Calendar events with a Google Meet link. Its four
workflows do the changes; you **connect → request → read the result**.

Each workflow starts from an event of source `google-meet` and acts as the person who fired it,
through the Google Calendar connection `api#google-calendar` in the scope the package is installed
in. Work in that scope: the routes use no other connection.

## 1. Inspect the connection

```js
const setup = await integrations.setup({ kind: "check", connectionId: "api#google-calendar" });
```

`ready` means Google Calendar is connected; continue at step 4 to prove it. Otherwise the check's
`instructions` name this scope's OAuth callback URL; keep it for step 2.

**Complete when** the connection's setup status and, when it is not ready, the callback URL are
known.

## 2. Have the person create a Google OAuth client

Google Calendar connects with OAuth through the person's own Google Cloud OAuth client. In one
message, ask them to:

1. In the Google Cloud console (https://console.cloud.google.com), pick or create a project and
   enable the **Google Calendar API**
   (https://console.cloud.google.com/apis/library/calendar-json.googleapis.com).
2. Configure the OAuth consent screen (https://console.cloud.google.com/auth/overview) and add the
   scopes `https://www.googleapis.com/auth/calendar.events` and
   `https://www.googleapis.com/auth/calendar.freebusy`. Choose **Internal** for a Google Workspace
   organization. For **External**, publish the app to production: while it is in testing, Google
   expires its refresh tokens after seven days and the connection stops working.
3. Create an OAuth client of type **Web application**
   (https://console.cloud.google.com/auth/clients) whose authorized redirect URI is exactly the
   callback URL from step 1.
4. Send you the client ID. The client secret goes in the form in step 3, never in chat.

**Complete when** the person has sent the client ID.

## 3. Connect Google Calendar

Ask for the client secret with a setup form. The form starts Google's consent when submitted:

```js
await integrations.requestInput({
  connectionId: "api#google-calendar",
  operation: "setup",
  title: "Connect Google Calendar",
  input: {
    name: "Google Calendar",
    baseUrl: "https://www.googleapis.com/calendar/v3",
    type: "oauth",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    clientId,
    scopes: [
      "https://www.googleapis.com/auth/calendar.events",
      // The booking site's free slots come from Google's free/busy query.
      "https://www.googleapis.com/auth/calendar.freebusy",
    ],
    tokenEndpointAuthMethod: "client_secret_post",
    // Google issues a refresh token only for offline access, and again only on renewed consent.
    extraAuthorizationParams: { access_type: "offline", prompt: "consent" },
  },
  secrets: [
    {
      field: "clientSecret",
      label: "OAuth client secret",
      description:
        "Shown beside the client ID on the client's page: https://console.cloud.google.com/auth/clients",
    },
  ],
});
```

The form's setup progress links to Google's consent page. Give the person that link and check setup
again once they have agreed. Google's `redirect_uri_mismatch` means the client does not list the
callback URL exactly; `access_denied` means they declined, or, for an External app in testing, that
their account is not a test user.

**Complete when** the setup check reports `ready`.

## 4. Prove access

```js
const result = await integrations.execute({
  connectionId: "api#google-calendar",
  actionId: "request",
  input: {
    method: "GET",
    path: "/calendars/primary/events",
    query: { maxResults: "1" },
    headers: { Accept: "application/json" },
    body: { type: "empty" },
  },
});
```

Require `result.ok`. HTTP 401 means consent lapsed: reauthorize with
`integrations.reconfigure({ kind: "input", connectionId: "api#google-calendar", input: { reauthorize: true } })`
and give the person the new link. HTTP 403 naming the API means the Google Calendar API is not
enabled in the client's project.

**Complete when** the request answers HTTP 200.

## 5. Request a change

Fire one event per change with `events.fire`. Its payload's schema is the event type's catalog entry
(`events.catalogGet({ source: "google-meet", eventType })`); every field is required.

| Change           | `eventType`                              | Payload                                                                                             |
| ---------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Schedule         | `appointment.schedule_requested`         | `calendarId`, `summary`, `description`, `start`, `end`, `timeZone`, `attendeeEmails`, `sendUpdates` |
| Reschedule       | `appointment.reschedule_requested`       | `calendarId`, `calendarEventId`, `start`, `end`, `timeZone`, `sendUpdates`                          |
| Change attendees | `appointment.attendees_update_requested` | `calendarId`, `calendarEventId`, `addEmails`, `removeEmails`, `sendUpdates`                         |
| Cancel           | `appointment.cancel_requested`           | `calendarId`, `calendarEventId`, `sendUpdates`                                                      |

```js
const fired = await events.fire({
  source: "google-meet",
  eventType: "appointment.schedule_requested",
  payload: {
    calendarId: "primary",
    summary: "Intake call",
    description: "",
    start: "2027-01-12T10:00:00+01:00",
    end: "2027-01-12T10:30:00+01:00",
    timeZone: "Europe/Amsterdam",
    attendeeEmails: ["client@example.com"],
    sendUpdates: "all",
  },
});
```

- `calendarId` is `primary` for the connected account's own calendar.
- Write `start` and `end` in RFC 3339 with the offset of `timeZone`, the person's time zone unless
  they name another.
- `sendUpdates` decides whom Google emails: `all` unless the person says not to notify anyone
  (`none`) or only outside guests (`externalOnly`).
- Use attendee addresses exactly as the person gave them; ask for one you do not have instead of
  guessing it.
- Take `calendarEventId` from the schedule run's result (step 6). Google's event ID is not the Meet
  code in the link.

**Complete when** `events.fire` returned the event's `eventId`.

## 6. Read the result

Each request starts the run `google-meet-<change>-<eventId>`: `schedule`, `reschedule`, `attendees`,
or `cancel`. Read it with `workflow.getInstance`:

```js
const run = await workflow.getInstance({ instanceId: `google-meet-schedule-${fired.eventId}` });
```

When the run is `complete`, its `output` for every change but a cancellation is the appointment as
Google holds it: `calendarId`, `calendarEventId`, `status`, `meetUrl`, `eventUrl`, `startsAt` and
`endsAt` in milliseconds since the epoch, and `attendeeEmails`. A cancellation answers the
`calendarId` and `calendarEventId` it cancelled. Report the time in the person's time zone and give
the Meet link.

A run that is `errored` carries Google's explanation in `error.message`, such as an unknown event ID
or an end before the start. Google's load and outages are retried before a run errors. When no run
exists, read the event with `events.get({ id: eventId })`: its route says why it did not start, such
as a person without access to `api#google-calendar`.

**Complete when** the run is complete and its result is reported, or the error is reported with what
the person can do about it.

## 7. Set up the booking page

The package installs a booking site, `booking.site` under its installation root, which
`packages.get({ listingId: "system#google-meet-appointments" })` names. Visitors pick a free slot
and give their first and last name, email, and optionally their company and what they would like to
discuss. The organization books the call with `api#google-calendar` and invites them; each email
address holds one upcoming booking at a time.

1. **Opening hours.** Ask for the person's time zone, opening hours per weekday, call length, how
   far ahead visitors may book, and the notice a booking needs, then store them. The schema rejects
   hours that do not fit:

   ```js
   await store.set({
     key: "google-meet/booking/hours",
     value: JSON.stringify({
       calendarId: "primary",
       title: "Intro call",
       timeZone: "Europe/Amsterdam",
       slotMinutes: 30,
       noticeHours: 12,
       daysAhead: 14,
       weeklyHours: {
         monday: [
           { start: "09:00", end: "12:00" },
           { start: "13:00", end: "17:00" },
         ],
         tuesday: [{ start: "09:00", end: "17:00" }],
         wednesday: [{ start: "09:00", end: "17:00" }],
         thursday: [{ start: "09:00", end: "17:00" }],
         friday: [{ start: "09:00", end: "15:00" }],
         saturday: [],
         sunday: [],
       },
     }),
     description: "Opening hours of the Google Meet booking page.",
     category: ["google-meet", "booking"],
     verification: [{ type: "json-schema", schema: BOOKING_HOURS_SCHEMA }],
   });
   ```

   `BOOKING_HOURS_SCHEMA` is the schema below. The free slots refresh every ten minutes, so the page
   offers them within ten minutes of storing the hours.

   ```js
   const window = {
     type: "object",
     properties: {
       start: { type: "string", pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" },
       end: { type: "string", pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" },
     },
     required: ["start", "end"],
     additionalProperties: false,
   };
   const day = { type: "array", items: window };
   const BOOKING_HOURS_SCHEMA = {
     type: "object",
     properties: {
       calendarId: { type: "string", minLength: 1 },
       title: { type: "string", minLength: 1 },
       timeZone: { type: "string", minLength: 1 },
       slotMinutes: { type: "integer", minimum: 5, maximum: 480 },
       noticeHours: { type: "integer", minimum: 0 },
       daysAhead: { type: "integer", minimum: 1, maximum: 60 },
       weeklyHours: {
         type: "object",
         properties: Object.fromEntries(
           ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map(
             (name) => [name, day],
           ),
         ),
         required: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"],
         additionalProperties: false,
       },
     },
     required: [
       "calendarId",
       "title",
       "timeZone",
       "slotMinutes",
       "noticeHours",
       "daysAhead",
       "weeklyHours",
     ],
     additionalProperties: false,
   };
   ```

2. **Make it public, for the person's website.** The page is for visitors, so it is public. Ask
   first, and tell the person anyone with its URL can book. Ask for the website that shows it, and
   write `booking.site/site.json` with its origins, its scheme and host alone:

   ```json
   { "public": true, "embedOrigins": ["https://www.example.com"] }
   ```

3. **Build it** with `artifacts.buildSite({ path: "<installation root>/booking.site" })`, as someone
   allowed `events.emit`: require `status: "built"` and `firesEvents: true`, and keep its `url`.
   Building again after changing `site.json` keeps the same address.

4. **Give the person the snippet** for their website, with the site's `url`. It adds a button that
   opens the page in a popup:

   ```html
   <button type="button" id="book-a-call">Book a call</button>
   <script>
     (() => {
       const url = "<the site's url>";
       const origin = new URL(url).origin;
       let overlay = null;
       const close = () => {
         overlay?.remove();
         overlay = null;
       };
       document.getElementById("book-a-call").addEventListener("click", () => {
         if (overlay) return;
         overlay = document.createElement("div");
         overlay.style.cssText =
           "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.55)";
         const frame = document.createElement("iframe");
         frame.src = url;
         frame.title = "Book a call";
         frame.style.cssText =
           "width:min(480px,100vw);height:min(720px,100vh);border:0;border-radius:12px;background:#fff";
         overlay.append(frame);
         overlay.addEventListener("click", (event) => {
           if (event.target === overlay) close();
         });
         document.body.append(overlay);
       });
       window.addEventListener("message", (event) => {
         if (event.origin === origin && event.data === "leyway-booking:close") close();
       });
       document.addEventListener("keydown", (event) => {
         if (event.key === "Escape") close();
       });
     })();
   </script>
   ```

**Complete when** the site is built public with the website's origin, `artifacts.requestSite`
answers `/api/slots` with the free slots, and the person has the snippet.

Each request is a run `google-meet-booking-<event ID>` whose output says how it went: `booked`, with
its `calendarEventId` and `meetUrl`, or refused as `email_has_booking` or `slot_taken`. It errors
with Google's answer when Google refuses. Move or cancel a booked call like any appointment, with
its `calendarEventId` and the hours' `calendarId`.
