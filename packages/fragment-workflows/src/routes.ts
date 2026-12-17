import { z } from "zod";

import { defineRoutes } from "@fragno-dev/core";
import { decodeCursor, isUniqueConstraintError } from "@fragno-dev/db";

import {
  buildInstanceStatus,
  validateWorkflowParams,
  workflowsFragmentDefinition,
} from "./definition";
import { workflowsSchema } from "./schema";
import {
  WorkflowParamsInvalidError,
  WorkflowServiceError,
  type WorkflowInstanceStatus,
  type WorkflowServiceErrorCode,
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

type ErrorResponder = (
  details: { message: string; code: string },
  initOrStatus?: unknown,
  headers?: HeadersInit,
) => Response;

/** How a route answers each service error: its status, and what it says. */
const SERVICE_ERRORS = {
  WORKFLOW_NOT_FOUND: [404, "Workflow not found"],
  INSTANCE_NOT_FOUND: [404, "Instance not found"],
  INSTANCE_TERMINAL: [409, "Instance is terminal"],
  EVENT_ID_CONFLICT: [409, "Event id belongs to another instance"],
  INSTANCE_NOT_ERRORED: [409, "Instance is not errored"],
  FAILED_STEP_NOT_RETRYABLE: [409, "The failed top-level step cannot be retried"],
  WORKFLOW_REMOTE_HOST_INVALID: [400, "Workflow is not a remote workflow host"],
  WORKFLOW_REMOTE_NAME_REQUIRED: [400, "Remote workflow name is required"],
  WORKFLOW_PARAMS_INVALID: [400, "Invalid workflow params"],
} as const satisfies Record<WorkflowServiceErrorCode, readonly [status: number, message: string]>;

/** Runs a route's work, answering service errors by their codes; any other error propagates. */
async function answering(error: unknown, run: () => Promise<Response>): Promise<Response> {
  const respond = error as ErrorResponder;
  try {
    return await run();
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return respond(
        { message: "Instance already exists", code: "INSTANCE_ID_ALREADY_EXISTS" },
        409,
      );
    }
    if (!(err instanceof WorkflowServiceError)) {
      throw err;
    }
    // `instanceof` narrows to the class with `any` for its code.
    const code: WorkflowServiceErrorCode = err.code;
    const [status, message] = SERVICE_ERRORS[code];
    return respond({ message, code }, status);
  }
}

/** As `answering`, for a route of one instance, whose ID must be valid. */
async function answeringForInstance(
  instanceId: string,
  error: unknown,
  run: () => Promise<Response>,
): Promise<Response> {
  if (!identifierSchema.safeParse(instanceId).success) {
    return (error as ErrorResponder)(
      { message: "Invalid identifier", code: "INVALID_INSTANCE_ID" },
      400,
    );
  }
  return await answering(error, run);
}

export const workflowsRoutesFactory = defineRoutes(workflowsFragmentDefinition).create(
  ({ services, config, deps, defineRoute }) => {
    /**
     * Validates the params of the runs a route is asked to create, and prepares them as the
     * integrator asks; see `prepareCreationParams`.
     */
    const prepareCreation = async (workflowName: string, params: readonly unknown[]) => {
      const validated = await Promise.all(
        params.map((runParams) =>
          validateWorkflowParams(deps.workflowsByName, workflowName, runParams),
        ),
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
          return json({ workflows: Array.from(deps.workflowsByName.keys(), (name) => ({ name })) });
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
        handler: async function ({ pathParams, query }, { json, error }) {
          const params = listInstancesQuerySchema.parse({
            status: query.get("status") || undefined,
            remoteWorkflowName: query.get("remoteWorkflowName") || undefined,
            pageSize: query.get("pageSize"),
            cursor: query.get("cursor") || undefined,
          });

          let cursor: ReturnType<typeof decodeCursor> | undefined;
          try {
            cursor = params.cursor ? decodeCursor(params.cursor) : undefined;
          } catch {
            return error({ message: "Invalid cursor", code: "INVALID_CURSOR" }, 400);
          }

          return await answering(error, async () => {
            const result = await this.handlerTx()
              .withServiceCalls(() => [
                services.listInstances({
                  workflowName: pathParams.workflowName,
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
          });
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
          "INSTANCE_ID_ALREADY_EXISTS",
          "WORKFLOW_PARAMS_INVALID",
          "WORKFLOW_REMOTE_HOST_INVALID",
          "WORKFLOW_REMOTE_NAME_REQUIRED",
        ],
        handler: async function ({ pathParams, input }, { json, error }) {
          const { workflowName } = pathParams;
          const payload = await input.valid();

          return await answering(error, async () => {
            const creation = await prepareCreation(workflowName, [payload.params]);
            const serviceCalls = () =>
              [
                services.createInstance(workflowName, {
                  id: payload.id,
                  params: creation.params[0],
                  remoteWorkflowName: payload.remoteWorkflowName,
                }),
                ...creation.serviceCalls(),
              ] as const;
            const requestedInstanceId = payload.id;
            if (!requestedInstanceId) {
              return json(
                await this.handlerTx()
                  .withServiceCalls(serviceCalls)
                  .transform(({ serviceResult: [created] }) => created)
                  .execute(),
              );
            }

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
              .earlyReturn(({ retrieveResult: [existingInstance], control }) =>
                existingInstance
                  ? control.return({
                      id: existingInstance.instanceId,
                      details: buildInstanceStatus(existingInstance),
                    })
                  : control.continue(),
              )
              // Returning early skips the service calls' writes too.
              .withServiceCalls(serviceCalls)
              .transform(({ serviceResult: [created] }) => created)
              .execute();
            return json(result);
          });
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
        handler: async function ({ pathParams, input }, { json, error }) {
          const { workflowName, instanceId } = pathParams;
          return await answeringForInstance(instanceId, error, async () => {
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
                      create: {
                        params: creation.valid ? creation.params[0] : payload.create.params,
                        remoteWorkflowName: payload.create.remoteWorkflowName,
                      },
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
          });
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
          "WORKFLOW_PARAMS_INVALID",
          "WORKFLOW_REMOTE_HOST_INVALID",
          "WORKFLOW_REMOTE_NAME_REQUIRED",
        ],
        handler: async function ({ pathParams, input }, { json, error }) {
          const { workflowName } = pathParams;
          const payload = await input.valid();
          if (payload.instances.length === 0) {
            return json({ instances: [] });
          }

          return await answering(error, async () => {
            const creation = await prepareCreation(
              workflowName,
              payload.instances.map((instance) => instance.params),
            );
            const instances = await this.handlerTx()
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
              .transform(({ serviceResult: [created] }) => created)
              .execute();
            return json({ instances });
          });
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
        handler: async function ({ pathParams }, { json, error }) {
          const { workflowName, instanceId } = pathParams;
          return await answeringForInstance(instanceId, error, async () => {
            const instance = await this.handlerTx()
              .withServiceCalls(() => [services.getInstance(workflowName, instanceId)])
              .transform(({ serviceResult: [result] }) => result)
              .execute();
            return json(instance);
          });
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
        handler: async function ({ pathParams }, { json, error }) {
          const { workflowName, instanceId } = pathParams;
          return await answeringForInstance(instanceId, error, async () => {
            const history = await this.handlerTx()
              .withServiceCalls(() => [services.listHistory({ workflowName, instanceId })])
              .transform(({ serviceResult: [result] }) => result)
              .execute();
            return json(history);
          });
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
        handler: async function ({ pathParams, input }, { json, error }) {
          const { workflowName, instanceId } = pathParams;
          const payload = await input.valid();
          return await answeringForInstance(instanceId, error, async () => {
            const result = await this.handlerTx()
              .withServiceCalls(() => [
                services.retryFailedStep(workflowName, instanceId, { delayMs: payload.delayMs }),
              ])
              .transform(({ serviceResult: [retried] }) => retried)
              .execute();
            return json(result);
          });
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
        handler: async function ({ pathParams }, { json, error }) {
          const { workflowName, instanceId } = pathParams;
          return await answeringForInstance(instanceId, error, async () => {
            await this.handlerTx()
              .withServiceCalls(() => [services.pauseInstance(workflowName, instanceId)])
              .execute();
            return json({ ok: true });
          });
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
        handler: async function ({ pathParams }, { json, error }) {
          const { workflowName, instanceId } = pathParams;
          return await answeringForInstance(instanceId, error, async () => {
            await this.handlerTx()
              .withServiceCalls(() => [services.resumeInstance(workflowName, instanceId)])
              .execute();
            return json({ ok: true });
          });
        },
      }),
      defineRoute({
        method: "POST",
        path: "/:workflowName/instances/:instanceId/restart",
        outputSchema: z.object({ ok: z.literal(true) }),
        errorCodes: ["WORKFLOW_NOT_FOUND", "INVALID_INSTANCE_ID", "INSTANCE_NOT_FOUND"],
        handler: async function ({ pathParams }, { json, error }) {
          const { workflowName, instanceId } = pathParams;
          return await answeringForInstance(instanceId, error, async () => {
            await this.handlerTx()
              .withServiceCalls(() => [services.restartInstance(workflowName, instanceId)])
              .execute();
            return json({ ok: true });
          });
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
        handler: async function ({ pathParams }, { json, error }) {
          const { workflowName, instanceId } = pathParams;
          return await answeringForInstance(instanceId, error, async () => {
            await this.handlerTx()
              .withServiceCalls(() => [services.terminateInstance(workflowName, instanceId)])
              .execute();
            return json({ ok: true });
          });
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
          "INSTANCE_NOT_FOUND",
          "INSTANCE_TERMINAL",
          "EVENT_ID_CONFLICT",
        ],
        handler: async function ({ pathParams, input }, { json, error }) {
          const { workflowName, instanceId } = pathParams;
          const payload = await input.valid();
          return await answeringForInstance(instanceId, error, async () => {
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
            } catch (err) {
              // A concurrent delivery of the same event inserted it first.
              if (!(payload.id && isUniqueConstraintError(err))) {
                throw err;
              }
            }
            return json({ accepted: true });
          });
        },
      }),
    ];
  },
);
