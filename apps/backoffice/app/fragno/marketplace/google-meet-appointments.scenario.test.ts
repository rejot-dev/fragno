import { assert, expect, test } from "vitest";

import { packagesInstallResultSchema } from "@leyway/api/v0/marketplace";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import {
  createBackofficeSystemExecution,
  createBackofficeUserExecution,
} from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import {
  backofficeFiles,
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { createInteractiveBashHost } from "@/fragno/runtime-tools/automation-host";
import { createCodemodeRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";

import { ApiObject } from "../../../workers/api-object";

const ORG_SCOPE = { kind: "org", orgId: "org-1", jurisdiction: null } as const;
const OWNER_ID = "user-1";
const LISTING_ID = "system#google-meet-appointments";
const INSTALLATION_ROOT = "/workspace/google-meet";
const SITE_PATH = `${INSTALLATION_ROOT}/booking.site`;
const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const EVENTS_PATH = "/calendar/v3/calendars/primary/events";
const MEET_URL = "https://meet.google.com/abc-defg-hij";

type CalendarEvent = {
  id: string;
  status: "confirmed" | "cancelled";
  etag: string;
  created: string;
  transparency?: "opaque" | "transparent";
  htmlLink: string;
  hangoutLink?: string;
  summary: string;
  description: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  attendees?: { email: string; responseStatus?: string }[];
  extendedProperties?: { private: Record<string, string> };
  // Google answers the creation request until the conference exists, then only the conference.
  conferenceData:
    | { createRequest: { status: { statusCode: "pending" } } }
    | { conferenceId: string };
};

/**
 * Google Calendar as the workflows use it. Its first insert answers 503 after storing the event, as
 * when an answer is lost, and Meet conferences finish after the insert answers. Like Google, it
 * keeps a deleted event as cancelled, under an ID no insert may take again, and lists only
 * uncancelled events.
 */
function createGoogleCalendar() {
  const events = new Map<string, CalendarEvent>();
  const requests: string[] = [];
  let version = 0;
  let loseNextInsertAnswer = true;

  function save(event: Omit<CalendarEvent, "etag">) {
    const saved = { ...event, etag: `"${++version}"` };
    events.set(event.id, saved);
    return saved;
  }

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert(url.href.startsWith(CALENDAR_API), `Unexpected request to ${url.href}`);
    assert(request.headers.get("authorization") === "Bearer google-token");
    requests.push(`${request.method} ${url.pathname}${url.search}`);

    if (request.method === "POST" && url.pathname === "/calendar/v3/freeBusy") {
      const { timeMin, timeMax } = (await request.json()) as { timeMin: string; timeMax: string };
      const busy = [...events.values()]
        .filter(
          (event) =>
            event.status === "confirmed" &&
            Date.parse(event.start.dateTime) < Date.parse(timeMax) &&
            Date.parse(event.end.dateTime) > Date.parse(timeMin),
        )
        .map((event) => ({ start: event.start.dateTime, end: event.end.dateTime }));
      return Response.json({ calendars: { primary: { busy } } });
    }

    if (request.method === "GET" && url.pathname === EVENTS_PATH) {
      const timeMin = Date.parse(url.searchParams.get("timeMin") ?? "");
      const timeMax = Date.parse(url.searchParams.get("timeMax") ?? "9999-12-31T00:00:00Z");
      const property = url.searchParams.get("privateExtendedProperty")?.split("=");
      const items = [...events.values()].filter(
        (event) =>
          event.status === "confirmed" &&
          Date.parse(event.start.dateTime) < timeMax &&
          Date.parse(event.end.dateTime) > timeMin &&
          (property === undefined ||
            event.extendedProperties?.private[property[0]!] === property[1]),
      );
      return Response.json({ items });
    }

    if (request.method === "POST" && url.pathname === EVENTS_PATH) {
      assert(url.searchParams.get("conferenceDataVersion") === "1");
      const body = (await request.json()) as Omit<CalendarEvent, "etag" | "status" | "created">;
      if (events.has(body.id)) {
        return Response.json(
          { error: { message: "The requested identifier already exists." } },
          { status: 409 },
        );
      }
      const event = save({
        ...body,
        status: "confirmed",
        // Google stamps each event when it stores it; here one second apart.
        created: new Date(Date.UTC(2026, 0, 1) + version * 1000).toISOString(),
        htmlLink: `https://calendar.google.com/event?eid=${body.id}`,
        conferenceData: { createRequest: { status: { statusCode: "pending" } } },
      });
      if (loseNextInsertAnswer) {
        loseNextInsertAnswer = false;
        return Response.json({ error: { message: "Backend Error" } }, { status: 503 });
      }
      return Response.json(event);
    }

    const id = decodeURIComponent(url.pathname.slice(`${EVENTS_PATH}/`.length));
    const event = events.get(id);
    if (!event) {
      return Response.json({ error: { message: "Not Found" } }, { status: 404 });
    }
    switch (request.method) {
      case "GET": {
        // A pending conference is ready by the time anyone looks again.
        if ("createRequest" in event.conferenceData) {
          save({
            ...event,
            hangoutLink: MEET_URL,
            conferenceData: { conferenceId: "abc-defg-hij" },
          });
        }
        return Response.json(event);
      }
      case "PATCH": {
        const ifMatch = request.headers.get("if-match");
        if (ifMatch !== null && ifMatch !== event.etag) {
          return Response.json({ error: { message: "Precondition Failed" } }, { status: 412 });
        }
        const { conferenceData: _, ...patch } = (await request.json()) as Partial<CalendarEvent>;
        return Response.json(save({ ...event, ...patch }));
      }
      case "DELETE":
        if (event.status === "cancelled") {
          return Response.json(
            { error: { message: "Resource has been deleted" } },
            { status: 410 },
          );
        }
        save({ ...event, status: "cancelled" });
        return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected ${request.method} ${url.pathname}`);
  };

  return {
    requests,
    fetch,
    all: () => [...events.values()],
    confirmed: () => [...events.values()].filter((event) => event.status === "confirmed"),
    event: (calendarEventId: string) => events.get(calendarEventId),
  };
}

function scenarioObjects(google: ReturnType<typeof createGoogleCalendar>) {
  return {
    ...allLocalObjects,
    API: (input: ConstructorParameters<typeof ApiObject>[0]) =>
      new ApiObject({ ...input, fetch: google.fetch }),
  };
}

async function shellFor(
  ctx: BackofficeScenarioContext,
  execution: Parameters<typeof createCodemodeRouteBackedRuntimeContext>[0]["execution"],
) {
  const context = createCodemodeRouteBackedRuntimeContext({
    emitter: { kind: "caller" },
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    execution,
  });
  return (await createInteractiveBashHost({ context })).bash;
}

async function publishPackage(ctx: BackofficeScenarioContext) {
  await ctx.runtime.objects.automations.singleton().commands.requestStaticMarketplacePublications();
}

/** Connects Google Calendar with a token and installs the package, approving what it declares. */
async function connectAndInstall(ctx: BackofficeScenarioContext) {
  await ctx.runCodemode({
    scope: ORG_SCOPE,
    code: `async () => await integrations.setup({ kind: "input", connectionId: "api#google-calendar", input: { type: "bearer", name: "Google Calendar", baseUrl: ${JSON.stringify(CALENDAR_API)}, token: "google-token" } })`,
  });
  const bash = await shellFor(ctx, createBackofficeSystemExecution(ORG_SCOPE));
  const installed = await bash.exec(
    `packages.install --listing-id '${LISTING_ID}' --version 1.0.0 --installation-root ${INSTALLATION_ROOT} --permission connections.read --permission integrations.execute --permission store.read --permission store.modify --format json`,
  );
  assert(installed.exitCode === 0, installed.stderr);
  packagesInstallResultSchema.parse(JSON.parse(installed.stdout));
}

/** The owner asks for a change, as an agent acting for them would; answers the run it starts. */
async function request(
  ctx: BackofficeScenarioContext,
  change: { eventType: string; instance: string; payload: Record<string, unknown> },
) {
  const bash = await shellFor(
    ctx,
    createBackofficeUserExecution({ scope: ORG_SCOPE, userId: OWNER_ID }),
  );
  const fired = await bash.exec(
    `events.fire --source google-meet --event-type ${change.eventType} --payload-json '${JSON.stringify(change.payload)}' --format json`,
  );
  assert(fired.exitCode === 0, fired.stderr);
  const { eventId } = JSON.parse(fired.stdout) as { eventId: string };
  return `google-meet-${change.instance}-${eventId}`;
}

async function readRun(ctx: BackofficeScenarioContext, instanceId: string) {
  const run = await ctx.runCodemode({
    scope: ORG_SCOPE,
    code: `async () => (await workflow.getInstance({ instanceId: ${JSON.stringify(instanceId)} })).details`,
  });
  return run.result as { status: string; output: unknown; error: { message: string } };
}

/** The fields the booking site's routes answer with; each route answers some. */
type BookingSiteAnswer = {
  timeZone: string;
  slotMinutes: number;
  slots: number[];
  requestId: string;
  outcome: string;
  startsAt: number;
  endsAt: number;
  meetUrl: string;
};

/**
 * A visitor's request to the booking site, whose events fire as theirs do. The site reads a copy of
 * the scope's data that follows it within moments, so reads after a change poll; `json` is null
 * while the copy is first made.
 */
async function visit(
  ctx: BackofficeScenarioContext,
  url: string,
  body: Record<string, unknown> | null = null,
) {
  const run = await ctx.runCodemode({
    scope: ORG_SCOPE,
    code: `async () => await artifacts.requestSite(${JSON.stringify({
      path: SITE_PATH,
      url,
      ...(body === null
        ? {}
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
            fire: true,
          }),
    })})`,
  });
  const response = run.result as { status: number; body: { text: string } | null };
  assert(response.body !== null && "text" in response.body, JSON.stringify(response));
  return {
    status: response.status,
    json: response.status === 503 ? null : (JSON.parse(response.body.text) as BookingSiteAnswer),
  };
}

test("a member schedules, moves, re-invites, and cancels a Google Meet appointment through the installed workflows", async () => {
  const google = createGoogleCalendar();
  await runBackofficeScenario(
    defineBackofficeScenario<{ run: string; calendarEventId: string }>({
      objects: scenarioObjects(google),
      name: "Google Meet appointments run through the package's routes",
      // Routes run the workflow files the package installed.
      files: backofficeFiles.workspace(),
      // Moving an appointment Google does not know errors, as it should.
      options: { allowErroredWorkflows: true },
      vars: () => ({ run: "", calendarEventId: "" }),
      setup: ({ given }) => [
        given.organization.exists({ id: ORG_SCOPE.orgId, name: "Ada Clinic" }),
      ],
      steps: ({ when, then, runner }) => [
        then.assert("publish the package", publishPackage),
        runner.drain(),
        then.assert("connect Google Calendar and install the package", connectAndInstall),
        runner.drain(),
        then.assert("the owner asks for an appointment", async (ctx) => {
          ctx.vars.run = await request(ctx, {
            eventType: "appointment.schedule_requested",
            instance: "schedule",
            payload: {
              calendarId: "primary",
              summary: "Intake call",
              description: "First consultation.",
              start: "2027-01-12T10:00:00+01:00",
              end: "2027-01-12T10:30:00+01:00",
              timeZone: "Europe/Amsterdam",
              attendeeEmails: ["client@example.com"],
              sendUpdates: "all",
            },
          });
        }),
        runner.drain(),
        // Google stored the event but its answer was lost; the step retries after its delay.
        when.time.advance("10 seconds"),
        runner.drain(),
        then.assert("one appointment exists, and the run answers its Meet link", async (ctx) => {
          const [event, ...others] = google.confirmed();
          assert(event !== undefined && others.length === 0, "one appointment");
          ctx.vars.calendarEventId = event.id;
          const run = await readRun(ctx, ctx.vars.run);
          assert(run.status === "complete", JSON.stringify(run));
          expect(run.output).toEqual({
            calendarId: "primary",
            calendarEventId: event.id,
            status: "confirmed",
            meetUrl: MEET_URL,
            eventUrl: `https://calendar.google.com/event?eid=${event.id}`,
            startsAt: Date.parse("2027-01-12T09:00:00Z"),
            endsAt: Date.parse("2027-01-12T09:30:00Z"),
            attendeeEmails: ["client@example.com"],
          });
        }),
        then.assert("the owner moves it a day later", async (ctx) => {
          ctx.vars.run = await request(ctx, {
            eventType: "appointment.reschedule_requested",
            instance: "reschedule",
            payload: {
              calendarId: "primary",
              calendarEventId: ctx.vars.calendarEventId,
              start: "2027-01-13T14:00:00+01:00",
              end: "2027-01-13T14:30:00+01:00",
              timeZone: "Europe/Amsterdam",
              sendUpdates: "none",
            },
          });
        }),
        runner.drain(),
        then.assert("the appointment moved without notifying anyone", async (ctx) => {
          expect(await readRun(ctx, ctx.vars.run)).toMatchObject({
            status: "complete",
            output: { startsAt: Date.parse("2027-01-13T13:00:00Z") },
          });
          expect(google.requests.at(-1)).toBe(
            `PATCH ${EVENTS_PATH}/${ctx.vars.calendarEventId}?sendUpdates=none`,
          );
        }),
        then.assert("the owner invites a colleague in the client's place", async (ctx) => {
          google.event(ctx.vars.calendarEventId)!.attendees![0]!.responseStatus = "accepted";
          ctx.vars.run = await request(ctx, {
            eventType: "appointment.attendees_update_requested",
            instance: "attendees",
            payload: {
              calendarId: "primary",
              calendarEventId: ctx.vars.calendarEventId,
              addEmails: ["colleague@example.com", "Client@Example.com"],
              removeEmails: [],
              sendUpdates: "all",
            },
          });
        }),
        runner.drain(),
        then.assert("existing attendees keep their responses", async (ctx) => {
          expect(await readRun(ctx, ctx.vars.run)).toMatchObject({
            status: "complete",
            output: { attendeeEmails: ["client@example.com", "colleague@example.com"] },
          });
          expect(google.event(ctx.vars.calendarEventId)?.attendees).toEqual([
            { email: "client@example.com", responseStatus: "accepted" },
            { email: "colleague@example.com" },
          ]);
          ctx.vars.run = await request(ctx, {
            eventType: "appointment.attendees_update_requested",
            instance: "attendees",
            payload: {
              calendarId: "primary",
              calendarEventId: ctx.vars.calendarEventId,
              addEmails: [],
              removeEmails: ["CLIENT@example.com"],
              sendUpdates: "all",
            },
          });
        }),
        runner.drain(),
        then.assert("the client is off the appointment", async (ctx) => {
          expect(await readRun(ctx, ctx.vars.run)).toMatchObject({
            status: "complete",
            output: { attendeeEmails: ["colleague@example.com"] },
          });
          ctx.vars.run = await request(ctx, {
            eventType: "appointment.cancel_requested",
            instance: "cancel",
            payload: {
              calendarId: "primary",
              calendarEventId: ctx.vars.calendarEventId,
              sendUpdates: "all",
            },
          });
        }),
        runner.drain(),
        then.assert("the appointment is cancelled", async (ctx) => {
          expect(await readRun(ctx, ctx.vars.run)).toEqual(
            expect.objectContaining({
              status: "complete",
              output: { calendarId: "primary", calendarEventId: ctx.vars.calendarEventId },
            }),
          );
          assert(google.event(ctx.vars.calendarEventId)?.status === "cancelled");
          ctx.vars.run = await request(ctx, {
            eventType: "appointment.reschedule_requested",
            instance: "reschedule",
            payload: {
              calendarId: "primary",
              calendarEventId: "unknownevent",
              start: "2027-01-14T14:00:00+01:00",
              end: "2027-01-14T14:30:00+01:00",
              timeZone: "Europe/Amsterdam",
              sendUpdates: "all",
            },
          });
        }),
        runner.drain(),
        then.assert(
          "moving an appointment Google does not know fails with its answer, untried again",
          async (ctx) => {
            expect(await readRun(ctx, ctx.vars.run)).toMatchObject({
              status: "errored",
              error: { message: "Google Calendar answered 404: Not Found" },
            });
            expect(
              google.requests.filter((line) => line.startsWith(`PATCH ${EVENTS_PATH}/`)),
            ).toHaveLength(4);
          },
        ),
      ],
    }),
  );
}, 60_000);

test("visitors book free slots on the booking site, one upcoming call per email", async () => {
  const google = createGoogleCalendar();
  const visitor = (firstName: string, email: string) => ({
    firstName,
    lastName: "Lovelace",
    company: "",
    email,
    description: "",
  });
  const ada = { ...visitor("Ada", "Ada@Example.com"), description: "Pricing for our team." };
  const statusOf = async (ctx: BackofficeScenarioContext, requestId: string) =>
    (await visit(ctx, `/api/bookings/${requestId}`)).json;
  /** Asks for each slot in one go, before any booking run starts; answers the requests' IDs. */
  const askAtOnce = async (
    ctx: BackofficeScenarioContext,
    asks: (readonly [ReturnType<typeof visitor>, number])[],
  ) => {
    const requests = [];
    for (const [who, startsAt] of asks) {
      const { status, json } = await visit(ctx, "/api/bookings", { ...who, startsAt });
      assert(status === 202 && json !== null, JSON.stringify(json));
      requests.push(json.requestId as string);
    }
    return requests;
  };
  const outcomes = async (ctx: BackofficeScenarioContext, requests: string[]) =>
    (await Promise.all(requests.map(async (id) => (await statusOf(ctx, id))?.outcome))).sort(
      (a, b) => String(a).localeCompare(String(b)),
    );
  await runBackofficeScenario(
    defineBackofficeScenario<{ slots: number[]; requests: string[] }>({
      objects: scenarioObjects(google),
      env: { SITES_ENABLED: "true" },
      name: "Visitors book Google Meet calls through the package's booking site",
      files: backofficeFiles.workspace(),
      vars: () => ({ slots: [], requests: [] }),
      setup: ({ given }) => [
        given.organization.exists({ id: ORG_SCOPE.orgId, name: "Ada Clinic" }),
      ],
      steps: ({ when, then, runner }) => [
        then.assert("publish the package", publishPackage),
        runner.drain(),
        then.assert("connect Google Calendar and install the package", connectAndInstall),
        runner.drain(),
        then.assert("the owner sets opening hours and builds the public site", async (ctx) => {
          const open = [{ start: "09:00", end: "17:00" }];
          const hours = {
            calendarId: "primary",
            title: "Intro call",
            timeZone: "Europe/Amsterdam",
            slotMinutes: 30,
            noticeHours: 0,
            daysAhead: 7,
            weeklyHours: Object.fromEntries(
              ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map(
                (day) => [day, open],
              ),
            ),
          };
          const built = await ctx.runCodemode({
            scope: ORG_SCOPE,
            code: `async () => {
              await store.set({ key: "google-meet/booking/hours", value: ${JSON.stringify(JSON.stringify(hours))} });
              await state.writeFile({ path: ${JSON.stringify(`${SITE_PATH}/site.json`)}, content: ${JSON.stringify(JSON.stringify({ public: true, embedOrigins: ["https://clinic.example"] }))} });
              return await artifacts.buildSite({ path: ${JSON.stringify(SITE_PATH)} });
            }`,
          });
          expect(built.result).toMatchObject({ status: "built", firesEvents: true });
        }),
        // The slots refresh on the route's schedule.
        when.time.advance("10 minutes"),
        runner.drain(),
        then.assert("the site offers the free slots", async (ctx) => {
          await expect
            .poll(async () => (await visit(ctx, "/api/slots")).json)
            .toMatchObject({ timeZone: "Europe/Amsterdam", slotMinutes: 30 });
          const { json } = await visit(ctx, "/api/slots");
          assert(json !== null);
          // Every opening hour of 7 days holds 16 slots, less what has begun today.
          expect(json.slots.length).toBeGreaterThan(16 * 6);
          // The latest slots, which no advance of the scenario's clock reaches.
          ctx.vars.slots = json.slots.slice(-4).reverse();
        }),
        then.assert("Ada books a call", async (ctx) => {
          ctx.vars.requests = await askAtOnce(ctx, [[ada, ctx.vars.slots[0]!]]);
        }),
        runner.drain(),
        // Google stored Ada's claim but its answer was lost; it retries after its delay.
        when.time.advance("10 seconds"),
        runner.drain(),
        then.assert("Ada is invited to the call, with its Meet link", async (ctx) => {
          await expect
            .poll(() => statusOf(ctx, ctx.vars.requests[0]!))
            .toEqual({
              outcome: "booked",
              startsAt: ctx.vars.slots[0],
              endsAt: ctx.vars.slots[0]! + 30 * 60 * 1000,
              meetUrl: MEET_URL,
            });
          const [booked, ...others] = google.confirmed();
          assert(booked !== undefined && others.length === 0, "one booking");
          expect(booked).toMatchObject({
            summary: "Intro call: Ada Lovelace",
            description: "Name: Ada Lovelace\nEmail: Ada@Example.com\n\nPricing for our team.",
            attendees: [{ email: "Ada@Example.com" }],
          });
        }),
        then.assert("the site hides the booked slot and refuses Ada's email", async (ctx) => {
          await expect
            .poll(async () => (await visit(ctx, "/api/slots")).json?.slots)
            .not.toContain(ctx.vars.slots[0]);
          const again = await visit(ctx, "/api/bookings", {
            ...ada,
            email: "ada@example.com",
            startsAt: ctx.vars.slots[1],
          });
          expect(again).toEqual({ status: 409, json: { outcome: "email_has_booking" } });
        }),
        then.assert(
          "Bob and Carol ask for one slot, and Dave for two, all at once",
          async (ctx) => {
            const [, first, second, third] = ctx.vars.slots;
            ctx.vars.requests = await askAtOnce(ctx, [
              [visitor("Bob", "bob@example.com"), first!],
              [visitor("Carol", "carol@example.com"), first!],
              [visitor("Dave", "dave@example.com"), second!],
              [visitor("Dave", "dave@example.com"), third!],
            ]);
          },
        ),
        runner.drain(),
        // Google makes the winners' Meet links after answering; their runs look again.
        when.time.advance("10 seconds"),
        runner.drain(),
        then.assert(
          "one of each pair books; the claims that gave way invite no one",
          async (ctx) => {
            const [bob, carol, dave, daveAgain] = ctx.vars.requests;
            await expect
              .poll(() => outcomes(ctx, [bob!, carol!]))
              .toEqual(["booked", "slot_taken"]);
            await expect
              .poll(() => outcomes(ctx, [dave!, daveAgain!]))
              .toEqual(["booked", "email_has_booking"]);
            expect(google.confirmed().map((event) => event.attendees?.length)).toEqual([1, 1, 1]);
            const released = google.all().filter((event) => event.status === "cancelled");
            expect(released.map((event) => event.attendees)).toEqual([undefined, undefined]);
            expect(google.requests.filter((line) => line.includes("sendUpdates=all"))).toHaveLength(
              3,
            );
          },
        ),
        then.assert("the owner cancels Ada's call in Google Calendar", async () => {
          const adas = google.confirmed().find((event) => event.summary.includes("Ada"));
          assert(adas);
          adas.status = "cancelled";
        }),
        // The next refresh forgets the cancelled booking.
        when.time.advance("10 minutes"),
        runner.drain(),
        then.assert("Ada books the same slot again", async (ctx) => {
          await expect
            .poll(async () => (await visit(ctx, "/api/slots")).json?.slots)
            .toContain(ctx.vars.slots[0]);
          ctx.vars.requests = await askAtOnce(ctx, [[ada, ctx.vars.slots[0]!]]);
        }),
        runner.drain(),
        when.time.advance("10 seconds"),
        runner.drain(),
        then.assert("the new booking holds the slot", async (ctx) => {
          await expect
            .poll(() => statusOf(ctx, ctx.vars.requests[0]!))
            .toMatchObject({ outcome: "booked", startsAt: ctx.vars.slots[0] });
          const adas = google.confirmed().filter((event) => event.summary.includes("Ada"));
          expect(adas.map((event) => event.attendees)).toEqual([[{ email: "Ada@Example.com" }]]);
        }),
      ],
    }),
  );
}, 120_000);
