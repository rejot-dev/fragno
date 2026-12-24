import { describe, expect, test, vi } from "vitest";

import { Bash, InMemoryFs } from "just-bash";

import {
  createBackofficeBashCommands,
  createTrustedSystemBackofficeToolContext,
} from "../runtime-tools";
import { sandboxRuntimeTools } from "./sandbox";
import type { SandboxRuntime } from "./sandbox-runtime";

const summary = (id: string) => ({
  id,
  status: "running" as const,
  image: "workspace" as const,
  instanceType: "lite" as const,
  workspaceSaved: false,
});

const createRuntime = (): SandboxRuntime => ({
  listSandboxes: vi.fn(async () => [summary("dev")]),
  startSandbox: vi.fn(async ({ id }) => summary(id)),
  killSandbox: vi.fn(async ({ sandboxId }) => ({ sandboxId, killed: true as const })),
  executeCommand: vi.fn(async ({ command }) => ({
    ok: true as const,
    stdout: `ran:${command}\n`,
    stderr: "",
    exitCode: 0,
  })),
});

const createBash = (runtime: SandboxRuntime) =>
  new Bash({
    fs: new InMemoryFs(),
    customCommands: createBackofficeBashCommands({
      tools: sandboxRuntimeTools,
      context: createTrustedSystemBackofficeToolContext({ runtimes: { sandbox: runtime } }),
      commandCallsResult: [],
    }),
  });

describe("sandbox runtime tools", () => {
  test("propagates sandbox command failures to bash", async () => {
    const runtime = createRuntime();
    vi.mocked(runtime.executeCommand).mockResolvedValueOnce({
      ok: false,
      code: "command_failed",
      reason: "command_failed",
      message: "failed",
      stdout: "",
      stderr: "boom",
      exitCode: 7,
      retryable: false,
    });
    const bash = createBash(runtime);

    await expect(
      bash.exec('sandbox.exec --sandbox-id dev --command "false"'),
    ).resolves.toMatchObject({
      stdout: "",
      stderr: "boom",
      exitCode: 7,
    });
  });

  test("validates custom sandbox exec bash input before invoking runtime", async () => {
    const runtime = createRuntime();
    const bash = createBash(runtime);

    await expect(
      bash.exec('sandbox.exec --sandbox-id dev --command "pwd" --timeout-ms -1'),
    ).resolves.toMatchObject({
      exitCode: 1,
      stdout: "",
      stderr: expect.stringContaining("Too small"),
    });
    expect(runtime.executeCommand).not.toHaveBeenCalled();
  });
});
