import { afterEach, describe, expect, test, vi, assert } from "vitest";

import {
  codemodeExecutionService,
  createCodemodeServiceExecutor,
} from "@fragno-dev/codemode/remote/codemode-service-executor";
import type { AutomationEvent } from "@leyway/api/v0/events";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import { env } from "cloudflare:workers";

import { unavailableBackofficeAuthorityResolver } from "@/backoffice-runtime/authority-resolver";
import {
  createBackofficeSystemExecution,
  createBackofficeUserExecution,
} from "@/backoffice-runtime/context";
import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import {
  createInMemoryBackofficeRuntime,
  type InMemoryBackofficeRuntime,
} from "@/backoffice-runtime/in-memory-runtime";
import { BackofficeKernel, noopBackofficeKernelObserver } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import { createRuntimeStateBackend } from "@/fragno/codemode/runtime-state-backend";
import { durableHookObjectCommands } from "@/fragno/durable-hook-objects";
import { queuedHooksWithPayloads } from "@/fragno/durable-hooks.test-support";
import { createEventRuntime } from "@/fragno/runtime-tools/families/event-runtime";
import { createStateShellFileSystem } from "@/fragno/runtime-tools/state-shell-file-system";

import { AutomationsObject } from "../../../workers/automations-object";
import { BillingObject } from "../../../workers/billing-object";
import { CodemodeObject } from "../../../workers/codemode-object";
import { McpObject } from "../../../workers/mcp-object";
import { UploadObject } from "../../../workers/upload-object";
import { AUTOMATION_SYSTEM_INITIATOR } from "./actors";
import { createAutomationRuntimeExecution } from "./authority";
import { createAutomationsRouteCaller } from "./route-callers";

// The test setup serves the bridge's executor in-process behind this binding.
const testCodemodeExecutor = createCodemodeServiceExecutor(
  codemodeExecutionService((env as CloudflareEnv).CODEMODE_EXECUTOR),
);

const localObjects = {
  AUTOMATIONS: (input) => new AutomationsObject(input),
  BILLING: (input) => new BillingObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  MCP: (input) => new McpObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

const { DurableObject, RpcTarget, WorkerEntrypoint } = vi.hoisted(() => {
  class MockDurableObject {
    constructor(_state: unknown, _env: unknown) {}
  }

  class MockRpcTarget {}
  class MockWorkerEntrypoint {}

  return {
    DurableObject: MockDurableObject,
    RpcTarget: MockRpcTarget,
    WorkerEntrypoint: MockWorkerEntrypoint,
  };
});

vi.mock("cloudflare:workers", async () => ({
  DurableObject,
  RpcTarget,
  WorkerEntrypoint,
  env: await vi.importActual("cloudflare:workers").then((mod) => mod.env),
}));

const idValue = (id: unknown): string => {
  if (typeof id === "object" && id && "externalId" in id) {
    return String((id as { externalId: unknown }).externalId);
  }
  return String(id);
};

function createScopedTestFileSystem(
  runtime: InMemoryBackofficeRuntime,
  execution: BackofficeExecutionContext,
) {
  return createStateShellFileSystem(
    createRuntimeStateBackend({
      runtime: runtime.services,
      kernel: new BackofficeKernel(runtime.services),
      execution,
    }),
  );
}

describe("project automation event routing", () => {
  let runtime: InMemoryBackofficeRuntime | null = null;

  afterEach(async () => {
    await runtime?.cleanup();
    runtime = null;
  });

  test("forwards org events into active project automation routes", async () => {
    const orgId = "org-1";

    runtime = await createInMemoryBackofficeRuntime({
      objects: localObjects,
      env: { codemode: testCodemodeExecutor },
    });

    const orgAutomations = runtime.objects.automations.for({
      kind: "org",
      orgId: orgId,
      jurisdiction: null,
    });
    const orgRoutes = createAutomationsRouteCaller({
      object: orgAutomations,
      context: {
        execution: createBackofficeSystemExecution({ kind: "org", orgId, jurisdiction: null }),
        propagationContext: null,
      },
    });
    const createProjectResponse = await orgRoutes("POST", "/projects", {
      body: {
        name: "Launch Plan",
        slug: "launch-plan",
        createdByUserId: "user-1",
      },
    });
    assert(createProjectResponse.type === "json");
    if (createProjectResponse.type !== "json") {
      throw new Error("Project creation failed.");
    }

    const projectId = idValue(createProjectResponse.data.id);
    const projectFileSystem = createScopedTestFileSystem(
      runtime,
      createBackofficeUserExecution({
        scope: { kind: "project", owner: { kind: "org", orgId, jurisdiction: null }, projectId },
        userId: "user-1",
      }),
    );
    await projectFileSystem.mkdir("/workspace/automations", { recursive: true });
    await projectFileSystem.writeFile(
      "/workspace/automations/project-store.workflow.js",
      `export default defineWorkflow({ name: "project-store" }, async (event) => event.payload);`,
    );

    const projectAutomations = runtime.objects.automations.for({
      kind: "project",
      owner: { kind: "org", orgId: orgId, jurisdiction: null },
      projectId,
    });
    const projectRoutesUrl =
      `https://automations.do/api/automations/routes?scopeKind=project` +
      `&orgId=${orgId}&projectId=${projectId}`;
    const initialRoutesResponse = await projectAutomations.http.fetch(
      new Request(projectRoutesUrl),
    );
    assert(initialRoutesResponse.status === 200);
    await expect(initialRoutesResponse.json()).resolves.toEqual([]);

    const createRouteResponse = await projectAutomations.http.fetchAuthorized(
      new Request(projectRoutesUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "project-store-route",
          name: "Project store route",
          enabled: true,
          trigger: {
            kind: "event",
            source: "test",
            eventType: "project.event",
            matcher: null,
          },
          priority: 50,
          action: {
            kind: "start_workflow",
            authority: { kind: "organization-automation", grants: [] },
            workflowScriptPath: "/workspace/automations/project-store.workflow.js",
            instanceIdTemplate: "project-store-${event.id}",
          },
        }),
      }),
      {
        execution: createBackofficeSystemExecution({
          kind: "project",
          owner: { kind: "org", orgId, jurisdiction: null },
          projectId,
        }),
        propagationContext: null,
      },
    );
    assert(createRouteResponse.status === 201);
    const event: AutomationEvent = {
      id: "org-event-1",
      scopeRestriction: null,
      allocation: UNALLOCATED,
      scope: { kind: "org", orgId, jurisdiction: null },
      source: "test",
      eventType: "org.event",
      occurredAt: "2026-06-22T00:00:00.000Z",
      sequence: null,
      payload: {},
      actors: {
        initiator: AUTOMATION_SYSTEM_INITIATOR,
        principal: null,
        delegation: [],
      },
      subject: { scope: { kind: "org", orgId, jurisdiction: null } },
      causation: { kind: "origin" },
    };

    const events = createEventRuntime({
      objects: runtime.objects,
      kernel: new BackofficeKernel({
        authorityResolver: unavailableBackofficeAuthorityResolver,
        kernelObserver: noopBackofficeKernelObserver,
      }),
      execution: createAutomationRuntimeExecution({
        event,
        authority: {
          mode: { kind: "organization-automation", grants: [] },
          automationId: "automation-route:project-event",
        },
      }),
      emitter: {
        kind: "workflow",
        workflowName: "codemode-script",
        instanceId: "instance-1",
        startedBy: "event",
        event,
      },
    });

    await expect(
      events.emitEvent({
        eventType: "project.event",
        targetScope: {
          kind: "project",
          owner: { kind: "org", orgId, jurisdiction: null },
          projectId,
        },
      }),
    ).resolves.toMatchObject({
      accepted: true,
      scope: { kind: "project", owner: { kind: "org", orgId, jurisdiction: null }, projectId },
    });

    await runtime.drain();

    const workflowsResponse = await projectAutomations.http.fetchAuthorized(
      new Request("https://automations.do/api/workflows/codemode-script/instances"),
      {
        execution: createBackofficeSystemExecution({
          kind: "project",
          owner: { kind: "org", orgId, jurisdiction: null },
          projectId,
        }),
        propagationContext: null,
      },
    );
    assert(workflowsResponse.status === 200);
    const workflows = (await workflowsResponse.json()) as {
      instances: Array<{ id: string }>;
    };
    expect(workflows.instances).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: expect.stringMatching(/^project-store-[0-9a-f-]{36}$/u),
        }),
      ]),
    );
  });

  test("emits project.created hooks and isolates project-scoped workspaces", async () => {
    const orgId = "org-1";
    runtime = await createInMemoryBackofficeRuntime({
      objects: localObjects,
      env: { codemode: testCodemodeExecutor },
    });

    const orgAutomations = runtime.objects.automations.for({
      kind: "org",
      orgId: orgId,
      jurisdiction: null,
    });
    const orgRoutes = createAutomationsRouteCaller({ object: orgAutomations });
    const createProjectResponse = await orgRoutes("POST", "/projects", {
      body: {
        name: "Mounted Plan",
        slug: "mounted-plan",
        createdByUserId: "user-1",
      },
    });
    assert(createProjectResponse.type === "json");
    if (createProjectResponse.type !== "json") {
      throw new Error("Project creation failed.");
    }
    const projectId = idValue(createProjectResponse.data.id);

    const ingested = await queuedHooksWithPayloads(
      durableHookObjectCommands(runtime.objects, "automations", {
        kind: "org",
        orgId,
        jurisdiction: null,
      }),
      "internalIngestEvent",
    );
    expect(ingested).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          payload: expect.objectContaining({
            event: expect.objectContaining({
              source: "automations",
              eventType: "project.created",
              scope: { kind: "org", orgId, jurisdiction: null },
              subject: {
                scope: {
                  kind: "project",
                  owner: { kind: "org", orgId, jurisdiction: null },
                  projectId,
                },
              },
            }),
          }),
        }),
      ]),
    );

    const fs = createScopedTestFileSystem(
      runtime,
      createBackofficeUserExecution({
        scope: { kind: "org", orgId, jurisdiction: null },
        userId: "user-1",
      }),
    );
    await expect(fs.readdir("/")).resolves.toEqual(["shared", "static", "workspace"]);
    await fs.writeFile("/workspace/notes.txt", "org notes");

    const projectFs = createScopedTestFileSystem(
      runtime,
      createBackofficeUserExecution({
        scope: { kind: "project", owner: { kind: "org", orgId, jurisdiction: null }, projectId },
        userId: "user-1",
      }),
    );
    await expect(projectFs.readdir("/")).resolves.toEqual(["shared", "static", "workspace"]);
    await expect(projectFs.readdir("/workspace")).resolves.toEqual([]);
    await projectFs.writeFile("/workspace/notes.txt", "project notes");
    await expect(projectFs.readFile("/workspace/notes.txt")).resolves.toBe("project notes");
    await expect(fs.readFile("/workspace/notes.txt")).resolves.toBe("org notes");
  });

  test("does not instantiate project automations for archived projects", async () => {
    const orgId = "org-1";
    runtime = await createInMemoryBackofficeRuntime({
      objects: localObjects,
      env: { codemode: testCodemodeExecutor },
    });

    const orgAutomations = runtime.objects.automations.for({
      kind: "org",
      orgId: orgId,
      jurisdiction: null,
    });
    const orgRoutes = createAutomationsRouteCaller({ object: orgAutomations });
    const createProjectResponse = await orgRoutes("POST", "/projects", {
      body: {
        name: "Archived Plan",
        slug: "archived-plan",
        createdByUserId: "user-1",
      },
    });
    assert(createProjectResponse.type === "json");
    if (createProjectResponse.type !== "json") {
      throw new Error("Project creation failed.");
    }
    const projectId = idValue(createProjectResponse.data.id);
    await orgRoutes("DELETE", "/projects/:projectId", { pathParams: { projectId } });

    const event: AutomationEvent = {
      id: "org-event-archived",
      scopeRestriction: null,
      allocation: UNALLOCATED,
      scope: { kind: "org", orgId, jurisdiction: null },
      source: "test",
      eventType: "org.event",
      occurredAt: "2026-06-22T00:00:00.000Z",
      sequence: null,
      payload: {},
      actors: {
        initiator: AUTOMATION_SYSTEM_INITIATOR,
        principal: null,
        delegation: [],
      },
      subject: { scope: { kind: "org", orgId, jurisdiction: null } },
      causation: { kind: "origin" },
    };
    const events = createEventRuntime({
      objects: runtime.objects,
      kernel: new BackofficeKernel({
        authorityResolver: unavailableBackofficeAuthorityResolver,
        kernelObserver: noopBackofficeKernelObserver,
      }),
      execution: createAutomationRuntimeExecution({
        event,
        authority: {
          mode: { kind: "organization-automation", grants: [] },
          automationId: "automation-route:project-event",
        },
      }),
      emitter: {
        kind: "workflow",
        workflowName: "codemode-script",
        instanceId: "instance-1",
        startedBy: "event",
        event,
      },
    });

    await expect(
      events.emitEvent({
        eventType: "project.event",
        targetScope: {
          kind: "project",
          owner: { kind: "org", orgId, jurisdiction: null },
          projectId,
        },
      }),
    ).rejects.toThrow(`Project '${projectId}' is not available.`);

    assert(
      !runtime.hasObjectInstance({
        binding: "AUTOMATIONS",
        scope: { kind: "project", owner: { kind: "org", orgId, jurisdiction: null }, projectId },
      }),
    );
  });
});
