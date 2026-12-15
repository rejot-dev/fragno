import { automationEntityRefsEqual, type AutomationActors } from "@leyway/api/v0/automation";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";
import {
  backofficeContextScopesEqual,
  backofficeScopeContains,
  backofficeScopeRootOwner,
  isBackofficeRoutableScope,
  backofficeWorkspaceOrganization,
  type BackofficeRoutableScope,
} from "@leyway/api/v0/shared/scope";

import { sitePathProblem } from "@/artifacts/sites/site-path";
import {
  backofficeExecutionScopeRestriction,
  type BackofficeExecutionContext,
} from "@/backoffice-runtime/context";
import { isBackofficeUnavailableError, type BackofficeKernel } from "@/backoffice-runtime/kernel";
import {
  isBackofficeObjectAvailableInContext,
  type CodemodeCommands,
} from "@/backoffice-runtime/object-registry";
import type { BackofficeRootOwnerResolver } from "@/backoffice-runtime/resolved-scope";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import { createStaticFileCollection } from "@/file-collection/create-static-file-collection";
import { backofficeStaticFileCollection } from "@/files/content/static";
import { installedAppIdOfActors } from "@/fragno/app-installations/authority";
import {
  resolveAutomationScriptPath,
  type AutomationSourceReader,
} from "@/fragno/automation/automation-source";
import { createRouteBackedAutomationStoreRuntime } from "@/fragno/automation/bindings-route-runtime";
import { createRouteBackedDurableHooksRuntime } from "@/fragno/automation/durable-hooks-route-runtime";
import {
  createCodemodeWorkflowInstanceInput,
  prepareCodemodeWorkflowInstance,
} from "@/fragno/automation/engine/codemode-invocation";
import { createRouteBackedAutomationIdentityRuntime } from "@/fragno/automation/external-identities-route-runtime";
import { readBackofficeAutomationSource } from "@/fragno/automation/read-backoffice-automation-source";
import { createRouteBackedAutomationRouterRuntime } from "@/fragno/automation/routing-route-runtime";
import {
  AutomationWorkflowRuntimeRequestError,
  createRouteBackedAutomationWorkflowRuntime,
} from "@/fragno/automation/workflow-route-runtime";
import { usageBillingForScope } from "@/fragno/billing/usage-billing";
import type { CodemodeRun, CodemodeRunContext } from "@/fragno/codemode/codemode-fragment";
import {
  codemodeRunnerFor,
  runningCodemodeRunKey,
} from "@/fragno/codemode/codemode-object-execute";
import { createRuntimeStateBackend } from "@/fragno/codemode/runtime-state-backend";
import {
  createBackofficeSystemStateBackend,
  type BackofficeStateBackend,
} from "@/fragno/codemode/state-backend";
import { readSavedWorkflowProgram } from "@/fragno/codemode/workflow-program";
import {
  clearOverrideInScope,
  overrideInScope,
  overridesInScope,
  setOverrideInScope,
} from "@/fragno/overrides/overrides.server";
import type { PiAgentAddress } from "@/fragno/pi/agent/pi-agent-contract";
import {
  createPiManagerRuntime,
  type PiManagerRuntime,
} from "@/fragno/pi/manager/pi-manager-runtime";
import { createAccountRuntime } from "@/fragno/runtime-tools/families/account-runtime";
import { createAdminRuntime } from "@/fragno/runtime-tools/families/admin-runtime";
import { createAppsRuntime } from "@/fragno/runtime-tools/families/apps-runtime";
import { createBackofficeCapabilitiesRuntime } from "@/fragno/runtime-tools/families/backoffice-capabilities";
import { createBillingRuntime } from "@/fragno/runtime-tools/families/billing-runtime";
import { createBlobsRuntime } from "@/fragno/runtime-tools/families/blobs-runtime";
import { createBrowserRunMeter } from "@/fragno/runtime-tools/families/browser-run-usage";
import { createCloudflareRuntime } from "@/fragno/runtime-tools/families/cloudflare-runtime";
import { createEventCatalogRuntime } from "@/fragno/runtime-tools/families/event-catalog";
import {
  createEventRuntime,
  type EventEmitter,
} from "@/fragno/runtime-tools/families/event-runtime";
import { createFeedbackRuntime } from "@/fragno/runtime-tools/families/feedback-runtime";
import {
  assignEmailAddress,
  setEmailSending,
} from "@/fragno/runtime-tools/families/integrations/email-integration";
import { createIntegrationsRuntime } from "@/fragno/runtime-tools/families/integrations/integrations-runtime";
import {
  createJavaScriptRuntime,
  type JavaScriptRunHistory,
} from "@/fragno/runtime-tools/families/javascript-runtime";
import { createMarketplaceRuntime } from "@/fragno/runtime-tools/families/marketplace-runtime";
import { createOrganizationRuntime } from "@/fragno/runtime-tools/families/organization-runtime";
import {
  createOtpRuntime,
  createUnavailableOtpRuntime,
} from "@/fragno/runtime-tools/families/otp-runtime";
import { createPackagesRuntime } from "@/fragno/runtime-tools/families/packages-runtime";
import { createProjectsRuntime } from "@/fragno/runtime-tools/families/projects-runtime";
import { createReson8Runtime } from "@/fragno/runtime-tools/families/reson8-runtime";
import { createSandboxRuntime } from "@/fragno/runtime-tools/families/sandbox-runtime";
import { createWebRuntime } from "@/fragno/runtime-tools/families/web-runtime";
import { createFileLinkRuntime } from "@/fragno/runtime-tools/file-links-runtime";
import { createAcceptedShares, createShareRuntime } from "@/fragno/runtime-tools/shares-runtime";

import type { InteractiveRuntimeToolContext } from "./bash-host";
import { buildJavaScriptModuleFile } from "./families/javascript-build";
import { resolveRuntimeOrganization } from "./runtime-public-scope";
import { runtimeToolFamilies } from "./tool-families";

export type RouteBackedRuntimeContextOptions = {
  runtime: BackofficeRuntimeServices;
  kernel: BackofficeKernel;
  execution: BackofficeExecutionContext;
  /** Who the events emitted here, and in its scoped contexts, record as their cause. */
  emitter: EventEmitter;
  emittedEventActors?: AutomationActors;
  /** Fixes the source of events emitted here; see `CreateEventRuntimeOptions`. */
  emittedEventSource?: string;
  pi?:
    | { runtime: PiManagerRuntime }
    | ((execution: BackofficeExecutionContext) => { runtime: PiManagerRuntime })
    | null;
  workflowSourceReader?: AutomationSourceReader;
};

const unavailableMessage = (family: string, execution: BackofficeExecutionContext) =>
  `${family} is not available in ${execution.scope.kind} context.`;

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- The caller supplies the unavailable runtime interface represented by this throwing proxy.
const unavailableRuntime = <T>(message: string): T =>
  new Proxy(
    {},
    {
      get: () => async () => {
        throw new Error(message);
      },
    },
  ) as T;

// Organization internals are reachable from the organization's own workspaces only.
const ownerOrgScope = (execution: BackofficeExecutionContext) =>
  backofficeWorkspaceOrganization(execution.scope);

const selectedOrgScope = (
  execution: BackofficeExecutionContext,
): Extract<BackofficeExecutionContext["scope"], { kind: "org" }> | null =>
  execution.scope.kind === "org" ? execution.scope : null;

/**
 * Retained output reveals what its run could read, so a reader needs at least the run's authority:
 * the same principal, a delegation chain the run's chain extends (each delegate only narrows), and a
 * scope ceiling that contains the run's. Grants changed since the run are not re-checked.
 */
function coversCodemodeRun(reader: BackofficeExecutionContext, run: CodemodeRunContext): boolean {
  const readerPrincipal = reader.actors.principal;
  const runPrincipal = run.actors.principal;
  const samePrincipal =
    readerPrincipal === null || runPrincipal === null
      ? readerPrincipal === runPrincipal
      : automationEntityRefsEqual(readerPrincipal, runPrincipal);
  const readerDelegation = reader.actors.delegation;
  const runDelegation = run.actors.delegation;
  const delegationPrefix =
    readerDelegation.length <= runDelegation.length &&
    readerDelegation.every((actor, index) =>
      automationEntityRefsEqual(actor, runDelegation[index]),
    );
  const readerCeiling = backofficeExecutionScopeRestriction(reader);
  const ceilingCovers =
    readerCeiling === null ||
    (run.scopeRestriction !== null && backofficeScopeContains(readerCeiling, run.scopeRestriction));
  return samePrincipal && delegationPrefix && ceilingCovers;
}

function createCodemodeRunHistory(
  reader: BackofficeExecutionContext,
  codemode: () => CodemodeCommands,
): JavaScriptRunHistory {
  function summarizeRun(run: CodemodeRun) {
    return {
      runId: run.id,
      activation:
        run.activationKind === "workflow"
          ? { kind: "workflow" as const, workflowInstanceId: run.workflowInstanceId }
          : { kind: run.activationKind },
      origin: run.origin,
      startedAt: run.createdAt,
    };
  }
  return {
    async listRuns(input) {
      const page = await codemode().listRuns(
        input.cursor === undefined
          ? { page: "first", pageSize: input.limit ?? 20 }
          : { page: "next", cursor: input.cursor },
      );
      return {
        runs: page.runs
          .filter((run) => coversCodemodeRun(reader, run))
          .map((run) => ({ ...summarizeRun(run), status: run.status })),
        nextCursor: page.hasNextPage ? page.cursor : null,
      };
    },
    async getRun({ runId }) {
      const run = await codemode().getRun(runId);
      if (!run) {
        throw new Error(
          `CODEMODE_RUN_NOT_FOUND: ${runId} does not exist in this scope or expired after 7 days.`,
        );
      }
      if (!coversCodemodeRun(reader, run)) {
        throw new Error(
          `CODEMODE_RUN_FORBIDDEN: ${runId} ran with authority this caller does not hold.`,
        );
      }
      const detail = {
        ...summarizeRun(run),
        toolCalls: run.toolCalls,
        toolCallsTruncated: run.toolCallsTruncated,
      };
      if (run.status === "running") {
        return { ...detail, status: "running" };
      }
      return run.status === "failed"
        ? { ...detail, status: "failed", logs: run.logs, error: run.error.message }
        : { ...detail, status: run.status, logs: run.logs };
    },
  };
}

function userPrincipalId(execution: BackofficeExecutionContext): string | null {
  const principal = execution.actors.principal;
  return principal?.scope === "internal" && principal.type === "user" ? principal.id : null;
}

const unavailableObject = <T>(resolve: () => T): T | null => {
  try {
    return resolve();
  } catch (error) {
    if (isBackofficeUnavailableError(error)) {
      return null;
    }
    throw error;
  }
};

/** Tools outside an agent's own turn, such as a subagent's; nothing they start can notify them. */
export function createRouteBackedRuntimeContext(
  options: RouteBackedRuntimeContextOptions,
): InteractiveRuntimeToolContext {
  return createRuntimeContext({ ...options, callingAgent: null });
}

/**
 * Tools of an agent's turn. Prompts and workflows they start may notify the calling agent when
 * they end, whichever scope a scoped context addresses.
 */
export function createAgentRouteBackedRuntimeContext(
  options: RouteBackedRuntimeContextOptions & { callingAgent: PiAgentAddress },
): InteractiveRuntimeToolContext {
  return createRuntimeContext(options);
}

/**
 * Asks Auth where a root owner's objects are kept. On Cloudflare its answer crosses an RPC boundary,
 * which gives the object a disposer under a symbol key, so it is copied as data: scopes built from
 * it are recorded, such as the scope of a run a program shows, and strict JSON refuses symbol keys.
 */
function rootOwnerResolver(runtime: BackofficeRuntimeServices): BackofficeRootOwnerResolver {
  return async (owner) => {
    const found = await runtime.objects.auth.singleton().commands.findRootOwnerScope(owner);
    if (found === null) {
      return null;
    }
    return found.kind === "org"
      ? { kind: "org", orgId: found.orgId, jurisdiction: found.jurisdiction }
      : { kind: "user", userId: found.userId, jurisdiction: found.jurisdiction };
  };
}

const createRuntimeContext = ({
  runtime,
  kernel,
  execution,
  emitter,
  emittedEventActors,
  emittedEventSource,
  callingAgent,
  pi,
  workflowSourceReader,
}: RouteBackedRuntimeContextOptions & {
  callingAgent: PiAgentAddress | null;
}): InteractiveRuntimeToolContext => {
  const org = ownerOrgScope(execution);
  const selectedOrg = selectedOrgScope(execution);
  // Installations are managed where they belong: in their organization or personal scope.
  const installationOwner =
    execution.scope.kind === "org" || execution.scope.kind === "user" ? execution.scope : null;
  const userId = userPrincipalId(execution);
  const allocatingAppId = installedAppIdOfActors(execution.actors);
  // A ledger holds the owner's usage across all its projects, so only work in the owner's own
  // scope, under no narrower ceiling, reads it.
  const executionCeiling = backofficeExecutionScopeRestriction(execution);
  const billingOwner =
    installationOwner &&
    (executionCeiling === null || backofficeContextScopesEqual(executionCeiling, installationOwner))
      ? installationOwner
      : null;
  // Every scope but System has an owner whose ledger pays for its work.
  const ledgerOwner = runtime.config.bindings.billing
    ? backofficeScopeRootOwner(execution.scope)
    : null;
  const stateBackend =
    execution.scope.kind === "system" || runtime.config.bindings.upload
      ? createRuntimeStateBackend({ runtime, kernel, execution })
      : undefined;
  const javaScriptStateBackend =
    stateBackend ??
    createBackofficeSystemStateBackend({
      staticFileCollection: backofficeStaticFileCollection(),
      systemFileCollection: createStaticFileCollection({}),
    });
  const automationsObject = kernel.scoped(
    "AUTOMATIONS",
    execution.scope,
    runtime.objects.automations,
  );
  const codemodeExecutor = runtime.codemodeExecutor;
  // Resolved per use: a local runtime instantiates an object as soon as its handle is created.
  const codemodeObject = () =>
    kernel.scoped("CODEMODE", execution.scope, runtime.objects.codemode).commands;
  const codemodeRunner = () => codemodeRunnerFor(codemodeObject(), execution);

  const uploadObject = () => kernel.scoped("UPLOAD", execution.scope, runtime.objects.upload);
  const automationsOf = (scope: BackofficeRoutableScope) =>
    kernel.scoped("AUTOMATIONS", scope, runtime.objects.automations).commands;
  const meterBrowserRun = createBrowserRunMeter({
    runtime,
    scope: execution.scope,
    allocation: execution.allocation,
    nowEpochMs: Date.now,
  });

  return {
    execution,
    backofficeKernel: kernel,
    stateBackend,
    fileLinks:
      runtime.config.bindings.upload && isBackofficeRoutableScope(execution.scope)
        ? {
            runtime: createFileLinkRuntime({
              uploadObject: () => uploadObject().http,
              scope: execution.scope,
              origins:
                runtime.config.docsPublicBaseUrl && runtime.config.sandboxBackofficeBaseUrl
                  ? {
                      public: runtime.config.docsPublicBaseUrl,
                      sandbox: runtime.config.sandboxBackofficeBaseUrl,
                    }
                  : null,
            }),
          }
        : null,
    shares:
      runtime.config.bindings.upload &&
      runtime.config.bindings.auth &&
      isBackofficeRoutableScope(execution.scope)
        ? {
            runtime: createShareRuntime({
              scope: execution.scope,
              automationsFor: automationsOf,
              resolveRootOwner: rootOwnerResolver(runtime),
            }),
          }
        : null,
    blobs:
      runtime.config.bindings.blobs &&
      isBackofficeRoutableScope(execution.scope) &&
      isBackofficeObjectAvailableInContext("BLOBS", execution.scope)
        ? {
            runtime: createBlobsRuntime({
              object: () => kernel.scoped("BLOBS", execution.scope, runtime.objects.blobs).http,
              shares: createAcceptedShares({
                scope: execution.scope,
                automationsFor: automationsOf,
              }),
              sharingObject: (scope) => kernel.scoped("BLOBS", scope, runtime.objects.blobs).http,
            }),
          }
        : null,
    // An installed app reads its own allocations in the ledger that paid for them.
    billing:
      runtime.config.bindings.billing && allocatingAppId && billingOwner
        ? {
            runtime: createBillingRuntime({
              billing: () => runtime.objects.billing.for(billingOwner).commands,
              appId: allocatingAppId,
            }),
          }
        : null,
    billingScopeUsage: ledgerOwner
      ? {
          runtime: {
            readScopeUsage: async (period) =>
              await runtime.objects.billing
                .for(ledgerOwner)
                .commands.getScopeUsage({ scope: execution.scope, period }),
          },
        }
      : null,
    account:
      runtime.config.bindings.auth && userId
        ? {
            runtime: createAccountRuntime({ objects: runtime.objects, userId }),
          }
        : null,
    org:
      runtime.config.bindings.auth && userId && selectedOrg
        ? {
            runtime: createOrganizationRuntime({
              runtime,
              organizationId: selectedOrg.orgId,
              userId,
            }),
          }
        : null,
    admin:
      runtime.config.bindings.auth && execution.scope.kind === "system"
        ? {
            runtime: createAdminRuntime({
              auth: runtime.objects.auth.singleton().commands,
              apps: unavailableObject(() => runtime.objects.apps.singleton())?.commands ?? null,
              otp: runtime.config.bindings.otp ? runtime.objects.otp.singleton().commands : null,
              automationsFor: (organization) =>
                runtime.objects.automations.for(organization).commands,
              overrides: {
                list: (kind, scope) => overridesInScope(runtime, kind, scope),
                get: (address) => overrideInScope(runtime, address),
                set: (input) => setOverrideInScope(runtime, input),
                clear: (address) => clearOverrideInScope(runtime, address),
              },
              billingFor: runtime.config.bindings.billing
                ? (owner) => runtime.objects.billing.for(owner).commands
                : null,
              assignEmailAddress:
                runtime.config.mailboxDomain !== null && runtime.config.bindings.resend
                  ? (owner, name) => assignEmailAddress({ runtime, owner, name })
                  : null,
              setEmailSending:
                runtime.config.mailboxDomain !== null && runtime.config.bindings.resend
                  ? (owner, suspended) => setEmailSending({ runtime, owner, suspended })
                  : null,
              publicBaseUrl: runtime.config.docsPublicBaseUrl ?? null,
            }),
          }
        : null,
    apps:
      runtime.config.bindings.auth && installationOwner
        ? (() => {
            const apps = unavailableObject(() => runtime.objects.apps.singleton());
            const installations = unavailableObject(() =>
              kernel.scoped(
                "APP_INSTALLATIONS",
                installationOwner,
                runtime.objects.appInstallations,
              ),
            );
            return installations
              ? {
                  runtime: createAppsRuntime({
                    apps: apps?.commands ?? null,
                    installations: installations.commands,
                  }),
                }
              : null;
          })()
        : null,
    resolveRootOwner: rootOwnerResolver(runtime),
    createBackofficeScopedContext: (scope) => {
      kernel.assertScopedContextHandle(execution, scope);
      return createRuntimeContext({
        runtime,
        kernel,
        execution: {
          ...execution,
          scope,
        },
        emitter,
        emittedEventActors,
        emittedEventSource,
        callingAgent,
        pi,
        workflowSourceReader: backofficeContextScopesEqual(execution.scope, scope)
          ? workflowSourceReader
          : undefined,
      });
    },
    backoffice: isBackofficeRoutableScope(execution.scope)
      ? {
          runtime: createBackofficeCapabilitiesRuntime({
            objects: runtime.objects,
            config: runtime.config,
            scope: execution.scope,
          }),
        }
      : null,
    eventCatalog: isBackofficeRoutableScope(execution.scope)
      ? { runtime: createEventCatalogRuntime({ objects: runtime.objects, kernel, execution }) }
      : null,
    automation: null,
    marketplace: runtime.config.bindings.marketplace
      ? {
          runtime: createMarketplaceRuntime({
            objects: runtime.objects,
            execution,
            kernel,
            publication:
              stateBackend &&
              runtime.config.bindings.upload &&
              runtime.config.bindings.automations &&
              runtime.config.bindings.auth
                ? { state: stateBackend }
                : null,
          }),
        }
      : null,
    packages:
      runtime.config.bindings.upload &&
      runtime.config.bindings.automations &&
      runtime.config.bindings.marketplace &&
      isBackofficeRoutableScope(execution.scope)
        ? {
            runtime: createPackagesRuntime({
              objects: runtime.objects,
              kernel,
              execution,
              preferredOrganizationId:
                execution.kind === "request"
                  ? (execution.userAuthority.organization?.orgId ?? null)
                  : null,
              piManagerAvailable: runtime.config.bindings.piManager,
            }),
          }
        : null,
    cloudflare: runtime.config.bindings.cloudflare
      ? (() => {
          const object = unavailableObject(() => runtime.objects.cloudflare.singleton());
          return object
            ? { runtime: createCloudflareRuntime({ http: object.http, meterBrowserRun }) }
            : null;
        })()
      : null,
    web: {
      runtime: createWebRuntime({
        cloudflare: runtime.config.bindings.cloudflare
          ? (unavailableObject(() => runtime.objects.cloudflare.singleton())?.http ?? null)
          : null,
        meterBrowserRun,
        fetch: runtime.webFetch,
        search: async (input) =>
          await kernel
            .scoped("PI_MANAGER", execution.scope, runtime.objects.piManager)
            .commands.searchWeb({ ...input, allocation: execution.allocation }),
      }),
    },
    // Builds run codemode, and a page build loads this module, so builders are imported per use.
    artifacts: codemodeExecutor
      ? {
          runtime: {
            loadPage: async (sourcePath) => {
              const { loadPage } = await import("@/artifacts/pages/build.server");
              return (await loadPage({ runtime, kernel, execution, sourcePath })).page;
            },
            buildSite: async (sitePath) => {
              const { siteBuilderAuthority } =
                await import("@/artifacts/sites/site-builder-authority.server");
              return await codemodeObject().buildSite(
                sitePath,
                { execution, propagationContext: null },
                runningCodemodeRunKey(),
                await siteBuilderAuthority({ kernel, execution, sitePath }),
              );
            },
            siteDataStatus: async () => {
              if (!runtime.config.sites) {
                throw new Error("This deployment does not serve sites.");
              }
              const { scope } = execution;
              return await kernel
                .scoped("SITE_REPLICA", scope, runtime.objects.siteReplica)
                .commands.status(scope);
            },
            siteLogs: async ({ path, since, link, errorsOnly, limit }) => {
              if (!runtime.config.sites) {
                throw new Error("This deployment does not serve sites.");
              }
              const problem = sitePathProblem(path);
              if (problem !== null) {
                throw new Error(problem);
              }
              const { scope } = execution;
              return await kernel
                .scoped("SITE_REQUESTS", scope, runtime.objects.siteRequests)
                .commands.read(scope, {
                  sitePath: path,
                  since: since === undefined ? null : Date.parse(since),
                  link: link ?? null,
                  errorsOnly: errorsOnly ?? false,
                  limit: limit ?? 50,
                });
            },
            requestSite: async (input) => {
              if (!runtime.config.sites) {
                throw new Error("This deployment does not serve sites.");
              }
              const problem = sitePathProblem(input.path);
              if (problem !== null) {
                throw new Error(problem);
              }
              const { scope } = execution;
              // Its events start automations, as a viewer's would.
              if (input.fire === true) {
                await kernel.assertAuthorizedAll({
                  execution,
                  requirements: [
                    {
                      operation: BACKOFFICE_PERMISSION.events.emit,
                      resource: { path: input.path },
                    },
                  ],
                });
              }
              return await kernel
                .scoped("SITE_REQUESTS", scope, runtime.objects.siteRequests)
                .commands.request(scope, input);
            },
            createSiteLink: async (input) => {
              const { createSiteLink } = await import("@/artifacts/sites/site-link.server");
              return await createSiteLink({ runtime, execution, input });
            },
          },
        }
      : null,
    models: {
      runtime: {
        classify: async (request) =>
          await kernel
            .scoped("PI_MANAGER", execution.scope, runtime.objects.piManager)
            .commands.classify({ request, allocation: execution.allocation }),
        generateImage: async (request) =>
          await kernel
            .scoped("PI_MANAGER", execution.scope, runtime.objects.piManager)
            .commands.generateImage({ request, allocation: execution.allocation }),
        extract: async (request) =>
          await kernel
            .scoped("PI_MANAGER", execution.scope, runtime.objects.piManager)
            .commands.extract({ request, allocation: execution.allocation }),
      },
    },
    event: {
      runtime: createEventRuntime({
        objects: runtime.objects,
        emitter,
        kernel,
        execution,
        emittedEventActors,
        emittedEventSource,
      }),
    },
    feedback: runtime.config.bindings.automations
      ? {
          runtime: createFeedbackRuntime({
            systemAutomations: () => runtime.objects.automations.singleton().commands,
            execution,
            userId,
            credentialAppId: allocatingAppId,
          }),
        }
      : null,
    automations: {
      runtime: {
        ...createRouteBackedAutomationStoreRuntime({ object: automationsObject, execution }),
        ...createRouteBackedAutomationRouterRuntime({ object: automationsObject, execution }),
      },
    },
    // Never escalate a project-scoped run to its owner's scope to create a sibling. Personal scopes
    // own no projects.
    projects:
      runtime.config.bindings.automations && userId && execution.scope.kind === "org"
        ? { runtime: createProjectsRuntime({ object: automationsObject, execution, userId }) }
        : null,
    identity: {
      runtime: createRouteBackedAutomationIdentityRuntime({ object: automationsObject, execution }),
    },
    workflow: {
      runtime: createRouteBackedAutomationWorkflowRuntime({
        object: automationsObject,
        execution,
        prepareSavedWorkflowInstance: async ({ path, instanceId, payload, notifyWhenDone }) => {
          if (notifyWhenDone && !callingAgent) {
            throw new AutomationWorkflowRuntimeRequestError(
              400,
              "WORKFLOW_REPLY_NOT_ALLOWED",
              "Only an agent's own turn, not a subagent's, can be notified when a workflow ends.",
              null,
            );
          }
          const sourceReader =
            workflowSourceReader ??
            (({ path: sourcePath }) =>
              readBackofficeAutomationSource({
                objects: runtime.objects,
                config: runtime.config,
                execution,
                kernel,
                path: sourcePath,
              }));
          const program = await readSavedWorkflowProgram({
            path: resolveAutomationScriptPath(path),
            readFile: async (modulePath) => await sourceReader({ execution, path: modulePath }),
          });
          const prepared = prepareCodemodeWorkflowInstance({ program, instanceId });
          return createCodemodeWorkflowInstanceInput({
            prepared,
            trigger: { type: "manual", payload: payload ?? {} },
            execution,
            replyTo: notifyWhenDone && callingAgent ? { kind: "agent", ...callingAgent } : null,
          });
        },
      }),
    },
    durableHooks: org
      ? {
          runtime: createRouteBackedDurableHooksRuntime({
            objects: runtime.objects,
            config: runtime.config,
            organization: org,
          }),
        }
      : null,
    otp: {
      runtime: selectedOrg
        ? {
            createClaim: async (input) => {
              const resolvedScope = {
                kind: "org" as const,
                organization: await resolveRuntimeOrganization(runtime, selectedOrg.orgId),
              };
              return await createOtpRuntime({
                object: kernel.scoped("OTP", execution.scope, runtime.objects.otp).commands,
                config: runtime.config,
                scope: resolvedScope,
                kernel,
                execution,
              }).createClaim(input);
            },
          }
        : createUnavailableOtpRuntime(unavailableMessage("OTP", execution)),
    },
    pi: (typeof pi === "function" ? pi(execution) : pi) ?? {
      runtime: createPiManagerRuntime({
        runtime,
        kernel,
        execution,
        caller: callingAgent
          ? { kind: "agent", agent: callingAgent, toolCallId: null }
          : { kind: "none" },
      }),
    },
    integrations: {
      runtime: createIntegrationsRuntime({ runtime, kernel, execution, nowEpochMs: Date.now }),
    },
    reson8: runtime.reson8
      ? {
          runtime: createReson8Runtime({
            reson8: runtime.reson8,
            scope: execution.scope,
            allocation: execution.allocation,
            billing: usageBillingForScope(runtime, execution.scope),
            nowEpochMs: Date.now,
          }),
        }
      : null,
    sandbox:
      runtime.config.bindings.sandbox && runtime.config.bindings.automations
        ? {
            runtime: isBackofficeObjectAvailableInContext("SANDBOX_MANAGER", execution.scope)
              ? createSandboxRuntime({
                  lifecycle: kernel.scoped(
                    "SANDBOX_MANAGER",
                    execution.scope,
                    runtime.objects.sandboxManager,
                  ).commands,
                })
              : unavailableRuntime(unavailableMessage("SANDBOX", execution)),
          }
        : null,
    javascript:
      runtime.workerTypeChecker || codemodeExecutor
        ? {
            runtime: {
              ...createJavaScriptRuntime({
                getStateBackend: async () => javaScriptStateBackend,
                typeCheckFiles: runtime.workerTypeChecker,
                executeModule: codemodeExecutor
                  ? async (program, toolContext) => {
                      const { runBackofficeJavaScriptModule } =
                        await import("@/fragno/codemode/javascript-module-execute");
                      return await runBackofficeJavaScriptModule({
                        program,
                        codemode: codemodeRunner(),
                        families: runtimeToolFamilies,
                        toolContext,
                      });
                    }
                  : null,
              }),
              // Without an executor there are no runs to read.
              runHistory: codemodeExecutor
                ? createCodemodeRunHistory(execution, codemodeObject)
                : null,
              buildFile:
                codemodeExecutor && execution.scope.kind !== "system"
                  ? async (input) => {
                      try {
                        return await buildJavaScriptModuleFile({
                          path: input.path,
                          out: input.out,
                          state: javaScriptStateBackend,
                          codemode: codemodeRunner(),
                        });
                      } catch (error) {
                        return {
                          status: "rejected",
                          path: input.path,
                          outputPath: input.out,
                          error: error instanceof Error ? error.message : String(error),
                        };
                      }
                    }
                  : null,
            },
          }
        : null,
  };
};

export const createCodemodeRouteBackedRuntimeContext = (
  options: RouteBackedRuntimeContextOptions,
): InteractiveRuntimeToolContext & { stateBackend: BackofficeStateBackend } => {
  const context = createRouteBackedRuntimeContext(options);
  if (!context.stateBackend) {
    throw new Error("Codemode requires Upload-backed state routes.");
  }
  return { ...context, stateBackend: context.stateBackend };
};
