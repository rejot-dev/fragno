import type { FragnoInstantiatedFragment } from "@fragno-dev/core";

import type { DatabaseAdapter } from "./adapters/adapters";
import type {
  FragnoPublicConfigWithDatabase,
  ImplicitDatabaseDependencies,
  DatabaseHandlerContext,
} from "./db-fragment-definition-builder";
import { getSchemaVersionFromDatabase, internalSchema } from "./fragments/internal-fragment";
import { getInternalFragment } from "./internal/adapter-registry";
import type { CursorResult } from "./query/cursor";
import { Cursor } from "./query/cursor";
import {
  dbInterval,
  dbNow,
  type DbInterval,
  type DbIntervalInput,
  type DbNow,
} from "./query/db-now";

export type { DatabaseAdapter, CursorResult };
export { Cursor };
export { dbNow, dbInterval };
export type { DbNow, DbInterval, DbIntervalInput };
export {
  DatabaseError,
  DatabaseConstraintError,
  DatabaseTransactionError,
  isDatabaseError,
  isRetryableDatabaseError,
  isDatabaseConstraintError,
  isUniqueConstraintError,
  type DatabaseConstraintKind,
  type DatabaseConstraintErrorOptions,
  type DatabaseTransactionErrorOptions,
} from "./errors";
export { InMemoryAdapter, type InMemoryAdapterOptions } from "./adapters/in-memory";
export { internalSchema } from "./fragments/internal-fragment";
export { getInternalFragment } from "./internal/adapter-registry";
export {
  FragnoDatabase,
  fragnoDatabaseFakeSymbol,
  isFragnoDatabase,
  type CreateFragnoDatabaseDefinitionOptions,
} from "./fragno-database";

export const fragnoDatabaseLibraryVersion = "0.1" as const;

export {
  DatabaseFragmentDefinitionBuilder,
  type DbRoundtripGuardConfig,
  type FragmentOutboxOptions,
  type FragnoPublicConfigWithDatabase,
  type DatabaseFragmentContext,
  type DatabaseServiceContext,
  type DatabaseHandlerContext as DatabaseRequestContext,
  type DatabaseHandlerTx,
  type ImplicitDatabaseDependencies,
} from "./db-fragment-definition-builder";

export { withDatabase } from "./with-database";

export { decodeCursor, type CursorData } from "./query/cursor";
export type { QueryPolicyController } from "./query/query-policy";

export {
  createUnitOfWork,
  UnitOfWork,
  TypedUnitOfWork,
  type IUnitOfWork,
  type IUnitOfWorkRestricted,
  type UOWCompiler,
  type UOWExecutor,
  type UOWDecoder,
} from "./query/unit-of-work/unit-of-work";

export {
  type RetryPolicy,
  NoRetryPolicy,
  ExponentialBackoffRetryPolicy,
  LinearBackoffRetryPolicy,
} from "./query/unit-of-work/retry-policy";

export {
  ConcurrencyConflictError,
  // Builder pattern exports
  ServiceTxBuilder,
  HandlerTxBuilder,
  createServiceTxBuilder,
  createHandlerTxBuilder,
  serviceCalls,
  type TxResult,
  // Builder context types
  type HandlerTxContext,
  type ServiceBuilderMutateContext,
  type HandlerBuilderMutateContext,
  type BuilderTransformContextWithMutate,
  type BuilderTransformContextWithoutMutate,
  type ExtractServiceRetrieveResults,
  type ExtractServiceFinalResults,
} from "./query/unit-of-work/execute-unit-of-work";

export type { BoundServices } from "@fragno-dev/core";

export { internalFragmentDef } from "./fragments/internal-fragment";
export type { InternalFragmentInstance } from "./fragments/internal-fragment";
export type {
  OutboxConfig,
  OutboxEntry,
  OutboxPayload,
  OutboxOperation,
  OutboxMatch,
  OutboxMatchScalar,
  OutboxTruncateMatch,
  OutboxMutation,
  OutboxTruncateNotification,
  OutboxRefMap,
  OutboxTableSelection,
} from "./outbox/outbox";

export type {
  DefineDurableHookOptions,
  HookContext,
  HooksMap,
  HookFn,
  HookHandlerTx,
  HookPayload,
  TriggerHookOptions,
} from "./hooks/hooks";
export {
  defaultDurableHookRetryPolicy,
  type DurableHookRetryPolicy,
} from "./hooks/durable-hook-retry-policy";
export { defineSyncCommands } from "./sync/commands";
export type {
  DurableHookRecord,
  DurableHookStatus,
  DurableHooksAccessor,
  DurableHooksService,
} from "./durable-hooks";
export { getDurableHooksService } from "./durable-hooks";
export type {
  SubmitAppliedResponse,
  SubmitConflictReason,
  SubmitConflictResponse,
  SubmitRequest,
  SubmitResponse,
  SyncCommandDefinition,
  SyncCommandHandler,
  SyncCommandRegistry,
  SyncCommandTxFactory,
} from "./sync/types";

export type AnyFragnoInstantiatedDatabaseFragment = FragnoInstantiatedFragment<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ImplicitDatabaseDependencies<any>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any,
  DatabaseHandlerContext,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any,
  FragnoPublicConfigWithDatabase,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any
>;

/**
 * Helper function to run migrations for a database fragment.
 * Extracts the database adapter, schema, and namespace from the fragment and runs migrations.
 * This function:
 * 1. Ensures the internal settings fragment is migrated first
 * 2. Retrieves the current database version from the internal fragment
 * 3. Runs migration from current version to target version
 *
 * @param fragment - The instantiated fragment to run migrations for
 * @throws Error if the fragment doesn't have database support or the adapter doesn't support migrations
 *
 * @example
 * ```typescript
 * const fragment = instantiate(myFragmentDef)
 *   .withConfig({})
 *   .withRoutes([])
 *   .withOptions({ databaseAdapter: myAdapter })
 *   .build();
 *
 * await migrate(fragment);
 * ```
 */
export async function migrate(fragment: AnyFragnoInstantiatedDatabaseFragment): Promise<void> {
  const { deps } = fragment.$internal;
  const adapter = deps.databaseAdapter;

  // Check if adapter supports prepareMigrations
  if (!adapter.prepareMigrations) {
    throw new Error(
      "Database adapter does not support prepareMigrations. Please use an adapter that implements this method.",
    );
  }

  const schema = deps.schema;
  const namespace = deps.namespace ?? schema.name;

  // Step 1: Ensure the internal fragment (settings table) is migrated first
  const internalFragment = getInternalFragment(adapter);

  if (!(await adapter.isConnectionHealthy())) {
    throw new Error(
      "Database connection is not healthy. Please check your database connection and try again.",
    );
  }

  const internalDeps = internalFragment.$internal.deps;
  // Internal fragment uses databaseNamespace: null (no table suffix).
  // Version tracking uses empty string so the key is ".schema_version",
  // which matches both the legacy format and how the internal fragment was designed.
  const internalNamespace = internalDeps.namespace ?? "";

  const internalCurrentVersion = await getSchemaVersionFromDatabase(
    internalFragment,
    internalNamespace,
  );

  // Migrate internal fragment if needed
  if (internalCurrentVersion < internalSchema.version) {
    const internalMigrations = adapter.prepareMigrations(internalSchema, internalNamespace);
    await internalMigrations.execute(internalCurrentVersion, internalSchema.version);
  }

  // Step 2: Get current database version for this fragment's namespace
  const currentVersion = await getSchemaVersionFromDatabase(internalFragment, namespace);

  // Step 3: Run the migration from current version to target version
  const targetVersion = schema.version;

  if (currentVersion === targetVersion) {
    return;
  }

  if (currentVersion > targetVersion) {
    throw new Error(
      `Cannot migrate backwards: current version (${currentVersion}) > target version (${targetVersion})`,
    );
  }

  const migrations = adapter.prepareMigrations(schema, namespace);
  await migrations.execute(currentVersion, targetVersion);
}
