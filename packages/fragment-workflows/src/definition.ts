import { BufferedPumpRegistry } from "@fragno-dev/db/buffered-pump";

// Fragment definition and service implementations for workflow instances.
import { defineFragment } from "@fragno-dev/core";
import { withDatabase } from "@fragno-dev/db";
import { decodeCursor, type Cursor } from "@fragno-dev/db";

import { WorkflowsLogger } from "./debug-log";
import { buildScopedInstanceRowId } from "./instance-ref";
import { runWorkflowsTick } from "./new-runner";
import type { WorkflowStepLivePump } from "./runner/step-live-pump";
import type {
  WorkflowEventRecord,
  WorkflowInstanceRecord,
  WorkflowStepEmissionRecord,
  WorkflowStepRecord,
} from "./runner/types";
import { workflowsSchema } from "./schema";
import { selectCanonicalWorkflowStepEmissions } from "./step-emission-control";
import {
  isSystemEventActor,
  WORKFLOW_EVENT_ACTOR_SYSTEM,
  WORKFLOW_EVENT_ACTOR_USER,
  WORKFLOW_SYSTEM_PAUSE_EVENT_TYPE,
  type WorkflowEventActor,
} from "./system-events";
import {
  WorkflowFailedStepNotRetryableError,
  WorkflowInstanceNotErroredError,
  WorkflowInstanceNotFoundError,
  WorkflowNotFoundError,
  WorkflowParamsInvalidError,
  type InstanceStatus,
  type WorkflowEnqueuedHookPayload,
  type WorkflowInstanceCurrentStep,
  type WorkflowInstanceMetadata,
  type WorkflowRegistryEntry,
  type WorkflowRestartOrCreateOptions,
  type WorkflowRestartedHookPayload,
  type WorkflowStepEmissionsCleanupHookPayload,
  type WorkflowTerminalHookPayload,
  type WorkflowsFragmentConfig,
} from "./workflow";
import { validateAndNormalizeWorkflowOperation } from "./workflow-operation";

const DEFAULT_PAGE_SIZE = 25;
const INSTANCE_STATUSES = new Set<InstanceStatus["status"]>([
  "active",
  "paused",
  "errored",
  "terminated",
  "complete",
  "waiting",
]);

const TERMINAL_STATUSES = new Set<InstanceStatus["status"]>(["complete", "terminated", "errored"]);

type WorkflowInstanceStatusRecord = {
  status: string;
  runGeneration: number;
  output: unknown;
  errorName: string | null;
  errorMessage: string | null;
};

export type WorkflowsHistoryStep = {
  id: string;
  stepKey: string;
  parentStepKey: string | null;
  depth: number;
  name: string;
  type: string;
  status: string;
  committedByExecutionId: string;
  attempts: number;
  maxAttempts: number;
  timeoutMs: number | null;
  nextRetryAt: Date | null;
  wakeAt: Date | null;
  waitEventType: string | null;
  result: unknown;
  error?: { name: string; message: string };
  createdAt: Date;
  updatedAt: Date;
};

export type WorkflowsHistoryEvent = {
  id: string;
  type: string;
  payload: unknown;
  createdAt: Date;
  deliveredAt: Date | null;
  consumedByStepKey: string | null;
};

export type WorkflowsHistoryEmission = {
  id: string;
  stepKey: string;
  executionId: string;
  epoch: string;
  sequence: number;
  actor: WorkflowEventActor;
  payload: unknown;
  createdAt: Date;
};

export type WorkflowsHistory = {
  steps: WorkflowsHistoryStep[];
  events: WorkflowsHistoryEvent[];
  emissions: WorkflowsHistoryEmission[];
};

type ListInstancesParams = {
  workflowName: string;
  remoteWorkflowName?: string;
  status?: InstanceStatus["status"];
  pageSize?: number;
  cursor?: Cursor;
  order?: "asc" | "desc";
};

type WorkflowStepOutcome =
  | { status: "not-started" | "waiting" }
  | { status: "completed" }
  | { status: "errored"; error: { name: string; message: string } }
  | { status: "instance-terminal"; instanceStatus: string };

type ListHistoryParams = {
  workflowName: string;
  instanceId: string;
};

type RetryFailedStepParams = {
  delayMs?: number;
};

type RetryFailedStepResult = {
  accepted: true;
  instance: InstanceDetails;
  retry: {
    stepKey: string;
    attempts: number;
    maxAttempts: number;
    scheduledAt: Date;
  };
};

type InstanceDetails = { id: string; details: InstanceStatus };

function generateInstanceId(randomUuid: () => string) {
  const prefix = "inst_";
  const maxLength = 128;
  const raw = randomUuid().replace(/-/g, "");
  const suffixLength = Math.max(maxLength - prefix.length, 0);
  return `${prefix}${raw.slice(0, suffixLength)}`;
}

export function buildInstanceStatus(instance: WorkflowInstanceStatusRecord): InstanceStatus {
  if (!INSTANCE_STATUSES.has(instance.status as InstanceStatus["status"])) {
    throw new Error(`INSTANCE_STATUS_INVALID:${instance.status}`);
  }

  const status = instance.status as InstanceStatus["status"];

  const error =
    instance.errorName || instance.errorMessage
      ? {
          name: instance.errorName ?? "Error",
          message: instance.errorMessage ?? "",
        }
      : undefined;

  return {
    status,
    runGeneration: instance.runGeneration,
    error,
    output: instance.output ?? undefined,
  };
}

function buildInstanceMetadata(instance: WorkflowInstanceRecord): WorkflowInstanceMetadata {
  return {
    workflowName: instance.workflowName,
    remoteWorkflowName: instance.remoteWorkflowName ?? undefined,
    runGeneration: instance.runGeneration,
    params: instance.params ?? {},
    createdAt: instance.createdAt,
    updatedAt: instance.updatedAt,
    startedAt: instance.startedAt,
    completedAt: instance.completedAt,
  };
}

function buildCurrentStepSummary(step: WorkflowStepRecord): WorkflowInstanceCurrentStep {
  const error =
    step.errorName || step.errorMessage
      ? {
          name: step.errorName ?? "Error",
          message: step.errorMessage ?? "",
        }
      : undefined;

  return {
    stepKey: step.stepKey,
    parentStepKey: step.parentStepKey,
    depth: step.depth,
    name: step.name,
    type: step.type,
    status: step.status,
    attempts: step.attempts,
    maxAttempts: step.maxAttempts,
    timeoutMs: step.timeoutMs,
    nextRetryAt: step.nextRetryAt,
    wakeAt: step.wakeAt,
    waitEventType: step.waitEventType,
    error,
  };
}

function buildStepHistoryEntry(step: WorkflowStepRecord): WorkflowsHistoryStep {
  const error =
    step.errorName || step.errorMessage
      ? {
          name: step.errorName ?? "Error",
          message: step.errorMessage ?? "",
        }
      : undefined;

  return {
    id: step.id.toString(),
    stepKey: step.stepKey,
    parentStepKey: step.parentStepKey,
    depth: step.depth,
    name: step.name,
    type: step.type,
    status: step.status,
    committedByExecutionId: step.committedByExecutionId,
    attempts: step.attempts,
    maxAttempts: step.maxAttempts,
    timeoutMs: step.timeoutMs,
    nextRetryAt: step.nextRetryAt,
    wakeAt: step.wakeAt,
    waitEventType: step.waitEventType,
    result: step.result ?? null,
    error,
    createdAt: step.createdAt,
    updatedAt: step.updatedAt,
  };
}

function buildEventHistoryEntry(event: WorkflowEventRecord): WorkflowsHistoryEvent {
  return {
    id: event.id.toString(),
    type: event.type,
    payload: event.payload ?? null,
    createdAt: event.createdAt,
    deliveredAt: event.deliveredAt,
    consumedByStepKey: event.consumedByStepKey,
  };
}

function buildEmissionHistoryEntry(emission: WorkflowStepEmissionRecord): WorkflowsHistoryEmission {
  return {
    id: emission.id.toString(),
    stepKey: emission.stepKey,
    executionId: emission.executionId,
    epoch: emission.epoch,
    sequence: emission.sequence,
    actor: emission.actor,
    payload: emission.payload ?? null,
    createdAt: emission.createdAt,
  };
}

function isTerminalStatus(status: InstanceStatus["status"]) {
  return TERMINAL_STATUSES.has(status);
}

function findRetryableFailedTopLevelStep(
  steps: WorkflowStepRecord[],
): WorkflowStepRecord | undefined {
  const topLevelSteps = steps.filter((step) => step.parentStepKey === null);
  const latestTopLevelStep = topLevelSteps[0];
  const failedTopLevelSteps = topLevelSteps.filter((step) => step.status === "errored");

  if (
    latestTopLevelStep?.status !== "errored" ||
    (latestTopLevelStep.type !== "do" && latestTopLevelStep.type !== "waitForEvent") ||
    failedTopLevelSteps.length !== 1
  ) {
    return undefined;
  }

  return latestTopLevelStep;
}

function isStepInRetrySubtree(stepKey: string, retriedStepKey: string) {
  return stepKey === retriedStepKey || stepKey.startsWith(`${retriedStepKey}>`);
}

export const validateWorkflowParams = async (
  workflowsByName: ReadonlyMap<
    string,
    { schema?: WorkflowRegistryEntry["schema"]; workflow?: unknown }
  >,
  workflowName: string,
  params: unknown,
): Promise<unknown> => {
  const entry = workflowsByName.get(workflowName);
  if (!entry) {
    throw new WorkflowNotFoundError(workflowName);
  }

  if (!entry.schema) {
    return params ?? {};
  }

  const result = await entry.schema["~standard"].validate(params ?? {});
  if (result.issues) {
    throw new WorkflowParamsInvalidError(workflowName, result.issues);
  }

  return result.value as unknown;
};

export const workflowsFragmentDefinition = defineFragment<WorkflowsFragmentConfig>("workflows")
  .extend(withDatabase(workflowsSchema))
  .withDependencies(({ config }) => {
    const workflows = config.workflows ?? {};
    const stepEmissions = config.stepEmissions ?? new BufferedPumpRegistry<WorkflowStepLivePump>();
    const workflowsByName = new Map<string, WorkflowRegistryEntry>();
    for (const entry of Object.values(workflows)) {
      workflowsByName.set(entry.name, entry);
    }

    /** The ticks running in this process; see `runWorkflowsTick`. */
    const runningTicks = new Set<string>();

    return { stepEmissions, workflowsByName, runningTicks };
  })
  .provideHooks(({ defineHook, config, deps }) => {
    return {
      onWorkflowEnqueued: defineHook(async function (payload: WorkflowEnqueuedHookPayload) {
        if (config.autoTickHooks === false) {
          return;
        }
        if (deps.workflowsByName.size === 0) {
          return;
        }
        // nextRetryAt is null if the try is immediate, in that case we can use createdAt.
        const timestamp = this.nextRetryAt ?? this.createdAt;
        // Stored by either runner, so the mark may be missing whatever the type says.
        const queuedByEarlierRunner =
          (payload as { runnerVersion?: unknown }).runnerVersion === undefined;
        await runWorkflowsTick({
          handlerTx: this.handlerTx,
          busHandlerTx: this.handlerTx,
          workflowsByName: deps.workflowsByName,
          workflows: config.workflows ?? {},
          createExecutionId: () => config.runtime.random.uuid(),
          createEpoch: () => config.runtime.random.uuid(),
          random: () => config.runtime.random.float(),
          now: () => config.runtime.time.now(),
          runningTicks: deps.runningTicks,
          hook: {
            defer: (delayMs) => {
              this.defer(delayMs);
            },
          },
          stepEmissions: deps.stepEmissions,
          payload: { ...payload, timestamp, queuedByEarlierRunner },
        });
      }),
      onWorkflowRestarted: defineHook(async function (payload: WorkflowRestartedHookPayload) {
        await config.onWorkflowRestarted?.(payload);
      }),
      onWorkflowTerminal: defineHook(async function (payload: WorkflowTerminalHookPayload) {
        await config.onWorkflowTerminal?.(payload, this);
      }),
      onWorkflowStepEmissionsCleanup: defineHook(async function (
        payload: WorkflowStepEmissionsCleanupHookPayload,
      ) {
        const progress = payload.progress ?? {
          startedAtEpochMs: Date.now(),
          batches: 0,
          emissionsDeleted: 0,
          outboxMutationsDeleted: 0,
        };
        if (payload.progress === null) {
          console.info("fragno.workflow_step_emissions_cleanup.started", {
            instanceRef: payload.instanceRef,
            stepKey: payload.stepKey,
          });
        }

        const batch = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(workflowsSchema).findWithCursor("workflow_step_emission", (b) =>
              b
                .whereIndex(
                  "idx_workflow_step_emission_instance_step_epoch_createdAt_sequence_id",
                  (eb) =>
                    eb.and(
                      eb("instanceRef", "=", payload.instanceRef),
                      eb("stepKey", "=", payload.stepKey),
                      eb("epoch", "=", payload.epoch),
                    ),
                )
                .orderByIndex(
                  "idx_workflow_step_emission_instance_step_epoch_createdAt_sequence_id",
                  "asc",
                )
                .select(["id", "instanceRef", "stepKey", "epoch", "createdAt", "sequence"])
                .pageSize(100)
                .withOutboxMutations(),
            ),
          )
          .mutate(({ forSchema, retrieveResult: [page] }) => {
            const workflows = forSchema(workflowsSchema);
            workflows.deleteMany(
              "workflow_step_emission",
              page.items.map((row) => row.id),
              (b) => b.check().omitOutbox(),
            );
            workflows.outbox.deleteMutations(
              page.items.flatMap((row) => row.$outboxMutations.map((mutation) => mutation.id)),
            );

            if (page.items.length > 0) {
              workflows.outbox.notifyTruncate("workflow_step_emission", {
                match: {
                  instanceRef: payload.instanceRef,
                  stepKey: payload.stepKey,
                  epoch: payload.epoch,
                },
                externalIds: page.items.map((row) => row.id.externalId),
              });
            }
            const nextProgress = {
              startedAtEpochMs: progress.startedAtEpochMs,
              batches: progress.batches + 1,
              emissionsDeleted: progress.emissionsDeleted + page.items.length,
              outboxMutationsDeleted:
                progress.outboxMutationsDeleted +
                page.items.reduce((count, row) => count + row.$outboxMutations.length, 0),
            };
            if (page.hasNextPage) {
              // The continuation commits with this page's deletes, so retries find only remaining rows.
              workflows.triggerHook("onWorkflowStepEmissionsCleanup", {
                ...payload,
                progress: nextProgress,
              });
            }
            return { progress: nextProgress, hasNextPage: page.hasNextPage };
          })
          .execute();

        if (!batch.hasNextPage) {
          console.info("fragno.workflow_step_emissions_cleanup.completed", {
            instanceRef: payload.instanceRef,
            stepKey: payload.stepKey,
            durationMs: Date.now() - progress.startedAtEpochMs,
            ...batch.progress,
          });
        }
      }),
    };
  })
  .providesBaseService(({ defineService, config, deps }) => {
    WorkflowsLogger.configure(config.logging);

    const randomUuid = () => config.runtime.random.uuid();

    const getWorkflowEntry = (workflowName: string) => {
      const entry = deps.workflowsByName.get(workflowName);
      if (!entry) {
        throw new WorkflowNotFoundError(workflowName);
      }
      return entry;
    };

    const normalizeEventPayload = (payload: unknown) => payload ?? null;

    return defineService({
      createInstance: function (
        workflowName: string,
        options?: { id?: string; params?: unknown; remoteWorkflowName?: string },
      ) {
        const instanceId = options?.id ?? generateInstanceId(randomUuid);
        const operation = validateAndNormalizeWorkflowOperation(deps.workflowsByName, {
          type: "createInstance",
          workflowName,
          instanceId,
          params: options?.params ?? {},
          remoteWorkflowName: options?.remoteWorkflowName,
        });
        const remoteWorkflowName = operation.remoteWorkflowName;
        const params = operation.params;

        return this.serviceTx(workflowsSchema)
          .mutate(({ uow }) => {
            const instanceRef = uow.create("workflow_instance", {
              id: buildScopedInstanceRowId(workflowName, instanceId),
              workflowName,
              remoteWorkflowName: remoteWorkflowName ?? null,
              instanceId,
              status: "active",
              params,
              startedAt: null,
              completedAt: null,
              output: null,
              errorName: null,
              errorMessage: null,
            });

            uow.triggerHook("onWorkflowEnqueued", {
              workflowName,
              instanceId,
              instanceRef: String(instanceRef),
              reason: "create",
              runnerVersion: 2,
            });

            return {
              id: instanceId,
              details: buildInstanceStatus({
                status: "active",
                runGeneration: 1,
                output: null,
                errorName: null,
                errorMessage: null,
              }),
            };
          })
          .build();
      },
      restartOrCreateInstance: function (
        workflowName: string,
        options: WorkflowRestartOrCreateOptions,
      ) {
        getWorkflowEntry(workflowName);

        const { id: instanceId, restart } = options;
        const restartableStatuses = new Set(restart?.precondition.status.in);
        const requiredRunGeneration = restart?.precondition.runGeneration?.equals;
        const instanceRef = buildScopedInstanceRowId(workflowName, instanceId);

        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow
              .findFirst("workflow_instance", (b) =>
                b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                  eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
                ),
              )
              .find("workflow_step", (b) =>
                b.whereIndex("idx_workflow_step_instanceRef_createdAt", (eb) =>
                  eb("instanceRef", "=", instanceRef),
                ),
              )
              .find("workflow_event", (b) =>
                b.whereIndex("idx_workflow_event_instanceRef_createdAt", (eb) =>
                  eb("instanceRef", "=", instanceRef),
                ),
              )
              .find("workflow_step_emission", (b) =>
                b.whereIndex("idx_workflow_step_emission_instance_createdAt_sequence_id", (eb) =>
                  eb("instanceRef", "=", instanceRef),
                ),
              ),
          )
          .mutate(({ uow, retrieveResult: [instance, steps, events, emissions] }) => {
            if (!instance) {
              uow.checkAbsent("workflow_instance", "primary", { id: instanceRef });
              const operation = validateAndNormalizeWorkflowOperation(deps.workflowsByName, {
                type: "createInstance",
                workflowName,
                instanceId,
                params: options.create.params ?? {},
                remoteWorkflowName: options.create.remoteWorkflowName,
              });
              const createdInstanceRef = uow.create(
                "workflow_instance",
                {
                  id: instanceRef,
                  workflowName,
                  remoteWorkflowName: operation.remoteWorkflowName,
                  instanceId,
                  status: "active",
                  params: operation.params,
                  startedAt: null,
                  completedAt: null,
                  output: null,
                  errorName: null,
                  errorMessage: null,
                },
                { retryOnUniqueConflict: () => true },
              );

              uow.triggerHook("onWorkflowEnqueued", {
                workflowName,
                instanceId,
                instanceRef: String(createdInstanceRef),
                reason: "create",
                runnerVersion: 2,
              });

              return {
                action: "created" as const,
                id: instanceId,
                details: buildInstanceStatus({
                  status: "active",
                  runGeneration: 1,
                  output: null,
                  errorName: null,
                  errorMessage: null,
                }),
              };
            }

            const observedStatus = instance.status as InstanceStatus["status"];
            if (
              !restartableStatuses.has(observedStatus) ||
              (requiredRunGeneration !== undefined &&
                instance.runGeneration !== requiredRunGeneration)
            ) {
              return {
                action: "unchanged" as const,
                observedStatus,
                id: instanceId,
                details: buildInstanceStatus(instance),
              };
            }

            for (const step of steps) {
              uow.delete("workflow_step", step.id);
            }
            for (const emission of emissions) {
              uow.delete("workflow_step_emission", emission.id);
            }
            for (const event of events) {
              uow.delete("workflow_event", event.id);
            }

            const previousStatus = observedStatus;
            const nextRunGeneration = instance.runGeneration + 1;
            uow.update("workflow_instance", instance.id, (b) =>
              b
                .set({
                  status: "active",
                  runGeneration: nextRunGeneration,
                  startedAt: null,
                  completedAt: null,
                  stepsExpiredAt: null,
                  output: null,
                  errorName: null,
                  errorMessage: null,
                  updatedAt: b.now(),
                })
                .check(),
            );
            uow.triggerHook("onWorkflowRestarted", {
              workflowName,
              instanceId,
              instanceRef: String(instance.id),
              previousRunGeneration: instance.runGeneration,
              runGeneration: nextRunGeneration,
            } satisfies WorkflowRestartedHookPayload);
            uow.triggerHook("onWorkflowEnqueued", {
              workflowName,
              instanceId,
              instanceRef: String(instance.id),
              reason: "create",
              runnerVersion: 2,
            });

            return {
              action: "restarted" as const,
              previousStatus,
              id: instanceId,
              details: buildInstanceStatus({
                status: "active",
                runGeneration: nextRunGeneration,
                output: null,
                errorName: null,
                errorMessage: null,
              }),
            };
          })
          .build();
      },
      createBatch: function (
        workflowName: string,
        instances: { id: string; params?: unknown }[],
        options?: { remoteWorkflowName?: string },
      ) {
        getWorkflowEntry(workflowName);
        const remoteWorkflowName = options?.remoteWorkflowName;
        validateAndNormalizeWorkflowOperation(deps.workflowsByName, {
          type: "createInstance",
          workflowName,
          instanceId: "__validation__",
          params: {},
          remoteWorkflowName,
        });
        if (instances.length === 0) {
          return this.serviceTx(workflowsSchema)
            .transform(() => [])
            .build();
        }

        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow.find("workflow_instance", (b) =>
              b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                eb.and(
                  eb("workflowName", "=", workflowName),
                  eb(
                    "instanceId",
                    "in",
                    instances.map((instance) => instance.id),
                  ),
                ),
              ),
            ),
          )
          .mutate(({ uow, retrieveResult: [existingInstances] }) => {
            const existingIds = new Set(existingInstances.map((record) => record.instanceId));
            const processedIds = new Set<string>();

            const created: InstanceDetails[] = [];

            for (const instance of instances) {
              if (existingIds.has(instance.id) || processedIds.has(instance.id)) {
                continue;
              }
              processedIds.add(instance.id);

              const instanceRef = uow.create("workflow_instance", {
                id: buildScopedInstanceRowId(workflowName, instance.id),
                workflowName,
                remoteWorkflowName: remoteWorkflowName ?? null,
                instanceId: instance.id,
                status: "active",
                params: instance.params ?? {},
                startedAt: null,
                completedAt: null,
                output: null,
                errorName: null,
                errorMessage: null,
              });

              uow.triggerHook("onWorkflowEnqueued", {
                workflowName,
                instanceId: instance.id,
                instanceRef: String(instanceRef),
                reason: "create",
                runnerVersion: 2,
              });

              created.push({
                id: instance.id,
                details: buildInstanceStatus({
                  status: "active",
                  runGeneration: 1,
                  output: null,
                  errorName: null,
                  errorMessage: null,
                }),
              });
            }

            return created;
          })
          .build();
      },
      getInstanceStatus: function (workflowName: string, instanceId: string) {
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow.findFirst("workflow_instance", (b) =>
              b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
              ),
            ),
          )
          .transformRetrieve(([instance]) => {
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }
            return buildInstanceStatus(instance);
          })
          .build();
      },
      getInstanceMetadata: function (workflowName: string, instanceId: string) {
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow.findFirst("workflow_instance", (b) =>
              b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
              ),
            ),
          )
          .transformRetrieve(([instance]) => {
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }
            return buildInstanceMetadata(instance);
          })
          .build();
      },
      getInstanceCurrentStep: function (workflowName: string, instanceId: string) {
        const instanceRef = buildScopedInstanceRowId(workflowName, instanceId);
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow.findWithCursor("workflow_step", (b) => {
              return b
                .whereIndex("idx_workflow_step_instanceRef_createdAt", (eb) =>
                  eb("instanceRef", "=", instanceRef),
                )
                .orderByIndex("idx_workflow_step_instanceRef_createdAt", "desc")
                .pageSize(1);
            }),
          )
          .transformRetrieve(([steps]) => {
            const latest = steps.items[0];
            return latest ? buildCurrentStepSummary(latest) : undefined;
          })
          .build();
      },
      listInstances: function ({
        workflowName,
        remoteWorkflowName,
        status,
        pageSize = DEFAULT_PAGE_SIZE,
        cursor,
        order = "desc",
      }: ListInstancesParams) {
        const effectivePageSize = cursor?.pageSize ?? pageSize;
        const effectiveOrder = cursor?.orderDirection ?? order;

        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow.findWithCursor("workflow_instance", (b) => {
              const query = b
                .whereIndex("idx_workflow_instance_list", (eb) => {
                  if (remoteWorkflowName && status) {
                    return eb.and(
                      eb("workflowName", "=", workflowName),
                      eb("remoteWorkflowName", "=", remoteWorkflowName),
                      eb("status", "=", status),
                    );
                  }
                  if (remoteWorkflowName) {
                    return eb.and(
                      eb("workflowName", "=", workflowName),
                      eb("remoteWorkflowName", "=", remoteWorkflowName),
                    );
                  }
                  if (status) {
                    return eb.and(eb("workflowName", "=", workflowName), eb("status", "=", status));
                  }
                  return eb("workflowName", "=", workflowName);
                })
                .orderByIndex("idx_workflow_instance_list", effectiveOrder)
                .pageSize(effectivePageSize);

              return cursor ? query.after(cursor) : query;
            }),
          )
          .transformRetrieve(([instances]) => {
            return {
              instances: instances.items.map((instance) => ({
                id: instance.instanceId,
                details: buildInstanceStatus(instance),
                params: instance.params ?? {},
                createdAt: instance.createdAt,
                updatedAt: instance.updatedAt,
              })),
              cursor: instances.cursor,
              hasNextPage: instances.hasNextPage,
            };
          })
          .build();
      },
      getStepOutcome: function (workflowName: string, instanceId: string, stepKey: string) {
        const instanceRef = buildScopedInstanceRowId(workflowName, instanceId);
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow
              .findFirst("workflow_instance", (b) =>
                b
                  .whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                    eb.and(
                      eb("workflowName", "=", workflowName),
                      eb("instanceId", "=", instanceId),
                    ),
                  )
                  .select(["status"]),
              )
              .findFirst("workflow_step", (b) =>
                b
                  .whereIndex("idx_workflow_step_instanceRef_stepKey", (eb) =>
                    eb.and(eb("instanceRef", "=", instanceRef), eb("stepKey", "=", stepKey)),
                  )
                  .select(["status", "errorName", "errorMessage"]),
              ),
          )
          .transformRetrieve(([instance, step]): WorkflowStepOutcome => {
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }
            if (step?.status === "completed") {
              return { status: "completed" };
            }
            if (step?.status === "errored") {
              return {
                status: "errored",
                error: { name: step.errorName ?? "Error", message: step.errorMessage ?? "" },
              };
            }
            if (TERMINAL_STATUSES.has(instance.status as InstanceStatus["status"])) {
              return { status: "instance-terminal", instanceStatus: instance.status };
            }
            return { status: step ? "waiting" : "not-started" };
          })
          .build();
      },
      listHistory: function ({ workflowName, instanceId }: ListHistoryParams) {
        const instanceRef = buildScopedInstanceRowId(workflowName, instanceId);
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) => {
            return uow
              .findFirst("workflow_instance", (b) =>
                b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                  eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
                ),
              )
              .find("workflow_step", (b) =>
                b
                  .whereIndex("idx_workflow_step_instanceRef_createdAt", (eb) =>
                    eb("instanceRef", "=", instanceRef),
                  )
                  .orderByIndex("idx_workflow_step_instanceRef_createdAt", "asc"),
              )
              .find("workflow_event", (b) =>
                b
                  .whereIndex("idx_workflow_event_instanceRef_createdAt", (eb) =>
                    eb("instanceRef", "=", instanceRef),
                  )
                  .orderByIndex("idx_workflow_event_instanceRef_createdAt", "asc"),
              )
              .find("workflow_step_emission", (b) =>
                b
                  .whereIndex("idx_workflow_step_emission_instance_createdAt_sequence_id", (eb) =>
                    eb("instanceRef", "=", instanceRef),
                  )
                  .orderByIndex("idx_workflow_step_emission_instance_createdAt_sequence_id", "asc"),
              );
          })
          .mutate(({ retrieveResult }) => {
            const [instance, steps, events, emissions] = retrieveResult;
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }

            const canonicalEmissions = selectCanonicalWorkflowStepEmissions({
              steps,
              emissions,
            });

            return {
              steps: steps.map(buildStepHistoryEntry),
              events: events.flatMap((event) =>
                isSystemEventActor(event.actor) ? [] : [buildEventHistoryEntry(event)],
              ),
              emissions: canonicalEmissions.map(buildEmissionHistoryEntry),
            };
          })
          .build();
      },
      /**
       * When the latest run that finished before `finishedBefore` finished, or null when none did,
       * so callers of `expireRunSteps` know whether runs remain to expire.
       */
      lastRunFinishedBefore: function (finishedBefore: Date) {
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow.find("workflow_instance", (b) =>
              b
                .whereIndex("idx_workflow_instance_completedAt_id", (eb) =>
                  eb("completedAt", "<", finishedBefore),
                )
                .orderByIndex("idx_workflow_instance_completedAt_id", "desc")
                .pageSize(1)
                .select(["id", "completedAt"]),
            ),
          )
          .transformRetrieve(([[run]]) => run?.completedAt ?? null)
          .build();
      },
      /**
       * Deletes part of the step history of the next run that finished at or after
       * `finishedFrom`, when given, and before `finishedBefore`, after `cursor`: up to 100 of its
       * steps, events, and step emissions each, with those rows' outbox history, so replicas drop
       * them too. The run itself stays, with its status, output, and params, so its ID keeps
       * naming it, and records when its step history expired. Bounded, so no run is too large to
       * expire. Returns where the next call continues: the same run while it has rows left, else
       * the run after it, or null when no run is left.
       *
       * A run whose step history expired, in part or whole, can't have a failed step retried,
       * which would replay the steps it lost. The run and its rows are changed checked, so a run
       * restarted or retried since they were read fails the call; its retry no longer finds the
       * run finished.
       */
      expireRunSteps: function ({
        finishedFrom,
        finishedBefore,
        cursor,
      }: {
        finishedFrom: Date | null;
        finishedBefore: Date;
        cursor: string | null;
      }) {
        // Few enough for one statement's bound parameters, and one value's size, in SQLite.
        const rowsPerTable = 100;
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow.findWithCursor("workflow_instance", (b) => {
              const query = b
                .whereIndex("idx_workflow_instance_completedAt_id", (eb) =>
                  finishedFrom === null
                    ? eb("completedAt", "<", finishedBefore)
                    : eb.and(
                        eb("completedAt", ">=", finishedFrom),
                        eb("completedAt", "<", finishedBefore),
                      ),
                )
                .orderByIndex("idx_workflow_instance_completedAt_id", "asc")
                .pageSize(1)
                // Params can hold whole programs; deleting a run's steps needs none of them.
                .select(["id", "completedAt", "stepsExpiredAt"])
                .joinMany("steps", "workflow_step", (step) =>
                  step
                    .onIndex("idx_workflow_step_instanceRef_createdAt", (eb) =>
                      eb("instanceRef", "=", eb.parent("id")),
                    )
                    .pageSize(rowsPerTable)
                    .select(["id"])
                    .withOutboxMutations(),
                )
                .joinMany("events", "workflow_event", (event) =>
                  event
                    .onIndex("idx_workflow_event_instanceRef_createdAt", (eb) =>
                      eb("instanceRef", "=", eb.parent("id")),
                    )
                    .pageSize(rowsPerTable)
                    .select(["id"])
                    .withOutboxMutations(),
                )
                .joinMany("emissions", "workflow_step_emission", (emission) =>
                  emission
                    .onIndex("idx_workflow_step_emission_instance_createdAt_sequence_id", (eb) =>
                      eb("instanceRef", "=", eb.parent("id")),
                    )
                    .pageSize(rowsPerTable)
                    .select(["id"])
                    .withOutboxMutations(),
                );
              return cursor === null ? query : query.after(decodeCursor(cursor));
            }),
          )
          .transformRetrieve(([page]) => {
            const run = page.items[0] ?? null;
            if (run === null) {
              return { run, next: null };
            }
            const rowsLeft = [run.steps, run.events, run.emissions].some(
              (rows) => rows.length === rowsPerTable,
            );
            return {
              run,
              next: rowsLeft
                ? { cursor }
                : page.hasNextPage && page.cursor
                  ? { cursor: page.cursor.encode() }
                  : null,
            };
          })
          .mutate(({ uow, retrieveResult: { run, next } }) => {
            if (run === null) {
              return { next };
            }
            const instanceRef = run.id.externalId;
            const expiring = [
              ["workflow_step", run.steps],
              ["workflow_event", run.events],
              ["workflow_step_emission", run.emissions],
            ] as const;
            // A run that never had a step keeps its whole history.
            if (run.stepsExpiredAt === null && expiring.some(([, rows]) => rows.length > 0)) {
              uow.update("workflow_instance", run.id, (b) =>
                b.set({ stepsExpiredAt: b.now() }).check(),
              );
            }
            for (const [table, rows] of expiring) {
              if (rows.length === 0) {
                continue;
              }
              uow.deleteMany(
                table,
                rows.map((row) => row.id),
                (b) => b.check().omitOutbox(),
              );
              uow.outbox.notifyTruncate(table, {
                match: { instanceRef },
                externalIds: rows.map((row) => row.id.externalId),
              });
              uow.outbox.deleteMutations(
                rows.flatMap((row) => row.$outboxMutations.map(({ id }) => id)),
              );
            }
            return { next };
          })
          .build();
      },
      pauseInstance: function (workflowName: string, instanceId: string) {
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow.findFirst("workflow_instance", (b) =>
              b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
              ),
            ),
          )
          .mutate(({ uow, retrieveResult: [instance] }) => {
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }

            const currentStatus = buildInstanceStatus(instance).status;
            if (isTerminalStatus(currentStatus)) {
              throw new Error("INSTANCE_TERMINAL");
            }

            if (currentStatus === "paused") {
              return buildInstanceStatus(instance);
            }

            uow.create("workflow_event", {
              instanceRef: instance.id,
              actor: WORKFLOW_EVENT_ACTOR_SYSTEM,
              type: WORKFLOW_SYSTEM_PAUSE_EVENT_TYPE,
              payload: null,
              deliveredAt: null,
              consumedByStepKey: null,
            });

            uow.triggerHook("onWorkflowEnqueued", {
              workflowName,
              instanceId: instance.instanceId,
              instanceRef: String(instance.id),
              reason: "event",
              runnerVersion: 2,
            });

            return buildInstanceStatus(instance);
          })
          .build();
      },
      resumeInstance: function (workflowName: string, instanceId: string) {
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow.findFirst("workflow_instance", (b) =>
              b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
              ),
            ),
          )
          .mutate(({ uow, retrieveResult: [instance] }) => {
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }

            const currentStatus = buildInstanceStatus(instance).status;
            if (isTerminalStatus(currentStatus)) {
              throw new Error("INSTANCE_TERMINAL");
            }

            if (currentStatus !== "paused") {
              return buildInstanceStatus(instance);
            }

            uow.update("workflow_instance", instance.id, (b) =>
              b
                .set({
                  status: "active",
                  updatedAt: b.now(),
                })
                .check(),
            );
            uow.triggerHook("onWorkflowEnqueued", {
              workflowName,
              instanceId: instance.instanceId,
              instanceRef: String(instance.id),
              reason: "resume",
              runnerVersion: 2,
            });

            return buildInstanceStatus({
              status: "active",
              runGeneration: instance.runGeneration,
              output: instance.output,
              errorName: instance.errorName,
              errorMessage: instance.errorMessage,
            });
          })
          .build();
      },
      restartInstance: function (workflowName: string, instanceId: string) {
        getWorkflowEntry(workflowName);

        const instanceRef = buildScopedInstanceRowId(workflowName, instanceId);
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow
              .findFirst("workflow_instance", (b) =>
                b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                  eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
                ),
              )
              .find("workflow_step", (b) =>
                b.whereIndex("idx_workflow_step_instanceRef_createdAt", (eb) =>
                  eb("instanceRef", "=", instanceRef),
                ),
              )
              .find("workflow_event", (b) =>
                b.whereIndex("idx_workflow_event_instanceRef_createdAt", (eb) =>
                  eb("instanceRef", "=", instanceRef),
                ),
              )
              .find("workflow_step_emission", (b) =>
                b.whereIndex("idx_workflow_step_emission_instance_createdAt_sequence_id", (eb) =>
                  eb("instanceRef", "=", instanceRef),
                ),
              ),
          )
          .mutate(({ uow, retrieveResult: [instance, steps, events, emissions] }) => {
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }

            for (const step of steps) {
              uow.delete("workflow_step", step.id);
            }
            for (const emission of emissions) {
              uow.delete("workflow_step_emission", emission.id);
            }
            for (const event of events) {
              uow.delete("workflow_event", event.id);
            }

            const nextRunGeneration = instance.runGeneration + 1;
            uow.update("workflow_instance", instance.id, (b) =>
              b
                .set({
                  status: "active",
                  runGeneration: nextRunGeneration,
                  startedAt: null,
                  completedAt: null,
                  stepsExpiredAt: null,
                  output: null,
                  errorName: null,
                  errorMessage: null,
                  updatedAt: b.now(),
                })
                .check(),
            );
            uow.triggerHook("onWorkflowRestarted", {
              workflowName,
              instanceId: instance.instanceId,
              instanceRef: String(instance.id),
              previousRunGeneration: instance.runGeneration,
              runGeneration: nextRunGeneration,
            } satisfies WorkflowRestartedHookPayload);
            uow.triggerHook("onWorkflowEnqueued", {
              workflowName,
              instanceId: instance.instanceId,
              instanceRef: String(instance.id),
              reason: "create",
              runnerVersion: 2,
            });

            return buildInstanceStatus({
              status: "active",
              runGeneration: nextRunGeneration,
              output: null,
              errorName: null,
              errorMessage: null,
            });
          })
          .build();
      },
      terminateInstance: function (workflowName: string, instanceId: string) {
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow.findFirst("workflow_instance", (b) =>
              b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
              ),
            ),
          )
          .mutate(({ uow, retrieveResult: [instance] }) => {
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }

            const currentStatus = buildInstanceStatus(instance).status;
            if (isTerminalStatus(currentStatus)) {
              throw new Error("INSTANCE_TERMINAL");
            }

            uow.update("workflow_instance", instance.id, (b) =>
              b
                .set({
                  status: "terminated",
                  completedAt: b.now(),
                  updatedAt: b.now(),
                })
                .check(),
            );
            uow.triggerHook("onWorkflowTerminal", {
              terminalTransitionId: uow.idempotencyKey,
              workflowName: instance.workflowName,
              instanceId: instance.instanceId,
              instanceRef: String(instance.id),
              runGeneration: instance.runGeneration,
              status: "terminated",
              params: instance.params,
              ...(instance.output == null ? {} : { output: instance.output }),
              ...(instance.errorName || instance.errorMessage
                ? {
                    error: {
                      name: instance.errorName ?? "Error",
                      message: instance.errorMessage ?? "",
                    },
                  }
                : {}),
            } satisfies WorkflowTerminalHookPayload);
            return buildInstanceStatus({
              status: "terminated",
              runGeneration: instance.runGeneration,
              output: instance.output,
              errorName: instance.errorName,
              errorMessage: instance.errorMessage,
            });
          })
          .build();
      },
      retryFailedStep: function (
        workflowName: string,
        instanceId: string,
        options?: RetryFailedStepParams,
      ) {
        getWorkflowEntry(workflowName);

        const instanceRef = buildScopedInstanceRowId(workflowName, instanceId);
        const delayMs = options?.delayMs ?? 0;
        const scheduledAt = new Date(config.runtime.time.now().getTime() + delayMs);

        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow
              .findFirst("workflow_instance", (b) =>
                b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                  eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
                ),
              )
              .find("workflow_step", (b) =>
                b
                  .whereIndex("idx_workflow_step_instanceRef_createdAt", (eb) =>
                    eb("instanceRef", "=", instanceRef),
                  )
                  .orderByIndex("idx_workflow_step_instanceRef_createdAt", "desc"),
              )
              .find("workflow_event", (b) =>
                b.whereIndex("idx_workflow_event_instanceRef_createdAt", (eb) =>
                  eb("instanceRef", "=", instanceRef),
                ),
              )
              .find("workflow_step_emission", (b) =>
                b.whereIndex("idx_workflow_step_emission_instance_createdAt_sequence_id", (eb) =>
                  eb("instanceRef", "=", instanceRef),
                ),
              ),
          )
          .mutate(({ uow, retrieveResult }): RetryFailedStepResult => {
            const [instance, steps, events, emissions] = retrieveResult;
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }
            if (instance.status !== "errored") {
              throw new WorkflowInstanceNotErroredError(workflowName, instanceId);
            }

            // A run that lost steps to expiry would replay them.
            const failedStep =
              instance.stepsExpiredAt === null ? findRetryableFailedTopLevelStep(steps) : undefined;
            if (!failedStep) {
              throw new WorkflowFailedStepNotRetryableError(workflowName, instanceId);
            }
            const retrySubtree = steps.filter((step) =>
              isStepInRetrySubtree(step.stepKey, failedStep.stepKey),
            );
            const descendantSteps = retrySubtree.filter(
              (step) => step.stepKey !== failedStep.stepKey,
            );
            const retryStepKeys = new Set(retrySubtree.map((step) => step.stepKey));

            for (const descendant of descendantSteps) {
              uow.delete("workflow_step", descendant.id);
            }
            for (const emission of emissions) {
              if (retryStepKeys.has(emission.stepKey)) {
                uow.delete("workflow_step_emission", emission.id);
              }
            }
            for (const event of events) {
              if (
                event.consumedByStepKey &&
                isStepInRetrySubtree(event.consumedByStepKey, failedStep.stepKey)
              ) {
                uow.update("workflow_event", event.id, (b) =>
                  b.set({ consumedByStepKey: null, deliveredAt: null }),
                );
              }
            }

            // A retried `do` step waits for its retry time, which a tick sees on its row. A retried
            // wait has no row until the code reaches it again, so nothing that is waiting would
            // tell a tick to run: the instance is active until then.
            const retriedStatus = failedStep.type === "do" ? "waiting" : "active";
            const maxAttempts =
              failedStep.type === "do"
                ? Math.max(failedStep.maxAttempts, failedStep.attempts + 1)
                : failedStep.maxAttempts;

            if (failedStep.type === "do") {
              uow.update("workflow_step", failedStep.id, (b) =>
                b
                  .set({
                    status: "waiting",
                    maxAttempts,
                    result: null,
                    errorName: null,
                    errorMessage: null,
                    nextRetryAt: scheduledAt,
                    wakeAt: null,
                    // The step settles again, later; a stale order would hold back the steps
                    // that settled after it, which the new attempt may be waiting on.
                    settledOrder: null,
                    updatedAt: b.now(),
                  })
                  .check(),
              );
            } else {
              // Removing a failed wait gives replay a new timeout window and makes all pending
              // events eligible again instead of preserving the expired wait deadline.
              uow.delete("workflow_step", failedStep.id);
            }
            uow.update("workflow_instance", instance.id, (b) =>
              b
                .set({
                  status: retriedStatus,
                  output: null,
                  errorName: null,
                  errorMessage: null,
                  completedAt: null,
                  updatedAt: b.now(),
                })
                .check(),
            );
            uow.triggerHook(
              "onWorkflowEnqueued",
              {
                workflowName,
                instanceId: instance.instanceId,
                instanceRef: String(instance.id),
                reason: "retry",
                runnerVersion: 2,
              },
              { processAt: scheduledAt },
            );

            return {
              accepted: true,
              instance: {
                id: instance.instanceId,
                details: buildInstanceStatus({
                  status: retriedStatus,
                  runGeneration: instance.runGeneration,
                  output: null,
                  errorName: null,
                  errorMessage: null,
                }),
              },
              retry: {
                stepKey: failedStep.stepKey,
                attempts: failedStep.attempts,
                maxAttempts,
                scheduledAt,
              },
            };
          })
          .build();
      },
      /**
       * Send an event to a workflow instance. Wakes the instance if it is waiting for this event type.
       *
       * @param options.type - Event type (must match waitForEvent filter).
       * @param options.payload - Optional payload attached to the event.
       * @param options.expectedRemoteWorkflowName - Validates that the persisted instance belongs to the expected remote workflow.
       * @param options.createdAt - Internal: when to backdate the event. Used by scenario tests for deterministic ordering. Not exposed to users.
       */
      sendEvent: function (
        workflowName: string,
        instanceId: string,
        options: {
          id?: string;
          type: string;
          payload?: unknown;
          expectedRemoteWorkflowName?: string;
          createdAt?: Date;
          ignoreTerminal?: boolean;
        },
      ) {
        const eventId = options.id ?? randomUuid();
        const instanceRef = buildScopedInstanceRowId(workflowName, instanceId);

        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            uow
              .findFirst("workflow_instance", (b) =>
                b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                  eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
                ),
              )
              .findFirst("workflow_event", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", eventId)),
              )
              .find("workflow_step", (b) =>
                b.whereIndex("idx_workflow_step_instanceRef_status_wakeAt", (eb) =>
                  eb.and(
                    eb("instanceRef", "=", instanceRef),
                    eb("status", "=", "waiting"),
                    eb.or(eb.isNull("wakeAt"), eb("wakeAt", ">", eb.now())),
                  ),
                ),
              ),
          )
          .mutate(({ uow, retrieveResult: [instance, existingEvent, steps] }) => {
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }

            if (
              options.expectedRemoteWorkflowName !== undefined &&
              instance.remoteWorkflowName !== options.expectedRemoteWorkflowName
            ) {
              throw new Error("INSTANCE_REMOTE_WORKFLOW_MISMATCH");
            }

            if (existingEvent) {
              if (
                instance.id.internalId === undefined ||
                existingEvent.instanceRef.internalId !== instance.id.internalId
              ) {
                throw new Error("EVENT_ID_CONFLICT");
              }
              return buildInstanceStatus(instance);
            }

            const currentStatus = buildInstanceStatus(instance).status;
            if (isTerminalStatus(currentStatus)) {
              if (options.ignoreTerminal) {
                return buildInstanceStatus(instance);
              }
              throw new Error("INSTANCE_TERMINAL");
            }

            uow.create("workflow_event", {
              ...(options.id ? { id: options.id } : {}),
              instanceRef: instance.id,
              actor: WORKFLOW_EVENT_ACTOR_USER,
              type: options.type,
              payload: normalizeEventPayload(options.payload),
              ...(options.createdAt ? { createdAt: options.createdAt } : {}),
              deliveredAt: null,
              consumedByStepKey: null,
            });

            WorkflowsLogger.debug("sendEvent wake", () => ({
              workflowName,
              instanceId,
              eventType: options.type,
              status: currentStatus,
              waitingSteps: steps.filter((step) => step.status === "waiting").length,
              reason: "event-created",
            }));
            uow.triggerHook("onWorkflowEnqueued", {
              workflowName,
              instanceId: instance.instanceId,
              instanceRef: String(instance.id),
              reason: "event",
              runnerVersion: 2,
            });

            return buildInstanceStatus(instance);
          })
          .build();
      },
    });
  })
  .build();
