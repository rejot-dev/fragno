# Google Meet appointments: data and access patterns

How the package keeps its calendar data: what each record looks like, where it lives, and which part
of the package reads or writes it, when. Paths are relative to `versions/1.0.0/`.

## Where data lives

```mermaid
flowchart LR
  subgraph Google["Google Calendar (through the connector)"]
    EV["Events<br/>source of truth for appointments"]
  end
  subgraph Store["Workspace store (kv_store)"]
    H["google-meet/booking/hours"]
    S["google-meet/booking/slots"]
    B["google-meet/booking/emails/EMAIL_KEY"]
  end
  subgraph Install["Package installation"]
    C["settings.calendarConnectionId"]
  end
  subgraph Automations["Automations"]
    E["Events: google-meet/*, site:…/booking.site"]
    R["Runs: google-meet-*-EVENT_ID"]
  end
```

| Data                       | Owner and source of truth   | Lifetime                              |
| -------------------------- | --------------------------- | ------------------------------------- |
| Calendar events            | Google Calendar             | Until deleted or cancelled in Google  |
| Opening hours              | Store, written by the agent | Until the person changes them         |
| Free slots                 | Store, derived by the sync  | Replaced on every sync                |
| Bookings by email          | Store, a cache of Google    | Until the call ends or its event goes |
| Calendar connection        | Installation settings       | Until the package is installed again  |
| Requests and their results | Automation events and runs  | As Automations keeps events and runs  |

Google Calendar is the source of truth for appointments. The store keeps only what the public site
must read without calling Google, and the sync brings it back in line with Google.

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

### Store: `google-meet/booking/slots`

```json
{ "timeZone": "Europe/Amsterdam", "slotMinutes": 30, "slots": [1797408000000, 1797409800000] }
```

`slots` are start instants in milliseconds since the epoch: the opening hours' slots, from now plus
`noticeHours` to `daysAhead` days ahead, less every slot that overlaps a busy time.

- **Written** only by `automations/sync-booking-slots.workflow.js`, replacing the whole value.
- **Read** by the site's Worker (`booking.site/worker.js`) with `env.DATA.sql` on `kv_store`, on
  every `GET /api/slots` and `POST /api/bookings`.

### Store: `google-meet/booking/emails/<emailKey>`

```json
{ "calendarEventId": "abc123", "startsAt": 1797408000000, "endsAt": 1797409800000 }
```

`emailKey` is the SHA-256 of the visitor's email address in lowercase, in hex. One record per email
holds that visitor's latest booking, so the store names no visitor in its keys.

- **Written** by `automations/book-appointment.workflow.js` (step `record the booking`) after it has
  invited the visitor.
- **Updated or deleted** by the sync (step `reconcile bookings`): it reads each record's event from
  Google, records its current times when someone moved it, and deletes the record when the event is
  gone, cancelled, no longer the visitor's, or over.
- **Read** by the Worker: all records, to hide booked starts from the slots, and one, by key, to
  refuse an email that already has a call ahead.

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

### Events and runs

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
- **Booking:** `{ outcome: "booked", calendarEventId, startsAt, endsAt, meetUrl }`, or
  `{ outcome: "slot_taken" }` or `{ outcome: "email_has_booking" }`.
- **Sync:** `{ slots, forgotten }`, counts for monitoring.

The site's Worker reads a booking run's status and output from the `runs` relation by its instance
ID, to answer `GET /api/bookings/<requestId>`.

## Access patterns

| Component                               | Reads                                                       | Writes                                                      |
| --------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------- |
| Install workflow                        | `integrations.discover`, `integrations.get`                 | Installation settings                                       |
| Schedule, reschedule, attendees, cancel | Installation settings; Google events                        | Google events                                               |
| Booking workflow                        | Settings, hours; Google events in the slot and by email key | Google events; `emails/<emailKey>`                          |
| Sync workflow                           | Settings, hours, every `emails/*`; Google events, free/busy | `emails/*` (update, delete); `slots`                        |
| Site Worker (public)                    | `slots`, `emails/*`, booking runs (SQL, read-only)          | Fires `booking.requested`; never writes the store or Google |
| Agent (skill)                           | Installation, runs                                          | `hours`; fires `google-meet` requests; triggers the sync    |

The public Worker writes nothing but events: everything a visitor causes passes through the booking
route, which acts with the route's grants on the installation's connection only.

### Booking a slot

Runs take no lock. Each claims its slot with an event that invites no one, then keeps it only if no
earlier claim holds the slot or the visitor's email.

```mermaid
sequenceDiagram
  autonumber
  participant V as Visitor's page
  participant W as Site Worker
  participant St as Store
  participant B as Booking workflow
  participant G as Google Calendar

  V->>W: POST /api/bookings
  W->>St: read slots and emails/EMAIL_KEY
  W-->>V: 409 slot_taken or email_has_booking (fast refusal)
  W->>B: fire booking.requested (202, requestId)
  B->>St: read hours
  B->>G: list_events by leywayRequest (a retry finds its claim)
  B->>G: create_event, no attendees, sendUpdates none, private bookingEmailKey and leywayRequest
  B->>G: list_events in the slot, and by bookingEmailKey from now
  alt an earlier claim holds the slot or the email
    B->>G: delete_event, sendUpdates none
    B-->>V: run output slot_taken or email_has_booking
  else this claim is first
    B->>G: patch_event attendees = visitor, sendUpdates all
    B->>G: get_event until the Meet link exists
    B->>St: set emails/EMAIL_KEY
    B-->>V: run output booked, with the Meet link
  end
  V->>W: GET /api/bookings/REQUEST_ID (polls)
  W->>St: read the run from runs
```

"Earlier" means an earlier `created`, the event ID breaking ties, so two claims that see each other
agree which won. Free (`transparent`) events never block a slot. A claim that loses to one rival may
already have made another lose, so in rare races nobody books and the visitor asks again; no slot or
email is ever booked twice.

### Refreshing slots and reconciling bookings

```mermaid
sequenceDiagram
  autonumber
  participant T as Hourly schedule, or the agent's triggerNow
  participant Y as Sync workflow
  participant St as Store
  participant G as Google Calendar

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
  Y->>G: free_busy_query from now to daysAhead + 1 days
  Y->>St: set slots = opening hours less busy times
```

Records are read one at a time, which keeps the refresh within Google's rate limits; bookings end
within `daysAhead` days, so they stay few (the sync reads at most 500).

### What the site shows between refreshes

The Worker computes bookable slots on each request: the last published `slots`, less any start an
`emails/*` record holds, less starts that have begun. So:

- **A booking on the page** hides its slot as soon as its record is written, before any refresh.
- **An event added in Google Calendar** hides its slots at the next refresh, within the hour. A
  visitor who picks such a slot meanwhile loses to it in the booking workflow, which checks the
  calendar itself.
- **New opening hours** take effect when the agent triggers the sync, right after storing them.
- **A booking moved or cancelled in Google** is reconciled at the next refresh.

## Retries and idempotency

| Write            | How a retry stays safe                                                                                                            |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `create_event`   | Looks up `leywayRequest = <eventId>` first; Google chooses IDs, so retries need it.                                               |
| `patch_event`    | Same target and body each time.                                                                                                   |
| `delete_event`   | The connector answers success for an event already gone.                                                                          |
| Attendee changes | Read then write in one step; the connector cannot make the write conditional, so an attendee someone adds in between can be lost. |
| Store writes     | Whole values by key; the same step writes the same value again.                                                                   |

Calendar steps retry five times with exponential backoff from 10 seconds (`CALENDAR_STEP_RETRIES`).
An error named `NonRetryableError` ends the run at once.
