import {
  BufferedDatabasePump,
  BufferedPumpRegistry,
  type BufferedFlushContext,
  type BufferedFlushResult,
  type BufferedPumpHandle,
  type BufferedPumpScope,
} from "@fragno-dev/db/buffered-pump";

import type { DatabaseRequestContext } from "@fragno-dev/db";

import { buildScopedInstanceRowId } from "../instance-ref";
import { workflowsSchema } from "../schema";
import {
  createWorkflowEventConsumedControlPayload,
  createWorkflowStepStartedControlPayload,
  isWorkflowEventConsumedControlPayload,
  isWorkflowStepStartedControlPayload,
  selectNoncanonicalWorkflowExecutionIds,
} from "../step-emission-control";
import {
  isSystemEventActor,
  WORKFLOW_EVENT_ACTOR_SYSTEM,
  WORKFLOW_EVENT_ACTOR_USER,
  type WorkflowEventActor,
} from "../system-events";
import { WorkflowInstanceNotFoundError, type WorkflowStepEvent } from "../workflow";
import { buildFailedStepEmissionFlushDiagnostics } from "./step-live-pump-diagnostics";
import type { WorkflowEventRecord } from "./types";

const WORKFLOW_STEP_EMISSION_PUMP_INTERVAL_MS = 100;

type StepEmissionOpenScopeMeta = {
  stepKey: string;
  /**
   * The run whose step this is. Once a restart starts another run, the scope writes and receives
   * nothing more, so a step of the replaced run that still runs cannot touch the new run's events.
   */
  runGeneration: number;
  executionId: string;
  epoch: string;
  eventConsumptions: ReadonlyMap<string, WorkflowEventRecord>;
  queueEventConsumption: (event: WorkflowEventRecord, consumedByStepKey: string) => void;
  isEventConsumptionQueued: (event: WorkflowEventRecord) => boolean;
};

type StepEmissionScopeOptions = StepEmissionOpenScopeMeta & {
  eventTypeCounts: Map<string, number>;
};

type StepEmissionScopeMeta = StepEmissionScopeOptions & {
  flushCount: number;
  eventPollCount: number;
  applicationEmissionsFlushed: number;
};

export type WorkflowStepEmissionScope<
  TOutEmission = unknown,
  TInEvent = unknown,
> = BufferedPumpScope<TOutEmission, WorkflowStepEvent<TInEvent>, StepEmissionScopeMeta>;

export type WorkflowStepEmission<TMessage = unknown> = {
  id: string;
  actor: WorkflowEventActor;
  stepKey: string;
  executionId: string;
  epoch: string;
  sequence: number;
  payload: TMessage;
  createdAt: Date;
};

type StepEmissionFlushContext<TOutEmission> = BufferedFlushContext<
  TOutEmission,
  StepEmissionScopeMeta
>;

export type WorkflowStepLivePump<TOutEmission = unknown, TInEvent = unknown> = BufferedDatabasePump<
  TOutEmission,
  StepEmissionScopeMeta,
  WorkflowStepEmission<TOutEmission>,
  WorkflowStepEvent<TInEvent>,
  StepEmissionOpenScopeMeta
>;

export type WorkflowStepLivePumpRegistry = BufferedPumpRegistry<WorkflowStepLivePump>;

export type WorkflowStepLivePumpHandle<
  TOutEmission = unknown,
  TInEvent = unknown,
> = BufferedPumpHandle<WorkflowStepLivePump<TOutEmission, TInEvent>>;

export const workflowStepLivePumpKey = (workflowName: string, instanceId: string): string =>
  `${workflowName}\u0000${instanceId}`;

/** A step's scope within its instance's pump, apart for each run, which have the same steps. */
export const workflowStepScopeKey = (runGeneration: number, stepKey: string): string =>
  `${runGeneration}\u0000${stepKey}`;

type LogicalStepEmissionRow = {
  id: string;
  actor: WorkflowEventActor;
  stepKey: string;
  executionId: string;
  epoch: string;
  sequence: number;
  payload: unknown;
  createdAt: Date;
};

export type WorkflowStepLivePumpOptions = {
  workflowName: string;
  instanceId: string;
};

type FailedStepEmissionFlushContext<TOutEmission> = StepEmissionFlushContext<TOutEmission>;

export function createWorkflowStepLivePump<TOutEmission = unknown, TInEvent = unknown>(
  options: WorkflowStepLivePumpOptions,
): WorkflowStepLivePump<TOutEmission, TInEvent> {
  let failedFlushContext: FailedStepEmissionFlushContext<TOutEmission> | undefined;

  return new BufferedDatabasePump<
    TOutEmission,
    StepEmissionScopeMeta,
    WorkflowStepEmission<TOutEmission>,
    WorkflowStepEvent<TInEvent>,
    StepEmissionOpenScopeMeta
  >({
    polling: "on-demand",
    intervalMs: WORKFLOW_STEP_EMISSION_PUMP_INTERVAL_MS,
    onError: (error) => {
      console.error(
        "[step-live-pump] flush failed",
        buildFailedStepEmissionFlushDiagnostics({
          workflowName: options.workflowName,
          instanceId: options.instanceId,
          context: failedFlushContext,
        }),
        error,
      );
      failedFlushContext = undefined;
    },
    flush: async (context: StepEmissionFlushContext<TOutEmission>) => {
      try {
        const result = await writeWorkflowStepEmissionFlush<TOutEmission, TInEvent>({
          handlerTx: context.handlerTx,
          workflowName: options.workflowName,
          instanceId: options.instanceId,
          scopes: context.scopes,
          batch: context.batch,
        });
        for (const [scopeKey, scope] of context.scopes) {
          scope.meta.flushCount += 1;
          scope.meta.applicationEmissionsFlushed +=
            context.batch.outgoingByScope.get(scopeKey)?.length ?? 0;
          if (scope.meta.eventTypeCounts.size > 0) {
            scope.meta.eventPollCount += 1;
          }
        }
        return result;
      } catch (error) {
        failedFlushContext = context;
        throw error;
      }
    },
    resolveScopeMeta: ({ key, meta }) => {
      if (!meta) {
        throw new Error("STEP_SCOPE_META_REQUIRED");
      }
      if (workflowStepScopeKey(meta.runGeneration, meta.stepKey) !== key) {
        throw new Error("STEP_SCOPE_KEY_MISMATCH");
      }

      return {
        stepKey: meta.stepKey,
        runGeneration: meta.runGeneration,
        executionId: meta.executionId,
        epoch: meta.epoch,
        eventConsumptions: meta.eventConsumptions,
        queueEventConsumption: meta.queueEventConsumption,
        isEventConsumptionQueued: meta.isEventConsumptionQueued,
        eventTypeCounts: new Map<string, number>(),
        flushCount: 0,
        eventPollCount: 0,
        applicationEmissionsFlushed: 0,
      };
    },
    debugLabel: () => `${options.workflowName}:${options.instanceId}`,
  });
}

const writeWorkflowStepEmissionFlush = async <TOutEmission, TInEvent>(options: {
  handlerTx: DatabaseRequestContext["handlerTx"];
  workflowName: string;
  instanceId: string;
  scopes: ReadonlyMap<string, { meta: StepEmissionScopeMeta; closed: boolean }>;
  batch: {
    outgoingByScope: ReadonlyMap<string, readonly TOutEmission[]>;
  };
}): Promise<
  BufferedFlushResult<WorkflowStepEmission<TOutEmission>, WorkflowStepEvent<TInEvent>>
> => {
  const instanceRef = buildScopedInstanceRowId(options.workflowName, options.instanceId);
  const result = await options
    .handlerTx()
    .retrieve(({ forSchema }) => {
      const uow = forSchema(workflowsSchema);
      return uow
        .findFirst("workflow_instance", (b) =>
          b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
            eb.and(
              eb("workflowName", "=", options.workflowName),
              eb("instanceId", "=", options.instanceId),
            ),
          ),
        )
        .find("workflow_step_emission", (b) =>
          b
            .whereIndex("idx_workflow_step_emission_instance_actor_createdAt_sequence_id", (eb) =>
              eb.and(
                eb("instanceRef", "=", instanceRef),
                eb("actor", "=", WORKFLOW_EVENT_ACTOR_SYSTEM),
              ),
            )
            .orderByIndex("idx_workflow_step_emission_instance_actor_createdAt_sequence_id", "asc"),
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
        );
    })
    .mutate(({ forSchema, retrieveResult: [instance, rows, steps, events] }) => {
      if (!instance) {
        throw new WorkflowInstanceNotFoundError(options.workflowName, options.instanceId);
      }

      const uow = forSchema(workflowsSchema);
      const retrievedRows: LogicalStepEmissionRow[] = rows.map((row) => ({
        id: row.id.toString(),
        actor: row.actor,
        stepKey: row.stepKey,
        executionId: row.executionId,
        epoch: row.epoch,
        sequence: row.sequence,
        payload: row.payload,
        createdAt: row.createdAt,
      }));
      const createdRows: LogicalStepEmissionRow[] = [];
      const noncanonicalExecutionIds = selectNoncanonicalWorkflowExecutionIds({
        steps,
        emissions: retrievedRows,
      });
      const canonicalRetrievedRows = retrievedRows.filter(
        (row) => !noncanonicalExecutionIds.has(row.executionId),
      );
      const consumedEventIds = workflowEventConsumptionIds(canonicalRetrievedRows);
      let nextSequence = 0;
      const appendRow = (row: {
        stepKey: string;
        executionId: string;
        epoch: string;
        sequence: number;
        actor: typeof WORKFLOW_EVENT_ACTOR_SYSTEM | typeof WORKFLOW_EVENT_ACTOR_USER;
        payload: unknown;
      }) => {
        const localObservedAt = new Date();
        const id = uow.create("workflow_step_emission", {
          instanceRef: instance.id,
          stepKey: row.stepKey,
          executionId: row.executionId,
          epoch: row.epoch,
          sequence: row.sequence,
          actor: row.actor,
          payload: row.payload,
          createdAt: uow.now(),
        });
        createdRows.push({ ...row, createdAt: localObservedAt, id: id.toString() });
      };

      for (const [scopeKey, scope] of options.scopes) {
        if (scope.closed || scope.meta.runGeneration !== instance.runGeneration) {
          continue;
        }
        const step = scope.meta;
        const { stepKey } = step;
        const existingRows = retrievedRows.filter(
          (row) =>
            row.stepKey === stepKey &&
            row.executionId === step.executionId &&
            row.epoch === step.epoch,
        );
        if (
          !existingRows.some(
            (row) =>
              row.actor === WORKFLOW_EVENT_ACTOR_SYSTEM &&
              isWorkflowStepStartedControlPayload(row.payload),
          )
        ) {
          appendRow({
            stepKey,
            executionId: step.executionId,
            epoch: step.epoch,
            sequence: nextSequence++,
            actor: WORKFLOW_EVENT_ACTOR_SYSTEM,
            payload: createWorkflowStepStartedControlPayload(),
          });
        }

        for (const eventId of step.eventConsumptions.keys()) {
          const scopeAlreadyAcknowledgedEvent = existingRows.some(
            (row) =>
              row.actor === WORKFLOW_EVENT_ACTOR_SYSTEM &&
              isWorkflowEventConsumedControlPayload(row.payload) &&
              row.payload.eventId === eventId,
          );
          if (scopeAlreadyAcknowledgedEvent) {
            continue;
          }

          const canonicalScope = !noncanonicalExecutionIds.has(step.executionId);
          if (canonicalScope && consumedEventIds.has(eventId)) {
            continue;
          }
          if (canonicalScope) {
            consumedEventIds.add(eventId);
          }
          appendRow({
            stepKey,
            executionId: step.executionId,
            epoch: step.epoch,
            sequence: nextSequence++,
            actor: WORKFLOW_EVENT_ACTOR_SYSTEM,
            payload: createWorkflowEventConsumedControlPayload(eventId),
          });
        }

        for (const payload of options.batch.outgoingByScope.get(scopeKey) ?? []) {
          appendRow({
            stepKey,
            executionId: step.executionId,
            epoch: step.epoch,
            sequence: nextSequence++,
            actor: WORKFLOW_EVENT_ACTOR_USER,
            payload,
          });
        }
      }

      return {
        retrievedRows,
        createdRows,
        noncanonicalExecutionIds,
        events,
        runGeneration: instance.runGeneration,
      };
    })
    .execute();

  const canonicalRows = [...result.retrievedRows, ...result.createdRows].filter(
    (row) => !result.noncanonicalExecutionIds.has(row.executionId),
  );
  const observedItems = result.createdRows
    .filter((row) => !result.noncanonicalExecutionIds.has(row.executionId))
    .map((row) => ({
      id: row.id,
      actor: row.actor,
      stepKey: row.stepKey,
      executionId: row.executionId,
      epoch: row.epoch,
      sequence: row.sequence,
      payload: row.payload as TOutEmission,
      createdAt: row.createdAt,
    }));

  // Only the current run's steps: a step of a replaced run consumes none of its events, even one
  // with the ID of an event that step consumed.
  const queuedConsumptionPredicates = [...options.scopes.values()]
    .filter((scope) => scope.meta.runGeneration === result.runGeneration)
    .map((scope) => scope.meta.isEventConsumptionQueued);
  const consumedEventIds = workflowEventConsumptionIds(canonicalRows);
  const pendingEvents = [...result.events]
    .filter(
      (event) =>
        !isSystemEventActor(event.actor) &&
        !event.consumedByStepKey &&
        !consumedEventIds.has(event.id.toString()) &&
        !queuedConsumptionPredicates.some((isQueued) => isQueued(event)),
    )
    .sort((a, b) => {
      const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
      return timeDiff !== 0 ? timeDiff : String(a.id).localeCompare(String(b.id));
    });

  return {
    observedItems,
    scopeDeliveries: [...options.scopes].flatMap(([scopeKey, scope]) => {
      if (
        scope.closed ||
        scope.meta.runGeneration !== result.runGeneration ||
        scope.meta.eventTypeCounts.size === 0
      ) {
        return [];
      }
      return pendingEvents.flatMap((event) =>
        scope.meta.eventTypeCounts.has(event.type)
          ? [
              {
                scopeKey,
                message: buildWorkflowStepEvent<TInEvent>(event, scope.meta),
                cursor: event.id.toString(),
              },
            ]
          : [],
      );
    }),
  };
};

const workflowEventConsumptionIds = (rows: readonly LogicalStepEmissionRow[]): Set<string> =>
  new Set(
    rows.flatMap((row) =>
      row.actor === WORKFLOW_EVENT_ACTOR_SYSTEM &&
      isWorkflowEventConsumedControlPayload(row.payload)
        ? [row.payload.eventId]
        : [],
    ),
  );

const buildWorkflowStepEvent = <TPayload>(
  event: WorkflowEventRecord,
  scope: StepEmissionScopeMeta,
): WorkflowStepEvent<TPayload> => ({
  id: event.id.toString(),
  type: event.type,
  payload: (event.payload ?? null) as Readonly<TPayload>,
  timestamp: event.createdAt,
  consume: () => {
    scope.queueEventConsumption(event, scope.stepKey);
  },
});
