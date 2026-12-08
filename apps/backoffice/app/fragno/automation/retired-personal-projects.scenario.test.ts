import { assert, expect, test } from "vitest";

import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  automationEventDetailSchema,
  automationEventListResultSchema,
} from "@fragno-dev/backoffice-api/v0/events";
import { UNALLOCATED } from "@fragno-dev/backoffice-api/v0/shared/allocation";
import Database from "better-sqlite3";

import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";

import { ApiObject } from "../../../workers/api-object";
import { AuthObject } from "../../../workers/auth-object";
import { AutomationsObject } from "../../../workers/automations-object";
import { UploadObject } from "../../../workers/upload-object";
import { backofficeFiles, defineBackofficeScenario, runBackofficeScenario } from "./scenario";

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  TELEGRAM: null,
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

const EVENT_ID = "auth:organization.created:org-1";
const owner = { kind: "user", userId: "user-1", jurisdiction: null } as const;
// No current scope can name a project a personal workspace owns, so only stored data holds one.
const retiredProject = { kind: "project", owner, projectId: "ledger" };

/** Rewrites `column` in every stored row of the Automations tables that have it. */
function rewriteStored(directory: string, files: string[], column: string, rewrite: string) {
  let changed = 0;
  for (const file of files) {
    const database = new Database(path.join(directory, file));
    try {
      const tables = database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as { name: string }[];
      for (const { name } of tables) {
        const columns = database.prepare(`PRAGMA table_info("${name}")`).all() as {
          name: string;
        }[];
        if (columns.some((candidate) => candidate.name === column)) {
          // Historical data bypasses current validation, as data written before the change did.
          changed += database
            .prepare(`UPDATE "${name}" SET "${column}" = ${rewrite}`)
            .run().changes;
        }
      }
    } finally {
      database.close();
    }
  }
  return changed;
}

test("events stored about a retired personal project stay readable", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "backoffice-retired-projects-"));
  try {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "events naming a retired personal project",
        files: backofficeFiles.systemOnly(),
        options: { sqliteDataDirectory: directory },
        setup: ({ given }) => [
          given.organization.exists({ id: "org-1", name: "Ada Labs", ownerUserId: owner.userId }),
        ],
        steps: ({ runner, then }) => [
          then.assert("System forwards an organization's creation", async (ctx) => {
            await ctx.runtime.objects.automations.singleton().commands.ingestEvent({
              id: EVENT_ID,
              scopeRestriction: null,
              allocation: UNALLOCATED,
              scope: { kind: "system" },
              source: "auth",
              eventType: "organization.created",
              occurredAt: "2026-01-01T00:00:00.000Z",
              sequence: null,
              payload: {
                organization: {
                  id: "org-1",
                  name: "Ada Labs",
                  slug: "ada-labs",
                  logoUrl: null,
                  metadata: null,
                  createdBy: owner.userId,
                  createdAt: "2026-01-01T00:00:00.000Z",
                  updatedAt: "2026-01-01T00:00:00.000Z",
                  deletedAt: null,
                },
              },
              actors: {
                initiator: { scope: "internal", type: "user", id: owner.userId, role: "initiator" },
                principal: null,
                delegation: [],
              },
              subject: { scope: { kind: "org", orgId: "org-1", jurisdiction: null }, note: "kept" },
              causation: { kind: "origin" },
            });
          }),
          runner.drain(),
          then.assert(
            "its subject and the forward's destination name a personal project",
            async () => {
              const files = (await readdir(directory)).filter(
                (file) => file.startsWith("automations-") && file.endsWith(".sqlite"),
              );
              const project = JSON.stringify(retiredProject).replaceAll("'", "''");
              expect(
                rewriteStored(
                  directory,
                  files,
                  "subject",
                  `CASE WHEN id = '${EVENT_ID}' THEN json_set(subject, '$.scope', json('${project}')) ELSE subject END`,
                ),
              ).toBeGreaterThan(0);
              expect(
                rewriteStored(
                  directory,
                  files,
                  "outcome",
                  `CASE WHEN json_extract(outcome, '$.kind') = 'event_forwarded' THEN json_set(outcome, '$.scope', json('${project}')) ELSE outcome END`,
                ),
              ).toBeGreaterThan(0);
            },
          ),
          then.assert(
            "reading it drops the subject's scope and names the owner as the destination",
            async (ctx) => {
              const automations = ctx.runtime.objects.automations.singleton().http;
              const listed = automationEventListResultSchema.parse(
                await (
                  await automations.fetch(
                    new Request("https://automations.test/api/automations/events?limit=500"),
                  )
                ).json(),
              );
              const fetched = automationEventDetailSchema.parse(
                await (
                  await automations.fetch(
                    new Request(`https://automations.test/api/automations/events/${EVENT_ID}`),
                  )
                ).json(),
              );
              const event = listed.events.find(({ id }) => id === EVENT_ID);
              assert(event);
              expect(fetched).toEqual(event);
              expect(event.subject).toEqual({ note: "kept" });
              expect(event.routing).toMatchObject({
                status: "matched",
                routes: [
                  {
                    status: "completed",
                    outcome: { kind: "event_forwarded", scope: owner },
                  },
                ],
              });
            },
          ),
        ],
      }),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
