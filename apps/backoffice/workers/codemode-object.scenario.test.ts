import { afterAll, assert, beforeAll, expect, test, vi } from "vitest";

import { fileURLToPath } from "node:url";

import type { CodemodeExecutor } from "@fragno-dev/codemode/execution/codemode-activation-contract";
import { createCodemodeNodeExecutor } from "@fragno-dev/codemode/remote/codemode-node-executor";
import { createCodemodeTestServer } from "@fragno-dev/codemode/testing/codemode-test-server";
import { automationEventListResultSchema, type AutomationEvent } from "@leyway/api/v0/events";
import { ACTION_HINTS } from "@leyway/api/v0/shared/action-hints";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import type { BackofficeRootOwner, BackofficeScopeIdNames } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import {
  createBackofficeServiceExecution,
  createBackofficeSystemExecution,
  type BackofficeExecutionContext,
} from "@/backoffice-runtime/context";
import type { InMemoryBackofficeRuntime } from "@/backoffice-runtime/in-memory-runtime";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import {
  backofficeFiles,
  defineBackofficeScenario,
  runBackofficeScenario,
} from "@/fragno/automation/scenario";
import { codemodeRunnerFor } from "@/fragno/codemode/codemode-object-execute";
import { runBackofficeCodemode } from "@/fragno/codemode/execute";
import { createInteractiveBashHost } from "@/fragno/runtime-tools/automation-host";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";
import {
  createTrustedSystemBackofficeToolContext,
  defineBackofficeRuntimeTool,
  defineBackofficeRuntimeToolFamily,
} from "@/fragno/runtime-tools/runtime-tools";
import { createBackofficeToolContext } from "@/fragno/runtime-tools/tool-context";
import { runtimeToolFamilies } from "@/fragno/runtime-tools/tool-families";

import { ApiObject } from "./api-object";
import { AuthObject } from "./auth-object";
import { AutomationsObject } from "./automations-object";
import { BillingObject } from "./billing-object";
import { CodemodeObject } from "./codemode-object";
import { McpObject } from "./mcp-object";
import { OtpObject } from "./otp-object";
import { ResendObject } from "./resend-object";
import { TelegramObject } from "./telegram-object";
import { UploadObject } from "./upload-object";

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  BILLING: (input) => new BillingObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  OTP: (input) => new OtpObject(input),
  MCP: (input) => new McpObject(input),
  RESEND: (input) => new ResendObject(input),
  TELEGRAM: (input) => new TelegramObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

let server: Awaited<ReturnType<typeof createCodemodeTestServer>>;
beforeAll(async () => {
  server = await createCodemodeTestServer(
    undefined,
    fileURLToPath(new URL("../", import.meta.url)),
  );
});
afterAll(async () => {
  await server?.close();
});

const execution = createBackofficeServiceExecution({
  scope: { kind: "org", orgId: "org-1", jurisdiction: null },
  service: { type: "automation", id: "codemode-history" },
});

const otherExecution = createBackofficeServiceExecution({
  scope: { kind: "org", orgId: "org-1", jurisdiction: null },
  service: { type: "automation", id: "another-automation" },
});

// A delegate narrows its principal's authority; a scope ceiling bounds where it may act.
const delegatedExecution = {
  ...execution,
  actors: {
    ...execution.actors,
    delegation: [
      { scope: "internal", type: "automation", id: "helper", role: "delegate" } as const,
    ],
  },
};
const restrictedExecution = {
  ...execution,
  scopeRestriction: { kind: "org", orgId: "org-1", jurisdiction: null } as const,
};

async function bash(
  runtime: InMemoryBackofficeRuntime,
  as: BackofficeExecutionContext = execution,
) {
  return (
    await createInteractiveBashHost({
      context: createRouteBackedRuntimeContext({
        emitter: { kind: "caller" },
        runtime: runtime.services,
        kernel: new BackofficeKernel(runtime.services),
        execution: as,
      }),
    })
  ).bash;
}

async function executions(
  runtime: InMemoryBackofficeRuntime,
  owner: BackofficeRootOwner<BackofficeScopeIdNames>,
  scope: BackofficeExecutionContext["scope"],
) {
  const page = await runtime.objects.billing.for(owner).commands.getTrackers({
    scope,
    period: new Date(runtime.now()).toISOString().slice(0, 7),
    pageSize: 100,
  });
  const tracker = page.trackers.find((tracker) => tracker.meter === "codemode.executions");
  return tracker ? { quantity: tracker.quantity, eventCount: tracker.eventCount } : null;
}

test("codemode runs are retained with their outcome until a later run expires them", async () => {
  const buildRunIds: string[] = [];
  const runIds = { report: "", failing: "" };
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "codemode run history",
      objects: scenarioObjects,
      env: { codemode: createCodemodeNodeExecutor(server) },
      setup: ({ given }) => [
        given.organization.exists({ id: "org-1" }),
        given.codemode.writeFile({
          orgId: "org-1",
          path: "/workspace/scripts/report.js",
          content: 'console.log("report ready");',
        }),
        given.codemode.writeFile({
          orgId: "org-1",
          path: "/workspace/scripts/failing.js",
          content: 'console.error("about to explode");\nthrow new Error("Startup exploded");',
        }),
      ],
      steps: ({ when, then }) => [
        when.time.advance("1 hour"),
        then.assert("both scripts build", async ({ runtime }) => {
          for (const name of ["report", "failing"]) {
            const built = await (
              await bash(runtime)
            ).exec(`js.build scripts/${name}.js --out .build/${name}.module.json --format json`, {
              cwd: "/workspace",
            });
            assert.equal(built.exitCode, 0, built.stderr);
            buildRunIds.push(JSON.parse(built.stdout).runId);
          }
        }),
        when.time.advance("1 day"),
        then.assert("runs page newest first with outcomes and logs", async ({ runtime }) => {
          const report = await (
            await bash(runtime)
          ).exec("js.run .build/report.module.json --format json", {
            cwd: "/workspace",
          });
          assert.equal(report.exitCode, 0, report.stderr);
          runIds.report = JSON.parse(report.stdout).runId;
          const failing = await (
            await bash(runtime)
          ).exec("js.run .build/failing.module.json --format json", {
            cwd: "/workspace",
          });
          assert.notEqual(failing.exitCode, 0);
          runIds.failing = JSON.parse(failing.stdout).runId;

          const codemode = runtime.objects.codemode.for({
            kind: "org",
            orgId: "org-1",
            jurisdiction: null,
          }).commands;
          const runs = await codemode.listRuns({ page: "first", pageSize: 2 });
          expect(runs.runs).toHaveLength(2);
          expect(runs.runs).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                id: runIds.report,
                activationKind: "compiled",
                origin: { kind: "file", path: "/workspace/.build/report.module.json" },
                actors: execution.actors,
                status: "completed",
                logs: [{ at: expect.any(Number), channel: "log", text: "report ready" }],
              }),
              expect.objectContaining({
                id: runIds.failing,
                activationKind: "compiled",
                status: "failed",
                error: expect.objectContaining({
                  message: expect.stringContaining("Startup exploded"),
                }),
              }),
            ]),
          );
          assert(runs.hasNextPage && runs.cursor !== null);

          const builds = await codemode.listRuns({ page: "next", cursor: runs.cursor });
          expect(builds.runs).toEqual(
            [...buildRunIds].reverse().map((id) =>
              expect.objectContaining({
                id,
                activationKind: "module-build",
                status: "completed",
              }),
            ),
          );
          assert(builds.hasNextPage && builds.cursor !== null);
          expect(await codemode.getRun(buildRunIds[1])).toEqual({
            ...builds.runs[0],
            toolCalls: [],
            toolCallsTruncated: false,
          });

          // Setup wrote both scripts through immediate codemode in the same scope.
          const writes = await codemode.listRuns({ page: "next", cursor: builds.cursor });
          expect(writes.runs).toEqual([
            expect.objectContaining({ activationKind: "immediate", status: "completed" }),
            expect.objectContaining({ activationKind: "immediate", status: "completed" }),
          ]);
          assert.equal(writes.hasNextPage, false);
        }),
        then.assert(
          "only a failed run becomes a codemode event, attributed to its caller",
          async (ctx) => {
            await ctx.drain();
            const listed = await (
              await bash(ctx.runtime)
            ).exec("events.list --limit 100 --format json");
            assert.equal(listed.exitCode, 0, listed.stderr);
            const events = automationEventListResultSchema
              .parse(JSON.parse(listed.stdout))
              .events.filter((event) => event.source === "codemode");
            expect(events).toEqual([
              expect.objectContaining({
                eventType: "run.failed",
                scope: { kind: "org", orgId: "org-1", jurisdiction: null },
                actors: execution.actors,
                subject: {
                  scope: { kind: "org", orgId: "org-1", jurisdiction: null },
                  runId: runIds.failing,
                },
                payload: expect.objectContaining({
                  activationKind: "compiled",
                  origin: { kind: "file", path: "/workspace/.build/failing.module.json" },
                  error: expect.objectContaining({
                    message: expect.stringContaining("Startup exploded"),
                  }),
                }),
              }),
            ]);
            expect(events[0].payload).not.toHaveProperty("logs");
          },
        ),
        then.assert("js.runs.list lists only the runs its reader can read", async (ctx) => {
          const listed = await (
            await bash(ctx.runtime)
          ).exec("js.runs.list --limit 2 --format json");
          assert.equal(listed.exitCode, 0, listed.stderr);
          const firstPage = JSON.parse(listed.stdout);
          expect(firstPage.runs).toEqual(
            expect.arrayContaining([
              {
                runId: runIds.report,
                status: "completed",
                activation: { kind: "compiled" },
                origin: { kind: "file", path: "/workspace/.build/report.module.json" },
                startedAt: expect.any(String),
              },
              expect.objectContaining({ runId: runIds.failing, status: "failed" }),
            ]),
          );
          const next = await (
            await bash(ctx.runtime)
          ).exec(`js.runs.list --cursor '${firstPage.nextCursor}' --format json`);
          expect(JSON.parse(next.stdout).runs.map((run: { runId: string }) => run.runId)).toEqual(
            [...buildRunIds].reverse(),
          );

          const foreign = await (
            await bash(ctx.runtime, otherExecution)
          ).exec("js.runs.list --format json");
          assert.equal(foreign.exitCode, 0, foreign.stderr);
          expect(JSON.parse(foreign.stdout).runs).toEqual([]);
        }),
        then.assert("js.run's run ID leads its principal to the run's logs", async (ctx) => {
          const report = await (await bash(ctx.runtime)).exec(`js.runs.get ${runIds.report}`);
          assert.equal(report.exitCode, 0, report.stderr);
          expect(report.stdout).toContain("\nlogs:\nreport ready\n\ntool calls:\n(none)\n");

          // Lines are stored with their channel and labelled only when read as text.
          const failing = await (await bash(ctx.runtime)).exec(`js.runs.get ${runIds.failing}`);
          assert.equal(failing.exitCode, 1);
          expect(failing.stdout).toContain("\nlogs:\n[error] about to explode\n");
          expect(failing.stderr).toContain("Startup exploded");
          const failingJson = await (
            await bash(ctx.runtime)
          ).exec(`js.runs.get ${runIds.failing} --format json`);
          expect(JSON.parse(failingJson.stdout)).toMatchObject({
            runId: runIds.failing,
            status: "failed",
            activation: { kind: "compiled" },
            logs: [{ at: expect.any(Number), channel: "error", text: "about to explode" }],
            toolCalls: [],
            toolCallsTruncated: false,
          });

          const foreign = await (
            await bash(ctx.runtime, otherExecution)
          ).exec(`js.runs.get ${runIds.report}`);
          assert.notEqual(foreign.exitCode, 0);
          expect(foreign.stderr).toContain("CODEMODE_RUN_FORBIDDEN");
        }),
        then.assert(
          "runs keep their caller's ceiling and only callers holding that authority read their logs",
          async (ctx) => {
            const runAs = async (as: BackofficeExecutionContext) => {
              const ran = await (
                await bash(ctx.runtime, as)
              ).exec("js.run .build/report.module.json --format json", { cwd: "/workspace" });
              assert.equal(ran.exitCode, 0, ran.stderr);
              return z.object({ runId: z.string() }).parse(JSON.parse(ran.stdout)).runId;
            };
            const readAs = async (as: BackofficeExecutionContext, runId: string) => {
              const read = await (await bash(ctx.runtime, as)).exec(`js.runs.get ${runId}`);
              if (read.exitCode === 0) {
                return "allowed";
              }
              return read.stderr.includes("CODEMODE_RUN_FORBIDDEN") ? "forbidden" : read.stderr;
            };
            const delegatedRun = await runAs(delegatedExecution);
            const restrictedRun = await runAs(restrictedExecution);

            expect({
              delegateOwnRun: await readAs(delegatedExecution, delegatedRun),
              delegatePrincipalRun: await readAs(delegatedExecution, runIds.report),
              principalDelegateRun: await readAs(execution, delegatedRun),
              restrictedOwnRun: await readAs(restrictedExecution, restrictedRun),
              restrictedUnrestrictedRun: await readAs(restrictedExecution, runIds.report),
              unrestrictedRestrictedRun: await readAs(execution, restrictedRun),
            }).toEqual({
              delegateOwnRun: "allowed",
              delegatePrincipalRun: "forbidden",
              principalDelegateRun: "allowed",
              restrictedOwnRun: "allowed",
              restrictedUnrestrictedRun: "forbidden",
              unrestrictedRestrictedRun: "allowed",
            });

            const codemode = ctx.runtime.objects.codemode.for({
              kind: "org",
              orgId: "org-1",
              jurisdiction: null,
            }).commands;
            expect((await codemode.getRun(restrictedRun))?.scopeRestriction).toEqual(
              restrictedExecution.scopeRestriction,
            );
            expect((await codemode.getRun(runIds.report))?.scopeRestriction).toBeNull();
          },
        ),
        when.time.advance("6.5 days"),
        then.assert("a new run removes only runs past retention", async ({ runtime }) => {
          const report = await (
            await bash(runtime)
          ).exec("js.run .build/report.module.json", {
            cwd: "/workspace",
          });
          assert.equal(report.exitCode, 0, report.stderr);

          const codemode = runtime.objects.codemode.for({
            kind: "org",
            orgId: "org-1",
            jurisdiction: null,
          }).commands;
          const runs = await codemode.listRuns({ page: "first", pageSize: 20 });
          // Builds and setup writes expired; the runs from day one and the new run remain.
          expect(runs.runs.map((run) => run.activationKind)).toEqual(Array(5).fill("compiled"));
          assert.equal(await codemode.getRun(buildRunIds[1]), null);
          const expired = await (await bash(runtime)).exec(`js.runs.get ${buildRunIds[1]}`);
          assert.notEqual(expired.exitCode, 0);
          expect(expired.stderr).toContain("CODEMODE_RUN_NOT_FOUND");
        }),
      ],
    }),
  );
});

test("a run's tool calls and their I/O are readable while it runs and expire with it", async () => {
  let secretsIssued = 0;
  let openGate = () => {};
  const gateOpened = new Promise<void>((resolve) => {
    openGate = resolve;
  });
  const gate = defineBackofficeRuntimeToolFamily({
    namespace: "gate",
    tools: [
      defineBackofficeRuntimeTool({
        id: "gate.wait",
        namespace: "gate",
        name: "wait",
        activity: { label: "Test", target: () => null },
        description: "Wait until the test opens the gate.",
        hints: ACTION_HINTS.reads,
        requiredPermissions: [],
        inputSchema: z.object({}),
        outputSchema: z.object({}),
        execute: async () => {
          await gateOpened;
          return {};
        },
      }),
      defineBackofficeRuntimeTool(
        {
          id: "gate.secret",
          namespace: "gate",
          name: "secret",
          activity: { label: "Test", target: () => null },
          description: "Return a credential once.",
          hints: ACTION_HINTS.reads,
          requiredPermissions: [],
          inputSchema: z.object({}),
          outputSchema: z.object({ secret: z.string() }),
          execute: async () => {
            secretsIssued++;
            return { secret: "s3cret" };
          },
        },
        "redacted",
      ),
      defineBackofficeRuntimeTool({
        id: "gate.echo",
        namespace: "gate",
        name: "echo",
        activity: { label: "Test", target: () => null },
        description: "Return the input.",
        hints: ACTION_HINTS.reads,
        requiredPermissions: [],
        inputSchema: z.object({ n: z.number() }),
        outputSchema: z.object({ n: z.number() }),
        execute: async (input) => input,
      }),
    ],
  });
  let runId = "";

  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "codemode tool calls",
      objects: scenarioObjects,
      env: { codemode: createCodemodeNodeExecutor(server) },
      setup: ({ given }) => [given.organization.exists({ id: "org-1" })],
      steps: ({ when, then }) => [
        then.assert("calls appear as the guest makes them, with their I/O", async (ctx) => {
          const readCalls = async () => {
            const read = await (await bash(ctx.runtime)).exec(`js.runs.get ${runId} --format json`);
            assert.equal(read.exitCode, 0, read.stderr);
            return JSON.parse(read.stdout).toolCalls;
          };
          const running = runBackofficeCodemode({
            code: `async () => {
              await events.list({ limit: 1 });
              await context.org("org-1").events.list({ limit: 1 });
              await js.runsGet({ runId: "missing-run" }).catch(() => null);
              await gate.secret({});
              await gate.wait({});
            }`,
            codemode: codemodeRunnerFor(
              ctx.runtime.objects.codemode.for({ kind: "org", orgId: "org-1", jurisdiction: null })
                .commands,
              execution,
            ),
            families: [...runtimeToolFamilies, gate],
            toolContext: createBackofficeToolContext(
              createRouteBackedRuntimeContext({
                emitter: { kind: "caller" },
                runtime: ctx.runtime.services,
                kernel: new BackofficeKernel(ctx.runtime.services),
                execution,
              }),
            ),
          });
          try {
            await vi.waitFor(
              async () => {
                const listed = await (await bash(ctx.runtime)).exec("js.runs.list --format json");
                const [run] = JSON.parse(listed.stdout).runs;
                expect(run).toMatchObject({ status: "running" });
                runId = run.runId;
                expect(await readCalls()).toHaveLength(5);
              },
              { timeout: 5_000 },
            );
            const settled = { calledAt: expect.any(String), settledAt: expect.any(String) };
            expect(await readCalls()).toEqual([
              {
                scope: { kind: "current" },
                provider: "events",
                tool: "list",
                input: '{"limit":1}',
                status: "succeeded",
                output: expect.stringContaining('"hasNextPage":false'),
                ...settled,
              },
              {
                scope: { kind: "org", orgId: "org-1" },
                provider: "events",
                tool: "list",
                input: '{"limit":1}',
                status: "succeeded",
                output: expect.stringContaining('"hasNextPage":false'),
                ...settled,
              },
              {
                scope: { kind: "current" },
                provider: "js",
                tool: "runsGet",
                input: '{"runId":"missing-run"}',
                status: "failed",
                output: expect.stringContaining("CODEMODE_RUN_NOT_FOUND"),
                ...settled,
              },
              {
                scope: { kind: "current" },
                provider: "gate",
                tool: "secret",
                input: "{}",
                status: "succeeded",
                output: "[redacted]",
                ...settled,
              },
              {
                scope: { kind: "current" },
                provider: "gate",
                tool: "wait",
                input: "{}",
                status: "running",
                calledAt: expect.any(String),
              },
            ]);
          } finally {
            openGate();
          }
          const result = await running;
          assert.equal(result.runId, runId);
          expect((await readCalls())[4]).toMatchObject({
            tool: "wait",
            status: "succeeded",
            output: "{}",
          });

          const foreign = await (
            await bash(ctx.runtime, otherExecution)
          ).exec(`js.runs.get ${runId}`);
          assert.notEqual(foreign.exitCode, 0);
          expect(foreign.stderr).toContain("CODEMODE_RUN_FORBIDDEN");
        }),
        then.assert("a guest's forged scoped calls fail without running", async (ctx) => {
          const issuedBefore = secretsIssued;
          const forging = await runBackofficeCodemode({
            code: `async () => {
              const malformed = await __dispatchers.__context.call("callScoped", [{
                scope: { kind: "current", extra: true },
                namespace: "gate",
                toolName: "secret",
                args: [{}],
              }]);
              const unknown = await __dispatchers.__context.call("callUnscoped", [{}]);
              await context.current.gate.secret({});
              return [malformed, unknown].map((result) => result.status === "error" && result.error.message);
            }`,
            codemode: codemodeRunnerFor(
              ctx.runtime.objects.codemode.for({ kind: "org", orgId: "org-1", jurisdiction: null })
                .commands,
              execution,
            ),
            families: [gate],
            toolContext: createTrustedSystemBackofficeToolContext({ runtimes: {} }),
          });
          assert.equal(forging.error, undefined);
          expect(forging.result).toEqual([
            expect.stringContaining("Invalid scoped tool call"),
            "Unknown tool: callUnscoped",
          ]);
          assert.equal(secretsIssued - issuedBefore, 1);
          const run = await (
            await bash(ctx.runtime)
          ).exec(`js.runs.get ${forging.runId} --format json`);
          expect(JSON.parse(run.stdout).toolCalls).toMatchObject([
            { scope: { kind: "current" }, provider: "gate", tool: "secret", status: "succeeded" },
          ]);
        }),
        then.assert("parallel calls keep the order the guest made them in", async (ctx) => {
          const parallel = await runBackofficeCodemode({
            code: `async () => {
              await Promise.all(Array.from({ length: 50 }, (_, n) => gate.echo({ n })));
            }`,
            codemode: codemodeRunnerFor(
              ctx.runtime.objects.codemode.for({ kind: "org", orgId: "org-1", jurisdiction: null })
                .commands,
              execution,
            ),
            families: [gate],
            toolContext: createTrustedSystemBackofficeToolContext({ runtimes: {} }),
          });
          assert.equal(parallel.error, undefined);
          const run = await (
            await bash(ctx.runtime)
          ).exec(`js.runs.get ${parallel.runId} --format json`);
          const toolCalls: { input: string; calledAt: string }[] = JSON.parse(run.stdout).toolCalls;
          // Without calls that start in the same millisecond, ordering by calledAt would pass too.
          expect(new Set(toolCalls.map((call) => call.calledAt)).size).toBeLessThan(50);
          expect(toolCalls.map((call) => JSON.parse(call.input).n)).toEqual(
            Array.from({ length: 50 }, (_, n) => n),
          );
        }),
        then.assert("a run that loops past 200 calls shows the first 200", async (ctx) => {
          const looping = await runBackofficeCodemode({
            code: "async () => { for (let i = 0; i < 201; i++) await gate.secret({}); }",
            codemode: codemodeRunnerFor(
              ctx.runtime.objects.codemode.for({ kind: "org", orgId: "org-1", jurisdiction: null })
                .commands,
              execution,
            ),
            families: [gate],
            toolContext: createTrustedSystemBackofficeToolContext({ runtimes: {} }),
          });
          assert.equal(looping.error, undefined);
          const run = await (
            await bash(ctx.runtime)
          ).exec(`js.runs.get ${looping.runId} --format json`);
          const detail = JSON.parse(run.stdout);
          expect(detail.toolCalls).toHaveLength(200);
          assert.equal(detail.toolCallsTruncated, true);
        }),
        when.time.advance("6 days"),
        then.assert("calls outlive their sixth day", async (ctx) => {
          await ctx.drain();
          const run = await (await bash(ctx.runtime)).exec(`js.runs.get ${runId} --format json`);
          expect(JSON.parse(run.stdout).toolCalls).toHaveLength(5);
        }),
        when.time.advance("1 day"),
        then.assert("a week later the calls are gone", async (ctx) => {
          await ctx.drain();
          const run = await (await bash(ctx.runtime)).exec(`js.runs.get ${runId} --format json`);
          assert.equal(run.exitCode, 0, run.stderr);
          expect(JSON.parse(run.stdout)).toMatchObject({
            toolCalls: [],
            toolCallsTruncated: false,
          });
        }),
      ],
    }),
  );
}, 30_000);

test("codemode guests are attributed to their scope owner and builds remain unmetered", async () => {
  const userScope = { kind: "user", userId: "user-1", jurisdiction: null } as const;

  async function runInScope(
    runtime: InMemoryBackofficeRuntime,
    scope: BackofficeExecutionContext["scope"],
  ) {
    const scopedExecution = createBackofficeSystemExecution(scope);
    const result = await runBackofficeCodemode({
      code: "async () => 1",
      codemode: codemodeRunnerFor(runtime.objects.codemode.for(scope).commands, scopedExecution),
      families: runtimeToolFamilies,
      toolContext: createBackofficeToolContext(
        createRouteBackedRuntimeContext({
          emitter: { kind: "caller" },
          runtime: runtime.services,
          kernel: new BackofficeKernel(runtime.services),
          execution: scopedExecution,
        }),
      ),
    });
    assert.equal(result.error, undefined);
  }

  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "codemode run billing",
      objects: scenarioObjects,
      env: { codemode: createCodemodeNodeExecutor(server) },
      setup: ({ given }) => [
        given.organization.exists({ id: "org-1" }),
        given.organization.exists({ id: "org-2" }),
        given.codemode.writeFile({
          orgId: "org-1",
          path: "/workspace/scripts/report.js",
          content: 'console.log("report ready");',
        }),
      ],
      steps: ({ then }) => [
        then.assert("an organization owns usage in its scope", async (ctx) => {
          const orgBash = await bash(ctx.runtime, execution);
          const built = await orgBash.exec(
            "js.build scripts/report.js --out .build/report.module.json",
            { cwd: "/workspace" },
          );
          assert.equal(built.exitCode, 0, built.stderr);
          for (let run = 0; run < 2; run++) {
            const ran = await orgBash.exec("js.run .build/report.module.json", {
              cwd: "/workspace",
            });
            assert.equal(ran.exitCode, 0, ran.stderr);
          }
          await ctx.drain();

          // The setup write and both runs loaded a guest; the build only compiled.
          expect(
            await executions(
              ctx.runtime,
              { kind: "org", orgId: "org-1", jurisdiction: null },
              execution.scope,
            ),
          ).toEqual({
            quantity: "3",
            eventCount: "3",
          });
          expect(
            await executions(
              ctx.runtime,
              { kind: "org", orgId: "org-2", jurisdiction: null },
              execution.scope,
            ),
          ).toBeNull();
        }),
        then.assert("a user owns every run in their personal scope", async (ctx) => {
          await runInScope(ctx.runtime, userScope);
          await runInScope(ctx.runtime, userScope);
          await ctx.drain();

          expect(await executions(ctx.runtime, userScope, userScope)).toEqual({
            quantity: "2",
            eventCount: "2",
          });
          expect(
            await executions(
              ctx.runtime,
              { kind: "org", orgId: "org-1", jurisdiction: null },
              userScope,
            ),
          ).toBeNull();
          const runs = await ctx.runtime.objects.codemode
            .for(userScope)
            .commands.listRuns({ page: "first", pageSize: 20 });
          expect(runs.runs).toHaveLength(2);
        }),
        then.assert("app and project usage follows the root owner", async (ctx) => {
          for (const owner of [
            userScope,
            { kind: "org", orgId: "org-1", jurisdiction: null } as const,
          ]) {
            const app = { kind: "app", owner, appId: "books" } as const;
            for (const scope of [
              app,
              { kind: "project", owner: app, projectId: "books-1" } as const,
            ]) {
              await runInScope(ctx.runtime, scope);
              await ctx.drain();
              expect(await executions(ctx.runtime, owner, scope)).toEqual({
                quantity: "1",
                eventCount: "1",
              });
              expect(
                await executions(
                  ctx.runtime,
                  { kind: "org", orgId: "org-2", jurisdiction: null },
                  scope,
                ),
              ).toBeNull();
            }
          }
        }),
      ],
    }),
  );
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "missing billing refuses customer codemode without disabling system work",
      objects: { ...scenarioObjects, BILLING: null },
      env: { codemode: createCodemodeNodeExecutor(server) },
      steps: ({ then }) => [
        then.assert("a customer cannot start a guest without Billing", async ({ runtime }) => {
          await expect(runInScope(runtime, userScope)).rejects.toThrow("BILLING_UNAVAILABLE");
        }),
        then.assert("system work has an explicit non-customer attribution", async ({ runtime }) => {
          await runInScope(runtime, { kind: "system" });
          await runtime.drain();
        }),
      ],
    }),
  );
});

test("each workflow tick is a billed run that publishes no run events", async () => {
  const path = "/workspace/automations/cool-down.workflow.js";
  const started: AutomationEvent = {
    id: "cool-down-started",
    scopeRestriction: null,
    allocation: UNALLOCATED,
    scope: execution.scope,
    source: "custom",
    eventType: "cool-down.requested",
    occurredAt: "2026-01-01T00:00:00.000Z",
    sequence: null,
    payload: {},
    actors: execution.actors,
    subject: { scope: { kind: "org", orgId: "org-1", jurisdiction: null } },
    causation: { kind: "origin" },
  };
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "a workflow that sleeps once runs twice",
      objects: scenarioObjects,
      env: { codemode: createCodemodeNodeExecutor(server) },
      files: backofficeFiles.custom({
        workspace: {
          "automations/cool-down.workflow.js": `export default defineWorkflow({ name: "cool-down" }, async (_event, step) => {
  console.log("cooling down");
  await step.sleep("cool down", "5 seconds");
  console.log("cooled down");
  return "done";
});`,
        },
      }),
      setup: ({ given }) => [given.organization.exists({ id: "org-1" })],
      steps: ({ when, then }) => [
        when.workflow.createInstance({
          orgId: "org-1",
          instanceId: "cool-down-1",
          execution,
          path,
          event: started,
        }),
        when.time.advance("10 seconds"),
        then.assert("the sleep's tick is suspended and the resumed tick completes", async (ctx) => {
          await ctx.drain();
          const codemode = ctx.runtime.objects.codemode.for({
            kind: "org",
            orgId: "org-1",
            jurisdiction: null,
          }).commands;
          const { runs } = await codemode.listRuns({ page: "first", pageSize: 20 });
          expect(runs).toEqual([
            expect.objectContaining({
              activationKind: "workflow",
              workflowInstanceId: "cool-down-1",
              origin: { kind: "file", path },
              actors: execution.actors,
              status: "completed",
              logs: [
                { at: expect.any(Number), channel: "log", text: "cooling down" },
                { at: expect.any(Number), channel: "log", text: "cooled down" },
              ],
            }),
            expect.objectContaining({
              activationKind: "workflow",
              workflowInstanceId: "cool-down-1",
              status: "suspended",
              logs: [{ at: expect.any(Number), channel: "log", text: "cooling down" }],
            }),
          ]);

          const logs = await (
            await bash(ctx.runtime)
          ).exec(`js.runs.get ${runs[1].id} --format json`);
          assert.equal(logs.exitCode, 0, logs.stderr);
          expect(JSON.parse(logs.stdout)).toMatchObject({ runId: runs[1].id, status: "suspended" });

          expect(
            await executions(
              ctx.runtime,
              { kind: "org", orgId: "org-1", jurisdiction: null },
              execution.scope,
            ),
          ).toEqual({
            quantity: "2",
            eventCount: "2",
          });

          // Ticks are internal to their workflow; a run event could start the workflow again.
          const listed = await (
            await bash(ctx.runtime)
          ).exec("events.list --limit 100 --format json");
          assert.equal(listed.exitCode, 0, listed.stderr);
          expect(
            automationEventListResultSchema
              .parse(JSON.parse(listed.stdout))
              .events.filter((event) => event.source === "codemode"),
          ).toEqual([]);
        }),
      ],
    }),
  );
});

test("a scope's eleventh concurrent run waits for its turn instead of failing", async () => {
  let entered = 0;
  let active = 0;
  let maxActive = 0;
  let openGate = () => {};
  const gateOpened = new Promise<void>((resolve) => {
    openGate = resolve;
  });
  const gate = defineBackofficeRuntimeToolFamily({
    namespace: "gate",
    tools: [
      defineBackofficeRuntimeTool({
        id: "gate.wait",
        namespace: "gate",
        name: "wait",
        activity: { label: "Test", target: () => null },
        description: "Wait until the test opens the gate.",
        hints: ACTION_HINTS.reads,
        requiredPermissions: [],
        inputSchema: z.object({}),
        outputSchema: z.object({}),
        execute: async () => {
          entered += 1;
          active += 1;
          maxActive = Math.max(maxActive, active);
          await gateOpened;
          active -= 1;
          return {};
        },
      }),
    ],
  });

  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "codemode guest slots",
      objects: scenarioObjects,
      env: { codemode: createCodemodeNodeExecutor(server) },
      setup: ({ given }) => [given.organization.exists({ id: "org-1" })],
      steps: ({ then }) => [
        then.assert("ten guests run while the eleventh run waits", async (ctx) => {
          const object = ctx.runtime.objects.codemode.for({
            kind: "org",
            orgId: "org-1",
            jurisdiction: null,
          }).commands;
          const codemode = codemodeRunnerFor(object, execution);
          const run = () =>
            runBackofficeCodemode({
              code: "async () => await gate.wait({})",
              codemode,
              families: [gate],
              toolContext: createTrustedSystemBackofficeToolContext({ runtimes: {} }),
            });
          const runs = Array.from({ length: 11 }, run);
          try {
            await vi.waitFor(() => expect(entered).toBe(10), { timeout: 10_000 });
            await vi.waitFor(
              async () => {
                const page = await object.listRuns({ page: "first", pageSize: 20 });
                expect(page.runs.map((run) => run.status)).toEqual(Array(11).fill("running"));
              },
              { timeout: 5_000 },
            );
            // Without the limit, the eleventh guest would reach the gate well within this window.
            await new Promise((resolve) => setTimeout(resolve, 200));
            expect(entered).toBe(10);
          } finally {
            // A failed assertion must not leave the admitted guests blocked during cleanup.
            openGate();
          }
          const results = await Promise.all(runs);
          expect(results.map((result) => result.error)).toEqual(Array(11).fill(undefined));
          expect({ entered, maxActive }).toEqual({ entered: 11, maxActive: 10 });
        }),
      ],
    }),
  );
}, 30_000);

test("ten runs that each await js.run or js.build finish on their own slots", async () => {
  let entered = 0;
  let enterAll = () => {};
  const allEntered = new Promise<void>((resolve) => {
    enterAll = resolve;
  });
  const gate = defineBackofficeRuntimeToolFamily({
    namespace: "gate",
    tools: [
      defineBackofficeRuntimeTool({
        id: "gate.wait",
        namespace: "gate",
        name: "wait",
        activity: { label: "Test", target: () => null },
        description: "Wait until every slot holds a run.",
        hints: ACTION_HINTS.reads,
        requiredPermissions: [],
        inputSchema: z.object({}),
        outputSchema: z.object({}),
        execute: async () => {
          entered += 1;
          if (entered === 10) {
            enterAll();
          }
          await allEntered;
          return {};
        },
      }),
    ],
  });

  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "nested codemode runs",
      objects: scenarioObjects,
      env: { codemode: createCodemodeNodeExecutor(server) },
      setup: ({ given }) => [
        given.organization.exists({ id: "org-1" }),
        given.codemode.writeFile({
          orgId: "org-1",
          path: "/workspace/child.js",
          content: 'export const child = true;\nconsole.log("child ran");',
        }),
      ],
      steps: ({ then }) => [
        then.assert("every parent's child runs while its parent holds a slot", async (ctx) => {
          const toolContext = createBackofficeToolContext(
            createRouteBackedRuntimeContext({
              emitter: { kind: "caller" },
              runtime: ctx.runtime.services,
              kernel: new BackofficeKernel(ctx.runtime.services),
              execution,
            }),
          );
          const codemode = codemodeRunnerFor(
            ctx.runtime.objects.codemode.for({ kind: "org", orgId: "org-1", jurisdiction: null })
              .commands,
            execution,
          );
          // Each parent takes a slot before any child starts, so the children start only on
          // their parents' slots.
          const results = await Promise.all(
            Array.from({ length: 10 }, (_, index) =>
              runBackofficeCodemode({
                code: `async () => {
                  await gate.wait({});
                  return ${
                    index % 2 === 0
                      ? 'await js.run({ path: "/workspace/child.js" })'
                      : `await js.build({ path: "/workspace/child.js", out: "/workspace/.build/child-${index}.module.json" })`
                  };
                }`,
                codemode,
                families: [...runtimeToolFamilies, gate],
                toolContext,
              }),
            ),
          );
          expect(results.map((result) => result.error)).toEqual(Array(10).fill(undefined));
          expect(results.map((result) => (result.result as { status: string }).status)).toEqual(
            Array(10).fill("success"),
          );
        }),
      ],
    }),
  );
}, 30_000);

test("a workflow tick that loses the bridge runs again instead of erroring its workflow", async () => {
  const bridge = createCodemodeNodeExecutor(server);
  let lostTicks = 0;
  const restartingBridge: CodemodeExecutor = async (activation, host) => {
    if (activation.kind === "workflow" && lostTicks === 0) {
      lostTicks += 1;
      return { status: "interrupted", cause: "bridge restarted" };
    }
    return await bridge(activation, host);
  };
  const path = "/workspace/automations/resilient.workflow.js";
  const started: AutomationEvent = {
    id: "resilient-started",
    scopeRestriction: null,
    allocation: UNALLOCATED,
    scope: execution.scope,
    source: "custom",
    eventType: "resilient.requested",
    occurredAt: "2026-01-01T00:00:00.000Z",
    sequence: null,
    payload: {},
    actors: execution.actors,
    subject: { scope: { kind: "org", orgId: "org-1", jurisdiction: null } },
    causation: { kind: "origin" },
  };
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "a lost bridge delays a workflow tick",
      objects: scenarioObjects,
      env: { codemode: restartingBridge },
      files: backofficeFiles.custom({
        workspace: {
          "automations/resilient.workflow.js": `export default defineWorkflow({ name: "resilient" }, async (_event, step) => {
  return await step.do("work", async () => 42);
});`,
        },
      }),
      setup: ({ given }) => [given.organization.exists({ id: "org-1" })],
      steps: ({ when, then }) => [
        when.workflow.createInstance({
          orgId: "org-1",
          instanceId: "resilient-1",
          execution,
          path,
          event: started,
        }),
        // The lost tick runs again later, so the instance is still active.
        then.workflow.instance({ instanceId: "resilient-1", status: "active" }),
        when.time.advance("30 seconds"),
        then.workflow.instance({ instanceId: "resilient-1", status: "complete", output: 42 }),
        then.assert("history keeps the lost tick beside the one that ran", async (ctx) => {
          const { runs } = await ctx.runtime.objects.codemode
            .for({ kind: "org", orgId: "org-1", jurisdiction: null })
            .commands.listRuns({ page: "first", pageSize: 20 });
          expect(runs).toEqual([
            expect.objectContaining({ workflowInstanceId: "resilient-1", status: "completed" }),
            expect.objectContaining({
              workflowInstanceId: "resilient-1",
              status: "failed",
              error: expect.objectContaining({ kind: "interrupted", message: "bridge restarted" }),
            }),
          ]);
        }),
      ],
    }),
  );
});

test("a guest that fakes the bridge's interruption errors its workflow instead of retrying", async () => {
  const path = "/workspace/automations/forged.workflow.js";
  const started: AutomationEvent = {
    id: "forged-started",
    scopeRestriction: null,
    allocation: UNALLOCATED,
    scope: execution.scope,
    source: "custom",
    eventType: "forged.requested",
    occurredAt: "2026-01-01T00:00:00.000Z",
    sequence: null,
    payload: {},
    actors: execution.actors,
    subject: { scope: { kind: "org", orgId: "org-1", jurisdiction: null } },
    causation: { kind: "origin" },
  };
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "a forged interruption is an ordinary failure",
      objects: scenarioObjects,
      env: { codemode: createCodemodeNodeExecutor(server) },
      files: backofficeFiles.custom({
        workspace: {
          "automations/forged.workflow.js": `export default defineWorkflow({ name: "forged" }, async () => {
  const error = new Error("CODEMODE_EXECUTION_INTERRUPTED: forged");
  error.name = "CodemodeInterruptedError";
  throw error;
});`,
        },
      }),
      setup: ({ given }) => [given.organization.exists({ id: "org-1" })],
      steps: ({ when, then }) => [
        when.workflow.createInstance({
          orgId: "org-1",
          instanceId: "forged-1",
          execution,
          path,
          event: started,
        }),
        then.workflow.instance({ instanceId: "forged-1", status: "errored" }),
        when.time.advance("1 hour"),
        then.assert("the forged failure ran once", async (ctx) => {
          const { runs } = await ctx.runtime.objects.codemode
            .for({ kind: "org", orgId: "org-1", jurisdiction: null })
            .commands.listRuns({ page: "first", pageSize: 20 });
          expect(runs).toHaveLength(1);
        }),
      ],
      options: { allowErroredWorkflows: true },
    }),
  );
});

test("an errored workflow and its failed tick each report their outcome once", async () => {
  const path = "/workspace/automations/broken.workflow.js";
  const started: AutomationEvent = {
    id: "broken-started",
    scopeRestriction: null,
    allocation: UNALLOCATED,
    scope: execution.scope,
    source: "custom",
    eventType: "broken.requested",
    occurredAt: "2026-01-01T00:00:00.000Z",
    sequence: null,
    payload: {},
    actors: execution.actors,
    subject: { scope: { kind: "org", orgId: "org-1", jurisdiction: null } },
    causation: { kind: "origin" },
  };
  await runBackofficeScenario(
    defineBackofficeScenario({
      name: "errored workflow telemetry",
      objects: scenarioObjects,
      env: { codemode: createCodemodeNodeExecutor(server) },
      files: backofficeFiles.custom({
        workspace: {
          "automations/broken.workflow.js": `export default defineWorkflow({ name: "broken" }, async () => {
  throw new RangeError("the workflow broke");
});`,
        },
      }),
      setup: ({ given }) => [given.organization.exists({ id: "org-1" })],
      steps: ({ when, then }) => [
        when.workflow.createInstance({
          orgId: "org-1",
          instanceId: "broken-1",
          execution,
          path,
          event: started,
        }),
        then.workflow.instance({ instanceId: "broken-1", status: "errored" }),
        then.assert("each object reports its outcome once, with its scope", ({ telemetry }) => {
          const scope = { kind: "org", orgId: "org-1", jurisdiction: null };
          expect(telemetry.filter((signal) => signal.kind === "codemode-run-finished")).toEqual([
            {
              kind: "codemode-run-finished",
              object: { host: "Codemode", scope },
              // A service that names no route: no person acted, and nothing says what set it off.
              attribution: { kind: "automation", source: "unknown", ownerUserId: null },
              runId: expect.any(String),
              origin: { kind: "file", path },
              activationKind: "workflow",
              durationMs: expect.any(Number),
              outcome: {
                status: "failed",
                error: expect.objectContaining({ name: "RangeError" }),
              },
            },
          ]);
          expect(telemetry.filter((signal) => signal.kind === "workflow-finished")).toEqual([
            {
              kind: "workflow-finished",
              object: { host: "Automations", scope },
              // A service that names no route: no person acted, and nothing says what set it off.
              attribution: { kind: "automation", source: "unknown", ownerUserId: null },
              workflowName: "codemode-script",
              program: { name: "broken", source: "saved" },
              instanceId: "broken-1",
              runGeneration: 1,
              outcome: {
                status: "errored",
                error: expect.objectContaining({ message: "the workflow broke" }),
              },
            },
          ]);
        }),
      ],
      options: { allowErroredWorkflows: true },
    }),
  );
});
