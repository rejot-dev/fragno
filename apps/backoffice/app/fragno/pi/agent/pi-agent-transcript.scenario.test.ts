import { afterEach, assert, expect, test, vi } from "vitest";

import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import type { AutomationRouteCreateInput, AutomationRouteGrant } from "@leyway/api/v0/automation";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";

import type { Context } from "@earendil-works/pi-ai";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import {
  createBackofficeServiceExecution,
  createBackofficeSystemExecution,
  type BackofficeExecutionContext,
} from "@/backoffice-runtime/context";
import type { InMemoryBackofficeRuntime } from "@/backoffice-runtime/in-memory-runtime";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import { AUTOMATION_SYSTEM_INITIATOR } from "@/fragno/automation/actors";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { blobsR2BucketsFromEnv } from "@/fragno/blobs-r2-buckets";
import { createFakeR2 } from "@/fragno/blobs-r2.test-utils";
import { createRuntimeStateBackend } from "@/fragno/codemode/runtime-state-backend";
import { parseFrontmatter } from "@/lib/frontmatter";

import { BlobsObject } from "../../../../workers/blobs-object";
import { createScriptedPiAgentDependencies } from "../../../../workers/pi-durable-scenario.test-support";
import { PiObject } from "../../../../workers/pi-object";
import { UploadObject } from "../../../../workers/upload-object";

const org = { kind: "org", orgId: "org-1", jurisdiction: null } as const;
const buckets = blobsR2BucketsFromEnv(
  {
    BLOBS_R2_BUCKET: "backoffice-blobs",
    BLOBS_R2_ACCESS_KEY_ID: "access-key-1",
    BLOBS_R2_SECRET_ACCESS_KEY: "secret-key-1",
    BLOBS_R2_ENDPOINT: "https://account-1.r2.cloudflarestorage.com",
    DOCS_PUBLIC_BASE_URL: "https://backoffice.example/",
  },
  "local",
);
assert(buckets);

afterEach(() => {
  vi.useRealTimers();
});

/** Submits a prompt to the assistant, or to a subagent of it, and runs what it starts. */
async function prompt(
  runtime: InMemoryBackofficeRuntime,
  execution: BackofficeExecutionContext,
  requestId: string,
  content: string,
  subagent = false,
) {
  const submitted = await runtime.objects.piManager.for(execution.scope).http.fetchAuthorized(
    new Request("https://pi-manager.test/api/pi-manager/agents/assistant/prompts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId, content, subagent }),
    }),
    { execution, propagationContext: null },
  );
  assert.equal(submitted.status, 202, await submitted.clone().text());
  await runtime.drain();
}

async function notify(
  runtime: InMemoryBackofficeRuntime,
  execution: BackofficeExecutionContext,
  event: { id: string; source: string; eventType: string; payload: Record<string, unknown> },
) {
  const notified = await runtime.objects.piManager.for(execution.scope).http.fetchAuthorized(
    new Request("https://pi-manager.test/api/pi-manager/agents/assistant/notifications", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        routeId: null,
        event: { ...event, occurredAt: new Date().toISOString(), sequence: null, subject: null },
      }),
    }),
    { execution, propagationContext: null },
  );
  assert.equal(notified.status, 204, await notified.clone().text());
  await runtime.drain();
}

async function readWorkspaceFile(ctx: BackofficeScenarioContext, path: string) {
  const services = ctx.runtime.services;
  return await createRuntimeStateBackend({
    runtime: services,
    kernel: new BackofficeKernel(services),
    execution: createBackofficeSystemExecution(org),
  }).readFile(path);
}

/** A transcript file's frontmatter and its body, without the line breaks around it. */
async function readTranscript(ctx: BackofficeScenarioContext, path: string) {
  const parsed = parseFrontmatter<{ firstEntryId: number; lastEntryId: number }>(
    await readWorkspaceFile(ctx, path),
  );
  assert(parsed.ok, `${path} has frontmatter`);
  return parsed.value;
}

async function readBlob(ctx: BackofficeScenarioContext, key: string) {
  const run = await ctx.runCodemode({
    scope: org,
    code: `async () => {
      const { content } = await blobs.read({ key: ${JSON.stringify(key)}, offset: 0, length: 1048576 });
      return Array.from(content);
    }`,
  });
  return new TextDecoder().decode(new Uint8Array(run.result as number[]));
}

async function blobKeys(ctx: BackofficeScenarioContext) {
  const run = await ctx.runCodemode({
    scope: org,
    code: `async () => (await blobs.list({ prefix: "agents/" })).blobs.map((blob) => blob.key)`,
  });
  return run.result as string[];
}

/**
 * An organization route's automation acting on its own, with only the permissions its route grants
 * (see `archiveCaller`).
 */
function routeExecution(routeId: string): BackofficeExecutionContext {
  return {
    kind: "deferred",
    scope: org,
    scopeRestriction: null,
    actors: {
      initiator: AUTOMATION_SYSTEM_INITIATOR,
      principal: {
        scope: "internal",
        type: "automation",
        id: `automation-route/org:${org.orgId}/${routeId}`,
        role: "principal",
      },
      delegation: [],
    },
    allocation: UNALLOCATED,
  };
}

/** A route that grants its automation `grants`, which `routeExecution` acts as. */
function archiveCaller(
  id: string,
  grants: AutomationRouteGrant[],
): AutomationRouteCreateInput & { orgId: string } {
  return {
    orgId: org.orgId,
    id,
    name: id,
    enabled: true,
    priority: 100,
    trigger: { kind: "event", source: "archive", eventType: "requested", matcher: null },
    action: {
      kind: "start_workflow",
      authority: { kind: "organization-automation", grants },
      workflowScriptPath: "/workspace/automations/archive.workflow.js",
      instanceIdTemplate: `${id}-\${event.id}`,
    },
  };
}

test("an agent's transcript keeps each day's prose in the workspace and archives finished days as blobs", async () => {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: new Date("2026-12-01T09:30:00.000Z"),
    shouldAdvanceTime: true,
  });
  const execution = createBackofficeServiceExecution({
    scope: org,
    service: { type: "automation", id: "transcript-scenario" },
  });
  // Its string holds a three-backtick fence, so the transcript fences it with four.
  const writeInvoices = [
    "async () => {",
    '  await state.writeFile({ path: "/workspace/invoices/index.md", content: "```\\nInvoice 2026-118: paid\\n```" });',
    "}",
  ].join("\n");
  // A run that went on past a failed call, and one that failed.
  const readLedger = [
    "async () => {",
    "  try {",
    '    await state.readFile({ path: "/workspace/ledger.md" });',
    "  } catch {",
    '    return "no ledger";',
    "  }",
    "}",
  ].join("\n");
  const lockLedger = 'async () => {\n  throw new Error("The ledger is locked.");\n}';
  // More calls than a run records, then one that fails it.
  const scanLedger = [
    "async () => {",
    "  for (let index = 0; index < 51; index += 1) {",
    '    await state.exists({ path: "/workspace/ledger.md" });',
    "  }",
    '  await state.readFile({ path: "/workspace/ledger.md" });',
    "}",
  ].join("\n");
  // Built when asked, so each message carries the time the agent answered.
  const responses: FauxResponseStep[] = [
    () =>
      fauxAssistantMessage([fauxToolCall("codemode", { code: writeInvoices })], {
        stopReason: "toolUse",
      }),
    () => fauxAssistantMessage("They are in /workspace/invoices."),
    () => fauxAssistantMessage("You're welcome."),
    () =>
      fauxAssistantMessage([fauxToolCall("codemode", { code: readLedger })], {
        stopReason: "toolUse",
      }),
    () =>
      fauxAssistantMessage([fauxToolCall("codemode", { code: lockLedger })], {
        stopReason: "toolUse",
      }),
    () =>
      fauxAssistantMessage([fauxToolCall("codemode", { code: scanLedger })], {
        stopReason: "toolUse",
      }),
    () => fauxAssistantMessage("The ledger is locked."),
    () => fauxAssistantMessage("Noted."),
    () => fauxAssistantMessage("Good morning to you too."),
  ];
  const r2 = createFakeR2(buckets);
  // Upload refuses the next file write, or publishes it and then loses its answer, as on a dropped
  // connection.
  let nextWrite: "fails" | "loses its answer" | "succeeds" = "succeeds";
  class FlakyUploadObject extends UploadObject {
    override async fetch(request: Request) {
      const writes = request.method === "POST" && new URL(request.url).pathname.endsWith("/files");
      const outcome = writes ? nextWrite : "succeeds";
      if (writes) {
        nextWrite = "succeeds";
      }
      if (outcome === "fails") {
        return new Response(null, { status: 503 });
      }
      const response = await super.fetch(request);
      return outcome === "loses its answer" ? new Response(null, { status: 503 }) : response;
    }
  }
  const dayOne = "/workspace/agents/assistant/transcript/2026-12-01.md";
  const dayOneProse = [
    "# Assistant · 2026-12-01",
    "",
    "### 09:30 User",
    "",
    "Where are the invoices?",
    "",
    "### 09:30 Assistant",
    "",
    "````js",
    writeInvoices,
    "````",
    "",
    "### 09:30 Assistant",
    "",
    "They are in /workspace/invoices.",
  ].join("\n");
  const dayOneFrontmatter = {
    agent: "assistant",
    scope: "org:org-1",
    date: "2026-12-01",
    timezone: "UTC",
    part: 1,
    archive: "agents/assistant/transcript/2026-12-01.jsonl",
  };
  // The entries day one's file covers, as its frontmatter says after each turn.
  const dayOneEntries = { first: 0, last: 0 };

  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "agent transcripts",
      options: { drain: false },
      objects: {
        ...allLocalObjects,
        UPLOAD: (input) => new FlakyUploadObject(input),
        BLOBS: (input) => new BlobsObject({ ...input, storage: { buckets, fetch: r2.fetch } }),
        PI: ({ state, runtime, openPiSessionStore, piAgentIdFromConfig, nowEpochMs }) => {
          const faux = fauxProvider();
          faux.setResponses(responses);
          const models = createModels();
          models.setProvider(faux.provider);
          return new PiObject({
            state,
            runtime,
            dependencies: createScriptedPiAgentDependencies(models),
            openStorage: openPiSessionStore,
            idFromConfig: piAgentIdFromConfig,
            nowEpochMs,
          });
        },
      },
      piAvailableModels: [
        {
          provider: "faux",
          modelId: "faux-1",
          label: "Faux 1",
          contextWindow: 128_000,
          thinkingLevels: ["off"],
        },
      ],
      setup: ({ given }) => [given.organization.exists({ id: org.orgId })],
      steps: ({ then }) => [
        then.assert("a turn's prose is in the workspace once it ends", async (ctx) => {
          await prompt(ctx.runtime, execution, "invoices", "Where are the invoices?");

          const { frontmatter, body } = await readTranscript(ctx, dayOne);
          expect(body).toBe(dayOneProse);
          expect(frontmatter).toEqual({
            ...dayOneFrontmatter,
            firstEntryId: expect.any(Number),
            lastEntryId: expect.any(Number),
            updatedAt: expect.stringMatching(/^2026-12-01T09:30:/),
          });
          dayOneEntries.first = frontmatter.firstEntryId;
          dayOneEntries.last = frontmatter.lastEntryId;
          expect(dayOneEntries.last).toBeGreaterThan(dayOneEntries.first);
        }),
        then.assert("the next turn the same day is added after it, once", async (ctx) => {
          vi.setSystemTime(new Date("2026-12-01T17:05:00.000Z"));
          // The write lands without the agent hearing so; the next one must not repeat it.
          nextWrite = "loses its answer";
          await prompt(ctx.runtime, execution, "thanks", "Thanks!");
          assert.equal(nextWrite, "succeeds", "a transcript write lost its answer");

          const { frontmatter, body } = await readTranscript(ctx, dayOne);
          expect(body).toBe(
            `${dayOneProse}\n\n### 17:05 User\n\nThanks!\n\n### 17:05 Assistant\n\nYou're welcome.`,
          );
          expect(frontmatter).toMatchObject({
            ...dayOneFrontmatter,
            firstEntryId: dayOneEntries.first,
            updatedAt: expect.stringMatching(/^2026-12-01T17:05:/),
          });
          expect(frontmatter.lastEntryId).toBeGreaterThan(dayOneEntries.last);
          // A day is archived only once it is over.
          expect(await blobKeys(ctx)).toEqual([]);
        }),
        then.assert("a run's failures are in the prose, but not what went well", async (ctx) => {
          vi.setSystemTime(new Date("2026-12-01T17:30:00.000Z"));
          await prompt(ctx.runtime, execution, "ledger", "Check the ledger.");

          const { body } = await readTranscript(ctx, dayOne);
          const turn = body.slice(body.indexOf("### 17:30 User"));
          assert.equal(
            turn,
            [
              "### 17:30 User\n\nCheck the ledger.",
              `### 17:30 Assistant\n\n\x60\x60\x60js\n${readLedger}\n\x60\x60\x60`,
              "- 17:30 codemode ran, but calls failed:\n  - read /workspace/ledger.md: ENOENT: read '/workspace/ledger.md'",
              `### 17:30 Assistant\n\n\x60\x60\x60js\n${lockLedger}\n\x60\x60\x60`,
              "- 17:30 codemode failed: The ledger is locked.",
              `### 17:30 Assistant\n\n\x60\x60\x60js\n${scanLedger}\n\x60\x60\x60`,
              "- 17:30 codemode failed:\n  - 2 earlier calls not recorded\n  - read /workspace/ledger.md: ENOENT: read '/workspace/ledger.md'",
              "### 17:30 Assistant\n\nThe ledger is locked.",
            ].join("\n\n"),
          );
        }),
        then.assert("an event the agent handles is in its prose as delivered", async (ctx) => {
          vi.setSystemTime(new Date("2026-12-01T18:00:00.000Z"));
          // The write fails, and the agent, idle since, writes the prose once its retry is due.
          nextWrite = "fails";
          await notify(ctx.runtime, execution, {
            id: "message-1",
            source: "telegram",
            eventType: "message.received",
            payload: { text: "Invoice 2026-119 arrived." },
          });
          assert.equal(nextWrite, "succeeds", "a transcript write failed");
          expect((await readTranscript(ctx, dayOne)).body).not.toContain("Invoice 2026-119");
          vi.setSystemTime(new Date("2026-12-01T18:02:00.000Z"));
          await ctx.runtime.drain();

          const { frontmatter, body } = await readTranscript(ctx, dayOne);
          expect(body).toMatch(
            /The ledger is locked\.\n\n### 18:00 Event telegram message\.received\n\n\{"subject":null,"payload":\{"text":"Invoice 2026-119 arrived\."\}\}\n\n### 18:00 Assistant\n\nNoted\.$/,
          );
          expect(frontmatter.firstEntryId).toBe(dayOneEntries.first);
          dayOneEntries.last = frontmatter.lastEntryId;
        }),
        then.assert(
          "a new day starts its own file and archives the day before as a blob",
          async (ctx) => {
            vi.setSystemTime(new Date("2026-12-02T08:00:00.000Z"));
            await prompt(ctx.runtime, execution, "morning", "Good morning.");

            const dayTwo = await readTranscript(
              ctx,
              "/workspace/agents/assistant/transcript/2026-12-02.md",
            );
            assert.equal(
              dayTwo.body,
              "# Assistant · 2026-12-02\n\n### 08:00 User\n\nGood morning.\n\n### 08:00 Assistant\n\nGood morning to you too.",
            );
            expect(dayTwo.frontmatter).toMatchObject({
              date: "2026-12-02",
              part: 1,
              archive: "agents/assistant/transcript/2026-12-02.jsonl",
            });
            expect(await blobKeys(ctx)).toEqual(["agents/assistant/transcript/2026-12-01.jsonl"]);

            const [header, ...lines] = (
              await readBlob(ctx, "agents/assistant/transcript/2026-12-01.jsonl")
            )
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line) as { entry: { id: number } });
            expect(header).toMatchObject({ type: "pi-durable-agent", day: "2026-12-01" });
            const archived = JSON.stringify(lines);
            // The whole record, tool calls included, which the prose leaves out.
            expect(archived).toContain("Invoice 2026-118: paid");
            expect(archived).toContain("You're welcome.");
            expect(archived).not.toContain("Good morning.");
            // The archive holds the entries day one's file covers, and none of day two's.
            const ids = lines.map(({ entry }) => entry.id);
            expect(ids[0]).toBe(dayOneEntries.first);
            expect(ids).toContain(dayOneEntries.last);
            expect(Math.max(...ids)).toBeLessThan(dayTwo.frontmatter.firstEntryId);
          },
        ),
      ],
    }),
  );
});

test("each subagent is transcribed once it ends, and again on request", async () => {
  const execution = createBackofficeServiceExecution({
    scope: org,
    service: { type: "automation", id: "subagent-transcript-scenario" },
  });
  const writeInvoice =
    'async () => {\n  await state.writeFile({ path: "/workspace/invoice-2.md", content: "paid" });\n}';
  // Each conversation answers what it was asked last; the second invoice's writes a file first.
  const answer: FauxResponseStep = (context: Context) => {
    const content = context.messages.filter((message) => message.role === "user").at(-1)?.content;
    const asked =
      typeof content === "string"
        ? content
        : (content ?? []).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    const ranTools = context.messages.some((message) => message.role === "toolResult");
    return asked === "Check invoice 2." && !ranTools
      ? fauxAssistantMessage([fauxToolCall("codemode", { code: writeInvoice })], {
          stopReason: "toolUse",
        })
      : fauxAssistantMessage(`Answered: ${asked}`);
  };
  const r2 = createFakeR2(buckets);
  // Each subagent's transcript as the agent wrote it, by its request ID.
  const transcripts = new Map<string, { key: string; archive: string; prose: string }>();

  async function subagentArchives(ctx: BackofficeScenarioContext) {
    return (await blobKeys(ctx)).filter((key) => key.startsWith("agents/assistant/subagents/"));
  }

  async function runCode(ctx: BackofficeScenarioContext, code: string) {
    return (await ctx.runCodemode({ scope: org, code })).result;
  }

  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "subagent transcripts",
      options: { drain: false },
      objects: {
        ...allLocalObjects,
        BLOBS: (input) => new BlobsObject({ ...input, storage: { buckets, fetch: r2.fetch } }),
        PI: ({ state, runtime, openPiSessionStore, piAgentIdFromConfig, nowEpochMs }) => {
          const faux = fauxProvider();
          faux.setResponses(Array.from({ length: 8 }, () => answer));
          const models = createModels();
          models.setProvider(faux.provider);
          return new PiObject({
            state,
            runtime,
            dependencies: createScriptedPiAgentDependencies(models),
            openStorage: openPiSessionStore,
            idFromConfig: piAgentIdFromConfig,
            nowEpochMs,
          });
        },
      },
      piAvailableModels: [
        {
          provider: "faux",
          modelId: "faux-1",
          label: "Faux 1",
          contextWindow: 128_000,
          thinkingLevels: ["off"],
        },
      ],
      setup: ({ given }) => [
        given.organization.exists({ id: org.orgId }),
        given.router.route(
          archiveCaller("archive-reader", [
            BACKOFFICE_PERMISSION.pi.read,
            BACKOFFICE_PERMISSION.upload.modify,
          ]),
        ),
        given.router.route(archiveCaller("agent-runner", [BACKOFFICE_PERMISSION.pi.modify])),
      ],
      steps: ({ then }) => [
        then.assert(
          "a subagent that ended has its prose in the workspace and its entries in a blob",
          async (ctx) => {
            await prompt(ctx.runtime, execution, "hello", "Hello.");
            await prompt(ctx.runtime, execution, "invoice-1", "Check invoice 1.", true);
            await prompt(ctx.runtime, execution, "invoice-2", "Check invoice 2.", true);

            const keys = await subagentArchives(ctx);
            expect(keys).toEqual([
              "agents/assistant/subagents/invoice-1.jsonl",
              "agents/assistant/subagents/invoice-2.jsonl",
            ]);
            for (const archive of keys) {
              const [header, ...lines] = (await readBlob(ctx, archive))
                .trim()
                .split("\n")
                .map((line) => JSON.parse(line) as Record<string, unknown>);
              expect(header).toMatchObject({
                type: "pi-durable-subagent",
                version: 1,
                order: "oldest-first",
                agent: { agentName: "assistant", scope: org },
                subagent: { askedBy: { kind: "person" }, state: { status: "answered" } },
              });
              const { requestId, task } = (
                header as { subagent: { requestId: string; task: string } }
              ).subagent;
              // The subagent's whole conversation, and none of the agent's own.
              const entries = JSON.stringify(lines);
              expect(entries).toContain(task);
              expect(entries).toContain(`Answered: ${task}`);
              expect(entries).not.toContain("Hello.");

              const key = archive.replace(/\.jsonl$/, ".md");
              const { frontmatter, body } = await readTranscript(ctx, `/workspace/${key}`);
              expect(frontmatter).toEqual({
                agent: "assistant",
                scope: "org:org-1",
                requestId,
                askedBy: "person",
                status: "answered",
                startedAt: expect.any(String),
                part: 1,
                firstEntryId: lines.map((line) => (line as { entry: { id: number } }).entry.id)[0],
                lastEntryId: expect.any(Number),
                archive,
              });
              transcripts.set(requestId, {
                key,
                archive: await readBlob(ctx, archive),
                prose: await readWorkspaceFile(ctx, `/workspace/${key}`),
              });
              const said = body.replace(/### \d\d:\d\d /g, "### ");
              expect(said).toBe(
                requestId === "invoice-1"
                  ? "# Assistant · subagent invoice-1\n\n### Task\n\nCheck invoice 1.\n\n### Assistant\n\nAnswered: Check invoice 1."
                  : `# Assistant · subagent invoice-2\n\n### Task\n\nCheck invoice 2.\n\n### Assistant\n\n\x60\x60\x60js\n${writeInvoice}\n\x60\x60\x60\n\n### Assistant\n\nAnswered: Check invoice 2.`,
              );
            }
            expect([...transcripts.keys()].sort()).toEqual(["invoice-1", "invoice-2"]);
          },
        ),
        then.assert(
          "pi.agent.archiveSubagents writes what is missing again, and keeps what someone edited",
          async (ctx) => {
            const lost = transcripts.get("invoice-1")!;
            const edited = transcripts.get("invoice-2")!;
            await runCode(
              ctx,
              `async () => {
                await blobs.delete({ key: ${JSON.stringify(lost.key.replace(/\.md$/, ".jsonl"))} });
                await state.rm({ path: ${JSON.stringify(`/workspace/${lost.key}`)} });
                await state.writeFile({ path: ${JSON.stringify(`/workspace/${edited.key}`)}, content: "Edited." });
              }`,
            );

            const result = await runCode(
              ctx,
              `async () => await pi.archiveSubagents({ agentName: "assistant" })`,
            );

            expect(result).toEqual({
              archived: ["invoice-1", "invoice-2"].map((requestId) => {
                const { key } = transcripts.get(requestId)!;
                return {
                  requestId,
                  transcript: [`/workspace/${key}`],
                  archive: [key.replace(/\.md$/, ".jsonl")],
                };
              }),
            });
            for (const { key, archive } of transcripts.values()) {
              assert.equal(await readBlob(ctx, key.replace(/\.md$/, ".jsonl")), archive, key);
            }
            assert.equal(await readWorkspaceFile(ctx, `/workspace/${lost.key}`), lost.prose);
            assert.equal(await readWorkspaceFile(ctx, `/workspace/${edited.key}`), "Edited.");
          },
        ),
        then.assert(
          "archiving takes reading agents and writing files, not running agents",
          async (ctx) => {
            const archive = (routeId: string) =>
              ctx.runtime.objects.piManager.for(org).http.fetchAuthorized(
                new Request(
                  "https://pi-manager.test/api/pi-manager/agents/assistant/subagents/archive",
                  {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ cursor: null }),
                  },
                ),
                { execution: routeExecution(routeId), propagationContext: null },
              );

            const reader = await archive("archive-reader");
            assert.equal(reader.status, 200, await reader.clone().text());
            const runner = await archive("agent-runner");
            assert.equal(runner.status, 403, await runner.clone().text());
          },
        ),
      ],
    }),
  );
});

test("a subagent that cannot be archived holds no day's archive back", async () => {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: new Date("2026-12-01T09:30:00.000Z"),
    shouldAdvanceTime: true,
  });
  const execution = createBackofficeServiceExecution({
    scope: org,
    service: { type: "automation", id: "subagent-failure-scenario" },
  });
  const r2 = createFakeR2(buckets);
  // How often each blob was stored; a subagent's archive never is.
  const stores = new Map<string, number>();
  class FailingSubagentBlobsObject extends BlobsObject {
    override async storeBlob(blob: Parameters<BlobsObject["storeBlob"]>[0]) {
      stores.set(blob.key, (stores.get(blob.key) ?? 0) + 1);
      if (blob.key.includes("/subagents/")) {
        throw new Error("Storage refused the subagent's archive.");
      }
      return await super.storeBlob(blob);
    }
  }
  const dayOneArchive = "agents/assistant/transcript/2026-12-01.jsonl";

  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "subagent archive failure",
      options: { drain: false },
      objects: {
        ...allLocalObjects,
        BLOBS: (input) =>
          new FailingSubagentBlobsObject({ ...input, storage: { buckets, fetch: r2.fetch } }),
        PI: ({ state, runtime, openPiSessionStore, piAgentIdFromConfig, nowEpochMs }) => {
          const faux = fauxProvider();
          faux.setResponses(Array.from({ length: 4 }, () => fauxAssistantMessage("Done.")));
          const models = createModels();
          models.setProvider(faux.provider);
          return new PiObject({
            state,
            runtime,
            dependencies: createScriptedPiAgentDependencies(models),
            openStorage: openPiSessionStore,
            idFromConfig: piAgentIdFromConfig,
            nowEpochMs,
          });
        },
      },
      piAvailableModels: [
        {
          provider: "faux",
          modelId: "faux-1",
          label: "Faux 1",
          contextWindow: 128_000,
          thinkingLevels: ["off"],
        },
      ],
      setup: ({ given }) => [given.organization.exists({ id: org.orgId })],
      steps: ({ then }) => [
        then.assert("the next day's pass stores the day before once, and retries", async (ctx) => {
          await prompt(ctx.runtime, execution, "hello", "Hello.");
          await prompt(ctx.runtime, execution, "check", "Check the invoices.", true);
          vi.setSystemTime(new Date("2026-12-02T08:00:00.000Z"));
          await prompt(ctx.runtime, execution, "morning", "Good morning.");
          // The pass failed on the subagent, and retries a minute later.
          vi.setSystemTime(new Date("2026-12-02T08:02:00.000Z"));
          await ctx.runtime.drain();

          expect(await blobKeys(ctx)).toEqual([dayOneArchive]);
          assert.equal(stores.get(dayOneArchive), 1);
          const subagentAttempts = [...stores]
            .filter(([key]) => key.includes("/subagents/"))
            .reduce((total, [, count]) => total + count, 0);
          expect(subagentAttempts).toBeGreaterThanOrEqual(2);
        }),
      ],
    }),
  );
});

test("subagents asked for under IDs refused since keep transcripts of their own", async () => {
  const execution = createBackofficeServiceExecution({
    scope: org,
    service: { type: "automation", id: "refused-id-scenario" },
  });
  const r2 = createFakeR2(buckets);
  // The prompt route refuses these now, but an earlier deployment's queue handed them over.
  const refusedSince: Record<string, string> = { dotted: "invoice.2", slashed: "invoice/2" };
  class EarlierQueuePiObject extends PiObject {
    override async recordSubagent(...args: Parameters<PiObject["recordSubagent"]>) {
      const [config, requestId, subagent] = args;
      const earlier = refusedSince[requestId] ?? requestId;
      return await super.recordSubagent(
        config,
        earlier,
        subagent.status === "waiting"
          ? { ...subagent, ask: { ...subagent.ask, requestId: earlier } }
          : subagent,
      );
    }
    override async startSubagent(...args: Parameters<PiObject["startSubagent"]>) {
      const [config, revision, turn, ask] = args;
      const requestId = refusedSince[ask.requestId] ?? ask.requestId;
      return await super.startSubagent(config, revision, turn, { ...ask, requestId });
    }
  }

  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "subagent transcripts under refused IDs",
      options: { drain: false },
      objects: {
        ...allLocalObjects,
        BLOBS: (input) => new BlobsObject({ ...input, storage: { buckets, fetch: r2.fetch } }),
        PI: ({ state, runtime, openPiSessionStore, piAgentIdFromConfig, nowEpochMs }) => {
          const faux = fauxProvider();
          faux.setResponses(Array.from({ length: 3 }, () => fauxAssistantMessage("Done.")));
          const models = createModels();
          models.setProvider(faux.provider);
          return new EarlierQueuePiObject({
            state,
            runtime,
            dependencies: createScriptedPiAgentDependencies(models),
            openStorage: openPiSessionStore,
            idFromConfig: piAgentIdFromConfig,
            nowEpochMs,
          });
        },
      },
      piAvailableModels: [
        {
          provider: "faux",
          modelId: "faux-1",
          label: "Faux 1",
          contextWindow: 128_000,
          thinkingLevels: ["off"],
        },
      ],
      setup: ({ given }) => [given.organization.exists({ id: org.orgId })],
      steps: ({ then }) => [
        then.assert("each is named by its number, beside the ID both resemble", async (ctx) => {
          await prompt(ctx.runtime, execution, "dotted", "Check the dotted.", true);
          await prompt(ctx.runtime, execution, "slashed", "Check the slashed.", true);
          await prompt(ctx.runtime, execution, "invoice-2", "Check the dashed.", true);

          const { result } = await ctx.runCodemode({
            scope: org,
            code: `async () => await pi.archiveSubagents({ agentName: "assistant" })`,
          });
          const { archived } = result as {
            archived: { requestId: string; transcript: string[]; archive: string[] }[];
          };
          const numbered = {
            transcript: [
              expect.stringMatching(/^\/workspace\/agents\/assistant\/subagents\/\d+\.md$/),
            ],
            archive: [expect.stringMatching(/^agents\/assistant\/subagents\/\d+\.jsonl$/)],
          };
          expect(archived).toEqual([
            { requestId: "invoice.2", ...numbered },
            { requestId: "invoice/2", ...numbered },
            {
              requestId: "invoice-2",
              transcript: ["/workspace/agents/assistant/subagents/invoice-2.md"],
              archive: ["agents/assistant/subagents/invoice-2.jsonl"],
            },
          ]);
          const tasks = ["Check the dotted.", "Check the slashed.", "Check the dashed."];
          for (const [index, { transcript, archive }] of archived.entries()) {
            expect(await readWorkspaceFile(ctx, transcript[0])).toContain(tasks[index]);
            expect(await readBlob(ctx, archive[0])).toContain(tasks[index]);
          }
        }),
      ],
    }),
  );
});
