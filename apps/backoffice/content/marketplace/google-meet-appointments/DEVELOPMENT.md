# Google Meet appointments: data and access patterns

How the package keeps its calendar data: what each record looks like, where it lives, and which part
of the package reads or writes it, when. Paths are relative to `versions/1.0.1/`.

## Where data lives

```mermaid
flowchart LR
  subgraph Google["Google Calendar (through the connector)"]
    EV["Events<br/>source of truth for appointments"]
  end
  subgraph Store["Workspace store (workflows only)"]
    H["google-meet/booking/hours"]
    B["google-meet/booking/emails/EMAIL_KEY"]
    M["google-meet/booking/claims/REQUEST_ID"]
  end
  subgraph State["Event state (what the site reads)"]
    P["booking.slots_published"]
    T["booking.slot_taken"]
    A["booking.answered"]
  end
  subgraph Install["Package installation"]
    C["settings.calendarConnectionId"]
  end
```

| Data                | Where                                | Written by             | Read by     |
| ------------------- | ------------------------------------ | ---------------------- | ----------- |
| Calendar events     | Google Calendar, the source of truth | Workflows              | Workflows   |
| Opening hours       | Store                                | The agent              | Workflows   |
| Bookings by email   | Store, a cache of Google             | Booking workflow, sync | Workflows   |
| Claims in progress  | Store, while a claim creates         | Booking workflow       | Workflows   |
| Published slots     | Event state                          | Sync                   | Site Worker |
| Taken slots         | Event state                          | Booking workflow       | Site Worker |
| Booking answers     | Event state                          | Booking workflow       | Site Worker |
| Calendar connection | Installation settings                | Install workflow       | Workflows   |

The split is deliberate. The public site reads only event state of the package's own source, whose
payloads hold slot times, outcomes, and Meet links: never a visitor's name, email, or notes. Only
the package's own routes may fire that source. What only the workflows need, such as which email
booked which event, stays in the store.

## Data models

### Installation setting: `calendarConnectionId`

```json
{ "calendarConnectionId": "connector#n_…" }
```

The person's Google Calendar connection through Leyway's connector (service `googlecalendar`).

- **Written** once per install by `.marketplace/install.workflow.js`: the first `googlecalendar`
  setup target whose authorization is `available`. The install resolves every route grant named
  `settings#calendarConnectionId` to it before saving the routes.
- **Read** by every workflow through `packages.get` in `calendarConnection()`
  (`automations/google-calendar.js`), once per run, kept in a module variable.

### Store: `google-meet/booking/hours`

```json
{
  "calendarId": "primary",
  "title": "Intro call",
  "timeZone": "Europe/Amsterdam",
  "slotMinutes": 30,
  "noticeHours": 12,
  "daysAhead": 14,
  "weeklyHours": {
    "monday": [{ "start": "09:00", "end": "17:00" }],
    "…": [],
    "sunday": []
  }
}
```

- **Written** by the agent following the skill, with `store.set` and a JSON Schema verification that
  rejects hours that do not fit. The agent then runs `router.triggerNow` on
  `google-meet-booking-slots` so the slots follow at once.
- **Read** by the sync and by the booking workflow (`readBookingHours` in `automations/booking.js`,
  inside a step, so replays reuse the value).

### Store: `google-meet/booking/emails/<emailKey>`

```json
{
  "calendarEventId": "abc123",
  "startsAt": 1797408000000,
  "endsAt": 1797409800000
}
```

`emailKey` is the SHA-256 of the visitor's email address in lowercase, in hex. One record per email
holds that visitor's latest booking. Only the workflows read it.

- **Written** by `automations/book-appointment.workflow.js` (step `record the booking`) after it has
  invited the visitor.
- **Updated or deleted** by the sync (step `reconcile bookings`): it reads each record's event from
  Google, records its current times when someone moved it, and deletes the record when the event is
  gone, cancelled, no longer the visitor's, or over.

### Store: `google-meet/booking/claims/<requestId>`

The slot's start, in milliseconds, as a string. It marks a booking request whose `claim the slot`
step is creating its calendar event.

- **Written** by `automations/book-appointment.workflow.js` (step `claim the slot`) just before it
  creates the event, when there is no mark yet.
- **Read** by the same step: a step can run again after Google created its event but before the step
  saved the answer, and only a rerun that finds the mark looks for that event. A first run skips the
  lookup, which saves a Google call (about 0.85 s) on every booking.
- **Deleted** by the next step, `check for earlier claims`, once the claim is saved. A run that ends
  in between leaves its mark behind; nothing reads it again.

### Event state: what the site reads

The workflows fire these events with `events.fire` (`tellSite` in `automations/booking-events.js`),
source `package:system#google-meet-appointments`, each with an idempotency key so a retried step
fires nothing more. The source is reserved for the package: events of a `package:<listingId>` source
are refused unless a route the listing's installation keeps in the workspace fires them, and no
other route may reclassify events into it, so nothing else in the workspace can show the page other
slots or answers. `event_state` keeps each type's latest event per key.

| Type                      | Key          | Payload                                                     | Fired by                                    |
| ------------------------- | ------------ | ----------------------------------------------------------- | ------------------------------------------- |
| `booking.slots_published` | `calendarId` | `{ calendarId, timeZone, slotMinutes, noticeHours, slots }` | Sync, step `publish free slots`             |
| `booking.slot_taken`      | `startsAt`   | `{ startsAt }`                                              | Booking workflow, step `take the slot`      |
| `booking.answered`        | `requestId`  | `{ requestId, outcome, startsAt, endsAt, meetUrl }`         | Booking workflow, step `answer the visitor` |

- `slots` are start instants in milliseconds since the epoch: the opening hours' slots, from now
  plus `noticeHours` to `daysAhead` days ahead, less every slot that overlaps a busy time.
- A published list is dated (`occurredAt`) when the sync read the busy times, not when it fired.
- `outcome` is `booked`, `slot_taken`, `email_has_booking`, or `failed`. A booking run that errors
  still answers, with `failed`; times and link are null unless booked.

### Google Calendar events

The package writes events with these fields and reads them back:

| Field                                        | Meaning                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------- |
| `id`, `created`                              | Chosen by Google. `created` orders competing booking claims.           |
| `summary`, `description`                     | From the request; for a booking, the visitor's name and details.       |
| `start`, `end`                               | RFC 3339 times with the request's or the hours' time zone.             |
| `attendees`                                  | Invitees. A booking claim has none until it wins.                      |
| `transparency`                               | `opaque` for bookings, so free/busy counts them.                       |
| `status`                                     | `cancelled` once deleted.                                              |
| `extendedProperties.private.leywayRequest`   | The workflow event that created it, so a retry finds its own event.    |
| `extendedProperties.private.bookingEmailKey` | The visitor's `emailKey`, on booking events only.                      |
| `conferenceData.createRequest`               | Asks Google for a Meet conference; `requestId` is the workflow event.  |
| `hangoutLink`, `htmlLink`                    | The Meet link and the event's Google Calendar page, read into results. |

Every call goes through `calendar(action, input)` in `automations/google-calendar.js`, which runs
`integrations.execute` with `googlecalendar.<action>` on the installation's connection. Google's
HTTP status reaches it only in the error message, as `provider_error (HTTP 404)`: 429, 5xx, and
gateway failures throw an error the step retries; any other status ends the run, carrying the status
in `googleStatus`.

### Requests and runs

| Source                     | Type                                     | Payload                                                                                             | Run                                |
| -------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `google-meet`              | `appointment.schedule_requested`         | `calendarId`, `summary`, `description`, `start`, `end`, `timeZone`, `attendeeEmails`, `sendUpdates` | `google-meet-schedule-<eventId>`   |
| `google-meet`              | `appointment.reschedule_requested`       | `calendarId`, `calendarEventId`, `start`, `end`, `timeZone`, `sendUpdates`                          | `google-meet-reschedule-<eventId>` |
| `google-meet`              | `appointment.attendees_update_requested` | `calendarId`, `calendarEventId`, `addEmails`, `removeEmails`, `sendUpdates`                         | `google-meet-attendees-<eventId>`  |
| `google-meet`              | `appointment.cancel_requested`           | `calendarId`, `calendarEventId`, `sendUpdates`                                                      | `google-meet-cancel-<eventId>`     |
| `site:<root>/booking.site` | `booking.requested`                      | `emailKey`, `firstName`, `lastName`, `company`, `email`, `description`, `startsAt`                  | `google-meet-booking-<eventId>`    |
| schedule `0 * * * *` (UTC) | —                                        | —                                                                                                   | `google-meet-slots-<eventId>`      |

A run's output is its result:

- **Schedule, reschedule, attendees:** the appointment as Google holds it: `calendarId`,
  `calendarEventId`, `status`, `meetUrl`, `eventUrl`, `startsAt`, `endsAt` (milliseconds since the
  epoch), `attendeeEmails`.
- **Cancel:** `calendarId` and `calendarEventId`.
- **Booking:** the answer it fires as `booking.answered`, with the `calendarEventId`.
- **Sync:** `{ slots, forgotten }`, counts for monitoring.

`booking.requested` carries the visitor's details, which the booking workflow needs; the site fires
it and never reads it back.

## Access patterns

| Component                               | Reads                                                       | Writes                                                             |
| --------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------ |
| Install workflow                        | `integrations.discover`, `integrations.get`                 | Installation settings                                              |
| Schedule, reschedule, attendees, cancel | Installation settings; Google events                        | Google events                                                      |
| Booking workflow                        | Settings, hours; Google events in the slot and by email key | Google events; `emails/<emailKey>`; fires `slot_taken`, `answered` |
| Sync workflow                           | Settings, hours, every `emails/*`; Google events, free/busy | `emails/*` (update, delete); fires `slots_published`               |
| Site Worker (public)                    | Event state of the package's `booking.*` (SQL, read-only)   | Fires `booking.requested`; never writes the store or Google        |
| Agent (skill)                           | Installation, runs                                          | `hours`; fires `google-meet` requests; triggers the sync           |

### Booking a slot

Runs take no lock. Each claims its slot with an event that invites no one, then keeps it only if no
earlier claim holds the slot or the visitor's email.

```mermaid
sequenceDiagram
  autonumber
  participant V as Visitor's page
  participant W as Site Worker
  participant S as Event state
  participant B as Booking workflow
  participant St as Store
  participant G as Google Calendar

  V->>W: POST /api/bookings
  W->>S: latest slots_published, slot_taken since then
  W-->>V: 409 slot_taken when the start is not bookable
  W->>B: fire booking.requested (202, requestId)
  B->>St: read hours
  B->>St: mark the claim (a rerun that finds the mark looks up its event by leywayRequest)
  B->>G: create_event, no attendees, sendUpdates none, private bookingEmailKey and leywayRequest
  B->>St: delete the claim's mark
  B->>G: list_events in the slot, and by bookingEmailKey from now
  alt an earlier claim holds the slot or the email
    B->>G: delete_event, sendUpdates none
  else this claim is first
    B->>S: fire booking.slot_taken
    B->>G: patch_event attendees = visitor, sendUpdates all
    B->>G: get_event until the Meet link exists
    B->>St: set emails/EMAIL_KEY
  end
  B->>S: fire booking.answered (also failed, when the run errors)
  V->>W: GET /api/bookings/REQUEST_ID (polls)
  W->>S: booking.answered for the request
```

"Earlier" means an earlier `created`, the event ID breaking ties, so two claims that see each other
agree which won. Free (`transparent`) events never block a slot. A claim that loses to one rival may
already have made another lose, so in rare races nobody books and the visitor asks again; no slot or
email is ever booked twice. The page tells a visitor that an address has a call only through the
workflow's answer to their own request, so it reveals no one's bookings up front.

### Refreshing slots and reconciling bookings

```mermaid
sequenceDiagram
  autonumber
  participant T as Hourly schedule, or the agent's triggerNow
  participant Y as Sync workflow
  participant St as Store
  participant G as Google Calendar
  participant S as Event state

  T->>Y: start
  Y->>St: read hours
  loop each emails/* record
    Y->>G: get_event
    alt gone, cancelled, not the visitor's, or over
      Y->>St: delete the record
    else moved
      Y->>St: set the record's new startsAt and endsAt
    end
  end
  Y->>G: free_busy_query from now to daysAhead + 1 days, noting when it asked
  Y->>S: fire slots_published, dated when it asked
```

Records are read one at a time, which keeps the refresh within Google's rate limits; bookings end
within `daysAhead` days, so they stay few (the sync reads at most 500).

### What the site shows between refreshes

The Worker computes bookable slots on each request: the latest `slots_published`, less every start a
`slot_taken` fired after it holds, less starts within the published `noticeHours` of now: slots
published up to an hour ago may have come within the notice since. The booking workflow checks the
notice again against the request's time. Starts taken before the slots were published were busy in
Google already. Dating the published slots when the sync asked Google, not when it fired, covers a
booking made while the sync ran. So:

- **A booking on the page** hides its slot as soon as it wins, before any refresh.
- **An event added in Google Calendar** hides its slots at the next refresh, within the hour. A
  visitor who picks such a slot meanwhile loses to it in the booking workflow, which checks the
  calendar itself.
- **New opening hours** take effect when the agent triggers the sync, right after storing them.
- **A booking cancelled in Google** frees its slot at the next refresh.

## Queries

Every read and write the package performs, as the code runs it.

### Site Worker: SQL over event state

The public Worker (`booking.site/worker.js`) reads with `env.DATA.sql`, which runs one `SELECT` over
the copy of the workspace's automation data that sites read. Each `${value}` binds as a parameter.
These are its only three queries:

```sql
-- GET /api/slots and POST /api/bookings: the latest published slots.
SELECT payload ->> '$.timeZone' AS timeZone,
    payload ->> '$.slotMinutes' AS slotMinutes, payload ->> '$.noticeHours' AS noticeHours,
    payload ->> '$.slots' AS slots, occurredAt
  FROM event_state
  WHERE source = ${"package:system#google-meet-appointments"} AND eventType = ${"booking.slots_published"}
  ORDER BY occurredAt DESC LIMIT 1

-- GET /api/slots and POST /api/bookings: starts taken since those slots were published.
SELECT payload ->> '$.startsAt' AS startsAt FROM event_state
  WHERE source = ${"package:system#google-meet-appointments"} AND eventType = ${"booking.slot_taken"}
    AND occurredAt > ${published.occurredAt}

-- GET /api/bookings/<requestId>: how the visitor's request went.
SELECT payload ->> '$.outcome' AS outcome,
    payload ->> '$.startsAt' AS startsAt, payload ->> '$.endsAt' AS endsAt,
    payload ->> '$.meetUrl' AS meetUrl
  FROM event_state
  WHERE source = ${"package:system#google-meet-appointments"} AND eventType = ${"booking.answered"} AND key = ${requestId}
```

What each route returns to the visitor:

| Route                    | Returns                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| `GET /api/slots`         | `timeZone`, `slotMinutes`, and the bookable starts.                                               |
| `POST /api/bookings`     | `slot_taken`, a validation error, or a `requestId`.                                               |
| `GET /api/bookings/<id>` | `pending`, `failed`, `slot_taken`, `email_has_booking`, or `booked` with its times and Meet link. |

The queries name a fixed source and fixed types; a visitor supplies only the request ID, which binds
as a value. Nothing a visitor sends becomes SQL, and none of these rows holds a visitor's details.

**What the binding allows, beyond these queries.** `env.DATA.sql` is not limited to these event
types: any `SELECT` over the page relations runs, so a Worker could read every store key, every
run's input and output (a booking run's input holds the visitor's name, email, and notes), every
event's payload, and the workspace's connections, agents, and routes. Only the Worker's own code
keeps it to the three queries above, and building the site requires read permission on all of that
data. A site data declaration, naming the event source and types a site reads, would let the
platform enforce what this package keeps to.

### Workflows: store calls

| Call                                                                | Where                                | Purpose                                |
| ------------------------------------------------------------------- | ------------------------------------ | -------------------------------------- |
| `store.get({ key: "google-meet/booking/hours" })`                   | `readBookingHours`, booking and sync | The opening hours.                     |
| `store.list({ prefix: "google-meet/booking/emails/", limit: 500 })` | Sync, `reconcile bookings`           | Every booking to reconcile.            |
| `store.set({ key: "google-meet/booking/emails/<emailKey>", … })`    | Booking, `record the booking`; sync  | A new booking, or a moved one's times. |
| `store.delete({ key: "google-meet/booking/emails/<emailKey>" })`    | Sync, `reconcile bookings`           | A booking that is over or gone.        |
| `store.get({ key: "google-meet/booking/claims/<requestId>" })`      | Booking, `claim the slot`            | Whether this is a rerun.               |
| `store.set({ key: "google-meet/booking/claims/<requestId>", … })`   | Booking, `claim the slot`            | Before the first create.               |
| `store.delete({ key: "google-meet/booking/claims/<requestId>" })`   | Booking, `check for earlier claims`  | The claim is saved.                    |

Every `store.set` carries `description` and `category: ["google-meet", "booking"]`.

### Workflows: events fired

```js
// Sync: the free slots, dated when it asked Google for the busy times.
events.fire({
  source: "package:system#google-meet-appointments",
  eventType: "booking.slots_published",
  payload: { calendarId, timeZone, slotMinutes, noticeHours, slots },
  idempotencyKey: `booking.slots_published:${runEventId}`,
  occurredAt: busyTimesReadAt,
});

// Booking workflow: a start it won, before inviting the visitor.
events.fire({
  source: "package:system#google-meet-appointments",
  eventType: "booking.slot_taken",
  payload: { startsAt },
  idempotencyKey: `booking.slot_taken:${requestId}`,
});

// Booking workflow: how the request went, also when the run fails.
events.fire({
  source: "package:system#google-meet-appointments",
  eventType: "booking.answered",
  payload: { requestId, outcome, startsAt, endsAt, meetUrl },
  idempotencyKey: `booking.answered:${requestId}`,
});
```

### Workflows: Google Calendar lookups

Reads through `calendar(action, input)`, with the installation's connection:

```js
// A retried create finds the event its request already made: always for a schedule, and for a
// booking claim only on a rerun that finds the claim's mark.
calendar("list_events", {
  calendarId,
  timeMin: startsAt - 1 day,
  timeMax: startsAt + 1 day,
  singleEvents: true,
  privateExtendedProperty: `leywayRequest=${requestId}`,
});

// Booking check: every event in the slot, then every event of this email from now on.
calendar("list_events", { calendarId, timeMin: slotStart, timeMax: slotEnd, singleEvents: true, maxResults: 250 });
calendar("list_events", {
  calendarId,
  timeMin: now,
  privateExtendedProperty: `bookingEmailKey=${emailKey}`,
  singleEvents: true,
  maxResults: 250,
});

// One event: the Meet link, a booking's current times, an attendee change's current list.
calendar("get_event", { calendarId, eventId });

// Sync: when the calendar is busy, from now to daysAhead + 1 days.
calendar("free_busy_query", { timeMin: now, timeMax: now + (daysAhead + 1) days, items: [{ id: calendarId }] });
```

Writes: `create_event` (schedule, booking claim), `patch_event` (reschedule, attendees, inviting the
booking's visitor), and `delete_event` (cancel, releasing a losing claim). Their inputs are in the
data models above.

## Retries and idempotency

| Write            | How a retry stays safe                                                                                                            |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `create_event`   | Looks up `leywayRequest = <eventId>` first; Google chooses IDs, so retries need it. A booking claim looks only after its mark.    |
| `patch_event`    | Same target and body each time.                                                                                                   |
| `delete_event`   | The connector answers success for an event already gone.                                                                          |
| Attendee changes | Read then write in one step; the connector cannot make the write conditional, so an attendee someone adds in between can be lost. |
| Store writes     | Whole values by key; the same step writes the same value again.                                                                   |
| Events fired     | Each carries an idempotency key, so a step retried after a lost answer fires nothing more.                                        |

Calendar steps retry five times with exponential backoff from 10 seconds (`CALENDAR_STEP_RETRIES`).
An error named `NonRetryableError` ends the run at once.
