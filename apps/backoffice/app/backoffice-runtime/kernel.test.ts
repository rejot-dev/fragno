import { assert, describe, expect, test, vi } from "vitest";

import { UNALLOCATED } from "@fragno-dev/backoffice-api/v0/shared/allocation";
import { BACKOFFICE_PERMISSION } from "@fragno-dev/backoffice-api/v0/shared/permissions";

import type { BackofficeAuthorityResolver } from "./authority-resolver";
import {
  unavailableBackofficeAuthorityResolver,
  unrestrictedBackofficeAuthorityResolver,
} from "./authority-resolver";
import {
  BackofficeForbiddenError,
  BackofficeKernel,
  isBackofficeForbiddenError,
  isBackofficeUnavailableError,
  noopBackofficeKernelObserver,
  type BackofficeKernelAction,
  type BackofficeKernelObserver,
} from "./kernel";

const scopeKernel = new BackofficeKernel({
  authorityResolver: unavailableBackofficeAuthorityResolver,
  kernelObserver: noopBackofficeKernelObserver,
});

const linkedExecution = {
  kind: "deferred" as const,
  scopeRestriction: null,
  allocation: UNALLOCATED,
  scope: { kind: "org", orgId: "org-1", jurisdiction: null } as const,
  actors: {
    initiator: {
      scope: "external" as const,
      source: "telegram",
      type: "chat",
      id: "chat-1",
      role: "initiator" as const,
    },
    principal: {
      scope: "internal" as const,
      type: "user",
      id: "user-1",
      role: "principal" as const,
    },
    delegation: [
      {
        scope: "internal" as const,
        type: "automation",
        id: "automation-1",
        role: "delegate" as const,
      },
      {
        scope: "internal" as const,
        type: "agent",
        id: "agent-1",
        role: "assistant" as const,
      },
    ],
  },
};

const operation = { namespace: "events", permission: "emit" } as const;
const secondOperation = { namespace: "store", permission: "modify" } as const;

class RecordingKernelObserver implements BackofficeKernelObserver {
  readonly authorizations: BackofficeKernelAction[] = [];
  readonly actions: BackofficeKernelAction[] = [];

  async observeAuthorization(action: BackofficeKernelAction): Promise<void> {
    this.authorizations.push(action);
  }

  async runAction<T>(action: BackofficeKernelAction, execute: () => Promise<T>): Promise<void> {
    this.actions.push(action);
    await execute();
  }
}

describe("Backoffice kernel boundary errors", () => {
  test("recognizes an unavailable error without constructor identity", () => {
    assert(
      isBackofficeUnavailableError({
        name: "BackofficeUnavailableError",
        message: "Unavailable",
      }),
    );
  });

  test("recognizes a validated authorization denial without constructor identity", () => {
    const error: unknown = {
      name: "BackofficeForbiddenError",
      message: "Forbidden",
      reason: "principal-permission-denied",
    };

    assert(isBackofficeForbiddenError(error));
    assert(error.reason === "principal-permission-denied");
  });

  test("rejects malformed cross-boundary authorization errors", () => {
    assert(
      !isBackofficeForbiddenError({
        name: "BackofficeForbiddenError",
        message: "Forbidden",
        reason: "invented-reason",
      }),
    );
  });
});

describe("BackofficeKernel authorization assertions", () => {
  test("observes authorization without running the action execution observer", async () => {
    const resolvePrincipalPermissions = vi.fn(async () => [operation]);
    const resolveActorCapabilityGrants = vi.fn(async () => [operation]);
    const observer = new RecordingKernelObserver();
    const kernel = new BackofficeKernel({
      authorityResolver: {
        resolvePrincipalPermissions,
        resolveActorCapabilityGrants,
      },
      kernelObserver: observer,
    });

    await expect(
      kernel.assertAuthorized({ execution: linkedExecution, operation }),
    ).resolves.toBeUndefined();

    expect(resolvePrincipalPermissions).toHaveBeenCalledOnce();
    expect(resolveActorCapabilityGrants).toHaveBeenCalledTimes(2);
    expect(observer.authorizations).toEqual([
      { execution: linkedExecution, operation, resource: undefined },
    ]);
    expect(observer.actions).toEqual([]);
  });

  test("fails closed when current authority does not grant the operation", async () => {
    const kernel = new BackofficeKernel({
      authorityResolver: {
        async resolvePrincipalPermissions() {
          return [];
        },
        async resolveActorCapabilityGrants() {
          return [operation];
        },
      },
      kernelObserver: noopBackofficeKernelObserver,
    });

    await expect(
      kernel.assertAuthorized({ execution: linkedExecution, operation }),
    ).rejects.toMatchObject({ reason: "principal-permission-denied" });
  });

  test("resolves each authority participant once for an all-of requirement set", async () => {
    const permissions = [operation, secondOperation];
    const resolvePrincipalPermissions = vi.fn(async () => permissions);
    const resolveActorCapabilityGrants = vi.fn(async () => permissions);
    const observer = new RecordingKernelObserver();
    const kernel = new BackofficeKernel({
      authorityResolver: {
        resolvePrincipalPermissions,
        resolveActorCapabilityGrants,
      },
      kernelObserver: observer,
    });

    await expect(
      kernel.assertAuthorizedAll({
        execution: linkedExecution,
        requirements: [
          { operation, resource: { kind: "event", eventType: "report.ready" } },
          { operation: secondOperation, resource: { kind: "store-key", key: "reports/latest" } },
        ],
      }),
    ).resolves.toBeUndefined();

    expect(resolvePrincipalPermissions).toHaveBeenCalledOnce();
    expect(resolveActorCapabilityGrants).toHaveBeenCalledTimes(2);
    expect(observer.authorizations).toEqual([
      {
        execution: linkedExecution,
        operation,
        resource: { kind: "event", eventType: "report.ready" },
      },
      {
        execution: linkedExecution,
        operation: secondOperation,
        resource: { kind: "store-key", key: "reports/latest" },
      },
    ]);
  });

  test("observes no authorization when one requirement is denied", async () => {
    const observer = new RecordingKernelObserver();
    const kernel = new BackofficeKernel({
      authorityResolver: {
        async resolvePrincipalPermissions() {
          return [operation];
        },
        async resolveActorCapabilityGrants() {
          return [operation, secondOperation];
        },
      },
      kernelObserver: observer,
    });

    await expect(
      kernel.assertAuthorizedAll({
        execution: linkedExecution,
        requirements: [{ operation }, { operation: secondOperation }],
      }),
    ).rejects.toMatchObject({ reason: "principal-permission-denied" });

    expect(observer.authorizations).toEqual([]);
  });
});

describe("BackofficeKernel.invoke", () => {
  test("denies sensitive actions when the configured authority source is unavailable", async () => {
    const execute = vi.fn(async () => "sent");

    await expect(
      new BackofficeKernel({
        authorityResolver: unavailableBackofficeAuthorityResolver,
        kernelObserver: noopBackofficeKernelObserver,
      }).invoke({ execution: linkedExecution, operation, execute }),
    ).rejects.toMatchObject({ reason: "authority-unavailable" });
    expect(execute).not.toHaveBeenCalled();
  });

  test("rejects malformed execution context before authority resolution", async () => {
    const resolvePrincipalPermissions = vi.fn(async () => [operation]);
    const execute = vi.fn(async () => "sent");
    const malformedExecution = {
      ...linkedExecution,
      actors: {
        ...linkedExecution.actors,
        principal: { ...linkedExecution.actors.principal, role: "assistant" },
      },
    } as unknown as typeof linkedExecution;

    await expect(
      new BackofficeKernel({
        authorityResolver: {
          resolvePrincipalPermissions,
          async resolveActorCapabilityGrants() {
            return [operation];
          },
        },
        kernelObserver: noopBackofficeKernelObserver,
      }).invoke({ execution: malformedExecution, operation, execute }),
    ).rejects.toMatchObject({ reason: "context-access-denied" });

    expect(resolvePrincipalPermissions).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  test("rejects access-token authority for a different execution principal", async () => {
    const resolvePrincipalPermissions = vi.fn(async () => [operation]);
    const execute = vi.fn(async () => "sent");

    await expect(
      new BackofficeKernel({
        authorityResolver: {
          resolvePrincipalPermissions,
          async resolveActorCapabilityGrants() {
            return [operation];
          },
        },
        kernelObserver: noopBackofficeKernelObserver,
      }).invoke({
        execution: {
          ...linkedExecution,
          kind: "request",
          actors: {
            ...linkedExecution.actors,
            principal: { scope: "internal", type: "user", id: "user-1", role: "principal" },
            delegation: [],
          },
          userAuthority: {
            scopeRestriction: null,
            kind: "verified-request-authority",
            userId: "user-2",
            personalScope: { kind: "user" as const, userId: "user-2", jurisdiction: null },
            role: "user",
            organization: { kind: "org" as const, orgId: "org-1", jurisdiction: null },
            administeredMember: null,
            expiresAtEpochMs: Date.now() + 60_000,
          },
        },
        operation,
        execute,
      }),
    ).rejects.toMatchObject({ reason: "context-access-denied" });

    expect(resolvePrincipalPermissions).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  test("denies when authority resolution throws", async () => {
    const resolver: BackofficeAuthorityResolver = {
      async resolvePrincipalPermissions() {
        throw new Error("Auth object unavailable");
      },
      async resolveActorCapabilityGrants() {
        return [operation];
      },
    };
    const execute = vi.fn(async () => "sent");

    await expect(
      new BackofficeKernel({
        authorityResolver: resolver,
        kernelObserver: noopBackofficeKernelObserver,
      }).invoke({
        execution: linkedExecution,
        operation,
        execute,
      }),
    ).rejects.toMatchObject({ reason: "authority-unavailable" });
    expect(execute).not.toHaveBeenCalled();
  });

  test("resolves every participant and executes the authorized action exactly once", async () => {
    const resolvePrincipalPermissions = vi.fn(async () => [operation]);
    const resolvedDelegationRoles: string[] = [];
    const resolveActorCapabilityGrants: BackofficeAuthorityResolver["resolveActorCapabilityGrants"] =
      vi.fn(async ({ actor }) => {
        resolvedDelegationRoles.push(actor.role);
        return [operation];
      });
    const observer = new RecordingKernelObserver();
    const execute = vi.fn(async () => "sent");
    const kernel = new BackofficeKernel({
      authorityResolver: {
        resolvePrincipalPermissions,
        resolveActorCapabilityGrants,
      },
      kernelObserver: observer,
    });

    await expect(kernel.invoke({ execution: linkedExecution, operation, execute })).resolves.toBe(
      "sent",
    );

    expect(resolvePrincipalPermissions).toHaveBeenCalledOnce();
    expect(resolveActorCapabilityGrants).toHaveBeenCalledTimes(2);
    expect(resolvedDelegationRoles).toEqual(["delegate", "assistant"]);
    expect(observer.actions).toHaveLength(1);
    expect(execute).toHaveBeenCalledOnce();
  });

  test("executes an authorized action exactly once through the no-op observer", async () => {
    const execute = vi.fn(async () => "sent");
    const kernel = new BackofficeKernel({
      authorityResolver: unrestrictedBackofficeAuthorityResolver,
      kernelObserver: noopBackofficeKernelObserver,
    });

    await expect(kernel.invoke({ execution: linkedExecution, operation, execute })).resolves.toBe(
      "sent",
    );
    expect(execute).toHaveBeenCalledOnce();
  });

  test("lets a system-scoped user reach current authority resolution", async () => {
    const resolvePrincipalPermissions = vi.fn(async () => [operation]);
    const execute = vi.fn(async () => "sent");
    const kernel = new BackofficeKernel({
      authorityResolver: {
        resolvePrincipalPermissions,
        async resolveActorCapabilityGrants() {
          return [];
        },
      },
      kernelObserver: noopBackofficeKernelObserver,
    });

    await expect(
      kernel.invoke({
        execution: {
          kind: "deferred" as const,
          scopeRestriction: null,
          allocation: UNALLOCATED,
          scope: { kind: "system" },
          actors: {
            initiator: {
              scope: "internal",
              type: "backoffice",
              id: "interactive",
              role: "initiator",
            },
            principal: {
              scope: "internal",
              type: "user",
              id: "admin-1",
              role: "principal",
            },
            delegation: [],
          },
        },
        operation,
        execute,
      }),
    ).resolves.toBe("sent");

    expect(resolvePrincipalPermissions).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledOnce();
  });

  test("waits for an action that the observer starts without awaiting", async () => {
    let finishAction: ((result: string) => void) | undefined;
    const execute = vi.fn(
      async () =>
        await new Promise<string>((resolve) => {
          finishAction = resolve;
        }),
    );
    const observer: BackofficeKernelObserver = {
      async runAction<T>(_action: BackofficeKernelAction, run: () => Promise<T>): Promise<void> {
        run().catch(() => undefined);
      },
    };
    const kernel = new BackofficeKernel({
      authorityResolver: unrestrictedBackofficeAuthorityResolver,
      kernelObserver: observer,
    });

    const invocation = kernel.invoke({ execution: linkedExecution, operation, execute });
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    expect(finishAction).toBeTypeOf("function");
    finishAction?.("sent");

    await expect(invocation).resolves.toBe("sent");
  });

  test("preserves an action error that the observer catches", async () => {
    const actionError = new Error("Telegram request failed");
    const observer: BackofficeKernelObserver = {
      async runAction<T>(_action: BackofficeKernelAction, run: () => Promise<T>): Promise<void> {
        await run().catch(() => undefined);
      },
    };
    const kernel = new BackofficeKernel({
      authorityResolver: unrestrictedBackofficeAuthorityResolver,
      kernelObserver: observer,
    });

    await expect(
      kernel.invoke({
        execution: linkedExecution,
        operation,
        execute: async () => {
          throw actionError;
        },
      }),
    ).rejects.toBe(actionError);
  });

  test("does not let an observer execute the action after observation completes", async () => {
    let runAfterObservation: (() => Promise<unknown>) | undefined;
    const execute = vi.fn(async () => "sent");
    const observer: BackofficeKernelObserver = {
      async runAction<T>(_action: BackofficeKernelAction, run: () => Promise<T>): Promise<void> {
        runAfterObservation = run;
      },
    };
    const kernel = new BackofficeKernel({
      authorityResolver: unrestrictedBackofficeAuthorityResolver,
      kernelObserver: observer,
    });

    await expect(kernel.invoke({ execution: linkedExecution, operation, execute })).rejects.toThrow(
      "completed without executing",
    );
    expect(runAfterObservation).toBeTypeOf("function");
    await expect(runAfterObservation?.()).rejects.toThrow("after observation completed");
    expect(execute).not.toHaveBeenCalled();
  });

  test("denies when a delegated actor lacks the current capability grant", async () => {
    const resolver: BackofficeAuthorityResolver = {
      async resolvePrincipalPermissions() {
        return [operation];
      },
      async resolveActorCapabilityGrants({ actor }) {
        return actor.role === "delegate" ? [operation] : [];
      },
    };
    const execute = vi.fn(async () => "sent");

    await expect(
      new BackofficeKernel({
        authorityResolver: resolver,
        kernelObserver: noopBackofficeKernelObserver,
      }).invoke({
        execution: linkedExecution,
        operation,
        execute,
      }),
    ).rejects.toMatchObject({ reason: "actor-capability-denied" });
    expect(execute).not.toHaveBeenCalled();
  });

  test("does not let an observer substitute for authority resolution", async () => {
    const observer = new RecordingKernelObserver();
    const execute = vi.fn(async () => "sent");

    await expect(
      new BackofficeKernel({
        authorityResolver: unavailableBackofficeAuthorityResolver,
        kernelObserver: observer,
      }).invoke({
        execution: linkedExecution,
        operation,
        execute,
      }),
    ).rejects.toMatchObject({ reason: "authority-unavailable" });

    expect(observer.actions).toHaveLength(0);
    expect(execute).not.toHaveBeenCalled();
  });

  test("keeps unlinked bootstrap authority narrow and tied to the initiating identity", async () => {
    const execution = {
      kind: "deferred" as const,
      scopeRestriction: null,
      allocation: UNALLOCATED,
      scope: { kind: "org", orgId: "org-1", jurisdiction: null } as const,
      actors: {
        initiator: {
          scope: "external" as const,
          source: "telegram",
          type: "chat",
          id: "chat-1",
          role: "initiator" as const,
        },
        principal: null,
        delegation: [],
      },
    };
    const kernel = new BackofficeKernel({
      authorityResolver: unrestrictedBackofficeAuthorityResolver,
      kernelObserver: noopBackofficeKernelObserver,
    });

    const claim = (externalId: string) => ({
      kind: "external-identity",
      source: "telegram",
      externalType: "chat",
      externalId,
    });
    await expect(
      kernel.invoke({
        execution,
        operation: BACKOFFICE_PERMISSION.otp.create,
        resource: claim("chat-1"),
        execute: async () => "claimed",
      }),
    ).resolves.toBe("claimed");

    await expect(
      kernel.invoke({
        execution,
        operation: BACKOFFICE_PERMISSION.otp.create,
        resource: claim("chat-2"),
        execute: async () => "claimed",
      }),
    ).rejects.toMatchObject({ reason: "principal-permission-denied" });
  });
});

describe("BackofficeKernel.assertScopedContextAccess", () => {
  test("lets a user execution reach organizations and its own user scope, but not others' private or system scopes", () => {
    expect(() =>
      scopeKernel.assertScopedContextAccess(linkedExecution, {
        kind: "project",
        owner: { kind: "org" as const, orgId: "org-1", jurisdiction: null },
        projectId: "project-1",
      }),
    ).not.toThrow();
    expect(() =>
      scopeKernel.assertScopedContextAccess(linkedExecution, {
        kind: "user",
        userId: "user-1",
        jurisdiction: null,
      }),
    ).not.toThrow();

    expect(() =>
      scopeKernel.assertScopedContextAccess(linkedExecution, {
        kind: "user",
        userId: "user-2",
        jurisdiction: null,
      }),
    ).toThrow(BackofficeForbiddenError);
    // Membership in org-2 is decided when an action there resolves the user's permissions.
    expect(() =>
      scopeKernel.assertScopedContextAccess(linkedExecution, {
        kind: "org",
        orgId: "org-2",
        jurisdiction: null,
      }),
    ).not.toThrow();
    expect(() =>
      scopeKernel.assertScopedContextAccess(linkedExecution, { kind: "system" }),
    ).toThrow(BackofficeForbiddenError);
  });

  test("does not turn a system-initiated service principal into unrestricted system access", () => {
    const serviceExecution = {
      kind: "deferred" as const,
      scopeRestriction: null,
      allocation: UNALLOCATED,
      scope: { kind: "org", orgId: "org-1", jurisdiction: null } as const,
      actors: {
        initiator: {
          scope: "internal" as const,
          type: "system",
          id: "backoffice",
          role: "initiator" as const,
        },
        principal: {
          scope: "internal" as const,
          type: "automation",
          id: "automation-1",
          role: "principal" as const,
        },
        delegation: [],
      },
    };

    expect(() =>
      scopeKernel.assertScopedContextAccess(serviceExecution, {
        kind: "org",
        orgId: "org-2",
        jurisdiction: null,
      }),
    ).toThrow(BackofficeForbiddenError);
  });

  test("does not treat a system initiator with external delegation as trusted system execution", () => {
    expect(() =>
      scopeKernel.assertScopedContextAccess(
        {
          kind: "deferred" as const,
          scopeRestriction: null,
          allocation: UNALLOCATED,
          scope: { kind: "system" },
          actors: {
            initiator: {
              scope: "internal",
              type: "system",
              id: "backoffice",
              role: "initiator",
            },
            principal: null,
            delegation: [
              {
                scope: "external",
                source: "telegram",
                type: "chat",
                id: "chat-1",
                role: "delegate",
              },
            ],
          },
        },
        { kind: "org", orgId: "org-1", jurisdiction: null },
      ),
    ).toThrow(BackofficeForbiddenError);
  });

  test("allows a system-scoped service principal to enter a concrete scope", () => {
    expect(() =>
      scopeKernel.assertScopedContextAccess(
        {
          kind: "deferred" as const,
          scopeRestriction: null,
          allocation: UNALLOCATED,
          scope: { kind: "system" },
          actors: {
            initiator: {
              scope: "internal",
              type: "user",
              id: "user-1",
              role: "initiator",
            },
            principal: {
              scope: "internal",
              type: "automation",
              id: "automation-1",
              role: "principal",
            },
            delegation: [],
          },
        },
        { kind: "org", orgId: "org-1", jurisdiction: null },
      ),
    ).not.toThrow();
  });

  test("allows principal-free trusted system execution to enter any scope", () => {
    expect(() =>
      scopeKernel.assertScopedContextAccess(
        {
          kind: "deferred" as const,
          scopeRestriction: null,
          allocation: UNALLOCATED,
          scope: { kind: "system" },
          actors: {
            initiator: {
              scope: "internal",
              type: "system",
              id: "backoffice",
              role: "initiator",
            },
            principal: null,
            delegation: [],
          },
        },
        { kind: "org", orgId: "org-1", jurisdiction: null },
      ),
    ).not.toThrow();
  });
});

describe("BackofficeKernel.assertScopeAllowedByOwner", () => {
  test("allows organization and project scopes owned by the organization", async () => {
    await expect(
      scopeKernel.assertScopeAllowedByOwner({
        ownerScope: { kind: "org", orgId: "org-1", jurisdiction: null },
        targetScope: { kind: "org", orgId: "org-1", jurisdiction: null },
        operation: "automation.forward-event",
      }),
    ).resolves.toBeUndefined();
    await expect(
      scopeKernel.assertScopeAllowedByOwner({
        ownerScope: { kind: "org", orgId: "org-1", jurisdiction: null },
        targetScope: {
          kind: "project",
          owner: { kind: "org" as const, orgId: "org-1", jurisdiction: null },
          projectId: "project-1",
        },
        operation: "automation.forward-event",
      }),
    ).resolves.toBeUndefined();
  });

  test("allows user scopes pending organization membership enforcement", async () => {
    await expect(
      scopeKernel.assertScopeAllowedByOwner({
        ownerScope: { kind: "org", orgId: "org-1", jurisdiction: null },
        targetScope: { kind: "user", userId: "user-1", jurisdiction: null },
        operation: "automation.forward-event",
      }),
    ).resolves.toBeUndefined();
  });

  test.each([
    { kind: "system" as const },
    { kind: "org" as const, orgId: "org-2", jurisdiction: null },
    {
      kind: "project" as const,
      owner: { kind: "org" as const, orgId: "org-2", jurisdiction: null },
      projectId: "project-1",
    },
  ])("rejects $kind scopes outside the owning organization", async (targetScope) => {
    await expect(
      scopeKernel.assertScopeAllowedByOwner({
        ownerScope: { kind: "org", orgId: "org-1", jurisdiction: null },
        targetScope,
        operation: "automation.forward-event",
      }),
    ).rejects.toThrow(BackofficeForbiddenError);
  });
});
