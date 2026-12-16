import { defineRemoteWorkflow } from "@fragno-dev/workflows/workflow";
import type { AutomationEvent } from "@leyway/api/v0/events";
import { backofficeScopeOrganization } from "@leyway/api/v0/shared/scope";

import { withBackofficeActorCapabilityGrants } from "@/backoffice-runtime/authority-resolver";
import type { BackofficeDeferredExecution } from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import {
  allocateToWorkflowRun,
  allocateToWorkflowStep,
} from "@/fragno/billing/workflow-allocation";
import { codemodeRunnerFor } from "@/fragno/codemode/codemode-object-execute";
import { isInlineWorkflowFilename } from "@/fragno/codemode/inline-workflow";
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
  type InlineCodemodeWorkflowProgram,
} from "./codemode-invocation";
import type { AutomationRuntimeHostContext } from "./runtime";

export type CodemodeWorkflowConfig = {
  readAutomationSource?: AutomationSourceReader;
  runtime?: BackofficeRuntimeServices;
  /** The modules and dependencies of a program stored in `codemode-workflow-programs`. */
  readProgram: (
    programId: string,
  ) => Promise<Pick<InlineCodemodeWorkflowProgram, "modules" | "dependencies">>;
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
 * What a run acts as, with `step` the key of the step whose callback acts, or null outside steps:
 * its starter's authority and allocation, with its usage also allocated to the run of its workflow
 * file, and to the step. Labelled as it runs, not as it starts, so runs that started before
 * Backoffice labelled workflows are labelled too.
 */
function codemodeWorkflowExecution(
  params: CodemodeWorkflowParams,
  { instanceId, runGeneration }: { instanceId: string; runGeneration: number },
  step: string | null,
): BackofficeDeferredExecution {
  const run = {
    scope: params.execution.scope,
    scriptPath: params.program.filename,
    instanceId,
    runGeneration,
  };
  const { allocation } = params.execution;
  return {
    kind: "deferred",
    scope: params.execution.scope,
    scopeRestriction: params.execution.scopeRestriction,
    actors: params.execution.actors,
    // An inline workflow is part of the agent's task that scheduled it, so its usage stays where
    // the task's is, such as with the saved workflow step that prompted the agent.
    allocation: isInlineWorkflowFilename(run.scriptPath)
      ? allocation
      : step === null
        ? allocateToWorkflowRun(allocation, run)
        : allocateToWorkflowStep(allocation, run, step),
  };
}

function createCodemodeWorkflowContext({
  runtime,
  params,
  execution,
  emitter,
  sourceReader,
}: {
  runtime: BackofficeRuntimeServices;
  params: CodemodeWorkflowParams;
  execution: BackofficeDeferredExecution;
  emitter: Extract<EventEmitter, { kind: "workflow" }>;
  sourceReader?: AutomationSourceReader;
}): AutomationRuntimeHostContext {
  const { event: automationEvent, instanceId: workflowInstanceId } = emitter;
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
}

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
      const execution = codemodeWorkflowExecution(params, event, null);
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

      const emitter = {
        kind: "workflow" as const,
        workflowName: CODEMODE_WORKFLOW,
        instanceId: event.instanceId,
        startedBy: params.trigger.type === "event" ? ("event" as const) : ("manual" as const),
        event: automationEvent,
      };
      const contextFor = (acting: BackofficeDeferredExecution) =>
        createCodemodeWorkflowContext({
          runtime,
          params,
          execution: acting,
          emitter,
          sourceReader,
        });
      const program =
        "programId" in params.program
          ? { ...params.program, ...(await config.readProgram(params.program.programId)) }
          : params.program;
      const { executeWorkflowCodemodeAutomation } = await import("./codemode");
      return await executeWorkflowCodemodeAutomation({
        program,
        dependencies: program.dependencies,
        context: contextFor(execution),
        // Each step's tools act as the step, so what they cost is the step's.
        stepContext: (stepKey) => contextFor(codemodeWorkflowExecution(params, event, stepKey)),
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
          runGeneration: event.runGeneration,
          timestamp: event.timestamp,
          payload: automationEvent.payload,
        },
        remote,
      });
    },
  );
