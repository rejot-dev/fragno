import { BufferedPumpRegistry } from "@fragno-dev/db/buffered-pump";

// Fragment definition and service implementations for workflow instances.
import { defineFragment } from "@fragno-dev/core";
import { withDatabase, type HooksMap, type TypedUnitOfWork } from "@fragno-dev/db";
import { decodeCursor, type Cursor } from "@fragno-dev/db";

import { WorkflowsLogger } from "./debug-log";
import { buildScopedInstanceRowId } from "./instance-ref";
import {
  activeStatus,
  createRun,
  enqueueTick,
  restartRun,
  triggerWorkflowTerminalHook,
} from "./instance-writes";
import { pendingWaitEventTypes } from "./pending-waits";
import { queuedByEarlierRunner } from "./runner/earlier-runner";
import type { WorkflowStepLivePump } from "./runner/step-live-pump";
import { runWorkflowsTick } from "./runner/tick";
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
  isTerminalStatus,
  WorkflowFailedStepNotRetryableError,
  WorkflowInstanceNotErroredError,
  WorkflowInstanceNotFoundError,
  WorkflowNotFoundError,
  WorkflowParamsInvalidError,
  WorkflowServiceError,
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
import {
  resolveRemoteWorkflowName,
  validateAndNormalizeWorkflowOperation,
} from "./workflow-operation";

const DEFAULT_PAGE_SIZE = 25;
const INSTANCE_STATUSES = new Set<InstanceStatus["status"]>([
  "active",
  "paused",
  "errored",
  "terminated",
  "complete",
  "waiting",
]);

type WorkflowInstanceStatusRecord = {
  status: string;
  runGeneration: number;
  output: unknown;
  errorName: string | null;
  errorMessage: string | null;
};

export type WorkflowsHistoryStep = WorkflowInstanceCurrentStep & {
  id: string;
  committedByExecutionId: string;
  result: unknown;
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

type RetryFailedStepResult = {
  accepted: true;
  instance: { id: string; details: InstanceStatus };
  retry: {
    stepKey: string;
    attempts: number;
    maxAttempts: number;
    scheduledAt: Date;
  };
};

function generateInstanceId(randomUuid: () => string) {
  const prefix = "inst_";
  const maxLength = 128;
  const raw = randomUuid().replace(/-/g, "");
  const suffixLength = Math.max(maxLength - prefix.length, 0);
  return `${prefix}${raw.slice(0, suffixLength)}`;
}

/** The error a row records, if any. */
function errorOf(row: { errorName: string | null; errorMessage: string | null }) {
  return row.errorName || row.errorMessage
    ? { name: row.errorName ?? "Error", message: row.errorMessage ?? "" }
    : undefined;
}

export function buildInstanceStatus(instance: WorkflowInstanceStatusRecord): InstanceStatus {
  if (!INSTANCE_STATUSES.has(instance.status as InstanceStatus["status"])) {
    throw new Error(`INSTANCE_STATUS_INVALID:${instance.status}`);
  }
  return {
    status: instance.status as InstanceStatus["status"],
    runGeneration: instance.runGeneration,
    error: errorOf(instance),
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
    error: errorOf(step),
  };
}

function buildStepHistoryEntry(step: WorkflowStepRecord): WorkflowsHistoryStep {
  return {
    ...buildCurrentStepSummary(step),
    id: step.id.toString(),
    committedByExecutionId: step.committedByExecutionId,
    result: step.result ?? null,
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

/** The failed step a retry runs again, given the run's steps in the order they started. */
function findRetryableFailedTopLevelStep(
  steps: WorkflowStepRecord[],
): WorkflowStepRecord | undefined {
  const topLevelSteps = steps.filter((step) => step.parentStepKey === null);
  const latestTopLevelStep = topLevelSteps.at(-1);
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

type WorkflowsRetrieveUow<THooks extends HooksMap> = TypedUnitOfWork<
  typeof workflowsSchema,
  [],
  unknown,
  THooks
>;

function findInstance<THooks extends HooksMap>(
  uow: WorkflowsRetrieveUow<THooks>,
  workflowName: string,
  instanceId: string,
) {
  return uow.findFirst("workflow_instance", (b) =>
    b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
      eb.and(eb("workflowName", "=", workflowName), eb("instanceId", "=", instanceId)),
    ),
  );
}

/** Reads the instance with its run's steps and events, each in the order they were created. */
function findRun<THooks extends HooksMap>(
  uow: WorkflowsRetrieveUow<THooks>,
  workflowName: string,
  instanceId: string,
) {
  const instanceRef = buildScopedInstanceRowId(workflowName, instanceId);
  return findInstance(uow, workflowName, instanceId)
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
    );
}

/** Reads the instance with its run's steps, events, and step emissions. */
function findRunWithEmissions<THooks extends HooksMap>(
  uow: WorkflowsRetrieveUow<THooks>,
  workflowName: string,
  instanceId: string,
) {
  const instanceRef = buildScopedInstanceRowId(workflowName, instanceId);
  return findRun(uow, workflowName, instanceId).find("workflow_step_emission", (b) =>
    b
      .whereIndex("idx_workflow_step_emission_instance_createdAt_sequence_id", (eb) =>
        eb("instanceRef", "=", instanceRef),
      )
      .orderByIndex("idx_workflow_step_emission_instance_createdAt_sequence_id", "asc"),
  );
}

/** The instance, which must exist and not have finished. */
function liveInstance(
  instance: WorkflowInstanceRecord | null,
  workflowName: string,
  instanceId: string,
): WorkflowInstanceRecord {
  if (!instance) {
    throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
  }
  if (isTerminalStatus(buildInstanceStatus(instance).status)) {
    throw new WorkflowServiceError("INSTANCE_TERMINAL");
  }
  return instance;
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
        await runWorkflowsTick({
          handlerTx: this.handlerTx,
          workflowsByName: deps.workflowsByName,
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
          payload: { ...payload, timestamp, queuedByEarlierRunner: queuedByEarlierRunner(payload) },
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

    return defineService({
      createInstance: function (
        workflowName: string,
        options?: { id?: string; params?: unknown; remoteWorkflowName?: string },
      ) {
        const run = validateAndNormalizeWorkflowOperation(deps.workflowsByName, {
          type: "createInstance",
          workflowName,
          instanceId: options?.id ?? generateInstanceId(randomUuid),
          params: options?.params ?? {},
          remoteWorkflowName: options?.remoteWorkflowName,
        });

        return this.serviceTx(workflowsSchema)
          .mutate(({ uow }) =>
            createRun(uow, {
              workflowName,
              instanceId: run.instanceId,
              params: run.params,
              remoteWorkflowName: run.remoteWorkflowName ?? null,
            }),
          )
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
          .retrieve((uow) => findRunWithEmissions(uow, workflowName, instanceId))
          .mutate(({ uow, retrieveResult: [instance, steps, events, emissions] }) => {
            if (!instance) {
              uow.checkAbsent("workflow_instance", "primary", { id: instanceRef });
              const run = validateAndNormalizeWorkflowOperation(deps.workflowsByName, {
                type: "createInstance",
                workflowName,
                instanceId,
                params: options.create.params ?? {},
                remoteWorkflowName: options.create.remoteWorkflowName,
              });
              const created = createRun(
                uow,
                {
                  workflowName,
                  instanceId,
                  params: run.params,
                  remoteWorkflowName: run.remoteWorkflowName ?? null,
                },
                { retryOnUniqueConflict: () => true },
              );
              return { action: "created" as const, ...created };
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

            return {
              action: "restarted" as const,
              previousStatus: observedStatus,
              id: instanceId,
              details: restartRun(uow, instance, { steps, events, emissions }),
            };
          })
          .build();
      },
      createBatch: function (
        workflowName: string,
        instances: { id: string; params?: unknown }[],
        options?: { remoteWorkflowName?: string },
      ) {
        const remoteWorkflowName = resolveRemoteWorkflowName(
          deps.workflowsByName,
          workflowName,
          options?.remoteWorkflowName,
        );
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
            // Skips the runs that exist, and repeats of a run in the batch.
            const taken = new Set(existingInstances.map((record) => record.instanceId));
            return instances.flatMap((instance) => {
              if (taken.has(instance.id)) {
                return [];
              }
              taken.add(instance.id);
              return [
                createRun(uow, {
                  workflowName,
                  instanceId: instance.id,
                  params: instance.params ?? {},
                  remoteWorkflowName,
                }),
              ];
            });
          })
          .build();
      },
      getInstanceStatus: function (workflowName: string, instanceId: string) {
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) => findInstance(uow, workflowName, instanceId))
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
          .retrieve((uow) => findInstance(uow, workflowName, instanceId))
          .transformRetrieve(([instance]) => {
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }
            return buildInstanceMetadata(instance);
          })
          .build();
      },
      /**
       * The instance as operators see it: its status, its metadata with its latest step, and the
       * event types its run waits for, any of which lets it continue.
       */
      getInstance: function (workflowName: string, instanceId: string) {
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) => findRun(uow, workflowName, instanceId))
          .transformRetrieve(([instance, steps, events]) => {
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }
            const details = buildInstanceStatus(instance);
            const latestStep = steps.at(-1);
            return {
              id: instanceId,
              details,
              meta: {
                ...buildInstanceMetadata(instance),
                currentStep: latestStep ? buildCurrentStepSummary(latestStep) : undefined,
              },
              // A finished run's leftover waits, such as a lost race's, take no events.
              waitingFor: isTerminalStatus(details.status)
                ? []
                : pendingWaitEventTypes({ steps, events }),
            };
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
            if (isTerminalStatus(instance.status as InstanceStatus["status"])) {
              return { status: "instance-terminal", instanceStatus: instance.status };
            }
            return { status: step ? "waiting" : "not-started" };
          })
          .build();
      },
      listHistory: function ({
        workflowName,
        instanceId,
      }: {
        workflowName: string;
        instanceId: string;
      }) {
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) => findRunWithEmissions(uow, workflowName, instanceId))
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
       * Expires part of the next run that finished at or after `finishedFrom`, when given, and
       * before `finishedBefore`, after `cursor`: deletes up to 100 of its steps, events, and step
       * emissions each, with those rows' outbox history, so replicas drop them too. The run's
       * first call also deletes the run's own outbox history, so replicas drop the run before it
       * loses any step, and never show part of its steps as all of them. The run itself stays,
       * with its status, output, and params, so its ID keeps naming it, and records when its
       * expiry began. Returns where the next call continues: the same run while it has rows left,
       * else the run after it, or null when no run is left.
       *
       * An expiring run can't have a failed step retried, which would replay the steps it lost,
       * and a restart publishes it to replicas again. Whatever a call changes, it changes checked,
       * so a run restarted or retried since it was read fails the call; its retry no longer finds
       * the run finished.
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
                // Params can hold whole programs; expiring a run needs none of them.
                .select(["id", "instanceId", "completedAt", "stepsExpiredAt"])
                .withOutboxMutations()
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
            // A run whose steps expired before replicas dropped expired runs still has its history.
            if (run.stepsExpiredAt === null || run.$outboxMutations.length > 0) {
              uow.update("workflow_instance", run.id, (b) =>
                b.set({ stepsExpiredAt: b.now() }).check().omitOutbox(),
              );
              uow.outbox.notifyTruncate("workflow_instance", {
                match: { instanceId: run.instanceId },
                externalIds: [instanceRef],
              });
              uow.outbox.deleteMutations(run.$outboxMutations.map(({ id }) => id));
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
          .retrieve((uow) => findInstance(uow, workflowName, instanceId))
          .mutate(({ uow, retrieveResult: [found] }) => {
            const instance = liveInstance(found, workflowName, instanceId);
            if (instance.status !== "paused") {
              // The runner pauses the instance, so this write cannot conflict with a tick's.
              uow.create("workflow_event", {
                instanceRef: instance.id,
                actor: WORKFLOW_EVENT_ACTOR_SYSTEM,
                type: WORKFLOW_SYSTEM_PAUSE_EVENT_TYPE,
                payload: null,
                deliveredAt: null,
                consumedByStepKey: null,
              });
              enqueueTick(uow, {
                workflowName,
                instanceId,
                instanceRef: String(instance.id),
                reason: "event",
              });
            }
            return buildInstanceStatus(instance);
          })
          .build();
      },
      resumeInstance: function (workflowName: string, instanceId: string) {
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) => findInstance(uow, workflowName, instanceId))
          .mutate(({ uow, retrieveResult: [found] }) => {
            const instance = liveInstance(found, workflowName, instanceId);
            if (instance.status !== "paused") {
              return buildInstanceStatus(instance);
            }
            uow.update("workflow_instance", instance.id, (b) =>
              b.set({ status: "active", updatedAt: b.now() }).check(),
            );
            enqueueTick(uow, {
              workflowName,
              instanceId,
              instanceRef: String(instance.id),
              reason: "resume",
            });
            return buildInstanceStatus({ ...instance, status: "active" });
          })
          .build();
      },
      restartInstance: function (workflowName: string, instanceId: string) {
        getWorkflowEntry(workflowName);
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) => findRunWithEmissions(uow, workflowName, instanceId))
          .mutate(({ uow, retrieveResult: [instance, steps, events, emissions] }) => {
            if (!instance) {
              throw new WorkflowInstanceNotFoundError(workflowName, instanceId);
            }
            return restartRun(uow, instance, { steps, events, emissions });
          })
          .build();
      },
      terminateInstance: function (workflowName: string, instanceId: string) {
        return this.serviceTx(workflowsSchema)
          .retrieve((uow) => findInstance(uow, workflowName, instanceId))
          .mutate(({ uow, retrieveResult: [found] }) => {
            const instance = liveInstance(found, workflowName, instanceId);
            uow.update("workflow_instance", instance.id, (b) =>
              b.set({ status: "terminated", completedAt: b.now(), updatedAt: b.now() }).check(),
            );
            const error = errorOf(instance);
            triggerWorkflowTerminalHook(uow, instance, {
              status: "terminated",
              ...(instance.output == null ? {} : { output: instance.output }),
              ...(error ? { error } : {}),
            });
            return buildInstanceStatus({ ...instance, status: "terminated" });
          })
          .build();
      },
      retryFailedStep: function (
        workflowName: string,
        instanceId: string,
        options?: { delayMs?: number },
      ) {
        getWorkflowEntry(workflowName);

        const scheduledAt = new Date(config.runtime.time.now().getTime() + (options?.delayMs ?? 0));

        return this.serviceTx(workflowsSchema)
          .retrieve((uow) => findRunWithEmissions(uow, workflowName, instanceId))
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
            const retryStepKeys = new Set(
              steps
                .filter((step) => isStepInRetrySubtree(step.stepKey, failedStep.stepKey))
                .map((step) => step.stepKey),
            );

            for (const step of steps) {
              if (retryStepKeys.has(step.stepKey) && step.stepKey !== failedStep.stepKey) {
                uow.delete("workflow_step", step.id);
              }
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
            enqueueTick(
              uow,
              { workflowName, instanceId, instanceRef: String(instance.id), reason: "retry" },
              { processAt: scheduledAt },
            );

            return {
              accepted: true,
              instance: {
                id: instanceId,
                details: { ...activeStatus(instance.runGeneration), status: retriedStatus },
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

        return this.serviceTx(workflowsSchema)
          .retrieve((uow) =>
            findInstance(uow, workflowName, instanceId).findFirst("workflow_event", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", eventId)),
            ),
          )
          .mutate(({ uow, retrieveResult: [instance, existingEvent] }) => {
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
                throw new WorkflowServiceError("EVENT_ID_CONFLICT");
              }
              return buildInstanceStatus(instance);
            }

            const status = buildInstanceStatus(instance);
            if (isTerminalStatus(status.status)) {
              if (options.ignoreTerminal) {
                return status;
              }
              throw new WorkflowServiceError("INSTANCE_TERMINAL");
            }

            uow.create("workflow_event", {
              ...(options.id ? { id: options.id } : {}),
              instanceRef: instance.id,
              actor: WORKFLOW_EVENT_ACTOR_USER,
              type: options.type,
              payload: options.payload ?? null,
              ...(options.createdAt ? { createdAt: options.createdAt } : {}),
              deliveredAt: null,
              consumedByStepKey: null,
            });
            enqueueTick(uow, {
              workflowName,
              instanceId,
              instanceRef: String(instance.id),
              reason: "event",
            });
            return status;
          })
          .build();
      },
    });
  })
  .build();
