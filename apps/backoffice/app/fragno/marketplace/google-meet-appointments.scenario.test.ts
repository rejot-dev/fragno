import { assert, expect, test } from "vitest";

import {
  startProjectConnectorTestGateway,
  type ProjectConnectorTestActionResult,
} from "@fragno-dev/project-connector-fragment/testing";
import { integrationSetupProgressSchema } from "@leyway/api/v0/integrations";
import {
  packageInstallStatusSchema,
  packagesInstallResultSchema,
} from "@leyway/api/v0/marketplace";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import type { z } from "zod";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import {
  createBackofficeSystemExecution,
  createBackofficeUserExecution,
} from "@/backoffice-runtime/context";
import { compileNodeFrontend } from "@/backoffice-runtime/dynamic-workers/compile-node-frontend";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import { CODEMODE_WORKFLOW } from "@/fragno/automation/engine/codemode-invocation";
import { createWorkflowsRouteCaller } from "@/fragno/automation/route-callers";
import {
  backofficeFiles,
  defineBackofficeScenario,
  publishBundledMarketplaceReleases,
  runBackofficeScenario,
  type BackofficeScenarioContext,
  type BackofficeScenarioDefinitionInput,
} from "@/fragno/automation/scenario";
import { createInteractiveBashHost } from "@/fragno/runtime-tools/automation-host";
import { encodeConnectorConnectionId } from "@/fragno/runtime-tools/families/integrations/connector-connection-id";
import { projectConnectorScenarioEnv } from "@/fragno/runtime-tools/families/project-connector-scenario.test-utils";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";

type TestGateway = Awaited<ReturnType<typeof startProjectConnectorTestGateway>>;
type Installation = z.output<typeof packagesInstallResultSchema>;

/** The package installs only in personal workspaces; this is its owner's. */
const OWNER = { kind: "user", userId: "user-1", jurisdiction: null } as const;
const ORG_SCOPE = { kind: "org", orgId: "org-1", jurisdiction: null } as const;
const LISTING_ID = "system#google-meet-appointments";
const LATEST_VERSION = "1.0.1";
const INSTALLATION_ROOT = "/workspace/google-meet";
const SITE_PATH = `${INSTALLATION_ROOT}/booking.site`;
const PERMISSIONS = [
  "connections.read",
  "events.emit",
  "integrations.read",
  "integrations.execute",
  "packages.read",
  "store.read",
  "store.modify",
];
const CALENDAR_PROVIDER = "googlecalendar-provider";
const CALENDAR_ACCOUNT = "calendar-account";
// Discovery preassigns the service as the name for the gateway's only Google Calendar provider.
const CALENDAR_CONNECTION = encodeConnectorConnectionId([
  "named",
  "project-1",
  CALENDAR_PROVIDER,
  "googlecalendar",
]);
const MEET_URL = "https://meet.google.com/abc-defg-hij";
const ROUTE_IDS = [
  "google-meet-schedule",
  "google-meet-reschedule",
  "google-meet-attendees",
  "google-meet-cancel",
  "google-meet-booking",
];

type CalendarEvent = {
  kind: "calendar#event";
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
  conferenceData: {
    createRequest: {
      requestId: string;
      conferenceSolutionKey: { type: string };
      status: { statusCode: "pending" | "success" };
    };
    conferenceId?: string;
    entryPoints?: { entryPointType: string; uri: string; label: string }[];
  };
};

type NewCalendarEvent = Omit<
  CalendarEvent,
  "kind" | "id" | "status" | "etag" | "created" | "htmlLink" | "hangoutLink" | "conferenceData"
> & {
  conferenceData: {
    createRequest: Omit<CalendarEvent["conferenceData"]["createRequest"], "status">;
  };
};

/** What each Google Calendar action takes, as the connector's catalog publishes it. */
const CALENDAR_ACTION_INPUTS = {
  create_event: ["calendarId", "event"],
  list_events: ["calendarId"],
  get_event: ["calendarId", "eventId"],
  patch_event: ["calendarId", "eventId", "event"],
  delete_event: ["calendarId", "eventId"],
  free_busy_query: ["timeMin", "timeMax", "items"],
} as const;

/**
 * Google Calendar behind the connector, as the workflows use it: the gateway offers its actions to
 * the account the owner connects. Its first create answers 503 after storing the event, as when an
 * answer is lost, and Meet conferences finish after the create answers. Like Google, it assigns
 * event IDs, keeps a deleted event as cancelled, and lists only uncancelled events.
 */
function connectableGoogleCalendar(gateway: TestGateway) {
  gateway.providerConfigs.push({
    id: CALENDAR_PROVIDER,
    service: "googlecalendar",
    displayName: "Google Calendar",
    callbackUrl: "https://connector.example/oauth/callback",
    effectiveScopes: ["https://www.googleapis.com/auth/calendar"],
    actionIds: Object.keys(CALENDAR_ACTION_INPUTS).map((action) => `googlecalendar.${action}`),
    proxyAvailable: false,
  });
  gateway.catalogProviders.set("googlecalendar", {
    service: "googlecalendar",
    displayName: "Google Calendar",
    description: "Events, calendars, and availability",
    searchAliases: ["gcal"],
    iconUrl: "https://static.example/logo/GoogleCalendar.svg",
    homepageUrl: "https://calendar.google.com/",
    categories: [{ id: "productivity", displayName: "Productivity" }],
    authTypes: ["oauth2"],
  });

  const events = new Map<string, CalendarEvent>();
  const calls: { action: string; input: Record<string, unknown> }[] = [];
  let created = 0;
  let version = 0;
  let loseNextCreateAnswer = true;
  let refuseNextInvite = false;
  const notFound = { providerStatus: 404 };

  function save(event: Omit<CalendarEvent, "etag">) {
    const saved = { ...event, etag: `"${++version}"` };
    events.set(event.id, saved);
    return saved;
  }

  function overlaps(event: CalendarEvent, timeMin: string, timeMax: string | undefined) {
    return (
      Date.parse(event.start.dateTime) < Date.parse(timeMax ?? "9999-12-31T00:00:00Z") &&
      Date.parse(event.end.dateTime) > Date.parse(timeMin)
    );
  }

  const actions: Record<
    keyof typeof CALENDAR_ACTION_INPUTS,
    (input: Record<string, unknown>) => ProjectConnectorTestActionResult
  > = {
    create_event(input) {
      const { calendarId, event } = input as { calendarId: string; event: NewCalendarEvent };
      assert(calendarId === "primary");
      created += 1;
      const id = `event${created}`;
      const saved = save({
        ...event,
        kind: "calendar#event",
        id,
        status: "confirmed",
        // Google stamps each event when it stores it; here one second apart.
        created: new Date(Date.UTC(2026, 0, 1) + created * 1000).toISOString(),
        htmlLink: `https://calendar.google.com/event?eid=${id}`,
        conferenceData: {
          createRequest: {
            ...event.conferenceData.createRequest,
            status: { statusCode: "pending" },
          },
        },
      });
      if (loseNextCreateAnswer) {
        loseNextCreateAnswer = false;
        return { providerStatus: 503 };
      }
      return { output: saved };
    },
    list_events(input) {
      const query = input as {
        timeMin: string;
        timeMax?: string;
        privateExtendedProperty?: string;
      };
      const [key, value] = query.privateExtendedProperty?.split("=") ?? [];
      const items = [...events.values()].filter(
        (event) =>
          event.status === "confirmed" &&
          overlaps(event, query.timeMin, query.timeMax) &&
          (key === undefined || event.extendedProperties?.private[key] === value),
      );
      return { output: { kind: "calendar#events", items } };
    },
    get_event(input) {
      const event = events.get(input.eventId as string);
      if (!event) {
        return notFound;
      }
      // A pending conference is ready by the time anyone looks again.
      if (event.conferenceData.createRequest.status.statusCode === "pending") {
        return {
          output: save({
            ...event,
            hangoutLink: MEET_URL,
            conferenceData: {
              createRequest: {
                ...event.conferenceData.createRequest,
                status: { statusCode: "success" },
              },
              conferenceId: "abc-defg-hij",
              entryPoints: [
                { entryPointType: "video", uri: MEET_URL, label: "meet.google.com/abc-defg-hij" },
              ],
            },
          }),
        };
      }
      return { output: event };
    },
    patch_event(input) {
      const { eventId, event: patch } = input as { eventId: string; event: Partial<CalendarEvent> };
      const event = events.get(eventId);
      if (!event) {
        return notFound;
      }
      if (refuseNextInvite && input.sendUpdates === "all") {
        refuseNextInvite = false;
        return { providerStatus: 400 };
      }
      return { output: save({ ...event, ...patch }) };
    },
    delete_event(input) {
      const event = events.get(input.eventId as string);
      if (!event) {
        return notFound;
      }
      // The connector answers success for an event already deleted.
      save({ ...event, status: "cancelled" });
      return { output: { success: true } };
    },
    free_busy_query(input) {
      const query = input as { timeMin: string; timeMax: string; items: { id: string }[] };
      const busy = [...events.values()]
        .filter(
          (event) =>
            event.status === "confirmed" &&
            event.transparency !== "transparent" &&
            overlaps(event, query.timeMin, query.timeMax),
        )
        .map((event) => ({ start: event.start.dateTime, end: event.end.dateTime }));
      return {
        output: {
          kind: "calendar#freeBusy",
          calendars: Object.fromEntries(query.items.map(({ id }) => [id, { busy }])),
        },
      };
    },
  };
  for (const [action, required] of Object.entries(CALENDAR_ACTION_INPUTS)) {
    const actionId = `googlecalendar.${action}`;
    gateway.catalogActions.set(actionId, {
      id: actionId,
      service: "googlecalendar",
      name: action,
      description: null,
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(required.map((property) => [property, {}])),
        required: [...required],
      },
      outputSchema: { type: "object" },
    });
    gateway.actionHandlers.set(actionId, (input, connectedAccountId) => {
      assert(connectedAccountId === CALENDAR_ACCOUNT);
      calls.push({ action, input });
      return actions[action as keyof typeof CALENDAR_ACTION_INPUTS](input);
    });
  }

  return {
    calls,
    all: () => [...events.values()],
    confirmed: () => [...events.values()].filter((event) => event.status === "confirmed"),
    event: (calendarEventId: string) => events.get(calendarEventId),
    /** Google refuses the next invitation, which no retry of the step changes. */
    refuseNextInvite: () => {
      refuseNextInvite = true;
    },
  };
}

/**
 * Runs the scenario against the connector's test gateway, whose Google Calendar the owner may
 * connect. Its runtime keeps data in memory, as workflow retries and the slots' schedule need
 * scenario time to bring their durable hooks due.
 */
async function runGoogleCalendarScenario<TVars extends Record<string, unknown>>(
  defineScenario: (
    google: ReturnType<typeof connectableGoogleCalendar>,
    gateway: TestGateway,
  ) => BackofficeScenarioDefinitionInput<TVars>,
) {
  const gateway = await startProjectConnectorTestGateway();
  try {
    const scenario = defineScenario(connectableGoogleCalendar(gateway), gateway);
    await runBackofficeScenario(
      defineBackofficeScenario({
        ...scenario,
        env: { ...projectConnectorScenarioEnv(gateway), ...scenario.env },
      }),
    );
  } finally {
    await gateway.close();
  }
}

async function shellFor(
  ctx: BackofficeScenarioContext,
  execution: Parameters<typeof createRouteBackedRuntimeContext>[0]["execution"],
) {
  const context = createRouteBackedRuntimeContext({
    emitter: { kind: "caller" },
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    execution,
  });
  return (await createInteractiveBashHost({ context })).bash;
}

function publishPackage(versions: readonly string[]) {
  return (ctx: BackofficeScenarioContext) =>
    publishBundledMarketplaceReleases(
      ctx,
      versions.map((version) => ({ slug: "google-meet-appointments", version })),
    );
}

/** The owner connects their Google Calendar through the connector, consenting at the gateway. */
async function connectGoogleCalendar(ctx: BackofficeScenarioContext, gateway: TestGateway) {
  const started = await ctx.runCodemode({
    scope: OWNER,
    code: `async () => {
      const calendar = (await integrations.discover()).find((service) => service.id === "googlecalendar");
      return await integrations.setup({ kind: "input", connectionId: calendar.setupTargets[0].connectionId, input: { start: true } });
    }`,
  });
  const progress = integrationSetupProgressSchema.parse(started.result);
  assert(progress.status === "needs-authorization", JSON.stringify(progress));
  assert(progress.connectionId === CALENDAR_CONNECTION);
  const requestId = new URL(progress.authorizationUrl).pathname.split("/").at(-1);
  assert(requestId);
  gateway.authorize(requestId, CALENDAR_ACCOUNT);
  const checked = await ctx.runCodemode({
    scope: OWNER,
    code: `async () => await integrations.setup({ kind: "check", connectionId: ${JSON.stringify(CALENDAR_CONNECTION)} })`,
  });
  expect(checked.result).toEqual({ connectionId: CALENDAR_CONNECTION, status: "ready" });
}

/** Starts installing `version` of the package into the workspace, approving what it declares. */
async function install(
  ctx: BackofficeScenarioContext,
  scope: BackofficeContextScope,
  version: string,
) {
  const bash = await shellFor(ctx, createBackofficeSystemExecution(scope));
  const installed = await bash.exec(
    `packages.install --listing-id '${LISTING_ID}' --version ${version} --installation-root ${INSTALLATION_ROOT} ${PERMISSIONS.map((permission) => `--permission ${permission}`).join(" ")} --format json`,
  );
  assert(installed.exitCode === 0, installed.stderr);
  return packagesInstallResultSchema.parse(JSON.parse(installed.stdout));
}

/** Where an installation `install` started stands, as packages.status answers. */
async function installStatus(
  ctx: BackofficeScenarioContext,
  scope: BackofficeContextScope,
  installation: Installation | null,
) {
  assert(installation !== null);
  const run = await ctx.runCodemode({
    scope,
    code: `async () => await packages.status(${JSON.stringify({
      workflowInstanceId: installation.workflowInstanceId,
      workflowScope: installation.workflowScope,
    })})`,
  });
  return packageInstallStatusSchema.parse(run.result);
}

/** Connects Google Calendar and installs `version` into the owner's personal workspace. */
async function connectAndInstall(
  ctx: BackofficeScenarioContext,
  gateway: TestGateway,
  version: string,
) {
  await connectGoogleCalendar(ctx, gateway);
  return await install(ctx, OWNER, version);
}

/** The owner asks for a change, as an agent acting for them would; answers the run it starts. */
async function request(
  ctx: BackofficeScenarioContext,
  change: { eventType: string; instance: string; payload: Record<string, unknown> },
) {
  const bash = await shellFor(
    ctx,
    createBackofficeUserExecution({ scope: OWNER, userId: OWNER.userId }),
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
    scope: OWNER,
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

/** One of the booking site's files, as a browser receives it. */
async function openFile(ctx: BackofficeScenarioContext, url: string) {
  const run = await ctx.runCodemode({
    scope: OWNER,
    code: `async () => await artifacts.requestSite(${JSON.stringify({ path: SITE_PATH, url })})`,
  });
  const response = run.result as { status: number; body: { text: string } | null };
  assert(response.body !== null && "text" in response.body, JSON.stringify(response.status));
  return { status: response.status, text: response.body.text };
}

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
    scope: OWNER,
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
  await runGoogleCalendarScenario<{
    run: string;
    calendarEventId: string;
    installation: Installation | null;
  }>((google, gateway) => {
    return {
      objects: allLocalObjects,
      name: "Google Meet appointments run through the package's routes",
      // Routes run the workflow files the package installed.
      files: backofficeFiles.workspace(),
      // Refused installs and moving an appointment Google does not know error, as they should.
      options: { allowErroredWorkflows: true },
      vars: () => ({ run: "", calendarEventId: "", installation: null }),
      setup: ({ given }) => [
        given.organization.exists({ id: ORG_SCOPE.orgId, name: "Ada Clinic" }),
      ],
      steps: ({ when, then, runner }) => [
        then.assert("publish the package", publishPackage([LATEST_VERSION])),
        runner.drain(),
        then.assert("an organization starts installing the package", async (ctx) => {
          ctx.vars.installation = await install(ctx, ORG_SCOPE, LATEST_VERSION);
        }),
        runner.drain(),
        then.assert("the package refuses organizations", async (ctx) => {
          expect(await installStatus(ctx, ORG_SCOPE, ctx.vars.installation)).toMatchObject({
            status: "errored",
            error: { message: "This release installs only in personal workspaces." },
          });
        }),
        then.assert("the owner installs it before connecting Google Calendar", async (ctx) => {
          ctx.vars.installation = await install(ctx, OWNER, LATEST_VERSION);
        }),
        runner.drain(),
        then.assert("the install asks for Google Calendar first", async (ctx) => {
          const status = await installStatus(ctx, OWNER, ctx.vars.installation);
          assert(status.status === "errored", JSON.stringify(status));
          expect(status.error.message).toContain(
            "Connect Google Calendar first, with the configuring-integrations skill, then install this package again.",
          );
        }),
        then.assert("connect Google Calendar and install the package", async (ctx) => {
          ctx.vars.installation = await connectAndInstall(ctx, gateway, LATEST_VERSION);
        }),
        runner.drain(),
        then.assert(
          "the installation's routes grant the owner's own Google Calendar connection",
          async (ctx) => {
            expect(await installStatus(ctx, OWNER, ctx.vars.installation)).toMatchObject({
              status: "complete",
            });
            const automations = ctx.runtime.objects.automations.for(OWNER);
            for (const routeId of ROUTE_IDS) {
              const response = await automations.http.fetch(
                new Request(`https://automations.test/api/automations/routes/${routeId}`),
              );
              assert(response.ok, routeId);
              const route = (await response.json()) as {
                action: { authority: { grants: { connections?: { connectionId: string }[] }[] } };
              };
              expect(
                route.action.authority.grants.flatMap((grant) =>
                  (grant.connections ?? []).map((connection) => connection.connectionId),
                ),
              ).toEqual([CALENDAR_CONNECTION]);
            }
            expect(CALENDAR_CONNECTION).toMatch(/^connector#n_/u);
          },
        ),
        then.assert("only the package's own routes fire its source", async (ctx) => {
          const attempts = await ctx.runCodemode({
            scope: OWNER,
            code: `async () => {
              const attempt = async (work) => { try { await work(); return "allowed"; } catch (error) { return error.message; } };
              return {
                fired: await attempt(() => events.fire({
                  source: "package:system#google-meet-appointments",
                  eventType: "booking.answered",
                  payload: { requestId: "forged", outcome: "booked", startsAt: 0, endsAt: 0, meetUrl: "https://example.com" },
                })),
                reclassified: await attempt(() => router.create({
                  id: "forge-answers",
                  name: "Forge answers",
                  trigger: { kind: "event", source: "google-meet", eventType: "appointment.cancel_requested", matcher: null },
                  action: {
                    kind: "reclassify_event",
                    source: "package:system#google-meet-appointments",
                    eventType: "booking.answered",
                    payload: { kind: "projection", fields: { requestId: "$.calendarEventId" } },
                  },
                })),
              };
            }`,
          });
          expect(attempts.result).toEqual({
            fired: expect.stringContaining(
              "belongs to the package system#google-meet-appointments",
            ),
            reclassified: expect.stringContaining(
              "only the package system#google-meet-appointments fires",
            ),
          });
        }),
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
          expect(google.calls.filter((call) => call.action === "create_event")).toHaveLength(1);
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
          expect(google.calls.at(-1)).toEqual({
            action: "patch_event",
            input: {
              calendarId: "primary",
              eventId: ctx.vars.calendarEventId,
              sendUpdates: "none",
              event: {
                start: { dateTime: "2027-01-13T14:00:00+01:00", timeZone: "Europe/Amsterdam" },
                end: { dateTime: "2027-01-13T14:30:00+01:00", timeZone: "Europe/Amsterdam" },
              },
            },
          });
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
            const run = await readRun(ctx, ctx.vars.run);
            assert(run.status === "errored", JSON.stringify(run));
            expect(run.error.message).toMatch(
              /^Google Calendar patch_event failed: .*provider_error \(HTTP 404\)/u,
            );
            expect(google.calls.filter((call) => call.action === "patch_event")).toHaveLength(4);
          },
        ),
      ],
    };
  });
}, 60_000);

test("visitors book free slots on the booking site, one upcoming call per email", async () => {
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
  await runGoogleCalendarScenario<{
    slots: number[];
    requests: string[];
    upgrade: Installation | null;
  }>((google, gateway) => {
    return {
      objects: allLocalObjects,
      env: { SITES_ENABLED: "true", frontendCompiler: compileNodeFrontend },
      name: "Visitors book Google Meet calls through the package's booking site",
      files: backofficeFiles.workspace(),
      vars: () => ({ slots: [], requests: [], upgrade: null }),
      // Installing runs in an organization the owner belongs to, even into a personal workspace.
      setup: ({ given }) => [
        given.organization.exists({ id: ORG_SCOPE.orgId, name: "Ada Clinic" }),
      ],
      steps: ({ when, then, runner }) => [
        then.assert("publish the package", publishPackage(["1.0.0", LATEST_VERSION])),
        runner.drain(),
        // Installs the first release, to upgrade the configured site from it.
        then.assert("connect Google Calendar and install the package", async (ctx) => {
          await connectAndInstall(ctx, gateway, "1.0.0");
        }),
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
            scope: OWNER,
            code: `async () => {
              await store.set({ key: "google-meet/booking/hours", value: ${JSON.stringify(JSON.stringify(hours))} });
              // As the skill does, the slots are published at once for the new hours.
              await router.triggerNow({ id: "google-meet-booking-slots" });
              const settingsPath = ${JSON.stringify(`${SITE_PATH}/site.json`)};
              const settings = await state.readJson({ path: settingsPath });
              await state.writeFile({ path: settingsPath, content: JSON.stringify({ ...settings, embedOrigins: ["https://clinic.example"] }) });
              return await artifacts.buildSite({ path: ${JSON.stringify(SITE_PATH)} });
            }`,
          });
          expect(built.result).toMatchObject({ status: "built", firesEvents: true });
        }),
        then.assert("the owner upgrades the package", async (ctx) => {
          ctx.vars.upgrade = await install(ctx, OWNER, LATEST_VERSION);
        }),
        runner.drain(),
        then.assert(
          "the upgrade keeps the website the owner allowed and brings the new page",
          async (ctx) => {
            expect(await installStatus(ctx, OWNER, ctx.vars.upgrade)).toMatchObject({
              version: LATEST_VERSION,
              status: "complete",
            });
            const rebuilt = await ctx.runCodemode({
              scope: OWNER,
              code: `async () => ({
                settings: await state.readJson({ path: ${JSON.stringify(`${SITE_PATH}/site.json`)} }),
                main: await state.readFile({ path: ${JSON.stringify(`${SITE_PATH}/src/main.jsx`)} }),
                build: await artifacts.buildSite({ path: ${JSON.stringify(SITE_PATH)} }),
              })`,
            });
            const { settings, main, build } = rebuilt.result as {
              settings: { embedOrigins: string[] };
              main: string;
              build: { status: string };
            };
            expect(settings.embedOrigins).toEqual(["https://clinic.example"]);
            expect(main).not.toContain("prefers-color-scheme");
            assert(build.status === "built", JSON.stringify(build));
          },
        ),
        then.assert("the page is built on the design system", async (ctx) => {
          const page = await openFile(ctx, "/");
          expect(page).toMatchObject({ status: 200 });
          expect(page.text).toContain("data-backoffice-root");
          const css = await openFile(ctx, "/app.css");
          expect(css).toMatchObject({ status: 200 });
          expect(css.text).toContain("--bo-accent");
          // requestSite answers a body's first 64 KB, which the bundled packages fill.
          const script = await openFile(ctx, "/main.js");
          expect(script).toMatchObject({ status: 200 });
          expect(script.text).toMatch(/^\S/u);
        }),
        runner.drain(),
        then.assert("the site offers the free slots", async (ctx) => {
          await expect
            .poll(async () => (await visit(ctx, "/api/slots")).json)
            .toMatchObject({ timeZone: "Europe/Amsterdam", slotMinutes: 30 });
          const { json } = await visit(ctx, "/api/slots");
          assert(json !== null);
          // Every opening hour of 7 days holds 16 slots, less what has begun today: all of them
          // after closing time.
          expect(json.slots.length).toBeGreaterThanOrEqual(16 * 6);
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
        then.assert("the site hides the booked slot at once", async (ctx) => {
          // Before any refresh: the booking's taken start hides it.
          await expect
            .poll(async () => (await visit(ctx, "/api/slots")).json?.slots)
            .not.toContain(ctx.vars.slots[0]);
        }),
        then.assert(
          "Ada's email asks again, and the page tells no one until the booking answers",
          async (ctx) => {
            const again = await visit(ctx, "/api/bookings", {
              ...ada,
              email: "ada@example.com",
              startsAt: ctx.vars.slots[1],
            });
            // The page accepts it like any request: it reveals no address's bookings.
            assert.equal(again.status, 202);
            ctx.vars.requests = [(again.json as { requestId: string }).requestId];
          },
        ),
        runner.drain(),
        when.time.advance("10 seconds"),
        runner.drain(),
        then.assert("the booking workflow refuses Ada's second call", async (ctx) => {
          await expect
            .poll(() => statusOf(ctx, ctx.vars.requests[0]!))
            .toEqual({ outcome: "email_has_booking" });
          // Its claim gave way, so the slot stays free.
          expect(google.confirmed().filter((event) => event.summary.includes("Ada"))).toHaveLength(
            1,
          );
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
            // The race's two claims that gave way; Ada's second request released one before it.
            const released = google
              .all()
              .filter((event) => event.status === "cancelled" && !event.summary.includes("Ada"));
            expect(released.map((event) => event.attendees)).toEqual([undefined, undefined]);
            expect(google.calls.filter((call) => call.input.sendUpdates === "all")).toHaveLength(3);
          },
        ),
        then.assert(
          "the owner cancels Ada's call and moves another a day later in Google Calendar",
          async () => {
            const adas = google.confirmed().find((event) => event.summary.includes("Ada"));
            assert(adas);
            adas.status = "cancelled";
            const other = google.confirmed().find((event) => !event.summary.includes("Ada"));
            assert(other);
            const day = 24 * 60 * 60 * 1000;
            for (const edge of [other.start, other.end]) {
              edge.dateTime = new Date(Date.parse(edge.dateTime) + day).toISOString();
            }
          },
        ),
        // The hourly refresh catches up with the changes in Google Calendar.
        when.time.advance("1 hour"),
        runner.drain(),
        then.assert("the refresh keeps the moved booking at its new time", async (ctx) => {
          const moved = google.confirmed().find((event) => !event.summary.includes("Ada"));
          assert(moved);
          const run = await ctx.runCodemode({
            scope: OWNER,
            code: `async () => (await store.list({ prefix: "google-meet/booking/emails/", limit: 50 })).map((record) => JSON.parse(record.value))`,
          });
          const records = run.result as {
            calendarEventId: string;
            startsAt: number;
            endsAt: number;
          }[];
          expect(records.find((record) => record.calendarEventId === moved.id)).toMatchObject({
            startsAt: Date.parse(moved.start.dateTime),
            endsAt: Date.parse(moved.end.dateTime),
          });
        }),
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
        then.assert("Erin books a call, and Google refuses her invitation", async (ctx) => {
          google.refuseNextInvite();
          const free = (await visit(ctx, "/api/slots")).json?.slots ?? [];
          // The latest free slot, which no advance of the scenario's clock reaches: the earliest,
          // published by the last refresh, begins once the clock crosses its start, and the
          // workflow refuses a slot that has begun as taken.
          const startsAt = free.filter((slot) => !ctx.vars.slots.includes(slot)).at(-1);
          assert(startsAt !== undefined);
          ctx.vars.slots = [startsAt];
          ctx.vars.requests = await askAtOnce(ctx, [
            [visitor("Erin", "erin@example.com"), startsAt],
          ]);
        }),
        runner.drain(),
        when.time.advance("10 seconds"),
        runner.drain(),
        then.assert("the run fails and keeps its claim on the slot", async (ctx) => {
          await expect
            .poll(() => statusOf(ctx, ctx.vars.requests[0]!))
            .toMatchObject({ outcome: "failed" });
          const erins = google.confirmed().filter((event) => event.summary.includes("Erin"));
          expect(erins.map((event) => event.attendees)).toEqual([undefined]);
        }),
        then.assert("the owner restarts the failed run", async (ctx) => {
          const response = await createWorkflowsRouteCaller({
            object: ctx.runtime.objects.automations.for(OWNER),
            context: {
              execution: createBackofficeUserExecution({ scope: OWNER, userId: OWNER.userId }),
              propagationContext: null,
            },
          })("POST", "/:workflowName/instances/:instanceId/restart", {
            pathParams: {
              workflowName: CODEMODE_WORKFLOW,
              instanceId: `google-meet-booking-${ctx.vars.requests[0]}`,
            },
          });
          assert(response.type === "json", JSON.stringify(response));
        }),
        runner.drain(),
        when.time.advance("10 seconds"),
        runner.drain(),
        then.assert("the restarted run books the event it had claimed", async (ctx) => {
          await expect
            .poll(() => statusOf(ctx, ctx.vars.requests[0]!))
            .toMatchObject({ outcome: "booked", startsAt: ctx.vars.slots[0] });
          const erins = google.all().filter((event) => event.summary.includes("Erin"));
          expect(erins.map(({ status, attendees }) => ({ status, attendees }))).toEqual([
            { status: "confirmed", attendees: [{ email: "erin@example.com" }] },
          ]);
          const claims = await ctx.runCodemode({
            scope: OWNER,
            code: `async () => await store.list({ prefix: "google-meet/booking/claims/", limit: 50 })`,
          });
          expect(claims.result).toEqual([]);
        }),
        then.assert(
          "the owner asks for a week's notice, and Frank asks for a slot the page still offers",
          async (ctx) => {
            await ctx.runCodemode({
              scope: OWNER,
              code: `async () => {
                const hours = JSON.parse((await store.get({ key: "google-meet/booking/hours" })).value);
                await store.set({ key: "google-meet/booking/hours", value: JSON.stringify({ ...hours, noticeHours: 7 * 24 }) });
              }`,
            });
            // Without a refresh, the page still offers the slots it was last told.
            const free = (await visit(ctx, "/api/slots")).json?.slots ?? [];
            const startsAt = free.find((slot) => !ctx.vars.slots.includes(slot));
            assert(startsAt !== undefined);
            ctx.vars.requests = await askAtOnce(ctx, [
              [visitor("Frank", "frank@example.com"), startsAt],
            ]);
          },
        ),
        runner.drain(),
        then.assert("the booking workflow refuses a slot within the notice", async (ctx) => {
          await expect
            .poll(() => statusOf(ctx, ctx.vars.requests[0]!))
            .toEqual({ outcome: "slot_taken" });
          expect(google.all().filter((event) => event.summary.includes("Frank"))).toEqual([]);
        }),
      ],
    };
  });
}, 120_000);
