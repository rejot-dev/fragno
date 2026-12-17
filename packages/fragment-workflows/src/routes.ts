import { z } from "zod";

import { defineRoutes } from "@fragno-dev/core";
import { decodeCursor, isUniqueConstraintError } from "@fragno-dev/db";

import {
  buildInstanceStatus,
  validateWorkflowParams,
  workflowsFragmentDefinition,
} from "./definition";
import { buildScopedInstanceRowId } from "./instance-ref";
import { pendingWaitEventTypes } from "./pending-waits";
import { workflowsSchema } from "./schema";
import {
  isTerminalStatus,
  WorkflowFailedStepNotRetryableError,
  WorkflowInstanceNotErroredError,
  WorkflowParamsInvalidError,
  type InstanceStatus,
  type WorkflowInstanceStatus,
  type WorkflowsRegistry,
} from "./workflow";

const identifierSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_][a-zA-Z0-9-_:]*$/);

const eventTypeSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_][a-zA-Z0-9-_.:]*$/);

const instanceStatusSchema = z.enum([
  "active",
  "paused",
  "errored",
  "terminated",
  "complete",
  "waiting",
]);

const listInstancesQuerySchema = z.object({
  status: instanceStatusSchema.optional(),
  remoteWorkflowName: identifierSchema.optional(),
  pageSize: z.coerce.number().min(1).max(100).catch(25),
  cursor: z.string().optional(),
});

const createInstanceSchema = z.object({
  id: identifierSchema.optional(),
  params: z.unknown().optional(),
  remoteWorkflowName: identifierSchema.optional(),
});

const restartOrCreateSchema = z.object({
  create: z.object({
    params: z.unknown().optional(),
    remoteWorkflowName: identifierSchema.optional(),
  }),
  restart: z.object({
    precondition: z.object({
      status: z.object({
        in: z.array(instanceStatusSchema).min(1),
      }),
      runGeneration: z.object({ equals: z.number().int().positive() }).optional(),
    }),
  }),
});

const createBatchSchema = z.object({
  remoteWorkflowName: identifierSchema.optional(),
  instances: z
    .array(
      z.object({
        id: identifierSchema,
        params: z.unknown().optional(),
      }),
    )
    .max(100),
});

const sendEventSchema = z.object({
  id: identifierSchema.optional(),
  type: eventTypeSchema,
  payload: z.unknown().optional(),
});

const retryFailedStepSchema = z.object({
  delayMs: z
    .number()
    .int()
    .min(0)
    .max(30 * 24 * 60 * 60 * 1000)
    .optional(),
});

const instanceStatusOutputSchema = z.object({
  status: instanceStatusSchema,
  runGeneration: z.number().int().positive(),
  error: z
    .object({
      name: z.string(),
      message: z.string(),
    })
    .optional(),
  output: z.unknown().optional(),
});

const restartOrCreateOutputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("created"),
    id: z.string(),
    details: instanceStatusOutputSchema,
  }),
  z.object({
    action: z.literal("restarted"),
    previousStatus: instanceStatusSchema,
    id: z.string(),
    details: instanceStatusOutputSchema,
  }),
  z.object({
    action: z.literal("unchanged"),
    observedStatus: instanceStatusSchema,
    id: z.string(),
    details: instanceStatusOutputSchema,
  }),
]);

const currentStepOutputSchema = z.object({
  stepKey: z.string(),
  parentStepKey: z.string().nullable(),
  depth: z.number(),
  name: z.string(),
  type: z.string(),
  status: z.string(),
  attempts: z.number(),
  maxAttempts: z.number(),
  timeoutMs: z.number().nullable(),
  nextRetryAt: z.date().nullable(),
  wakeAt: z.date().nullable(),
  waitEventType: z.string().nullable(),
  error: z
    .object({
      name: z.string(),
      message: z.string(),
    })
    .optional(),
});

const instanceMetaOutputSchema = z.object({
  workflowName: z.string(),
  remoteWorkflowName: z.string().optional(),
  runGeneration: z.number(),
  params: z.unknown(),
  createdAt: z.date(),
  updatedAt: z.date(),
  startedAt: z.date().nullable(),
  completedAt: z.date().nullable(),
  currentStep: currentStepOutputSchema.optional(),
});

const historyStepSchema = z.object({
  id: z.string(),
  stepKey: z.string(),
  parentStepKey: z.string().nullable(),
  depth: z.number(),
  name: z.string(),
  type: z.string(),
  status: z.string(),
  committedByExecutionId: z.string(),
  attempts: z.number(),
  maxAttempts: z.number(),
  timeoutMs: z.number().nullable(),
  nextRetryAt: z.date().nullable(),
  wakeAt: z.date().nullable(),
  waitEventType: z.string().nullable(),
  result: z.unknown().nullable(),
  error: z
    .object({
      name: z.string(),
      message: z.string(),
    })
    .optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const historyEventSchema = z.object({
  id: z.string(),
  type: z.string(),
  payload: z.unknown().nullable(),
  createdAt: z.date(),
  deliveredAt: z.date().nullable(),
  consumedByStepKey: z.string().nullable(),
});

const historyEmissionSchema = z.object({
  id: z.string(),
  stepKey: z.string(),
  executionId: z.string(),
  epoch: z.string(),
  sequence: z.number(),
  actor: z.string(),
  payload: z.unknown().nullable(),
  createdAt: z.date(),
});

const retryFailedStepOutputSchema = z.object({
  accepted: z.literal(true),
  instance: z.object({
    id: z.string(),
    details: instanceStatusOutputSchema,
  }),
  retry: z.object({
    stepKey: z.string(),
    attempts: z.number(),
    maxAttempts: z.number(),
    scheduledAt: z.date(),
  }),
});

type ErrorResponder<Code extends string = string> = (
  details: { message: string; code: Code },
  initOrStatus?: unknown,
  headers?: HeadersInit,
) => Response;

const getWorkflowNames = (registry: WorkflowsRegistry | undefined) =>
  Object.values(registry ?? {}).map((entry) => entry.name);

const parseCursor = (cursorParam: string | undefined) => {
  if (!cursorParam) {
    return undefined;
  }
  return decodeCursor(cursorParam);
};

const resolveInstanceStatus = (status: string): InstanceStatus["status"] => {
  const parsed = instanceStatusSchema.safeParse(status);
  if (!parsed.success) {
    throw new Error(`INSTANCE_STATUS_INVALID:${status}`);
  }
  return parsed.data;
};

export const workflowsRoutesFactory = defineRoutes(workflowsFragmentDefinition).create(
  ({ services, config, defineRoute }) => {
    const assertIdentifier = <Code extends string>(
      value: string,
      code: Code,
      error: ErrorResponder<Code>,
    ) => {
      if (!identifierSchema.safeParse(value).success) {
        return error({ message: "Invalid identifier", code }, 400);
      }
      return undefined;
    };

    const assertEventType = <Code extends string>(
      value: string,
      code: Code,
      error: ErrorResponder<Code>,
    ) => {
      if (!eventTypeSchema.safeParse(value).success) {
        return error({ message: "Invalid event type", code }, 400);
      }
      return undefined;
    };

    const handleServiceError = <Code extends string>(err: unknown, error: ErrorResponder<Code>) => {
      if (!(err instanceof Error)) {
        throw err;
      }

      if (err.message === "WORKFLOW_NOT_FOUND") {
        return error({ message: "Workflow not found", code: "WORKFLOW_NOT_FOUND" as Code }, 404);
      }

      if (err.message === "INSTANCE_NOT_FOUND") {
        return error({ message: "Instance not found", code: "INSTANCE_NOT_FOUND" as Code }, 404);
      }

      if (err.message === "INSTANCE_TERMINAL") {
        return error({ message: "Instance is terminal", code: "INSTANCE_TERMINAL" as Code }, 409);
      }

      if (err.message === "EVENT_ID_CONFLICT") {
        return error(
          { message: "Event id belongs to another instance", code: "EVENT_ID_CONFLICT" as Code },
          409,
        );
      }

      if (err instanceof WorkflowInstanceNotErroredError) {
        return error({ message: "Instance is not errored", code: err.code as Code }, 409);
      }

      if (err instanceof WorkflowFailedStepNotRetryableError) {
        return error(
          {
            message: "The failed top-level step cannot be retried",
            code: err.code as Code,
          },
          409,
        );
      }

      if (isUniqueConstraintError(err)) {
        return error(
          { message: "Instance already exists", code: "INSTANCE_ID_ALREADY_EXISTS" as Code },
          409,
        );
      }

      if (err.message === "WORKFLOW_REMOTE_HOST_INVALID") {
        return error(
          {
            message: "Workflow is not a remote workflow host",
            code: "WORKFLOW_REMOTE_HOST_INVALID" as Code,
          },
          400,
        );
      }

      if (err.message === "WORKFLOW_REMOTE_NAME_REQUIRED") {
        return error(
          {
            message: "Remote workflow name is required",
            code: "WORKFLOW_REMOTE_NAME_REQUIRED" as Code,
          },
          400,
        );
      }

      if (err.message === "WORKFLOW_PARAMS_INVALID") {
        return error(
          { message: "Invalid workflow params", code: "WORKFLOW_PARAMS_INVALID" as Code },
          400,
        );
      }

      throw err;
    };

    const workflowsByName = new Map(
      Object.values(config.workflows ?? {}).map((workflow) => [workflow.name, workflow]),
    );
    /**
     * Validates the params of the runs a route is asked to create, and prepares them as the
     * integrator asks; see `prepareCreationParams`.
     */
    const prepareCreation = async (workflowName: string, params: readonly unknown[]) => {
      const validated = await Promise.all(
        params.map((runParams) => validateWorkflowParams(workflowsByName, workflowName, runParams)),
      );
      const prepared = config.prepareCreationParams?.(workflowName, validated) ?? {
        params: validated,
        serviceCalls: () => [],
      };
      if (prepared.params.length !== params.length) {
        throw new Error(
          `prepareCreationParams returned ${prepared.params.length} params for ${params.length} runs.`,
        );
      }
      return prepared;
    };

    return [
      defineRoute({
        method: "GET",
        path: "/",
        outputSchema: z.object({
          workflows: z.array(z.object({ name: z.string() })),
        }),
        handler: async (_context, { json }) => {
          const workflows = getWorkflowNames(config.workflows).map((name) => ({ name }));
          return json({ workflows });
        },
      }),
      defineRoute({
        method: "GET",
        path: "/:workflowName/instances",
        queryParameters: ["status", "remoteWorkflowName", "pageSize", "cursor"],
        errorCodes: ["WORKFLOW_NOT_FOUND", "INVALID_CURSOR"],
        outputSchema: z.object({
          instances: z.array(
            z.object({
              id: z.string(),
              details: instanceStatusOutputSchema,
              createdAt: z.date(),
            }),
          ),
          nextCursor: z.string().optional(),
          hasNextPage: z.boolean(),
        }),
        handler: async function (context, { json, error }) {
          const { pathParams, query } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;

          const params = listInstancesQuerySchema.parse({
            status: query.get("status") || undefined,
            remoteWorkflowName: query.get("remoteWorkflowName") || undefined,
            pageSize: query.get("pageSize"),
            cursor: query.get("cursor") || undefined,
          });

          let cursor: ReturnType<typeof parseCursor>;
          try {
            cursor = parseCursor(params.cursor);
          } catch {
            return errorResponder({ message: "Invalid cursor", code: "INVALID_CURSOR" }, 400);
          }

          try {
            const result = await this.handlerTx()
              .withServiceCalls(() => [
                services.listInstances({
                  workflowName,
                  remoteWorkflowName: params.remoteWorkflowName,
                  status: params.status,
                  pageSize: params.pageSize,
                  cursor,
                }),
              ])
              .transform(({ serviceResult: [result] }) => result)
              .execute();

            return json({
              instances: result.instances,
              nextCursor: result.cursor?.encode(),
              hasNextPage: result.hasNextPage,
            });
          } catch (err) {
            return handleServiceError(err, errorResponder);
          }
        },
      }),
      defineRoute({
        method: "POST",
        path: "/:workflowName/instances",
        inputSchema: createInstanceSchema,
        outputSchema: z.object({
          id: z.string(),
          details: instanceStatusOutputSchema,
        }),
        errorCodes: [
          "WORKFLOW_NOT_FOUND",
          "INVALID_INSTANCE_ID",
          "INSTANCE_ID_ALREADY_EXISTS",
          "WORKFLOW_PARAMS_INVALID",
          "WORKFLOW_REMOTE_HOST_INVALID",
          "WORKFLOW_REMOTE_NAME_REQUIRED",
        ],
        handler: async function (context, { json, error }) {
          const { pathParams, input } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;
          const payload = await input.valid();

          if (payload.id) {
            const idError = assertIdentifier(payload.id, "INVALID_INSTANCE_ID", errorResponder);
            if (idError) {
              return idError;
            }
          }

          try {
            const creation = await prepareCreation(workflowName, [payload.params]);
            const [params] = creation.params;
            if (!payload.id) {
              const result = await this.handlerTx()
                .withServiceCalls(
                  () =>
                    [
                      services.createInstance(workflowName, {
                        params,
                        remoteWorkflowName: payload.remoteWorkflowName,
                      }),
                      ...creation.serviceCalls(),
                    ] as const,
                )
                .transform(({ serviceResult: [createdInstance] }) => createdInstance)
                .execute();

              return json(result);
            }

            const requestedInstanceId = payload.id;
            const result = await this.handlerTx()
              .retrieve(({ forSchema }) =>
                forSchema(workflowsSchema).findFirst("workflow_instance", (b) =>
                  b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                    eb.and(
                      eb("workflowName", "=", workflowName),
                      eb("instanceId", "=", requestedInstanceId),
                    ),
                  ),
                ),
              )
              .earlyReturn(({ retrieveResult: [existingInstance], control }) => {
                if (!existingInstance) {
                  return control.continue();
                }

                return control.return({
                  id: existingInstance.instanceId,
                  details: buildInstanceStatus(existingInstance),
                });
              })
              // Returning early skips the service calls' writes too.
              .withServiceCalls(
                () =>
                  [
                    services.createInstance(workflowName, {
                      id: requestedInstanceId,
                      params,
                      remoteWorkflowName: payload.remoteWorkflowName,
                    }),
                    ...creation.serviceCalls(),
                  ] as const,
              )
              .transform(({ serviceResult: [createdInstance] }) => createdInstance)
              .execute();

            return json(result);
          } catch (err) {
            return handleServiceError(err, errorResponder);
          }
        },
      }),
      defineRoute({
        method: "POST",
        path: "/:workflowName/instances/:instanceId/restart-or-create",
        inputSchema: restartOrCreateSchema,
        outputSchema: restartOrCreateOutputSchema,
        errorCodes: [
          "WORKFLOW_NOT_FOUND",
          "INVALID_INSTANCE_ID",
          "WORKFLOW_PARAMS_INVALID",
          "WORKFLOW_REMOTE_HOST_INVALID",
          "WORKFLOW_REMOTE_NAME_REQUIRED",
        ],
        handler: async function (context, { json, error }) {
          const { pathParams, input } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;
          const instanceId = pathParams.instanceId;
          const idError = assertIdentifier(instanceId, "INVALID_INSTANCE_ID", errorResponder);
          if (idError) {
            return idError;
          }

          try {
            const payload = await input.valid();
            // A run that exists keeps its params, so only a missing run needs them valid.
            const creation = await prepareCreation(workflowName, [payload.create.params]).then(
              (prepared) => ({ valid: true as const, ...prepared }),
              (rejection: unknown) => {
                if (!(rejection instanceof WorkflowParamsInvalidError)) {
                  throw rejection;
                }
                return { valid: false as const, rejection };
              },
            );
            const create = {
              params: creation.valid ? creation.params[0] : payload.create.params,
              remoteWorkflowName: payload.create.remoteWorkflowName,
            };
            const statuses = payload.restart.precondition.status.in as [
              WorkflowInstanceStatus,
              ...WorkflowInstanceStatus[],
            ];
            const result = await this.handlerTx()
              .retrieve(({ forSchema }) =>
                forSchema(workflowsSchema).findFirst("workflow_instance", (b) =>
                  b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                    eb.and(
                      eb("workflowName", "=", workflowName),
                      eb("instanceId", "=", instanceId),
                    ),
                  ),
                ),
              )
              .afterRetrieve((_uow, [existingInstance]) => {
                if (!existingInstance && !creation.valid) {
                  throw creation.rejection;
                }
              })
              .withServiceCalls(
                () =>
                  [
                    services.restartOrCreateInstance(workflowName, {
                      id: instanceId,
                      create,
                      restart: {
                        precondition: {
                          status: { in: statuses },
                          ...(payload.restart.precondition.runGeneration
                            ? { runGeneration: payload.restart.precondition.runGeneration }
                            : {}),
                        },
                      },
                    }),
                    ...(creation.valid ? creation.serviceCalls() : []),
                  ] as const,
              )
              .transform(({ serviceResult: [restartOrCreateResult] }) => restartOrCreateResult)
              .execute();

            return json(result);
          } catch (err) {
            return handleServiceError(err, errorResponder);
          }
        },
      }),
      defineRoute({
        method: "POST",
        path: "/:workflowName/instances/batch",
        inputSchema: createBatchSchema,
        outputSchema: z.object({
          instances: z.array(
            z.object({
              id: z.string(),
              details: instanceStatusOutputSchema,
            }),
          ),
        }),
        errorCodes: [
          "WORKFLOW_NOT_FOUND",
          "INVALID_INSTANCE_ID",
          "WORKFLOW_PARAMS_INVALID",
          "WORKFLOW_REMOTE_HOST_INVALID",
          "WORKFLOW_REMOTE_NAME_REQUIRED",
        ],
        handler: async function (context, { json, error }) {
          const { pathParams, input } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;
          const payload = await input.valid();

          for (const instance of payload.instances) {
            const idError = assertIdentifier(instance.id, "INVALID_INSTANCE_ID", errorResponder);
            if (idError) {
              return idError;
            }
          }

          if (payload.instances.length === 0) {
            return json({ instances: [] });
          }

          try {
            const creation = await prepareCreation(
              workflowName,
              payload.instances.map((instance) => instance.params),
            );
            const result = await this.handlerTx()
              .withServiceCalls(
                () =>
                  [
                    services.createBatch(
                      workflowName,
                      payload.instances.map((instance, index) => ({
                        id: instance.id,
                        params: creation.params[index],
                      })),
                      { remoteWorkflowName: payload.remoteWorkflowName },
                    ),
                    ...creation.serviceCalls(),
                  ] as const,
              )
              .transform(({ serviceResult: [result] }) => result)
              .execute();

            return json({ instances: result });
          } catch (err) {
            return handleServiceError(err, errorResponder);
          }
        },
      }),
      defineRoute({
        method: "GET",
        path: "/:workflowName/instances/:instanceId",
        outputSchema: z.object({
          id: z.string(),
          details: instanceStatusOutputSchema,
          meta: instanceMetaOutputSchema,
          /** The event types the run waits for; sending one of them lets it continue. */
          waitingFor: z.array(z.string()),
        }),
        errorCodes: ["WORKFLOW_NOT_FOUND", "INVALID_INSTANCE_ID", "INSTANCE_NOT_FOUND"],
        handler: async function (context, { json, error }) {
          const { pathParams } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;
          const instanceId = pathParams.instanceId;
          const idError = assertIdentifier(instanceId, "INVALID_INSTANCE_ID", errorResponder);
          if (idError) {
            return idError;
          }

          try {
            const { details, meta, currentStep, waitingFor } = await this.handlerTx()
              .retrieve(({ forSchema }) =>
                forSchema(workflowsSchema)
                  .findFirst("workflow_instance", (b) =>
                    b.whereIndex("idx_workflow_instance_workflowName_instanceId", (eb) =>
                      eb.and(
                        eb("workflowName", "=", workflowName),
                        eb("instanceId", "=", instanceId),
                      ),
                    ),
                  )
                  .find("workflow_step", (b) =>
                    b
                      .whereIndex("idx_workflow_step_instanceRef_createdAt", (eb) =>
                        eb("instanceRef", "=", buildScopedInstanceRowId(workflowName, instanceId)),
                      )
                      .orderByIndex("idx_workflow_step_instanceRef_createdAt", "asc"),
                  )
                  .find("workflow_event", (b) =>
                    b
                      .whereIndex("idx_workflow_event_instanceRef_createdAt", (eb) =>
                        eb("instanceRef", "=", buildScopedInstanceRowId(workflowName, instanceId)),
                      )
                      .orderByIndex("idx_workflow_event_instanceRef_createdAt", "asc"),
                  ),
              )
              .transformRetrieve(([instance, steps, events]) => {
                if (!instance) {
                  throw new Error("INSTANCE_NOT_FOUND");
                }

                const status = resolveInstanceStatus(instance.status);
                const error =
                  instance.errorName || instance.errorMessage
                    ? {
                        name: instance.errorName ?? "Error",
                        message: instance.errorMessage ?? "",
                      }
                    : undefined;
                const details = {
                  status,
                  runGeneration: instance.runGeneration,
                  error,
                  output: instance.output ?? undefined,
                };
                const meta = {
                  workflowName: instance.workflowName,
                  remoteWorkflowName: instance.remoteWorkflowName ?? undefined,
                  runGeneration: instance.runGeneration,
                  params: instance.params ?? {},
                  createdAt: instance.createdAt,
                  updatedAt: instance.updatedAt,
                  startedAt: instance.startedAt,
                  completedAt: instance.completedAt,
                };

                const latestStep = steps.at(-1);
                const currentStep = latestStep
                  ? {
                      stepKey: latestStep.stepKey,
                      parentStepKey: latestStep.parentStepKey,
                      depth: latestStep.depth,
                      name: latestStep.name,
                      type: latestStep.type,
                      status: latestStep.status,
                      attempts: latestStep.attempts,
                      maxAttempts: latestStep.maxAttempts,
                      timeoutMs: latestStep.timeoutMs,
                      nextRetryAt: latestStep.nextRetryAt,
                      wakeAt: latestStep.wakeAt,
                      waitEventType: latestStep.waitEventType,
                      error:
                        latestStep.errorName || latestStep.errorMessage
                          ? {
                              name: latestStep.errorName ?? "Error",
                              message: latestStep.errorMessage ?? "",
                            }
                          : undefined,
                    }
                  : undefined;

                // A finished run's leftover waits, such as a lost race's, take no events.
                const waitingFor = isTerminalStatus(status)
                  ? []
                  : pendingWaitEventTypes({ steps, events });

                return { details, meta, currentStep, waitingFor };
              })
              .execute();

            return json({ id: instanceId, details, meta: { ...meta, currentStep }, waitingFor });
          } catch (err) {
            return handleServiceError(err, errorResponder);
          }
        },
      }),
      defineRoute({
        method: "GET",
        path: "/:workflowName/instances/:instanceId/history",
        outputSchema: z.object({
          steps: z.array(historyStepSchema),
          events: z.array(historyEventSchema),
          emissions: z.array(historyEmissionSchema),
        }),
        errorCodes: ["WORKFLOW_NOT_FOUND", "INVALID_INSTANCE_ID", "INSTANCE_NOT_FOUND"],
        handler: async function (context, { json, error }) {
          const { pathParams } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;

          const instanceId = pathParams.instanceId;
          const idError = assertIdentifier(instanceId, "INVALID_INSTANCE_ID", errorResponder);
          if (idError) {
            return idError;
          }

          try {
            const result = await this.handlerTx()
              .withServiceCalls(() => [
                services.listHistory({
                  workflowName,
                  instanceId,
                }),
              ])
              .transform(({ serviceResult: [result] }) => result)
              .execute();

            return json({
              steps: result.steps,
              events: result.events,
              emissions: result.emissions,
            });
          } catch (err) {
            return handleServiceError(err, errorResponder);
          }
        },
      }),
      defineRoute({
        method: "POST",
        path: "/:workflowName/instances/:instanceId/retry-failed-step",
        inputSchema: retryFailedStepSchema,
        outputSchema: retryFailedStepOutputSchema,
        errorCodes: [
          "WORKFLOW_NOT_FOUND",
          "INVALID_INSTANCE_ID",
          "INSTANCE_NOT_FOUND",
          "INSTANCE_NOT_ERRORED",
          "FAILED_STEP_NOT_RETRYABLE",
        ],
        handler: async function (context, { json, error }) {
          const { pathParams, input } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;
          const payload = await input.valid();

          const instanceId = pathParams.instanceId;
          const idError = assertIdentifier(instanceId, "INVALID_INSTANCE_ID", errorResponder);
          if (idError) {
            return idError;
          }

          try {
            const result = await this.handlerTx()
              .withServiceCalls(() => [
                services.retryFailedStep(workflowName, instanceId, {
                  delayMs: payload.delayMs,
                }),
              ])
              .transform(({ serviceResult: [result] }) => result)
              .execute();
            return json(result);
          } catch (err) {
            return handleServiceError(err, errorResponder);
          }
        },
      }),
      defineRoute({
        method: "POST",
        path: "/:workflowName/instances/:instanceId/pause",
        outputSchema: z.object({ ok: z.literal(true) }),
        errorCodes: [
          "WORKFLOW_NOT_FOUND",
          "INVALID_INSTANCE_ID",
          "INSTANCE_NOT_FOUND",
          "INSTANCE_TERMINAL",
        ],
        handler: async function (context, { json, error }) {
          const { pathParams } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;

          const instanceId = pathParams.instanceId;
          const idError = assertIdentifier(instanceId, "INVALID_INSTANCE_ID", errorResponder);
          if (idError) {
            return idError;
          }

          try {
            await this.handlerTx()
              .withServiceCalls(() => [services.pauseInstance(workflowName, instanceId)])
              .execute();
            return json({ ok: true });
          } catch (err) {
            return handleServiceError(err, errorResponder);
          }
        },
      }),
      defineRoute({
        method: "POST",
        path: "/:workflowName/instances/:instanceId/resume",
        outputSchema: z.object({ ok: z.literal(true) }),
        errorCodes: [
          "WORKFLOW_NOT_FOUND",
          "INVALID_INSTANCE_ID",
          "INSTANCE_NOT_FOUND",
          "INSTANCE_TERMINAL",
        ],
        handler: async function (context, { json, error }) {
          const { pathParams } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;

          const instanceId = pathParams.instanceId;
          const idError = assertIdentifier(instanceId, "INVALID_INSTANCE_ID", errorResponder);
          if (idError) {
            return idError;
          }

          try {
            await this.handlerTx()
              .withServiceCalls(() => [services.resumeInstance(workflowName, instanceId)])
              .execute();
            return json({ ok: true });
          } catch (err) {
            return handleServiceError(err, errorResponder);
          }
        },
      }),
      defineRoute({
        method: "POST",
        path: "/:workflowName/instances/:instanceId/restart",
        outputSchema: z.object({ ok: z.literal(true) }),
        errorCodes: ["WORKFLOW_NOT_FOUND", "INVALID_INSTANCE_ID", "INSTANCE_NOT_FOUND"],
        handler: async function (context, { json, error }) {
          const { pathParams } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;

          const instanceId = pathParams.instanceId;
          const idError = assertIdentifier(instanceId, "INVALID_INSTANCE_ID", errorResponder);
          if (idError) {
            return idError;
          }

          try {
            await this.handlerTx()
              .withServiceCalls(() => [services.restartInstance(workflowName, instanceId)])
              .execute();
            return json({ ok: true });
          } catch (err) {
            return handleServiceError(err, errorResponder);
          }
        },
      }),
      defineRoute({
        method: "POST",
        path: "/:workflowName/instances/:instanceId/terminate",
        outputSchema: z.object({ ok: z.literal(true) }),
        errorCodes: [
          "WORKFLOW_NOT_FOUND",
          "INVALID_INSTANCE_ID",
          "INSTANCE_NOT_FOUND",
          "INSTANCE_TERMINAL",
        ],
        handler: async function (context, { json, error }) {
          const { pathParams } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;

          const instanceId = pathParams.instanceId;
          const idError = assertIdentifier(instanceId, "INVALID_INSTANCE_ID", errorResponder);
          if (idError) {
            return idError;
          }

          try {
            await this.handlerTx()
              .withServiceCalls(() => [services.terminateInstance(workflowName, instanceId)])
              .execute();
            return json({ ok: true });
          } catch (err) {
            return handleServiceError(err, errorResponder);
          }
        },
      }),
      defineRoute({
        method: "POST",
        path: "/:workflowName/instances/:instanceId/events",
        inputSchema: sendEventSchema,
        outputSchema: z.object({ accepted: z.literal(true) }),
        errorCodes: [
          "WORKFLOW_NOT_FOUND",
          "INVALID_INSTANCE_ID",
          "INVALID_EVENT_TYPE",
          "INSTANCE_NOT_FOUND",
          "INSTANCE_TERMINAL",
          "EVENT_ID_CONFLICT",
        ],
        handler: async function (context, { json, error }) {
          const { pathParams, input } = context;
          const errorResponder = error as ErrorResponder;
          const workflowName = pathParams.workflowName;
          const payload = await input.valid();

          const instanceId = pathParams.instanceId;
          const idError = assertIdentifier(instanceId, "INVALID_INSTANCE_ID", errorResponder);
          if (idError) {
            return idError;
          }

          const typeError = assertEventType(payload.type, "INVALID_EVENT_TYPE", errorResponder);
          if (typeError) {
            return typeError;
          }

          try {
            await this.handlerTx()
              .withServiceCalls(() => [
                services.sendEvent(workflowName, instanceId, {
                  id: payload.id,
                  type: payload.type,
                  payload: payload.payload,
                }),
              ])
              .execute();

            return json({ accepted: true });
          } catch (err) {
            if (payload.id && isUniqueConstraintError(err)) {
              return json({ accepted: true });
            }
            return handleServiceError(err, errorResponder);
          }
        },
      }),
    ];
  },
);
