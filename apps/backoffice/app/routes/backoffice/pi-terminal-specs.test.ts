import { describe, test, assert } from "vitest";

import {
  createTrustedSystemBackofficeToolContext,
  type BackofficeToolContext,
} from "@/fragno/runtime-tools/runtime-tools";

import { getAvailablePiTerminalCommandSpecs } from "./pi-terminal-specs";

describe("getAvailablePiTerminalCommandSpecs", () => {
  const commandsFor = (runtimes: BackofficeToolContext["runtimes"]) =>
    getAvailablePiTerminalCommandSpecs(createTrustedSystemBackofficeToolContext({ runtimes })).map(
      (spec) => spec.command,
    );

  test("includes only the runtime-tool commands whose runtime is wired", () => {
    const commands = commandsFor({ otp: {} });

    assert(commands.some((command) => command.startsWith("otp.")));
    // The automation store runtime is not wired, so its commands are excluded.
    assert(!commands.some((command) => command.startsWith("store.")));
  });

  test("excludes hidden families even when their runtime is wired", () => {
    const commands = commandsFor({ internal: {} });

    assert(!commands.some((command) => command.startsWith("internal.")));
  });
});
