import { assert, expect, test } from "vitest";

import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { AutomationEvent } from "@leyway/api/v0/events";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import Database from "better-sqlite3";

import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { queryAutomationReplica, readAutomationReplica } from "@/fragno/automation/lofi/testing";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";

import { AuthObject } from "../../../workers/auth-object";
import { AutomationsObject } from "../../../workers/automations-object";
import { OverridesObject } from "../../../workers/overrides-object";
import { UploadObject } from "../../../workers/upload-object";

const scenarioObjects = {
  API: null,
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  OVERRIDES: (input) => new OverridesObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

const orgScope = { kind: "org", orgId: "org-1", jurisdiction: null } as const;

function githubPush(deliveryId: string, occurredAt: string): AutomationEvent {
  return {
    id: `github:${deliveryId}`,
    scopeRestriction: null,
    allocation: UNALLOCATED,
    scope: orgScope,
    source: "github",
    eventType: "webhook.received",
    occurredAt,
    sequence: null,
    payload: {
      deliveryId,
      githubEvent: "push",
      action: null,
      installationId: "installation-1",
      raw: { body: "the delivery body a browser should never download" },
    },
    actors: {
      initiator: {
        scope: "external",
        source: "github",
        type: "user",
        id: "42",
        role: "initiator",
      },
      principal: null,
      delegation: [],
    },
    subject: { scope: orgScope, installationId: "installation-1" },
    causation: { kind: "origin" },
  };
}

const firstPush = githubPush("first-push", "2026-01-02T00:00:00.000Z");
// Delivered late: it occurred before the first push, but was stored 20 days after it.
const latePush = githubPush("late-push", "2026-01-01T00:00:00.000Z");
const nextPush = githubPush("next-push", "2026-02-01T00:00:00.000Z");

type ReplayedOperation = { op: string; table: string; externalId?: string; externalIds?: string[] };

/** Everything a browser opening the organization for the first time downloads. */
async function replayOutboxOperations(ctx: BackofficeScenarioContext) {
  const automations = new BackofficeKernel(ctx.runtime.services).scoped(
    "AUTOMATIONS",
    orgScope,
    ctx.runtime.objects.automations,
  );
  const operations: ReplayedOperation[] = [];
  let afterVersionstamp: string | null = null;
  for (;;) {
    const url = new URL("http://scenario.local/api/automations/_internal/outbox?limit=50");
    if (afterVersionstamp !== null) {
      url.searchParams.set("afterVersionstamp", afterVersionstamp);
    }
    const response = await automations.http.fetch(new Request(url));
    assert.equal(response.status, 200);
    const entries = (await response.json()) as {
      versionstamp: string;
      payload: { json: { operations: ReplayedOperation[] } };
    }[];
    if (entries.length === 0) {
      return operations;
    }
    operations.push(...entries.flatMap((entry) => entry.payload.json.operations));
    afterVersionstamp = entries.at(-1)!.versionstamp;
  }
}

/** What the organization's browser shows of its events, their routes, and Activity. */
async function stored(ctx: BackofficeScenarioContext) {
  const browser = ctx.lofi.automations.forOrg("org-1");
  const [events, dispatches] = await Promise.all([
    queryAutomationReplica(
      browser,
      `SELECT source, eventType, coalesce(rootEventId, id) AS rootEventId FROM events
       ORDER BY source, rootEventId`,
    ),
    queryAutomationReplica(browser, `SELECT eventId, routeName FROM route_dispatches ORDER BY id`),
  ]);
  const activity = await readAutomationReplica(browser.replica, "eventTraceSummaries", {
    limit: 10,
    origins: "all",
  });
  return { events, dispatches, activity: activity.map(({ rootEventId }) => rootEventId).sort() };
}

test("events expire 30 days after they were stored, with their routes and sync history", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "GitHub pushes expire",
      setup: ({ given }) => [
        given.featureFlag({ scope: orgScope, key: "event-expiry", enabled: true }),
        given.organization.exists({ id: "org-1", name: "Ada Labs" }),
      ],
      steps: ({ when, then, runner }) => [
        when.router.createRoute({
          orgId: "org-1",
          id: "read-pushes",
          name: "Read pushes",
          enabled: true,
          priority: 1,
          trigger: {
            kind: "event",
            source: "github",
            eventType: "webhook.received",
            matcher: null,
          },
          action: {
            kind: "reclassify_event",
            source: "custom",
            eventType: "push.received",
            payload: { kind: "projection", fields: { deliveryId: "$.payload.deliveryId" } },
          },
        }),
        when.automation.ingestEvent(firstPush),
        when.time.advance("20 days"),
        when.automation.ingestEvent(latePush),
        when.time.advance("9 days"),
        runner.restartObject({ binding: "AUTOMATIONS", scope: orgScope }),
        runner.drain(),
        then.assert("nothing expires before its 30 days are up", async (ctx) => {
          const { events, dispatches, activity } = await stored(ctx);
          expect(events).toHaveLength(4);
          expect(dispatches).toHaveLength(2);
          expect(activity).toEqual([firstPush.id, latePush.id].sort());
        }),
        when.time.advance("2 days"),
        when.automation.ingestEvent(nextPush),
        then.assert(
          "the first push, what it caused, and its route leave the browser and its download",
          async (ctx) => {
            const { events, dispatches, activity } = await stored(ctx);
            expect(events).toEqual([
              { source: "custom", eventType: "push.received", rootEventId: latePush.id },
              { source: "custom", eventType: "push.received", rootEventId: nextPush.id },
              { source: "github", eventType: "webhook.received", rootEventId: latePush.id },
              { source: "github", eventType: "webhook.received", rootEventId: nextPush.id },
            ]);
            expect(dispatches).toEqual([
              { eventId: latePush.id, routeName: "Read pushes" },
              { eventId: nextPush.id, routeName: "Read pushes" },
            ]);
            expect(activity).toEqual([latePush.id, nextPush.id].sort());

            const operations = await replayOutboxOperations(ctx);
            const expiredIds = new Set(
              operations
                .filter(({ op }) => op === "truncate")
                .flatMap(({ externalIds }) => externalIds ?? []),
            );
            const downloaded = operations.filter(
              ({ op, table, externalId }) =>
                op !== "truncate" &&
                (table === "automation_event" || table === "automation_route_dispatch") &&
                expiredIds.has(externalId ?? ""),
            );
            // The first push, the event it caused, and its route.
            assert(expiredIds.size === 3);
            assert(expiredIds.has(firstPush.id));
            expect(downloaded).toEqual([]);
            // Nor does the browser download the sweeps' own bookkeeping.
            expect(operations.filter(({ table }) => table === "event_expiry")).toEqual([]);
          },
        ),
        then.hooks.noFailed({ orgId: "org-1", objects: ["automations"] }),
      ],
    }),
  );
});

test("events expire only where the event-expiry flag is on", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "GitHub pushes expire once the flag is on",
      setup: ({ given }) => [given.organization.exists({ id: "org-1", name: "Ada Labs" })],
      steps: ({ given, when, then }) => [
        when.automation.ingestEvent(firstPush),
        when.time.advance("31 days"),
        when.automation.ingestEvent(nextPush),
        then.assert("with the flag off, the first push outlives its expiry", async (ctx) => {
          const { events } = await stored(ctx);
          expect(events.map(({ rootEventId }) => rootEventId)).toEqual([firstPush.id, nextPush.id]);
        }),
        given.featureFlag({ scope: orgScope, key: "event-expiry", enabled: true }),
        when.time.advance("1 day"),
        when.automation.ingestEvent(latePush),
        then.assert("within a day of the flag turning on, it expires", async (ctx) => {
          const { events } = await stored(ctx);
          expect(events.map(({ rootEventId }) => rootEventId)).toEqual([latePush.id, nextPush.id]);
        }),
        then.hooks.noFailed({ orgId: "org-1", objects: ["automations"] }),
      ],
    }),
  );
});

/**
 * Runs `use` on the organization's Automations database: the one that stores events, or has swept
 * them all.
 */
async function withAutomationsDatabase<T>(
  directory: string,
  use: (database: Database.Database) => T,
) {
  const results: T[] = [];
  for (const file of await readdir(directory)) {
    if (!file.startsWith("automations-") || !file.endsWith(".sqlite")) {
      continue;
    }
    const database = new Database(path.join(directory, file));
    try {
      const used = database
        .prepare(
          `SELECT 1 FROM "automation_event_automations"
           UNION ALL SELECT 1 FROM "event_expiry_automations"`,
        )
        .get();
      if (used) {
        results.push(use(database));
      }
    } finally {
      database.close();
    }
  }
  assert.equal(results.length, 1);
  return results[0];
}

/**
 * How many events with the ID the database holds. Its clock does not advance with the scenario's,
 * so every event it stored is as old as the scenario's time says the first one is.
 */
function storedCount(directory: string, id: string) {
  return withAutomationsDatabase(
    directory,
    (database) =>
      (
        database
          .prepare(`SELECT count(*) AS count FROM "automation_event_automations" WHERE "id" = ?`)
          .get(id) as { count: number }
      ).count,
  );
}

test("a sweep abandoned when its pass failed for good gives way to the next", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "backoffice-event-expiry-"));
  try {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "an abandoned sweep",
        options: { sqliteDataDirectory: directory },
        setup: ({ given }) => [
          given.featureFlag({ scope: orgScope, key: "event-expiry", enabled: true }),
          given.organization.exists({ id: "org-1", name: "Ada Labs" }),
        ],
        steps: ({ when, then }) => [
          when.automation.ingestEvent(firstPush),
          then.assert("a pass of the sweep fails for good, leaving it sweeping", async () => {
            assert.equal(await storedCount(directory, firstPush.id), 1);
            await withAutomationsDatabase(directory, (database) => {
              database
                .prepare(`INSERT INTO "event_expiry_automations" ("id", "sweep") VALUES (?, ?)`)
                .run(
                  "stored-events",
                  JSON.stringify({
                    status: "sweeping",
                    sweepAt: new Date().toISOString(),
                    cursor: null,
                  }),
                );
            });
          }),
          when.time.advance("31 days"),
          when.automation.ingestEvent(nextPush),
          then.assert("the next sweep expires the first push", async () => {
            assert.equal(await storedCount(directory, firstPush.id), 0);
          }),
          then.hooks.noFailed({ orgId: "org-1", objects: ["automations"] }),
        ],
      }),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
