import { describe, expect, test } from "vitest";

import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";

import type {
  AutomationsCommands,
  BackofficeObjectHandle,
} from "@/backoffice-runtime/object-registry";
import { BACKOFFICE_REQUIRED_PERMISSION_HEADER } from "@/backoffice-runtime/required-permission-header";

import { CODEMODE_WORKFLOW } from "./engine/codemode-invocation";
import {
  AutomationWorkflowRuntimeRequestError,
  createRouteBackedAutomationWorkflowRuntime,
} from "./workflow-route-runtime";

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const createObject = (
  fetch: (request: Request) => Response | Promise<Response>,
): BackofficeObjectHandle<AutomationsCommands> => ({
  commands: {} as AutomationsCommands,
  http: {
    fetch: async (request) => await fetch(request),
    fetchAuthorized: async (request) => await fetch(request),
  },
});

describe("createRouteBackedAutomationWorkflowRuntime", () => {
  test("pins every public saved-workflow operation to the shared workflow host", async () => {
    const paths: string[] = [];
    const object = createObject((request) => {
      const url = new URL(request.url);
      paths.push(url.pathname);
      if (url.pathname.endsWith("/retry-failed-step")) {
        return jsonResponse({
          accepted: true,
          instance: { id: "run-1", details: { status: "waiting" } },
          retry: {
            stepKey: "do:latest",
            attempts: 1,
            maxAttempts: 2,
            scheduledAt: "2026-08-11T00:00:00.000Z",
          },
        });
      }
      if (url.pathname.endsWith("/events")) {
        return jsonResponse({ accepted: true });
      }
      if (url.pathname.endsWith("/history")) {
        return jsonResponse({ steps: [], events: [], emissions: [] });
      }
      return jsonResponse({ instances: [], hasNextPage: false });
    });
    const runtime = createRouteBackedAutomationWorkflowRuntime({ object });
    const forgedHost = { workflowName: "internal-secret-host" };

    await runtime.listInstances(forgedHost as never);
    await runtime.retryFailedStep({
      ...forgedHost,
      instanceId: "run-1",
    } as never);
    await runtime.sendEvent({
      ...forgedHost,
      instanceId: "run-1",
      type: "continue",
    } as never);
    await runtime.getHistory({ ...forgedHost, instanceId: "run-1" } as never);

    expect(paths).toEqual([
      `/api/workflows/${CODEMODE_WORKFLOW}/instances`,
      `/api/workflows/${CODEMODE_WORKFLOW}/instances/run-1/retry-failed-step`,
      `/api/workflows/${CODEMODE_WORKFLOW}/instances/run-1/events`,
      `/api/workflows/${CODEMODE_WORKFLOW}/instances/run-1/history`,
    ]);
  });

  test("preserves structured workflow backend failures", async () => {
    const requiredPermission = BACKOFFICE_PERMISSION.workflow.executeCode;
    const object = createObject(
      () =>
        new Response(
          JSON.stringify({
            code: "principal-permission-denied",
            message: "The current principal does not have the required permission.",
          }),
          {
            status: 403,
            headers: {
              "content-type": "application/json",
              [BACKOFFICE_REQUIRED_PERMISSION_HEADER]: JSON.stringify(requiredPermission),
            },
          },
        ),
    );
    const runtime = createRouteBackedAutomationWorkflowRuntime({ object });

    const request = runtime.createInternalInstance({
      workflowName: CODEMODE_WORKFLOW,
      remoteWorkflowName: "denied-workflow",
      instanceId: "run-denied",
      params: {},
    });

    await expect(request).rejects.toBeInstanceOf(AutomationWorkflowRuntimeRequestError);
    await expect(request).rejects.toMatchObject({
      status: 403,
      code: "principal-permission-denied",
      requiredPermission,
      message:
        "Workflows backend returned 403: The current principal does not have the required permission.",
    });
  });
});
