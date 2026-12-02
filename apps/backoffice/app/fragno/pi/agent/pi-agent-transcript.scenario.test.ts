import { afterEach, assert, expect, test, vi } from "vitest";

import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import {
  createBackofficeServiceExecution,
  createBackofficeSystemExecution,
  type BackofficeExecutionContext,
} from "@/backoffice-runtime/context";
import type { InMemoryBackofficeRuntime } from "@/backoffice-runtime/in-memory-runtime";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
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

async function prompt(
  runtime: InMemoryBackofficeRuntime,
  execution: BackofficeExecutionContext,
  requestId: string,
  content: string,
) {
  const submitted = await runtime.objects.piManager.for(execution.scope).http.fetchAuthorized(
    new Request("https://pi-manager.test/api/pi-manager/agents/assistant/prompts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId, content }),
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
