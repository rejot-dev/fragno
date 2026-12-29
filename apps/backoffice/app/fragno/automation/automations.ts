import {
  createDurableHooksProcessor,
  type DurableHooksDispatcherDurableObjectHandler,
} from "@fragno-dev/db/dispatchers/cloudflare-do";
import type { DurableHooksInstrumentation } from "@fragno-dev/db/hooks";
import {
  WorkflowParamsInvalidError,
  type WorkflowTerminalHookPayload,
} from "@fragno-dev/workflows/workflow";
import {
  automationEntityRefsEqual,
  automationRouteActionAuthority,
  type AutomationRouteAction,
} from "@leyway/api/v0/automation";
import type { PiAgentNotification } from "@leyway/api/v0/pi-conversation/notification-entry";
import { FILE_ROOTS } from "@leyway/api/v0/shared/file-system";
import {
  BACKOFFICE_PERMISSION,
  type BackofficePermissionRequirement,
} from "@leyway/api/v0/shared/permissions";
import {
  backofficeContextScopesEqual,
  backofficeScopePathSegment,
} from "@leyway/api/v0/shared/scope";

import { defaultFragnoRuntime } from "@fragno-dev/core";
import { createWorkflowsFragment } from "@fragno-dev/workflows";

import {
  createBackofficeAttributor,
  PRODUCT_AUTOMATION,
} from "@/backoffice-runtime/backoffice-attribution";
import {
  reportFinishedWorkflows,
  type BackofficeHostTelemetry,
  type IntegrationSetUp,
  type WorkflowProgram,
} from "@/backoffice-runtime/backoffice-telemetry";
import {
  backofficeExecutionScopeRestriction,
  type BackofficeExecutionContext,
} from "@/backoffice-runtime/context";
import type { BackofficeFragmentRuntimeOptions } from "@/backoffice-runtime/fragment-runtime";
import {
  BackofficeKernel,
  isBackofficeForbiddenError,
  type BackofficeAuthorizationDenialReason,
  type BackofficeKernelAuthorizationRequirement,
} from "@/backoffice-runtime/kernel";
import { BACKOFFICE_REQUIRED_PERMISSION_HEADER } from "@/backoffice-runtime/required-permission-header";
import { createAutomationFragment, type AutomationFragmentConfig } from "@/fragno/automation";
import { BACKOFFICE_WORKFLOW_ACTORS_METADATA_KEY } from "@/fragno/automation/actors";
import { automationRouteGrantRequirements } from "@/fragno/automation/authority";
import { nameCodemodeWorkflowProgram } from "@/fragno/automation/codemode-workflow-programs";
import {
  CODEMODE_WORKFLOW,
  codemodeWorkflowParamsSchema,
  type CodemodeWorkflowParams,
} from "@/fragno/automation/engine/codemode-invocation";
import { defineCodemodeWorkflow } from "@/fragno/automation/engine/codemode-workflow";
import { listAutomationEventDescriptors } from "@/fragno/backoffice-capabilities/backoffice-capabilities";
import { isInlineWorkflowFilename } from "@/fragno/codemode/inline-workflow";
import {
  defineGitHubInstallationMoveWorkflow,
  GITHUB_INSTALLATION_MOVE_WORKFLOW_NAME,
  GITHUB_INSTALLATION_RELEASE_STEP,
  gitHubInstallationMoveDependencies,
  type GitHubInstallationMoveParams,
} from "@/fragno/github-installation-move-workflow";
import { marketplaceObject } from "@/fragno/marketplace/owner";
import { defineOnboardingWorkflow } from "@/fragno/onboarding/onboarding-workflow";
import { piAgentActor } from "@/fragno/pi/agent/pi-agent-actor";
import type { PiAgentAddress } from "@/fragno/pi/agent/pi-agent-contract";
import { createPiManagerRuntime } from "@/fragno/pi/manager/pi-manager-runtime";
import { integrationConnectionKind } from "@/fragno/runtime-tools/families/integrations/integration-connections";

import { isMarketplaceInstallationWorkflowInstanceId } from "./marketplace-package-install-identity";
import { defineMarketplacePackageInstallWorkflow } from "./marketplace-package-install-workflow.server";
import {
  defineMarketplacePackagePublishWorkflow,
  MARKETPLACE_PACKAGE_PUBLISH_WORKFLOW_NAME,
  type MarketplacePackagePublishWorkflowParams,
} from "./marketplace-package-publish-workflow";
import {
  AutomationRouteMutationAuthorizationError,
  setAutomationRouteMutationActionAuthorizer,
  setAutomationRouteMutationActors,
} from "./route-routes";
import {
  workflowCompletedEventType,
  workflowCompletedNotificationEvent,
  workflowCompletionEventId,
  workflowReplyToSchema,
} from "./workflow-reply";

type AutomationFragmentWithExecutionContext = ReturnType<
  typeof createAutomationFragment<BackofficeExecutionContext>
>;

const AUTOMATIONS_AUTHORIZATION_STATUS_BY_REASON = {
  "authority-unavailable": 503,
  "principal-permission-denied": 403,
  "actor-capability-denied": 403,
  "context-access-denied": 403,
  "policy-denied": 403,
  "installation-inactive": 403,
} as const satisfies Record<BackofficeAuthorizationDenialReason, 403 | 503>;

export type AutomationsRuntime = {
  workflowsFragment: ReturnType<typeof createWorkflowsFragment<BackofficeExecutionContext>>;
  automationFragment: AutomationFragmentWithExecutionContext;
  dispatcher: DurableHooksDispatcherDurableObjectHandler | null;
  /** Reports a connection someone set up in this scope, under whoever its actors name. */
  reportIntegrationSetUp(setUp: IntegrationSetUp): Promise<void>;
};

/** Replaces caller-provided security context with the trusted route execution context. */
const withTrustedWorkflowContext = ({
  workflowName,
  params,
  execution,
}: {
  workflowName: string;
  params: Record<string, unknown>;
  execution: BackofficeExecutionContext;
}): Record<string, unknown> => {
  if (workflowName === CODEMODE_WORKFLOW) {
    const trigger =
      params.trigger && typeof params.trigger === "object" && !Array.isArray(params.trigger)
        ? (params.trigger as Record<string, unknown>)
        : {};
    const event =
      trigger.event && typeof trigger.event === "object" && !Array.isArray(trigger.event)
        ? (trigger.event as Record<string, unknown>)
        : {};

    return {
      ...params,
      trigger:
        trigger.type === "event"
          ? {
              ...trigger,
              event: {
                ...event,
                scope: execution.scope,
                scopeRestriction: backofficeExecutionScopeRestriction(execution),
                allocation: execution.allocation,
                actors: execution.actors,
              },
            }
          : trigger,
      execution: {
        scope: execution.scope,
        scopeRestriction: backofficeExecutionScopeRestriction(execution),
        allocation: execution.allocation,
        actors: execution.actors,
        capabilityGrants: [],
      },
    };
  }

  const metadata =
    params.metadata && typeof params.metadata === "object" && !Array.isArray(params.metadata)
      ? (params.metadata as Record<string, unknown>)
      : {};

  return {
    ...params,
    metadata: {
      ...metadata,
      [BACKOFFICE_WORKFLOW_ACTORS_METADATA_KEY]: execution.actors,
    },
  };
};

/**
 * What analytics may know of a connection. An address is `namespace#name`: Backoffice's own
 * namespace names the service, such as Telegram; elsewhere the name is the person's own, so the
 * namespace is reported in its place.
 */
function reportedIntegrationConnection(connectionId: string) {
  const separator = connectionId.indexOf("#");
  const namespace = connectionId.slice(0, separator);
  return {
    service: namespace === "backoffice" ? connectionId.slice(separator + 1) : namespace,
    connectionKind: integrationConnectionKind(connectionId),
  };
}

/** Codemode workflows share one workflow; each instance runs the program it was created with. */

export const createAutomationsRuntime = (
  runtime: BackofficeFragmentRuntimeOptions,
  config: Pick<
    AutomationFragmentConfig,
    "env" | "runtime" | "readAutomationSource" | "ownerScope"
  > & {
    kernel: BackofficeKernel;
    telemetry: BackofficeHostTelemetry;
  },
): AutomationsRuntime => {
  const databaseAdapter = runtime.adapters.createAdapter({
    kind: "automations",
  });
  let automationFragment: AutomationFragmentWithExecutionContext | undefined;
  const fragnoRuntime = config.runtime?.fragnoRuntime ?? defaultFragnoRuntime;

  const attribute = createBackofficeAttributor(config.ownerScope, async ({ scope, routeId }) => {
    if (!backofficeContextScopesEqual(scope, config.ownerScope)) {
      return (
        (await config.runtime?.objects.automations
          .for(scope)
          .commands.getRouteProvenance({ id: routeId })) ?? null
      );
    }
    const fragment = requireAutomationFragment();
    const route = await fragment.callServices(() => fragment.services.getRoute({ id: routeId }));
    return route
      ? { steward: route.steward, createdByActors: route.metadata?.createdByActors ?? null }
      : null;
  });

  async function describeFinishedWorkflow(payload: WorkflowTerminalHookPayload) {
    // The workflows we ship are the product's own work, whoever's action started them.
    if (payload.workflowName !== CODEMODE_WORKFLOW) {
      return { program: null, attribution: PRODUCT_AUTOMATION };
    }
    // Every params shape this workflow has persisted names its program and its actors.
    const params = payload.params as CodemodeWorkflowParams;
    const { filename } = params.program;
    const program: WorkflowProgram = {
      name: params.program.workflowName,
      source: isInlineWorkflowFilename(filename)
        ? "inline"
        : filename.startsWith(`${FILE_ROOTS.static}/`)
          ? "static"
          : "saved",
    };
    return {
      program,
      attribution: await attribute(params.execution.actors),
    };
  }

  function requireAutomationFragment() {
    if (!automationFragment) {
      throw new Error("The Automations fragment is not created yet.");
    }
    return automationFragment;
  }

  /**
   * A reply carries the run's authority, so the agent admits it as a turn of the run's actors. The
   * agent may be in another scope than the run, which is where its manager is.
   */
  async function notifyReplyAgent(
    params: CodemodeWorkflowParams,
    { scope, agentName }: PiAgentAddress,
    event: PiAgentNotification["event"],
  ) {
    if (!config.runtime) {
      throw new Error("Notifying agents requires Backoffice runtime services.");
    }
    await createPiManagerRuntime({
      runtime: config.runtime,
      kernel: config.kernel,
      execution: {
        kind: "deferred",
        scope,
        scopeRestriction: params.execution.scopeRestriction,
        allocation: params.execution.allocation,
        actors: params.execution.actors,
      },
      caller: { kind: "none" },
    }).notifyAgent({ agentName, routeId: null, event });
  }

  /**
   * A move that stopped before the old workspace forgot the installation leaves that workspace
   * reaching its repositories, which an operator has to resolve: retry the failed step, or release
   * the installation there. Delivery can repeat; so does the report.
   */
  async function reportUnfinishedGitHubMove(payload: WorkflowTerminalHookPayload) {
    const { steps } = await workflowsFragment.callServices(() =>
      workflowsFragment.services.listHistory({
        workflowName: payload.workflowName,
        instanceId: payload.instanceId,
      }),
    );
    const released = steps.some(
      ({ stepKey, status }) =>
        stepKey === `do:${GITHUB_INSTALLATION_RELEASE_STEP}` && status === "completed",
    );
    const { installation, from, to } = payload.params as GitHubInstallationMoveParams;
    console.error(
      released
        ? "GitHub installation move stopped after its release"
        : "GitHub installation move stopped before its release; the old workspace still reaches its repositories",
      {
        instanceId: payload.instanceId,
        installationId: installation.id,
        from: backofficeScopePathSegment(from),
        to: backofficeScopePathSegment(to),
        status: payload.status,
        error: payload.error ?? null,
      },
    );
  }

  const runtimeServices = config.runtime;
  const workflowsFragment = createWorkflowsFragment<BackofficeExecutionContext>(
    {
      workflows: {
        CODEMODE_SCRIPT: defineCodemodeWorkflow({
          ...config,
          readProgram: async (programId) => {
            const fragment = requireAutomationFragment();
            return await fragment.callServices(() =>
              fragment.services.getCodemodeWorkflowProgram(programId),
            );
          },
        }),
        MARKETPLACE_PACKAGE_PUBLISH: defineMarketplacePackagePublishWorkflow({
          ownerScope: config.ownerScope,
          runtime: config.runtime,
        }),
        ONBOARDING: defineOnboardingWorkflow({
          ownerScope: config.ownerScope,
          runtime: config.runtime,
        }),
        GITHUB_INSTALLATION_MOVE: defineGitHubInstallationMoveWorkflow({
          ownerScope: config.ownerScope,
          dependencies: runtimeServices
            ? () => gitHubInstallationMoveDependencies(runtimeServices, config.kernel)
            : null,
        }),
        MARKETPLACE_PACKAGE_INSTALL: defineMarketplacePackageInstallWorkflow({
          ownerScope: config.ownerScope,
          env: config.env,
          runtime: config.runtime,
          getAutomationFragment: () => automationFragment,
          getWorkflowsFragment: (): AutomationsRuntime["workflowsFragment"] => workflowsFragment,
        }),
      },
      runtime: fragnoRuntime,
      // Codemode runs the workflows API creates name their program, which commits with them.
      prepareCreationParams: (workflowName, params) => {
        if (workflowName !== CODEMODE_WORKFLOW) {
          return { params, serviceCalls: () => [] };
        }
        // The workflow's schema accepted them; it reads programs in their old form as whole ones.
        const runs = params as readonly CodemodeWorkflowParams[];
        const named = runs.map(({ program }) => {
          if ("programId" in program) {
            throw new WorkflowParamsInvalidError(workflowName, [
              { message: "Runs are created with their whole program.", path: ["program"] },
            ]);
          }
          return nameCodemodeWorkflowProgram(program);
        });
        return {
          params: runs.map((run, index) => ({ ...run, program: named[index].stored })),
          serviceCalls: () => {
            const fragment = requireAutomationFragment();
            return [fragment.services.storeCodemodeWorkflowPrograms(named)];
          },
        };
      },
      onWorkflowTerminal: reportFinishedWorkflows(
        config.telemetry,
        describeFinishedWorkflow,
        async function notifyWorkflowOwnerOfTerminalInstance(payload) {
          if (
            config.ownerScope.kind === "system" &&
            payload.workflowName === MARKETPLACE_PACKAGE_PUBLISH_WORKFLOW_NAME &&
            (payload.status === "errored" || payload.status === "terminated") &&
            config.runtime
          ) {
            const params = payload.params as MarketplacePackagePublishWorkflowParams;
            const current = await workflowsFragment.callServices(() =>
              workflowsFragment.services.getInstanceStatus(
                payload.workflowName,
                payload.instanceId,
              ),
            );
            // A delayed terminal hook from an earlier run must not release a restarted publisher.
            if (
              current.runGeneration === payload.runGeneration &&
              current.status === payload.status
            ) {
              await marketplaceObject(
                config.runtime.objects,
                params.request.intent.marketplace,
              ).commands.failPackagePublish({
                listingId: params.request.intent.release.listingId,
                version: params.request.intent.release.version,
                workflowInstanceId: payload.instanceId,
              });
            }
          }
          if (
            payload.workflowName === GITHUB_INSTALLATION_MOVE_WORKFLOW_NAME &&
            (payload.status === "errored" || payload.status === "terminated")
          ) {
            await reportUnfinishedGitHubMove(payload);
          }
          if (payload.workflowName !== CODEMODE_WORKFLOW) {
            return;
          }
          const params = codemodeWorkflowParamsSchema.parse(payload.params);
          const { replyTo } = params;
          if (replyTo === null) {
            return;
          }
          if (replyTo.kind === "agent") {
            await notifyReplyAgent(
              params,
              replyTo,
              workflowCompletedNotificationEvent({
                terminal: payload,
                scope: params.execution.scope,
                workflowName: params.program.workflowName,
                occurredAt: fragnoRuntime.time.now(),
              }),
            );
            return;
          }

          await workflowsFragment.callServices(() =>
            workflowsFragment.services.sendEvent(replyTo.workflowName, replyTo.instanceId, {
              id: workflowCompletionEventId({
                instanceRef: payload.instanceRef,
                runGeneration: payload.runGeneration,
                terminalTransitionId: payload.terminalTransitionId,
              }),
              type: workflowCompletedEventType(payload.runGeneration),
              payload: {
                terminalTransitionId: payload.terminalTransitionId,
                workflowName: payload.workflowName,
                instanceId: payload.instanceId,
                runGeneration: payload.runGeneration,
                status: payload.status,
                ...(payload.output === undefined ? {} : { output: payload.output }),
                ...(payload.error === undefined ? {} : { error: payload.error }),
              },
              ignoreTerminal: true,
            }),
          );
        },
      ),
    },
    {
      databaseAdapter,
      transactionInstrumentation: runtime.transactionInstrumentation,
      mountRoute: "/api/workflows",
      outbox: { enabled: true },
    },
  ).withMiddleware(async function authorizeBackofficeWorkflowRoutes(
    { ifMatchesRoute, requestContext, requestState },
    { error },
  ) {
    if (!requestContext) {
      return error(
        {
          message: "Workflow routes require trusted action context.",
          code: "context-access-denied",
        },
        403,
      );
    }

    const isTrustedSystemExecution =
      requestContext.actors.initiator.scope === "internal" &&
      requestContext.actors.initiator.type === "system" &&
      requestContext.actors.principal === null;

    const rejectInternalWorkflowMutation = (workflowName: string) => {
      if (workflowName === CODEMODE_WORKFLOW || isTrustedSystemExecution) {
        return undefined;
      }

      return error(
        {
          message: "This workflow can only be mutated through its owning internal service.",
          code: "WORKFLOW_NOT_FOUND",
        },
        404,
      );
    };

    const rejectDisallowedWorkflowParams = (
      workflowName: string,
      params: Record<string, unknown>,
    ) => {
      if (!isTrustedSystemExecution && workflowName === CODEMODE_WORKFLOW) {
        const execution =
          params.execution &&
          typeof params.execution === "object" &&
          !Array.isArray(params.execution)
            ? (params.execution as Record<string, unknown>)
            : null;
        if (
          execution &&
          Array.isArray(execution.capabilityGrants) &&
          execution.capabilityGrants.length > 0
        ) {
          return error(
            {
              message: "Codemode capability grants can only be set by internal services.",
              code: "CODEMODE_CAPABILITY_GRANTS_NOT_ALLOWED",
            },
            400,
          );
        }
      }

      if (workflowName === CODEMODE_WORKFLOW && (params.replyTo ?? null) !== null) {
        const replyTo = workflowReplyToSchema.safeParse(params.replyTo).data;
        // A reply to a workflow sends it an event unauthorized, so only internal services set one.
        // A reply to an agent is always news of that agent's own work. The agent's actor names its
        // scope, so this holds for an agent starting a run in another scope.
        const startingAgent =
          replyTo?.kind === "agent" ? piAgentActor(replyTo.scope, replyTo.agentName) : null;
        const repliesToStartingAgent =
          startingAgent !== null &&
          requestContext.actors.delegation.some((actor) =>
            automationEntityRefsEqual(actor, startingAgent),
          );
        if (!repliesToStartingAgent) {
          return error(
            {
              message: "A workflow can reply only to the agent whose turn starts it.",
              code: "WORKFLOW_REPLY_NOT_ALLOWED",
            },
            400,
          );
        }
      }

      return undefined;
    };

    const authorizeWorkflowOperation = async (
      operation:
        | typeof BACKOFFICE_PERMISSION.workflow.executeCode
        | typeof BACKOFFICE_PERMISSION.workflow.read
        | typeof BACKOFFICE_PERMISSION.workflow.modify
        | typeof BACKOFFICE_PERMISSION.packages.install,
      resource: Record<string, unknown>,
    ) => {
      try {
        await config.kernel.assertAuthorized({
          execution: requestContext,
          operation,
          resource,
        });
        return undefined;
      } catch (cause) {
        if (isBackofficeForbiddenError(cause)) {
          return error(
            { message: cause.message, code: cause.reason },
            AUTOMATIONS_AUTHORIZATION_STATUS_BY_REASON[cause.reason],
            { [BACKOFFICE_REQUIRED_PERMISSION_HEADER]: JSON.stringify(operation) },
          );
        }
        throw cause;
      }
    };

    const authorizeWorkflowCreation = async (workflowName: string) => {
      const resource = { kind: "workflow", workflowName };
      const workflowAuthorization = await authorizeWorkflowOperation(
        BACKOFFICE_PERMISSION.workflow.modify,
        resource,
      );
      if (workflowAuthorization || workflowName !== CODEMODE_WORKFLOW) {
        return workflowAuthorization;
      }
      return await authorizeWorkflowOperation(BACKOFFICE_PERMISSION.workflow.executeCode, resource);
    };

    const createResponse = await ifMatchesRoute(
      "POST",
      "/:workflowName/instances",
      async ({ input, pathParams }) => {
        const internalWorkflowResponse = rejectInternalWorkflowMutation(pathParams.workflowName);
        if (internalWorkflowResponse) {
          return internalWorkflowResponse;
        }

        const authorization = await authorizeWorkflowCreation(pathParams.workflowName);
        if (authorization) {
          return authorization;
        }

        const values = await input.valid();
        const params =
          values.params && typeof values.params === "object" && !Array.isArray(values.params)
            ? (values.params as Record<string, unknown>)
            : {};
        const invalidParamsResponse = rejectDisallowedWorkflowParams(
          pathParams.workflowName,
          params,
        );
        if (invalidParamsResponse) {
          return invalidParamsResponse;
        }

        const trusted = withTrustedWorkflowContext({
          workflowName: pathParams.workflowName,
          params,
          execution: requestContext,
        });
        requestState.setBody({ ...values, params: trusted });
        return undefined;
      },
    );
    if (createResponse) {
      return createResponse;
    }

    const restartOrCreateResponse = await ifMatchesRoute(
      "POST",
      "/:workflowName/instances/:instanceId/restart-or-create",
      async ({ input, pathParams }) => {
        const internalWorkflowResponse = rejectInternalWorkflowMutation(pathParams.workflowName);
        if (internalWorkflowResponse) {
          return internalWorkflowResponse;
        }

        const authorization = await authorizeWorkflowCreation(pathParams.workflowName);
        if (authorization) {
          return authorization;
        }

        const values = await input.valid();
        const params =
          values.create.params &&
          typeof values.create.params === "object" &&
          !Array.isArray(values.create.params)
            ? (values.create.params as Record<string, unknown>)
            : {};
        const invalidParamsResponse = rejectDisallowedWorkflowParams(
          pathParams.workflowName,
          params,
        );
        if (invalidParamsResponse) {
          return invalidParamsResponse;
        }

        const trusted = withTrustedWorkflowContext({
          workflowName: pathParams.workflowName,
          params,
          execution: requestContext,
        });
        requestState.setBody({
          ...values,
          create: { ...values.create, params: trusted },
        });
        return undefined;
      },
    );
    if (restartOrCreateResponse) {
      return restartOrCreateResponse;
    }

    const batchResponse = await ifMatchesRoute(
      "POST",
      "/:workflowName/instances/batch",
      async ({ input, pathParams }) => {
        const internalWorkflowResponse = rejectInternalWorkflowMutation(pathParams.workflowName);
        if (internalWorkflowResponse) {
          return internalWorkflowResponse;
        }

        const authorization = await authorizeWorkflowCreation(pathParams.workflowName);
        if (authorization) {
          return authorization;
        }

        const values = await input.valid();
        const instances = values.instances.map((instance) => ({
          instance,
          params:
            instance.params &&
            typeof instance.params === "object" &&
            !Array.isArray(instance.params)
              ? (instance.params as Record<string, unknown>)
              : {},
        }));
        const trustedInstances = [];
        for (const { instance, params } of instances) {
          const invalidParamsResponse = rejectDisallowedWorkflowParams(
            pathParams.workflowName,
            params,
          );
          if (invalidParamsResponse) {
            return invalidParamsResponse;
          }
          const trusted = withTrustedWorkflowContext({
            workflowName: pathParams.workflowName,
            params,
            execution: requestContext,
          });
          trustedInstances.push({ ...instance, params: trusted });
        }

        requestState.setBody({ ...values, instances: trustedInstances });
        return undefined;
      },
    );
    if (batchResponse) {
      return batchResponse;
    }

    const readRoutes = [
      ["GET", "/"],
      ["GET", "/:workflowName/instances"],
      ["GET", "/:workflowName/instances/:instanceId"],
      ["GET", "/:workflowName/instances/:instanceId/history"],
    ] as const;
    for (const [method, route] of readRoutes) {
      const response = await ifMatchesRoute(
        method,
        route,
        async ({ pathParams }, _output) =>
          await authorizeWorkflowOperation(BACKOFFICE_PERMISSION.workflow.read, {
            kind: "workflow",
            workflowName: pathParams.workflowName,
          }),
      );
      if (response) {
        return response;
      }
    }

    const mutationRoutes = [
      "/:workflowName/instances/:instanceId/retry-failed-step",
      "/:workflowName/instances/:instanceId/pause",
      "/:workflowName/instances/:instanceId/resume",
      "/:workflowName/instances/:instanceId/restart",
      "/:workflowName/instances/:instanceId/terminate",
      "/:workflowName/instances/:instanceId/events",
    ] as const;
    for (const route of mutationRoutes) {
      const response = await ifMatchesRoute("POST", route, async ({ pathParams }, _output) => {
        const internalWorkflowResponse = rejectInternalWorkflowMutation(pathParams.workflowName);
        if (internalWorkflowResponse) {
          return internalWorkflowResponse;
        }

        const workflowAuthorization = await authorizeWorkflowOperation(
          BACKOFFICE_PERMISSION.workflow.modify,
          {
            kind: "workflow",
            workflowName: pathParams.workflowName,
            instanceId: pathParams.instanceId,
          },
        );
        if (
          workflowAuthorization ||
          pathParams.workflowName !== CODEMODE_WORKFLOW ||
          !isMarketplaceInstallationWorkflowInstanceId(pathParams.instanceId)
        ) {
          return workflowAuthorization;
        }
        // A package's install workflow decides its settings, so steering it changes the installation.
        return await authorizeWorkflowOperation(BACKOFFICE_PERMISSION.packages.install, {
          kind: "package-installation-workflow",
          instanceId: pathParams.instanceId,
        });
      });
      if (response) {
        return response;
      }
    }

    return undefined;
  });
  automationFragment = createAutomationFragment<BackofficeExecutionContext>(
    {
      builtInEventDefinitions: listAutomationEventDescriptors().map((definition) => ({
        source: definition.source,
        eventType: definition.eventType,
        enabled: true,
        payloadSchema: definition.payloadSchema,
        storedPayload: definition.storedPayload ?? null,
        keyPath: definition.keyPath ?? null,
      })),
      env: config.env,
      runtime: config.runtime,
      readAutomationSource: config.readAutomationSource,
      ownerScope: config.ownerScope,
      onRouteCreated: async ({ actors, steward, trigger }) => {
        config.telemetry.record({
          kind: "route-created",
          attribution: await attribute(actors),
          steward,
          trigger,
        });
      },
      onIntegrationConnected: async (connectionId) => {
        config.telemetry.record({
          kind: "integration-connected",
          ...reportedIntegrationConnection(connectionId),
        });
      },
    },
    {
      databaseAdapter,
      transactionInstrumentation: runtime.transactionInstrumentation,
      mountRoute: "/api/automations",
      // Bookkeeping of the server's own passes over stored events and runs, which no browser reads.
      outbox: {
        enabled: true,
        tables: { exclude: ["event_fold_replay", "event_expiry", "run_step_expiry"] },
      },
    },
    {
      workflows: workflowsFragment.services,
    },
  ).withMiddleware(async function authorizeAutomationMutations(
    { ifMatchesRoute, request, requestContext },
    { error },
  ) {
    const authorizeAutomation = async (
      authorize: (execution: BackofficeExecutionContext) => Promise<void>,
    ) => {
      if (!requestContext) {
        return error(
          {
            message: "Automations mutation requires trusted action context.",
            code: "AUTOMATIONS_ACTION_CONTEXT_REQUIRED",
          },
          403,
        );
      }

      try {
        await authorize(requestContext);
        return undefined;
      } catch (cause) {
        if (isBackofficeForbiddenError(cause)) {
          return error(
            { message: cause.message, code: cause.reason },
            AUTOMATIONS_AUTHORIZATION_STATUS_BY_REASON[cause.reason],
          );
        }
        throw cause;
      }
    };

    const authorizeAutomationRequirements = async (
      requirements: readonly BackofficeKernelAuthorizationRequirement[],
    ) =>
      await authorizeAutomation(async (execution) => {
        await config.kernel.assertAuthorizedAll({ execution, requirements });
      });

    const authorizeAutomationOperation = async (
      operation: BackofficePermissionRequirement,
      resource: Record<string, unknown>,
    ) => await authorizeAutomationRequirements([{ operation, resource }]);

    const authorizeRouteMutation = async ({
      routeId,
      action,
    }: {
      routeId: string;
      action: AutomationRouteAction | undefined;
    }) => {
      const authority = action ? automationRouteActionAuthority(action) : null;
      return await authorizeAutomation(async (execution) => {
        if (authority?.grants === "inherit") {
          await config.kernel.assertUnnarrowed(execution);
        }
        await config.kernel.assertAuthorizedAll({
          execution,
          requirements: [
            {
              operation: BACKOFFICE_PERMISSION.router.modify,
              resource: { kind: "automation-route", routeId },
            },
            ...(authority && authority.grants !== "inherit"
              ? automationRouteGrantRequirements({
                  routeId,
                  routeScope: config.ownerScope,
                  authorityKind: authority.kind,
                  grants: authority.grants,
                })
              : []),
          ],
        });
      });
    };

    const createRouteResponse = await ifMatchesRoute("POST", "/routes", async ({ input }) => {
      const route = await input.valid();
      const authorization = await authorizeRouteMutation({
        routeId: route.id,
        action: route.action,
      });
      if (authorization || !requestContext) {
        return authorization;
      }
      setAutomationRouteMutationActors(request, requestContext.actors);
      return undefined;
    });
    if (createRouteResponse) {
      return createRouteResponse;
    }

    const updateRouteResponse = await ifMatchesRoute(
      "PATCH",
      "/routes/:routeId",
      async ({ input, pathParams }) => {
        await input.valid();
        const authorization = await authorizeAutomationOperation(
          BACKOFFICE_PERMISSION.router.modify,
          { kind: "automation-route", routeId: pathParams.routeId },
        );
        if (authorization || !requestContext) {
          return authorization;
        }

        const execution = requestContext;
        setAutomationRouteMutationActors(request, execution.actors);
        setAutomationRouteMutationActionAuthorizer(request, async ({ routeId, action }) => {
          const authority = automationRouteActionAuthority(action);
          if (!authority) {
            return;
          }

          try {
            if (authority.grants === "inherit") {
              await config.kernel.assertUnnarrowed(execution);
              return;
            }
            await config.kernel.assertAuthorizedAll({
              execution,
              requirements: automationRouteGrantRequirements({
                routeId,
                routeScope: config.ownerScope,
                authorityKind: authority.kind,
                grants: authority.grants,
              }),
            });
          } catch (cause) {
            if (isBackofficeForbiddenError(cause)) {
              throw new AutomationRouteMutationAuthorizationError({
                message: cause.message,
                code: cause.reason,
                status: AUTOMATIONS_AUTHORIZATION_STATUS_BY_REASON[cause.reason],
              });
            }
            throw cause;
          }
        });
        return undefined;
      },
    );
    if (updateRouteResponse) {
      return updateRouteResponse;
    }

    // Deleting needs no grants beyond the operation's own, but the writer decides whose routes go.
    const deleteRouteResponse = await ifMatchesRoute("DELETE", "/routes/:routeId", async () => {
      if (requestContext) {
        setAutomationRouteMutationActors(request, requestContext.actors);
      }
      return undefined;
    });
    if (deleteRouteResponse) {
      return deleteRouteResponse;
    }

    const authorizeStoreMutation = async (readInput: () => Promise<{ key: string }>) => {
      if (!requestContext) {
        return error(
          {
            message: "Automations store mutation requires trusted action context.",
            code: "AUTOMATIONS_ACTION_CONTEXT_REQUIRED",
          },
          403,
        );
      }

      const { key } = await readInput();
      try {
        await config.kernel.assertAuthorized({
          execution: requestContext,
          operation: BACKOFFICE_PERMISSION.store.modify,
          resource: { kind: "automation-store-entry", key },
        });
        return undefined;
      } catch (cause) {
        if (isBackofficeForbiddenError(cause)) {
          return error(
            {
              message: cause.message,
              code: cause.reason,
            },
            AUTOMATIONS_AUTHORIZATION_STATUS_BY_REASON[cause.reason],
          );
        }
        throw cause;
      }
    };

    const setResponse = await ifMatchesRoute("POST", "/store/set", async ({ input }) =>
      authorizeStoreMutation(input.valid),
    );
    if (setResponse) {
      return setResponse;
    }

    return await ifMatchesRoute("POST", "/store/delete", async ({ input }) =>
      authorizeStoreMutation(input.valid),
    );
  });

  return {
    workflowsFragment,
    automationFragment,
    dispatcher: null,
    async reportIntegrationSetUp({ connectionId, actors, status }) {
      config.telemetry.record({
        kind: "integration-set-up",
        attribution: await attribute(actors),
        ...reportedIntegrationConnection(connectionId),
        status,
      });
    },
  } satisfies AutomationsRuntime;
};

export const createAutomationsDispatcher = (
  workflowsFragment: ReturnType<typeof createWorkflowsFragment>,
  automationFragment: AutomationFragmentWithExecutionContext,
  state: DurableObjectState,
  env: CloudflareEnv,
  instrumentation: DurableHooksInstrumentation,
): DurableHooksDispatcherDurableObjectHandler => {
  const dispatcherFactory = createDurableHooksProcessor([workflowsFragment, automationFragment], {
    instrumentation,
    onProcessError: (error) => {
      console.error("Automations durable hook processor error", error);
    },
  });

  return dispatcherFactory(state, env);
};
