import { afterAll, beforeAll, assert, expect, test } from "vitest";

import { once } from "node:events";
import { createServer, createConnection, type Socket } from "node:net";

import type { CodemodeExecutor } from "@fragno-dev/codemode/execution/codemode-activation-contract";
import { createCodemodeNodeExecutor } from "@fragno-dev/codemode/remote/codemode-node-executor";
import { createCodemodeTestServer } from "@fragno-dev/codemode/testing/codemode-test-server";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import {
  createBackofficeServiceExecution,
  createBackofficeSystemExecution,
} from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import { defineBackofficeScenario, runBackofficeScenario } from "@/fragno/automation/scenario";
import { codemodeRunnerFor } from "@/fragno/codemode/codemode-object-execute";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";

import { runBackofficeCompiledModule } from "./compiled-module-execute";

const scenarioObjects = allLocalObjects;

let server: Awaited<ReturnType<typeof createCodemodeTestServer>>;
beforeAll(async () => {
  server = await createCodemodeTestServer();
});
afterAll(async () => {
  await server?.close();
});

/** Runs compiled modules under timeouts short enough to wait out. */
function createShortTimeoutExecutor(
  bridge: { url: string; apiKey: string },
  timeouts: { moduleTimeoutMs: number; hostDrainTimeoutMs: number },
): CodemodeExecutor {
  const execute = createCodemodeNodeExecutor(bridge, timeouts);
  return async (activation, host) =>
    await execute(
      activation.kind === "compiled"
        ? { ...activation, timeoutMs: timeouts.moduleTimeoutMs }
        : activation,
      host,
    );
}

for (const interruption of ["parent cancellation", "activation deadline"] as const) {
  const timeouts = { moduleTimeoutMs: 2_000, hostDrainTimeoutMs: 500 };
  // Cancellation interrupts the module at once; its deadline does so only once it passes.
  const interruptedWithinMs =
    (interruption === "parent cancellation" ? 0 : timeouts.moduleTimeoutMs) +
    timeouts.hostDrainTimeoutMs +
    5_000;

  test(`compiled module ${interruption} bounds draining while retaining an in-flight workspace read`, async () => {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: `bounded module drain: ${interruption}`,
        env: { codemode: createShortTimeoutExecutor(server, timeouts) },
        setup: ({ given }) => [
          given.organization.exists({ id: "org-1" }),
          given.codemode.writeFile({
            orgId: "org-1",
            path: "/workspace/guidance.txt",
            content: "Late workspace guidance",
          }),
        ],
        steps: ({ then }) => [
          then.assert(
            "cancellation finishes before the provider is released",
            async ({ runtime }) => {
              const context = createRouteBackedRuntimeContext({
                emitter: { kind: "caller" },
                runtime: runtime.services,
                kernel: new BackofficeKernel(runtime.services),
                execution: createBackofficeServiceExecution({
                  scope: { kind: "org", orgId: "org-1", jurisdiction: null },
                  service: { type: "automation", id: "drain-check" },
                }),
              });
              let releaseRead!: () => void;
              const blocked = new Promise<void>((resolve) => {
                releaseRead = resolve;
              });
              let notifyReadStarted!: () => void;
              const readStarted = new Promise<void>((resolve) => {
                notifyReadStarted = resolve;
              });
              let notifyReadSettled!: () => void;
              const readSettled = new Promise<void>((resolve) => {
                notifyReadSettled = resolve;
              });
              let settled = false;
              const cancellation = new AbortController();
              const execution = runBackofficeCompiledModule({
                bundle: {
                  mainModule: "script.js",
                  modules: { "script.js": "export default {};" },
                  runtime: {
                    compatibilityDate: "2026-05-07",
                    compatibilityFlags: ["nodejs_compat"],
                  },
                },
                invocation: 'async () => await workspace.readTextFile("/workspace/guidance.txt")',
                input: null,
                tools: {
                  providers: [
                    {
                      name: "workspace",
                      fns: {
                        readTextFile: async () => {
                          notifyReadStarted();
                          await blocked;
                          try {
                            return await context.stateBackend.readFile("/workspace/guidance.txt");
                          } finally {
                            settled = true;
                            notifyReadSettled();
                          }
                        },
                      },
                    },
                  ],
                  redactedResults: [],
                  toolCallLog: null,
                },
                codemode: codemodeRunnerFor(
                  runtime.objects.codemode.for({ kind: "org", orgId: "org-1", jurisdiction: null })
                    .commands,
                  createBackofficeSystemExecution({
                    kind: "org",
                    orgId: "org-1",
                    jurisdiction: null,
                  }),
                ),
                origin: { kind: "file", path: "/workspace/.build/test.module.json" },
                signal: cancellation.signal,
              });
              const outcome = execution.then(
                () => ({ error: null }),
                (error: unknown) => ({
                  error: error instanceof Error ? error.message : String(error),
                }),
              );
              let watchdog: ReturnType<typeof setTimeout> | null = null;
              try {
                await readStarted;
                const interruptedAt = Date.now();
                if (interruption === "parent cancellation") {
                  cancellation.abort(new Error("Section rendering cancelled"));
                }
                const result = await Promise.race([
                  outcome,
                  new Promise<never>((_resolve, reject) => {
                    watchdog = setTimeout(
                      () => reject(new Error("Caller waited indefinitely for the workspace read")),
                      interruptedWithinMs,
                    );
                  }),
                ]);
                expect(result.error).toContain(
                  interruption === "parent cancellation"
                    ? "Section rendering cancelled"
                    : "CODEMODE_HOST_DRAIN_TIMED_OUT",
                );
                assert.equal(settled, false);
                assert(Date.now() - interruptedAt < interruptedWithinMs);
              } finally {
                if (watchdog !== null) {
                  clearTimeout(watchdog);
                }
                releaseRead();
                await readSettled;
                await outcome;
              }
              assert.equal(settled, true);
            },
          ),
        ],
      }),
    );
  });
}

test("remote compiled execution keeps its full guest timeout after a delayed WebSocket connection", async () => {
  const upstream = new URL(server.url);
  const sockets = new Set<Socket>();
  const delays = new Set<ReturnType<typeof setTimeout>>();
  const proxy = createServer((socket) => {
    sockets.add(socket);
    socket.pause();
    const timer = setTimeout(() => {
      delays.delete(timer);
      if (socket.destroyed) {
        return;
      }
      const bridge = createConnection({ host: upstream.hostname, port: Number(upstream.port) });
      sockets.add(bridge);
      socket.on("error", () => bridge.destroy());
      bridge.on("error", () => socket.destroy());
      socket.on("close", () => bridge.destroy());
      bridge.on("close", () => socket.destroy());
      bridge.once("connect", () => {
        socket.pipe(bridge).pipe(socket);
        socket.resume();
      });
    }, 2_000);
    delays.add(timer);
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const address = proxy.address();
  assert(address !== null && typeof address !== "string");
  try {
    await runBackofficeScenario(
      defineBackofficeScenario({
        objects: scenarioObjects,
        name: "remote connection budget is independent of execution budget",
        env: {
          // Connecting and the guest's work each fit the module's timeout, but not together.
          codemode: createShortTimeoutExecutor(
            { url: `http://127.0.0.1:${address.port}`, apiKey: server.apiKey },
            { moduleTimeoutMs: 3_000, hostDrainTimeoutMs: 500 },
          ),
        },
        setup: ({ given }) => [
          given.organization.exists({ id: "org-1" }),
          given.codemode.writeFile({
            orgId: "org-1",
            path: "/workspace/guidance.txt",
            content: "Guidance after valid guest work",
          }),
        ],
        steps: ({ then }) => [
          then.assert(
            "two seconds connecting plus two seconds of guest work completes",
            async ({ runtime }) => {
              const context = createRouteBackedRuntimeContext({
                emitter: { kind: "caller" },
                runtime: runtime.services,
                kernel: new BackofficeKernel(runtime.services),
                execution: createBackofficeServiceExecution({
                  scope: { kind: "org", orgId: "org-1", jurisdiction: null },
                  service: { type: "automation", id: "connection-check" },
                }),
              });
              const result = await runBackofficeCompiledModule({
                bundle: {
                  mainModule: "script.js",
                  modules: { "script.js": "export default {};" },
                  runtime: {
                    compatibilityDate: "2026-05-07",
                    compatibilityFlags: ["nodejs_compat"],
                  },
                },
                invocation: 'async () => await workspace.readTextFile("/workspace/guidance.txt")',
                input: null,
                tools: {
                  providers: [
                    {
                      name: "workspace",
                      fns: {
                        readTextFile: async () => {
                          await new Promise<void>((resolve) => setTimeout(resolve, 2_000));
                          return await context.stateBackend.readFile("/workspace/guidance.txt");
                        },
                      },
                    },
                  ],
                  redactedResults: [],
                  toolCallLog: null,
                },
                codemode: codemodeRunnerFor(
                  runtime.objects.codemode.for({ kind: "org", orgId: "org-1", jurisdiction: null })
                    .commands,
                  createBackofficeSystemExecution({
                    kind: "org",
                    orgId: "org-1",
                    jurisdiction: null,
                  }),
                ),
                origin: { kind: "file", path: "/workspace/.build/test.module.json" },
                signal: null,
              });
              expect(result).toBe("Guidance after valid guest work");
            },
          ),
        ],
      }),
    );
  } finally {
    for (const timer of delays) {
      clearTimeout(timer);
    }
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise<void>((resolve, reject) =>
      proxy.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
