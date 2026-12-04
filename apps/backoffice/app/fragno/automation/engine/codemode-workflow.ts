import type { AutomationEvent } from "@fragno-dev/backoffice-api/v0/events";
import { backofficeScopeOrganization } from "@fragno-dev/backoffice-api/v0/shared/scope";
import { defineRemoteWorkflow } from "@fragno-dev/workflows/workflow";

import { withBackofficeActorCapabilityGrants } from "@/backoffice-runtime/authority-resolver";
import type { BackofficeDeferredExecution } from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import { allocateToWorkflow } from "@/fragno/billing/workflow-allocation";
import { codemodeRunnerFor } from "@/fragno/codemode/codemode-object-execute";
import {
  createEventRuntime,
  type EventEmitter,
} from "@/fragno/runtime-tools/families/event-runtime";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";

import type { AutomationSourceReader } from "../automation-source";
import {
  assertCodemodeCapabilityGrantsBelongToExecution,
  CODEMODE_WORKFLOW,
  codemodeWorkflowParamsSchema,
  type CodemodeWorkflowParams,
} from "./codemode-invocation";
import type { AutomationRuntimeHostContext } from "./runtime";

export type CodemodeWorkflowConfig = {
  readAutomationSource?: AutomationSourceReader;
  runtime?: BackofficeRuntimeServices;
};

const runtimeWithCapabilityGrants = ({
  runtime,
  params,
}: {
  runtime: BackofficeRuntimeServices;
  params: CodemodeWorkflowParams;
}) => {
  let currentRuntime = runtime;
  for (const grant of params.execution.capabilityGrants) {
    currentRuntime = {
      ...currentRuntime,
      authorityResolver: withBackofficeActorCapabilityGrants({
        resolver: currentRuntime.authorityResolver,
        actor: grant.actor,
        grants: grant.permissions,
      }),
    };
  }
  return currentRuntime;
};

/**
 * What a run acts as: its starter's authority and allocation, with its usage also allocated to the
 * workflow it runs. Labelled as it runs, not as it starts, so runs that started before Backoffice
 * labelled workflows are labelled too.
 */
function codemodeWorkflowExecution(params: CodemodeWorkflowParams): BackofficeDeferredExecution {
  return {
    kind: "deferred",
    scope: params.execution.scope,
    scopeRestriction: params.execution.scopeRestriction,
    actors: params.execution.actors,
    allocation: allocateToWorkflow(
      params.execution.allocation,
      params.execution.scope,
      params.program.filename,
    ),
  };
}

const createCodemodeWorkflowContext = async ({
  runtime,
  params,
  emitter,
  sourceReader,
}: {
  runtime: BackofficeRuntimeServices;
  params: CodemodeWorkflowParams;
  emitter: Extract<EventEmitter, { kind: "workflow" }>;
  sourceReader?: AutomationSourceReader;
}): Promise<AutomationRuntimeHostContext> => {
  const { event: automationEvent, instanceId: workflowInstanceId } = emitter;
  const execution = codemodeWorkflowExecution(params);
  const kernel = new BackofficeKernel(runtime);
  const runtimeContext = createRouteBackedRuntimeContext({
    runtime,
    kernel,
    execution,
    emitter,
    emittedEventActors: execution.actors,
    workflowSourceReader: sourceReader,
  });
  const eventRuntime = createEventRuntime({
    objects: runtime.objects,
    emitter,
    kernel,
    execution,
    emittedEventActors: execution.actors,
  });
  const automationRuntime = {
    ...runtimeContext.automations.runtime,
    ...runtimeContext.otp.runtime,
    ...eventRuntime,
  };

  return {
    ...runtimeContext,
    automation: {
      event: automationEvent,
      orgId: backofficeScopeOrganization(automationEvent.scope)?.orgId,
      binding: {
        source: automationEvent.source,
        eventType: automationEvent.eventType,
        scriptId: `codemode:${params.program.workflowName}`,
        scriptKey: params.program.workflowName,
        scriptName: params.program.filename.split("/").at(-1) ?? params.program.filename,
        scriptPath: params.program.filename,
        scriptVersion: 1,
        triggerOrder: undefined,
      },
      idempotencyKey: workflowInstanceId,
      runtime: automationRuntime,
    },
    automations: {
      ...runtimeContext.automations,
      runtime: automationRuntime,
    },
    otp: {
      runtime: automationRuntime,
    },
  };
};

export const defineCodemodeWorkflow = (config: CodemodeWorkflowConfig) =>
  defineRemoteWorkflow(
    {
      name: CODEMODE_WORKFLOW,
      schema: codemodeWorkflowParamsSchema,
      checkpoint: "step",
    },
    async function executeCodemodeWorkflow(event, remote) {
      if (!config.runtime) {
        throw new Error("Codemode workflows require Backoffice runtime services.");
      }

      const params = codemodeWorkflowParamsSchema.parse(event.payload);
      const execution = codemodeWorkflowExecution(params);
      assertCodemodeCapabilityGrantsBelongToExecution({
        execution,
        capabilityGrants: params.execution.capabilityGrants,
      });

      const runtime = runtimeWithCapabilityGrants({ runtime: config.runtime, params });
      const automationEvent: AutomationEvent =
        params.trigger.type === "event"
          ? params.trigger.event
          : {
              id: event.instanceId,
              scope: execution.scope,
              scopeRestriction: execution.scopeRestriction,
              source: "manual",
              eventType: "workflow.started",
              occurredAt: event.timestamp.toISOString(),
              sequence: null,
              payload: params.trigger.payload,
              actors: execution.actors,
              allocation: execution.allocation,
              subject: execution.scope.kind === "system" ? null : { scope: execution.scope },
              causation: { kind: "origin" },
            };
      const sourceReader = config.readAutomationSource;

      const [context, { executeWorkflowCodemodeAutomation }] = await Promise.all([
        createCodemodeWorkflowContext({
          runtime,
          params,
          emitter: {
            kind: "workflow",
            workflowName: CODEMODE_WORKFLOW,
            instanceId: event.instanceId,
            startedBy: params.trigger.type === "event" ? "event" : "manual",
            event: automationEvent,
          },
          sourceReader,
        }),
        import("./codemode"),
      ]);
      return await executeWorkflowCodemodeAutomation({
        program: params.program,
        dependencies: params.program.dependencies,
        context,
        // Each tick is a run of the workflow's scope, billed like any other run there.
        codemode: codemodeRunnerFor(
          new BackofficeKernel(runtime).scoped(
            "CODEMODE",
            execution.scope,
            runtime.objects.codemode,
          ).commands,
          execution,
        ),
        origin: { kind: "file", path: params.program.filename },
        workflowEvent: {
          ...automationEvent,
          instanceId: event.instanceId,
          timestamp: event.timestamp,
          payload: automationEvent.payload,
        },
        remote,
      });
    },
  );
