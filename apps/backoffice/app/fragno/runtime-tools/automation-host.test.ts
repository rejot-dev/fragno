import { describe, expect, it, assert } from "vitest";

import { createTestStateBackend } from "@/fragno/codemode/state-backend.test-utils";

import { createInteractiveBashHost } from "./automation-host";
import { EMPTY_BASH_HOST_CONTEXT } from "./bash-host.test-utils";

describe("interactive bash host", () => {
  it("explains when a known command requires a different scope", async () => {
    const { bash, commandCallsResult } = await createInteractiveBashHost({
      context: {
        ...EMPTY_BASH_HOST_CONTEXT,
        stateBackend: createTestStateBackend(),
        execution: {
          ...EMPTY_BASH_HOST_CONTEXT.execution,
          scope: { kind: "org", orgId: "org-1", jurisdiction: null },
        },
      },
    });

    const result = await bash.exec(
      "admin.org.create --name Acme --slug acme --owner-email owner@example.com",
    );

    assert(result.exitCode === 1);
    expect(result.stderr).toContain(
      "Backoffice command unavailable: 'admin.org.create' is not supported in the current organization scope.",
    );
    expect(result.stderr).toContain(
      "Admin commands require the System scope. Select System in the Backoffice scope switcher and retry.",
    );
    expect(result.stderr).toContain("context.current --format json");
    expect(commandCallsResult).toEqual([{ command: "admin.org.create", output: "", exitCode: 1 }]);
  });
});
