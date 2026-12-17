import superjson, { type SuperJSONResult } from "superjson";

import { FragmentDefinitionBuilder } from "@fragno-dev/core";
import type { InstantiatedFragmentFromDefinition } from "@fragno-dev/core";

import {
  DatabaseFragmentDefinitionBuilder,
  type DatabaseHandlerContext,
  type DatabaseRequestStorage,
  type DatabaseServiceContext,
  type FragnoPublicConfigWithDatabase,
  type ImplicitDatabaseDependencies,
} from "../db-fragment-definition-builder";
import { isHookStatus, type DurableHookPropagationContext, type HookStatus } from "../hooks/hooks";
import { assembleOutboxEntry } from "../outbox/assemble-outbox-entry";
import {
  encodeVersionstamp,
  versionstampToHex,
  type OutboxOperation,
  type OutboxRefMap,
} from "../outbox/outbox";
import type { OutboxObservationHub } from "../outbox/outbox-observation-hub";
import type { Cursor } from "../query/cursor";
import { dbNow, type DbNow } from "../query/db-now";
import { FragnoId } from "../schema/create";
import {
  internalSchema,
  SETTINGS_NAMESPACE,
  SETTINGS_TABLE_NAME,
} from "./internal-fragment.schema";
type AdapterRegistry = {
  outboxObservationHub: OutboxObservationHub;
  listSchemas: () => Array<{
    name: string;
    namespace: string | null;
    version: number;
    tables: string[];
  }>;
  listOutboxFragments: () => Array<{ name: string; mountRoute: string }>;
  isOutboxEnabled: () => boolean;
  resolveSyncCommand: (
    fragmentName: string,
    schemaName: string,
    commandName: string,
  ) => { command: unknown; namespace: string | null } | undefined;
};

export class SchemaRegistryCollisionError extends Error {
  readonly code = "SCHEMA_REGISTRY_COLLISION" as const;
  readonly namespaceKey: string;
  readonly existing: { name: string; namespace: string | null };
  readonly attempted: { name: string; namespace: string | null };

  constructor({
    namespaceKey,
    existing,
    attempted,
  }: {
    namespaceKey: string;
    existing: { name: string; namespace: string | null };
    attempted: { name: string; namespace: string | null };
  }) {
    super(
      `Schema namespace "${namespaceKey}" is already owned by "${existing.name}" (${existing.namespace ?? "null"}).`,
    );
    this.name = "SchemaRegistryCollisionError";
    this.namespaceKey = namespaceKey;
    this.existing = existing;
    this.attempted = attempted;
  }
}

export type InternalFragmentConfig = {
  registry?: AdapterRegistry;
};

export { internalSchema, SETTINGS_NAMESPACE, SETTINGS_TABLE_NAME };

const INTERNAL_SCHEMA_MIN_VERSION = 4;
if (internalSchema.version < INTERNAL_SCHEMA_MIN_VERSION) {
  // Keep the internal schema version monotonic after removing fragno_db_schemas.
  internalSchema.version = INTERNAL_SCHEMA_MIN_VERSION;
}

const describeHookStatusSource = (event: { id: FragnoId; hookName: string }) =>
  `fragno_hooks id=${event.id.externalId} hook=${event.hookName}`;

const coerceHookStatus = (status: string, context: string): HookStatus => {
  if (isHookStatus(status)) {
    return status;
  }
  throw new Error(`Invalid hook status from database (${context}): ${status}`);
};

function outboxVersionstampRangeEnd(
  afterVersionstamp: string | undefined,
  limit: number | undefined,
): string | undefined {
  if (limit === undefined) {
    return undefined;
  }

  const afterTransactionVersion = afterVersionstamp
    ? BigInt(`0x${afterVersionstamp.slice(0, 20)}`)
    : -1n;

  // Outbox versions are reserved contiguously, so a count-based page has a known inclusive end.
  return versionstampToHex(encodeVersionstamp(afterTransactionVersion + BigInt(limit), 0));
}

const mapHookRecord = <
  TEvent extends { id: FragnoId; hookName: string; status: string; propagationContext: unknown },
>(
  event: TEvent,
) => ({
  ...event,
  status: coerceHookStatus(event.status, describeHookStatusSource(event)),
  propagationContext: event.propagationContext as DurableHookPropagationContext | null,
});

/**
 * Whether `retryFailedHook` queues a hook again. `not_found` also covers a hook of another
 * namespace, which the caller may not touch.
 */
type DurableHookRetry =
  | { status: "retried"; hookId: FragnoId }
  | { status: "not_failed" }
  | { status: "not_found" };

/**
 * Whether `failHook` stopped a hook. `not_found` also covers a hook of another namespace, which the
 * caller may not touch.
 */
type DurableHookFailure =
  | { status: "failed"; hookId: FragnoId }
  | { status: "not_active" }
  | { status: "not_found" };

const DEFAULT_HOOKS_PAGE_SIZE = 50;
/** Every hook column but the payload, which can be large: pages list hooks to inspect them. */
const HOOK_PAGE_COLUMNS = [
  "id",
  "namespace",
  "hookName",
  "status",
  "attempts",
  "maxAttempts",
  "lastAttemptAt",
  "nextRetryAt",
  "error",
  "createdAt",
  "nonce",
  "propagationContext",
] as const;
/** Each claim deletes at most this many expired hooks, so a backlog drains across claims. */
const COMPLETED_HOOKS_DELETED_PER_CLAIM = 100;
/** Recorded on a hook claimed again as stuck, whose previous attempt never recorded an outcome. */
const STUCK_ATTEMPT_ERROR =
  "The previous attempt did not finish: its runtime stopped, or it ran past the stuck timeout.";

const resolveHookPageSize = (pageSize?: number): number => {
  if (typeof pageSize !== "number" || !Number.isInteger(pageSize) || pageSize <= 0) {
    return DEFAULT_HOOKS_PAGE_SIZE;
  }
  return pageSize;
};

// This uses DatabaseFragmentDefinitionBuilder directly
// to avoid circular dependency (it doesn't need to link to itself)
export const internalFragmentDef = new DatabaseFragmentDefinitionBuilder(
  new FragmentDefinitionBuilder<
    InternalFragmentConfig,
    FragnoPublicConfigWithDatabase,
    ImplicitDatabaseDependencies,
    {},
    {},
    {},
    {},
    DatabaseServiceContext<{}>,
    DatabaseHandlerContext,
    DatabaseRequestStorage
  >("$fragno-internal-fragment"),
  internalSchema,
)
  .providesService("settingsService", ({ defineService }) => {
    return defineService({
      /**
       * Get a setting by namespace and key.
       */
      get(namespace: string, key: string) {
        const fullKey = `${namespace}.${key}`;
        return this.serviceTx(internalSchema, { name: "internal.settings.get" })
          .retrieve((uow) =>
            uow.findFirst(SETTINGS_TABLE_NAME, (b) =>
              b.whereIndex("unique_key", (eb) => eb("key", "=", fullKey)),
            ),
          )
          .transformRetrieve(
            ([result]): { id: FragnoId; key: string; value: string } | undefined =>
              result ?? undefined,
          )
          .build();
      },

      /**
       * Set a setting value by namespace and key.
       */
      set(namespace: string, key: string, value: string) {
        const fullKey = `${namespace}.${key}`;
        return this.serviceTx(internalSchema, { name: "internal.settings.set" })
          .retrieve((uow) =>
            uow.findFirst(SETTINGS_TABLE_NAME, (b) =>
              b.whereIndex("unique_key", (eb) => eb("key", "=", fullKey)),
            ),
          )
          .transformRetrieve(([result]) => result)
          .mutate(({ uow, retrieveResult }) => {
            if (retrieveResult) {
              uow.update(SETTINGS_TABLE_NAME, retrieveResult.id, (b) => b.set({ value }).check());
            } else {
              uow.create(SETTINGS_TABLE_NAME, {
                key: fullKey,
                value,
              });
            }
          })
          .build();
      },

      /**
       * Read a setting or create it with the provided value in the same transaction.
       */
      getOrCreate(namespace: string, key: string, value: string) {
        const fullKey = `${namespace}.${key}`;
        return this.serviceTx(internalSchema, { name: "internal.settings.getOrCreate" })
          .retrieve((uow) =>
            uow.findFirst(SETTINGS_TABLE_NAME, (b) =>
              b.whereIndex("unique_key", (eb) => eb("key", "=", fullKey)),
            ),
          )
          .transformRetrieve(([result]) => result)
          .mutate(({ uow, retrieveResult }) => {
            if (!retrieveResult) {
              uow.create(
                SETTINGS_TABLE_NAME,
                { key: fullKey, value },
                { retryOnUniqueConflict: () => true },
              );
            }
          })
          .transform(({ retrieveResult }) => retrieveResult?.value ?? value)
          .build();
      },

      /**
       * Set a setting value only if it does not already exist.
       */
      setIfMissing(namespace: string, key: string, value: string) {
        const fullKey = `${namespace}.${key}`;
        return this.serviceTx(internalSchema, { name: "internal.settings.setIfMissing" })
          .retrieve((uow) =>
            uow.findFirst(SETTINGS_TABLE_NAME, (b) =>
              b.whereIndex("unique_key", (eb) => eb("key", "=", fullKey)),
            ),
          )
          .transformRetrieve(([result]) => result)
          .mutate(({ uow, retrieveResult }) => {
            if (retrieveResult) {
              return;
            }
            uow.create(SETTINGS_TABLE_NAME, {
              key: fullKey,
              value,
            });
          })
          .build();
      },

      /**
       * Delete a setting by ID.
       */
      delete(id: FragnoId) {
        return this.serviceTx(internalSchema, { name: "internal.settings.delete" })
          .mutate(({ uow }) => {
            uow.delete(SETTINGS_TABLE_NAME, id);
          })
          .build();
      },
    });
  })
  .providesService("hookService", ({ defineService }) => {
    return defineService({
      /**
       * Get pending hook events for processing.
       * Returns all pending events for the given namespace that are ready to be processed.
       */
      getPendingHookEvents(namespace: string) {
        const now = dbNow();
        return this.serviceTx(internalSchema, { name: "internal.hooks.getPending" })
          .retrieve((uow) =>
            uow.find("fragno_hooks", (b) =>
              b.whereIndex("idx_namespace_status_retry", (eb) =>
                eb.and(
                  eb("namespace", "=", namespace),
                  eb("status", "=", "pending"),
                  eb.or(eb.isNull("nextRetryAt"), eb("nextRetryAt", "<=", now)),
                ),
              ),
            ),
          )
          .transformRetrieve(([events]) => {
            return events.map((event) => ({
              id: event.id,
              hookName: event.hookName,
              payload: event.payload,
              status: coerceHookStatus(event.status, describeHookStatusSource(event)),
              attempts: event.attempts,
              maxAttempts: event.maxAttempts,
              lastAttemptAt: event.lastAttemptAt,
              nextRetryAt: event.nextRetryAt,
              createdAt: event.createdAt,
              idempotencyKey: event.nonce,
              propagationContext: event.propagationContext as DurableHookPropagationContext | null,
            }));
          })
          .build();
      },

      /**
       * Claim at most `limit` due hook events and mark them as processing atomically.
       * Stuck attempts are recovered before newly pending events consume the remaining capacity.
       * Completed hooks last attempted before `completedBefore` are deleted in the same
       * transaction, a batch at a time, so retention needs no scheduler of its own.
       */
      claimDueHookEvents(
        namespace: string,
        staleBefore: DbNow | null,
        limit: number,
        completedBefore: DbNow | null,
      ) {
        const now = dbNow();
        const stuckStatus = staleBefore ? "processing" : "__disabled__";
        const stuckBefore = staleBefore ?? now;
        // Sentinel to keep the query shape stable when retention is disabled.
        const expiredStatus = completedBefore ? "completed" : "__disabled__";
        const expiredBefore = completedBefore ?? now;

        return this.serviceTx(internalSchema, { name: "internal.hooks.claimDue" })
          .retrieve((uow) =>
            uow
              .forSchema(internalSchema)
              .find("fragno_hooks", (b) =>
                b
                  .whereIndex("idx_namespace_status_retry", (eb) =>
                    eb.and(
                      eb("namespace", "=", namespace),
                      eb("status", "=", "pending"),
                      eb.or(eb.isNull("nextRetryAt"), eb("nextRetryAt", "<=", now)),
                    ),
                  )
                  .pageSize(limit),
              )
              .find("fragno_hooks", (b) =>
                b
                  .whereIndex("idx_namespace_status_last_attempt", (eb) =>
                    eb.and(
                      eb("namespace", "=", namespace),
                      eb("status", "=", stuckStatus),
                      eb.or(eb.isNull("lastAttemptAt"), eb("lastAttemptAt", "<=", stuckBefore)),
                    ),
                  )
                  .pageSize(limit),
              )
              .find("fragno_hooks", (b) =>
                b
                  .whereIndex("idx_namespace_status_last_attempt", (eb) =>
                    eb.and(
                      eb("namespace", "=", namespace),
                      eb("status", "=", expiredStatus),
                      eb("lastAttemptAt", "<=", expiredBefore),
                    ),
                  )
                  .select(["id"])
                  .pageSize(COMPLETED_HOOKS_DELETED_PER_CLAIM),
              )
              .find("fragno_hooks", (b) =>
                b
                  .whereIndex("idx_namespace_status_retry", (eb) =>
                    eb.and(
                      eb("namespace", "=", namespace),
                      eb("status", "=", "pending"),
                      eb.isNotNull("nextRetryAt"),
                      eb("nextRetryAt", ">", now),
                    ),
                  )
                  .orderByIndex("idx_namespace_status_retry", "asc")
                  .pageSize(1)
                  .select(["nextRetryAt"]),
              ),
          )
          .transformRetrieve(([pendingEvents, stuckEvents, expiredEvents, laterEvents]) => {
            const toHookEvent = (event: (typeof pendingEvents)[number]) => ({
              id: event.id,
              hookName: event.hookName,
              payload: event.payload,
              status: coerceHookStatus(event.status, describeHookStatusSource(event)),
              attempts: event.attempts,
              maxAttempts: event.maxAttempts,
              idempotencyKey: event.nonce,
              propagationContext: event.propagationContext as DurableHookPropagationContext | null,
              lastAttemptAt: event.lastAttemptAt,
              nextRetryAt: event.nextRetryAt,
              createdAt: event.createdAt,
            });
            const selectedStuckEvents = stuckEvents.slice(0, limit).map(toHookEvent);
            // Each claim counts an attempt, so a stuck hook's count includes the attempt that never
            // finished. One out of attempts fails, instead of taking its runtime down again.
            const exhaustedStuckEvents = selectedStuckEvents.filter(
              (event) => event.attempts >= event.maxAttempts,
            );
            const reclaimedStuckEvents = selectedStuckEvents.filter(
              (event) => event.attempts < event.maxAttempts,
            );
            const selectedPendingEvents = pendingEvents
              .slice(0, Math.max(0, limit - reclaimedStuckEvents.length))
              .map(toHookEvent);

            return {
              claimedEvents: [
                ...reclaimedStuckEvents.map((event) => ({ kind: "stuck" as const, event })),
                ...selectedPendingEvents.map((event) => ({ kind: "pending" as const, event })),
              ],
              exhaustedEventIds: exhaustedStuckEvents.map((event) => event.id),
              expiredEventIds: expiredEvents.map((event) => event.id),
              pendingCount: selectedPendingEvents.length,
              nextDueAt: laterEvents[0]?.nextRetryAt ?? null,
              stuckEvents: selectedStuckEvents.map((event) => ({
                id: event.id,
                hookName: event.hookName,
                attempts: event.attempts,
                maxAttempts: event.maxAttempts,
                lastAttemptAt: event.lastAttemptAt,
                nextRetryAt: event.nextRetryAt,
              })),
            };
          })
          .mutate(({ uow, retrieveResult }) => {
            for (const claimedEvent of retrieveResult.claimedEvents) {
              uow.update("fragno_hooks", claimedEvent.event.id, (b) =>
                b
                  .set({
                    status: "processing",
                    attempts: claimedEvent.event.attempts + 1,
                    lastAttemptAt: now,
                    ...(claimedEvent.kind === "stuck"
                      ? { nextRetryAt: null, error: STUCK_ATTEMPT_ERROR }
                      : { nextRetryAt: claimedEvent.event.nextRetryAt }),
                  })
                  .check(),
              );
            }
            for (const exhaustedEventId of retrieveResult.exhaustedEventIds) {
              uow.update("fragno_hooks", exhaustedEventId, (b) =>
                b.set({ status: "failed", nextRetryAt: null, error: STUCK_ATTEMPT_ERROR }).check(),
              );
            }
            // Checked, because the delete matches external IDs: once a concurrent claim deletes an
            // expired hook, a trigger may reuse its explicit ID, and the replacement starts at a
            // lower version, so this claim conflicts and retries instead of deleting it. A
            // replacement that already failed an attempt is back at the expired hook's version and
            // would still be deleted; matching internal IDs would close that gap.
            uow.deleteMany("fragno_hooks", retrieveResult.expiredEventIds, (b) => b.check());
          })
          .transform(({ retrieveResult }) => ({
            events: retrieveResult.claimedEvents.map(({ event }) => ({
              ...event,
              status: "processing" as const,
              id: new FragnoId({
                externalId: event.id.externalId,
                internalId: event.id.internalId,
                version: event.id.version + 1,
              }),
            })),
            pendingCount: retrieveResult.pendingCount,
            stuckEvents: retrieveResult.stuckEvents,
            nextDueAt: retrieveResult.nextDueAt,
          }))
          .build();
      },

      /**
       * Get the earliest pending hook wake time for a namespace.
       * Optionally considers processing hooks becoming stale when timeoutMinutes is provided.
       */
      getNextHookWakeAt(namespace: string, timeoutMinutes?: number | false) {
        const timeoutMinutesValue =
          typeof timeoutMinutes === "number" && timeoutMinutes > 0 ? timeoutMinutes : 0;
        const includeProcessing = timeoutMinutesValue > 0;
        const now = dbNow();
        const timeoutMs = timeoutMinutesValue * 60_000;
        // Sentinel to keep query shape stable when processing checks are disabled.
        const processingStatus = includeProcessing ? "processing" : "__disabled__";
        const staleBefore = now.plus({ minutes: -timeoutMinutesValue });

        return this.serviceTx(internalSchema, { name: "internal.hooks.getNextWakeAt" })
          .retrieve((uow) =>
            uow
              .forSchema(internalSchema)
              .find("fragno_hooks", (b) =>
                b
                  .whereIndex("idx_namespace_status_retry", (eb) =>
                    eb.and(
                      eb("namespace", "=", namespace),
                      eb("status", "=", "pending"),
                      eb.or(eb.isNull("nextRetryAt"), eb("nextRetryAt", "<=", now)),
                    ),
                  )
                  .pageSize(1),
              )
              .find("fragno_hooks", (b) =>
                b
                  .whereIndex("idx_namespace_status_retry", (eb) =>
                    eb.and(
                      eb("namespace", "=", namespace),
                      eb("status", "=", "pending"),
                      eb.isNotNull("nextRetryAt"),
                      eb("nextRetryAt", ">", now),
                    ),
                  )
                  .orderByIndex("idx_namespace_status_retry", "asc")
                  .pageSize(1)
                  .select(["nextRetryAt"]),
              )
              .find("fragno_hooks", (b) =>
                b
                  .whereIndex("idx_namespace_status_last_attempt", (eb) =>
                    eb.and(
                      eb("namespace", "=", namespace),
                      eb("status", "=", processingStatus),
                      eb.or(eb.isNull("lastAttemptAt"), eb("lastAttemptAt", "<=", staleBefore)),
                    ),
                  )
                  .pageSize(1),
              )
              .find("fragno_hooks", (b) =>
                b
                  .whereIndex("idx_namespace_status_last_attempt", (eb) =>
                    eb.and(
                      eb("namespace", "=", namespace),
                      eb("status", "=", processingStatus),
                      eb.isNotNull("lastAttemptAt"),
                      eb("lastAttemptAt", ">", staleBefore),
                    ),
                  )
                  .orderByIndex("idx_namespace_status_last_attempt", "asc")
                  .pageSize(1)
                  .select(["lastAttemptAt"]),
              ),
          )
          .transformRetrieve(
            ([pendingImmediate, pendingNext, processingImmediate, processingNext]) => {
              const hasProcessingImmediate = includeProcessing && processingImmediate.length > 0;

              if (pendingImmediate.length > 0 || hasProcessingImmediate) {
                return new Date();
              }

              const pendingNextAt = pendingNext[0]?.nextRetryAt ?? null;
              let processingNextAt: Date | null = null;

              if (includeProcessing) {
                const lastAttemptAt = processingNext[0]?.lastAttemptAt;
                if (lastAttemptAt) {
                  processingNextAt = new Date(lastAttemptAt.getTime() + timeoutMs);
                }
              }

              if (!pendingNextAt) {
                return processingNextAt ?? null;
              }
              if (!processingNextAt) {
                return pendingNextAt;
              }
              return pendingNextAt <= processingNextAt ? pendingNextAt : processingNextAt;
            },
          )
          .build();
      },

      /**
       * Mark a hook event as processing (to prevent concurrent execution).
       */
      markHookProcessing(eventId: FragnoId) {
        return this.serviceTx(internalSchema, { name: "internal.hooks.markProcessing" })
          .mutate(({ uow }) => {
            uow.update("fragno_hooks", eventId, (b) =>
              b.set({ status: "processing", lastAttemptAt: dbNow() }).check(),
            );
          })
          .build();
      },

      /**
       * Queues a hook that failed for good again, with a fresh set of attempts. Its payload, creation
       * time, and propagation context stay as they were. Callers composing this see in their
       * mutate phase whether it will run again; only a failed hook of `namespace` does.
       */
      retryFailedHook(namespace: string, hookId: string) {
        return this.serviceTx(internalSchema, { name: "internal.hooks.retryFailed" })
          .retrieve((uow) =>
            uow.findFirst("fragno_hooks", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", hookId)),
            ),
          )
          .transformRetrieve(([hook]): DurableHookRetry => {
            if (!hook || hook.namespace !== namespace) {
              return { status: "not_found" };
            }
            return hook.status === "failed"
              ? { status: "retried", hookId: hook.id }
              : { status: "not_failed" };
          })
          .mutate(({ uow, retrieveResult: retry }): DurableHookRetry["status"] => {
            if (retry.status === "retried") {
              uow.update("fragno_hooks", retry.hookId, (b) =>
                b
                  .set({ status: "pending", attempts: 0, nextRetryAt: dbNow(), error: null })
                  .check(),
              );
              uow.markHookRequeued(namespace);
            }
            return retry.status;
          })
          .build();
      },

      /**
       * Stops a pending or processing hook for good, recording `error` as the reason, so it is not
       * claimed again until `retryFailedHook` queues it. An attempt still running loses: its outcome
       * is not recorded, while the hooks it was claimed with record theirs.
       */
      failHook(namespace: string, hookId: string, error: string) {
        return this.serviceTx(internalSchema, { name: "internal.hooks.fail" })
          .retrieve((uow) =>
            uow.findFirst("fragno_hooks", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", hookId)),
            ),
          )
          .transformRetrieve(([hook]): DurableHookFailure => {
            if (!hook || hook.namespace !== namespace) {
              return { status: "not_found" };
            }
            return hook.status === "pending" || hook.status === "processing"
              ? { status: "failed", hookId: hook.id }
              : { status: "not_active" };
          })
          .mutate(({ uow, retrieveResult: failure }): DurableHookFailure["status"] => {
            if (failure.status === "failed") {
              uow.update("fragno_hooks", failure.hookId, (b) =>
                b.set({ status: "failed", nextRetryAt: null, error }).check(),
              );
            }
            return failure.status;
          })
          .build();
      },

      /**
       * Get a hook event by ID (for testing/verification purposes).
       */
      getHookById(eventId: FragnoId) {
        return this.serviceTx(internalSchema, { name: "internal.hooks.getById" })
          .retrieve((uow) =>
            uow.findFirst("fragno_hooks", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", eventId)),
            ),
          )
          .transformRetrieve(([result]) => (result ? mapHookRecord(result) : undefined))
          .build();
      },

      /**
       * Get hook events for a namespace in newest-first order with pagination, without their
       * payloads; `getHookById` reads one with its payload.
       */
      getHooksByNamespacePage(
        namespace: string,
        options: { cursor?: Cursor | string; pageSize?: number } = {},
      ) {
        const pageSize = resolveHookPageSize(options.pageSize);

        return this.serviceTx(internalSchema, { name: "internal.hooks.listPage" })
          .retrieve((uow) =>
            uow.findWithCursor("fragno_hooks", (b) => {
              const query = b
                .whereIndex("idx_namespace_created_at", (eb) => eb("namespace", "=", namespace))
                .orderByIndex("idx_namespace_created_at", "desc")
                .select(HOOK_PAGE_COLUMNS)
                .pageSize(pageSize);

              return options.cursor ? query.after(options.cursor) : query;
            }),
          )
          .transformRetrieve(([page]) => ({
            items: page.items.map(mapHookRecord),
            cursor: page.cursor,
            hasNextPage: page.hasNextPage,
          }))
          .build();
      },

      /**
       * Get hook events of one status for a namespace, most recently attempted first, with
       * pagination, without their payloads; `getHookById` reads one with its payload.
       */
      getHooksByStatusPage(
        namespace: string,
        status: HookStatus,
        options: { cursor?: Cursor | string; pageSize?: number } = {},
      ) {
        const pageSize = resolveHookPageSize(options.pageSize);

        return this.serviceTx(internalSchema, { name: "internal.hooks.listStatusPage" })
          .retrieve((uow) =>
            uow.findWithCursor("fragno_hooks", (b) => {
              const query = b
                .whereIndex("idx_namespace_status_last_attempt", (eb) =>
                  eb.and(eb("namespace", "=", namespace), eb("status", "=", status)),
                )
                .orderByIndex("idx_namespace_status_last_attempt", "desc")
                .select(HOOK_PAGE_COLUMNS)
                .pageSize(pageSize);

              return options.cursor ? query.after(options.cursor) : query;
            }),
          )
          .transformRetrieve(([page]) => ({
            items: page.items.map(mapHookRecord),
            cursor: page.cursor,
            hasNextPage: page.hasNextPage,
          }))
          .build();
      },

      /**
       * Get all hook events for a namespace (for testing/verification purposes).
       */
      getHooksByNamespace(namespace: string) {
        return this.serviceTx(internalSchema, { name: "internal.hooks.listByNamespace" })
          .retrieve((uow) =>
            uow.find("fragno_hooks", (b) =>
              b.whereIndex("idx_namespace_status_retry", (eb) => eb("namespace", "=", namespace)),
            ),
          )
          .transformRetrieve(([events]) => events.map(mapHookRecord))
          .build();
      },
    });
  })
  .providesService("outboxService", ({ defineService }) => {
    return defineService({
      latestVersionstamp() {
        return this.serviceTx(internalSchema, { name: "internal.outbox.latestVersionstamp" })
          .retrieve((uow) =>
            uow.findFirst("fragno_db_outbox", (b) =>
              b
                .whereIndex("idx_outbox_versionstamp")
                .orderByIndex("idx_outbox_versionstamp", "desc")
                .select(["versionstamp"]),
            ),
          )
          .transformRetrieve(([entry]) => entry?.versionstamp ?? null)
          .build();
      },

      /**
       * List outbox entries ordered by versionstamp (ascending).
       */
      list({ afterVersionstamp, limit }: { afterVersionstamp?: string; limit?: number } = {}) {
        const afterValue = afterVersionstamp?.toLowerCase();
        const rangeEnd = outboxVersionstampRangeEnd(afterValue, limit);

        return this.serviceTx(internalSchema, { name: "internal.outbox.list" })
          .retrieve((uow) =>
            uow
              .find("fragno_db_outbox", (b) => {
                let builder = afterValue
                  ? b.whereIndex("idx_outbox_versionstamp", (eb) =>
                      eb("versionstamp", ">", afterValue),
                    )
                  : b.whereIndex("idx_outbox_versionstamp");

                builder = builder.orderByIndex("idx_outbox_versionstamp", "asc");
                if (limit !== undefined) {
                  builder = builder.pageSize(limit);
                }

                return builder;
              })
              .find("fragno_db_outbox_mutations", (b) => {
                const builder =
                  afterValue && rangeEnd
                    ? b.whereIndex("idx_outbox_mutations_entry_order", (eb) =>
                        eb.and(
                          eb("entryVersionstamp", ">", afterValue),
                          eb("entryVersionstamp", "<=", rangeEnd),
                        ),
                      )
                    : afterValue
                      ? b.whereIndex("idx_outbox_mutations_entry_order", (eb) =>
                          eb("entryVersionstamp", ">", afterValue),
                        )
                      : rangeEnd
                        ? b.whereIndex("idx_outbox_mutations_entry_order", (eb) =>
                            eb("entryVersionstamp", "<=", rangeEnd),
                          )
                        : b.whereIndex("idx_outbox_mutations_entry_order");

                return builder
                  .orderByIndex("idx_outbox_mutations_entry_order", "asc")
                  .select(["entryVersionstamp", "payload"]);
              }),
          )
          .transformRetrieve(([entries, mutationRows]) => {
            let mutationIndex = 0;

            return entries.map((entry) => {
              const operations: OutboxOperation[] = [];
              while (mutationIndex < mutationRows.length) {
                const mutation = mutationRows[mutationIndex];
                if (!mutation || mutation.entryVersionstamp !== entry.versionstamp) {
                  break;
                }

                operations.push(
                  superjson.deserialize<OutboxOperation>(mutation.payload as SuperJSONResult),
                );
                mutationIndex += 1;
              }

              return assembleOutboxEntry(
                { ...entry, refMap: entry.refMap as OutboxRefMap | null },
                operations,
              );
            });
          })
          .build();
      },
    });
  })
  .build();

/**
 * Type representing an instantiated internal fragment.
 * This is the fragment that manages Fragno's internal settings table.
 */
export type InternalFragmentInstance = InstantiatedFragmentFromDefinition<
  typeof internalFragmentDef
>;

export async function getSchemaVersionFromDatabase(
  fragment: InternalFragmentInstance,
  namespace: string,
): Promise<number> {
  try {
    const readSchemaVersion = async (targetNamespace: string): Promise<number | undefined> => {
      const setting = await fragment.inContext(async function () {
        return await this.handlerTx({ name: "internal.settings.getSchemaVersion" })
          .withServiceCalls(
            () =>
              [fragment.services.settingsService.get(targetNamespace, "schema_version")] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });
      if (!setting) {
        return undefined;
      }
      const parsed = parseInt(setting.value, 10);
      return Number.isNaN(parsed) ? undefined : parsed;
    };

    const primary = await readSchemaVersion(namespace);
    if (primary !== undefined) {
      return primary;
    }

    // Back-compat: some installs stored internal schema version under a different namespace.
    // Check the alternate key (empty string ↔ schema name) so we find the version either way.
    const legacyNamespace =
      namespace === "" ? internalSchema.name : namespace === internalSchema.name ? "" : null;
    if (legacyNamespace !== null) {
      const legacy = await readSchemaVersion(legacyNamespace);
      if (legacy !== undefined) {
        return legacy;
      }
    }

    return 0;
  } catch {
    return 0;
  }
}
