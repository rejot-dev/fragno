import { describe, expect, test, vi } from "vitest";

import { ACTION_HINTS } from "@leyway/api/v0/shared/action-hints";
import type { BackofficePermissionRequirement } from "@leyway/api/v0/shared/permissions";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";
import { Bash, InMemoryFs } from "just-bash";
import { z } from "zod";

import type { BackofficeAuthorityResolver } from "@/backoffice-runtime/authority-resolver";
import { createBackofficeUserExecution } from "@/backoffice-runtime/context";
import {
  BackofficeKernel,
  type BackofficeKernelAction,
  type BackofficeKernelObserver,
} from "@/backoffice-runtime/kernel";

import {
  createBackofficeBashCommands,
  defineBackofficeRuntimeTool,
  executeBackofficeRuntimeTool,
  type BackofficeToolContext,
} from "./runtime-tools";

const createToolContext = ({
  grants,
  observer,
}: {
  grants: readonly BackofficePermissionRequirement[];
  observer?: BackofficeKernelObserver;
}): BackofficeToolContext => {
  const authorityResolver: BackofficeAuthorityResolver = {
    async resolvePrincipalPermissions() {
      return grants;
    },
    async resolveActorCapabilityGrants() {
      return grants;
    },
  };
  const kernel = new BackofficeKernel({
    authorityResolver,
    kernelObserver:
      observer ??
      ({
        async runAction(_action, execute) {
          await execute();
        },
      } satisfies BackofficeKernelObserver),
  });
  const execution = createBackofficeUserExecution({
    scope: { kind: "org", orgId: "org-1", jurisdiction: null },
    userId: "user-1",
  });
  let context: BackofficeToolContext;
  context = {
    runtimes: {},
    execution,
    kernel,
    createScopedContext: () => context,
    resolveRootOwner: async () => null,
  };
  return context;
};

describe("runtime tool authorization", () => {
  test("requires every declared permission before executing a tool", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const tool = defineBackofficeRuntimeTool({
      id: "store.test.modify",
      namespace: "store",
      name: "testModify",
      activity: { label: "Test", target: () => null },
      description: "Test store permissions.",
      hints: ACTION_HINTS.reads,
      requiredPermissions: [BACKOFFICE_PERMISSION.store.read, BACKOFFICE_PERMISSION.store.modify],
      inputSchema: z.object({}),
      outputSchema: z.object({ ok: z.boolean() }),
      execute,
    });

    await expect(
      executeBackofficeRuntimeTool(
        tool,
        {},
        createToolContext({ grants: [{ namespace: "store", permission: "read" }] }),
      ),
    ).rejects.toMatchObject({
      message: [
        "Permission denied for store.testModify.",
        "Action: Test store permissions.",
        "Required permission: store.modify.",
        "Reason: The current principal does not have the required permission.",
      ].join("\n"),
      reason: "principal-permission-denied",
    });
    expect(execute).not.toHaveBeenCalled();
  });

  test("authorizes permissions from another namespace against the tool's resource", async () => {
    const authorized: BackofficeKernelAction[] = [];
    const observer: BackofficeKernelObserver = {
      async observeAuthorization(action) {
        authorized.push(action);
      },
      async runAction(_action, execute) {
        await execute();
      },
    };
    const tool = defineBackofficeRuntimeTool({
      id: "automations.identity.resolve",
      namespace: "automations",
      name: "identityResolve",
      activity: { label: "Test", target: () => null },
      description: "Resolve an identity.",
      hints: ACTION_HINTS.reads,
      requiredPermissions: [BACKOFFICE_PERMISSION.identity.resolve],
      inputSchema: z.object({ subjectId: z.string() }),
      outputSchema: z.object({ ok: z.boolean() }),
      getResource: (input) => ({ subjectId: input.subjectId }),
      execute: async () => ({ ok: true }),
    });

    await expect(
      executeBackofficeRuntimeTool(
        tool,
        { subjectId: "subject-1" },
        createToolContext({
          grants: [{ namespace: "identity", permission: "resolve" }],
          observer,
        }),
      ),
    ).resolves.toEqual({ ok: true });
    expect(authorized).toMatchObject([
      {
        operation: { namespace: "identity", permission: "resolve" },
        resource: { subjectId: "subject-1" },
      },
    ]);
  });

  test("authorizes custom Bash adapters before invoking them", async () => {
    const executeBashAdapter = vi.fn(async () => ({ stdout: "executed\n", exitCode: 0 }));
    const tool = defineBackofficeRuntimeTool({
      id: "internal.test.bash",
      namespace: "internal",
      name: "testBash",
      activity: { label: "Test", target: () => null },
      description: "Test custom Bash adapter authorization.",
      hints: ACTION_HINTS.reads,
      requiredPermissions: [BACKOFFICE_PERMISSION.internal.manage],
      inputSchema: z.object({}),
      outputSchema: z.object({ ok: z.boolean() }),
      execute: async () => ({ ok: true }),
      adapters: {
        bash: {
          command: "internal.test.bash",
          help: { summary: "Test command.", options: [], examples: [] },
          parse: () => ({}),
          execute: executeBashAdapter,
        },
      },
    });
    const bash = new Bash({
      fs: new InMemoryFs(),
      customCommands: createBackofficeBashCommands({
        tools: [tool],
        context: createToolContext({ grants: [] }),
        commandCallsResult: [],
      }),
    });

    await expect(bash.exec("internal.test.bash")).resolves.toMatchObject({
      exitCode: 1,
      stderr: expect.stringContaining(
        [
          "Permission denied for internal.testBash.",
          "Action: Test custom Bash adapter authorization.",
          "Required permission: internal.manage.",
        ].join("\n"),
      ),
    });
    expect(executeBashAdapter).not.toHaveBeenCalled();
  });
});
