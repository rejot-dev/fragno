import { describe, expect, test } from "vitest";

import {
  automationRouteActionSchema,
  automationRouteCreateInputSchema,
} from "@leyway/api/v0/automation";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";

describe("automation routing schemas", () => {
  test("requires an explicit authority mode for workflow-start routes", () => {
    expect(() =>
      automationRouteActionSchema.parse({
        kind: "start_workflow",
        workflowScriptPath: "/workspace/automations/telegram-hello.workflow.js",
        instanceIdTemplate: "telegram-hello-${event.id}",
      }),
    ).toThrow();
  });

  test("accepts inherited grants for user-backed authority modes", () => {
    for (const kind of ["delegated-user", "linked-user"] as const) {
      expect(
        automationRouteActionSchema.parse({
          kind: "start_workflow",
          authority: { kind, grants: "inherit" },
          workflowScriptPath: "/workspace/automations/user.workflow.js",
          instanceIdTemplate: "user-${event.id}",
        }),
      ).toMatchObject({ authority: { kind, grants: "inherit" } });
    }

    expect(() =>
      automationRouteActionSchema.parse({
        kind: "start_workflow",
        authority: { kind: "organization-automation", grants: "inherit" },
        workflowScriptPath: "/workspace/automations/invalid.workflow.js",
        instanceIdTemplate: "invalid-${event.id}",
      }),
    ).toThrow();
  });

  test("accepts any duplicate-free canonical permissions", () => {
    expect(
      automationRouteActionSchema.parse({
        kind: "start_workflow",
        authority: {
          kind: "organization-automation",
          grants: [BACKOFFICE_PERMISSION.store.modify],
        },
        workflowScriptPath: "/workspace/automations/daily-digest.workflow.js",
        instanceIdTemplate: "daily-digest-${event.id}",
      }),
    ).toMatchObject({
      authority: { grants: [BACKOFFICE_PERMISSION.store.modify] },
    });

    expect(
      automationRouteActionSchema.parse({
        kind: "start_workflow",
        authority: {
          kind: "organization-automation",
          grants: [BACKOFFICE_PERMISSION.admin.organizationsManage],
        },
        workflowScriptPath: "/workspace/automations/daily-digest.workflow.js",
        instanceIdTemplate: "daily-digest-${event.id}",
      }),
    ).toMatchObject({
      authority: { grants: [BACKOFFICE_PERMISSION.admin.organizationsManage] },
    });

    expect(() =>
      automationRouteActionSchema.parse({
        kind: "start_workflow",
        authority: {
          kind: "organization-automation",
          grants: [{ namespace: "admin", permission: "unknown" }],
        },
        workflowScriptPath: "/workspace/automations/daily-digest.workflow.js",
        instanceIdTemplate: "daily-digest-${event.id}",
      }),
    ).toThrow("Unknown Backoffice permission 'admin.unknown'");

    expect(() =>
      automationRouteActionSchema.parse({
        kind: "start_workflow",
        authority: {
          kind: "organization-automation",
          grants: [BACKOFFICE_PERMISSION.store.modify, BACKOFFICE_PERMISSION.store.modify],
        },
        workflowScriptPath: "/workspace/automations/daily-digest.workflow.js",
        instanceIdTemplate: "daily-digest-${event.id}",
      }),
    ).toThrow("is duplicated");
  });

  test("accepts structural actor matchers and rejects invalid delegation roles", () => {
    expect(
      automationRouteCreateInputSchema.parse({
        id: "telegram-route",
        name: "Telegram route",
        trigger: {
          kind: "event",
          source: "telegram",
          eventType: "message.received",
          matcher: {
            actor: {
              participation: "initiator",
              scope: "external",
              source: "telegram",
              type: "chat",
            },
          },
        },
        action: {
          kind: "start_workflow",
          authority: { kind: "organization-automation", grants: [] },
          workflowScriptPath: "/workspace/automations/telegram.workflow.js",
          instanceIdTemplate: "telegram-${event.id}",
        },
      }).trigger,
    ).toMatchObject({
      matcher: {
        actor: {
          participation: "initiator",
          scope: "external",
          source: "telegram",
          type: "chat",
        },
      },
    });

    expect(() =>
      automationRouteCreateInputSchema.parse({
        id: "invalid-internal-actor-source",
        name: "Invalid internal actor source",
        trigger: {
          kind: "event",
          source: "telegram",
          eventType: "message.received",
          matcher: {
            actor: {
              participation: "initiator",
              scope: "internal",
              source: "telegram",
            },
          },
        },
        action: {
          kind: "start_workflow",
          authority: { kind: "organization-automation", grants: [] },
          workflowScriptPath: "/workspace/automations/telegram.workflow.js",
          instanceIdTemplate: "telegram-${event.id}",
        },
      }),
    ).toThrow();

    expect(() =>
      automationRouteCreateInputSchema.parse({
        id: "invalid-actor-path",
        name: "Invalid actor path",
        trigger: {
          kind: "event",
          source: "telegram",
          eventType: "message.received",
          matcher: { path: "$.actors.initiator.source", op: "eq", value: "telegram" },
        },
        action: {
          kind: "start_workflow",
          authority: { kind: "organization-automation", grants: [] },
          workflowScriptPath: "/workspace/automations/telegram.workflow.js",
          instanceIdTemplate: "telegram-${event.id}",
        },
      }),
    ).toThrow("Actor routing must use the structural actor matcher");

    expect(() =>
      automationRouteCreateInputSchema.parse({
        id: "invalid-legacy-actor-path",
        name: "Invalid legacy actor path",
        trigger: {
          kind: "event",
          source: "telegram",
          eventType: "message.received",
          matcher: { path: "$.actor.source", op: "eq", value: "telegram" },
        },
        action: {
          kind: "start_workflow",
          authority: { kind: "organization-automation", grants: [] },
          workflowScriptPath: "/workspace/automations/telegram.workflow.js",
          instanceIdTemplate: "telegram-${event.id}",
        },
      }),
    ).toThrow("Actor routing must use the structural actor matcher");

    expect(() =>
      automationRouteCreateInputSchema.parse({
        id: "invalid-principal-delegation",
        name: "Invalid principal delegation",
        trigger: {
          kind: "event",
          source: "telegram",
          eventType: "message.received",
          matcher: {
            actor: {
              participation: "delegation",
              scope: "internal",
              role: "principal",
            },
          },
        },
        action: {
          kind: "start_workflow",
          authority: { kind: "organization-automation", grants: [] },
          workflowScriptPath: "/workspace/automations/telegram.workflow.js",
          instanceIdTemplate: "telegram-${event.id}",
        },
      }),
    ).toThrow();
  });
});
