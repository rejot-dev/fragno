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

This package schedules appointments as Google Calendar events with a Google Meet link, in the
person's own Google Calendar. Its four workflows do the changes; you **connect → request → read the
result**.

It installs only in a personal workspace: it books through the person's Google Calendar account,
connected through Leyway's connector, the `googlecalendar` service. Each workflow starts from an
event of source `google-meet` and uses the connection the installation's `calendarConnectionId`
setting names. Work in that personal workspace.

## 1. Connect Google Calendar

Find the `googlecalendar` service and its connection, and check its setup:

```js
const calendar = (await integrations.discover()).find(({ id }) => id === "googlecalendar");
const { connectionId } = calendar.setupTargets[0];
const setup = await integrations.setup({ kind: "check", connectionId });
```

No `googlecalendar` service means this deployment's connector offers no Google Calendar: tell the
person, and stop. `ready` means it is connected. Otherwise start consent with
`integrations.setup({ kind: "input", connectionId, input: { start: true } })`, give the person its
`authorizationUrl`, and check again once they have agreed. Connecting is covered in full by
`/static/skills/configuring-integrations/SKILL.md`.

**Complete when** the check reports `ready`.

## 2. Install, or install again

The package's install finds the connected Google Calendar connection and records it as the
installation's `calendarConnectionId` setting, which its routes may use and nothing else. Install
the package in the personal workspace once Google Calendar is connected, and install it again after
connecting another account. Read what it recorded:

```js
const installation = await packages.get({ listingId: "system#google-meet-appointments" });
const connectionId = installation.settings.calendarConnectionId;
```

An install before connecting fails with "Connect Google Calendar first"; an install in an
organization fails, as the package installs only in personal workspaces.

**Complete when** the installation names the connection, and it is the one step 1 found ready.

## 3. Prove access

```js
const events = await integrations.execute({
  connectionId,
  actionId: "googlecalendar.list_events",
  input: { calendarId: "primary", maxResults: 1 },
});
```

An answer with `items` proves access. An error with HTTP 401 or 403 means consent lapsed or lacks
Calendar access: connect again as in step 1.

**Complete when** the action answers.

## 4. Request a change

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
- Take `calendarEventId` from the schedule run's result (step 5). Google's event ID is not the Meet
  code in the link.

**Complete when** `events.fire` returned the event's `eventId`.

## 5. Read the result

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
as an installation whose Google Calendar connection is gone: connect again and install again.

**Complete when** the run is complete and its result is reported, or the error is reported with what
the person can do about it.

## 6. Set up the booking page

The package installs a booking site, `booking.site` under its installation root, which
`packages.get({ listingId: "system#google-meet-appointments" })` names. Visitors pick a free slot
and give their first and last name, email, and optionally their company and what they would like to
discuss. The call is booked in the person's Google Calendar, through the installation's connection,
and the visitor is invited; each email address holds one upcoming booking at a time.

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

   `BOOKING_HOURS_SCHEMA` is the schema below. Then publish the free slots for the new hours at
   once, rather than at the hourly refresh, which only catches up with changes made in Google
   Calendar itself:

   ```js
   await router.triggerNow({ id: "google-meet-booking-slots" });
   ```

   Do both every time the hours change.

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

2. **Name the person's website.** The page is for visitors, so the package ships it public: tell the
   person anyone with its URL can book. Ask for the website that shows it, and set `embedOrigins` in
   `booking.site/site.json` to its origins, each its scheme and host alone, such as
   `["https://www.example.com"]`. Keep the rest of the file, which builds the page.

3. **Build it** with `artifacts.buildSite({ path: "<installation root>/booking.site" })`, as someone
   allowed `events.emit`: require `status: "built"` and `firesEvents: true`, and keep its `url`.
   Building again after changing `site.json` keeps the same address.

4. **Give the person the snippet** for their website, with the site's `url`. It adds a button that
   opens the page in a popup. The popup's own bar holds the close button, because the page inside
   has none, and on a phone the popup fills the screen and Escape doesn't reach the website once the
   visitor is in the form:

   ```html
   <button type="button" id="book-a-call">Book a call</button>
   <script>
     (() => {
       const url = "<the site's url>";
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
         const panel = document.createElement("div");
         panel.setAttribute("role", "dialog");
         panel.setAttribute("aria-label", "Book a call");
         panel.style.cssText =
           "display:flex;flex-direction:column;width:min(480px,100vw);height:min(720px,100dvh);overflow:hidden;border-radius:12px;background:#fff";
         const bar = document.createElement("div");
         bar.style.cssText =
           "display:flex;flex:none;justify-content:flex-end;padding:8px;border-bottom:1px solid #e5e7eb";
         const closeButton = document.createElement("button");
         closeButton.type = "button";
         closeButton.textContent = "Close";
         closeButton.style.cssText =
           "min-height:44px;padding:0 16px;border:0;border-radius:8px;background:#f1f5f9;font:inherit;cursor:pointer";
         closeButton.addEventListener("click", close);
         bar.append(closeButton);
         const frame = document.createElement("iframe");
         frame.src = url;
         frame.title = "Book a call";
         frame.style.cssText = "flex:1;width:100%;border:0";
         panel.append(bar, frame);
         overlay.append(panel);
         overlay.addEventListener("click", (event) => {
           if (event.target === overlay) close();
         });
         document.body.append(overlay);
         closeButton.focus();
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
