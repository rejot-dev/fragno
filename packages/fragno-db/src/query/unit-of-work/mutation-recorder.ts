import type { DatabaseConstraintError } from "../../errors";
import { FragnoId, type AnySchema, type AnyTable } from "../../schema/create";
import { generateId } from "../../schema/generate-id";
import { dbInterval, dbNow, type DbInterval, type DbIntervalInput, type DbNow } from "../db-now";
import type { TableToInsertValues, TableToUpdateValues } from "../table-values";
import {
  buildCheckAbsentCondition,
  type CheckAbsentIndexName,
  type CheckAbsentIndexValues,
} from "./check-absent";

export interface UniqueConflictRetryContext {
  error: DatabaseConstraintError;
  operation: {
    type: "create" | "update";
    schema: string;
    namespace: string | null;
    table: string;
  };
}

export type UniqueConflictRetryDecider = (context: UniqueConflictRetryContext) => boolean;

export interface CreateOptions {
  /**
   * Decide whether a unique-constraint failure should be treated as an optimistic concurrency
   * conflict. The transaction's retrieval phase must resolve any accepted conflict on retry.
   */
  retryOnUniqueConflict?: UniqueConflictRetryDecider;
}

/**
 * What an update records in the outbox: the changed values, nothing, or a create of the whole row,
 * `row` as read with the update applied, for replicas that dropped the row.
 */
export type UpdateOutbox =
  | { kind: "update" }
  | { kind: "omit" }
  | { kind: "create"; row: Readonly<Record<string, unknown>> };

export type MutationOperation<
  TSchema extends AnySchema,
  TTable extends AnyTable = TSchema["tables"][keyof TSchema["tables"]],
> =
  | {
      type: "update";
      schema: TSchema;
      namespace?: string | null;
      table: TTable["name"];
      id: FragnoId | string;
      checkVersion: boolean;
      set: TableToUpdateValues<TTable>;
      outbox: UpdateOutbox;
      retryOnUniqueConflict?: UniqueConflictRetryDecider;
    }
  | {
      type: "create";
      schema: TSchema;
      namespace?: string | null;
      table: TTable["name"];
      values: TableToInsertValues<TTable>;
      generatedExternalId: string;
      retryOnUniqueConflict?: UniqueConflictRetryDecider;
    }
  | {
      type: "delete";
      schema: TSchema;
      namespace?: string | null;
      table: TTable["name"];
      id: FragnoId | string;
      checkVersion: boolean;
      omitOutbox?: boolean;
    }
  | {
      type: "delete-many";
      schema: TSchema;
      namespace?: string | null;
      table: TTable["name"];
      ids: readonly (FragnoId | string)[];
      checkVersion: boolean;
      omitOutbox: boolean;
    }
  | {
      type: "check";
      schema: TSchema;
      namespace?: string | null;
      table: TTable["name"];
      id: FragnoId;
    }
  | {
      type: "check-absent";
      schema: TSchema;
      namespace?: string | null;
      table: TTable["name"];
      indexName: string;
      values: Record<string, unknown>;
    };

export type RecordMutationOperation = (operation: MutationOperation<AnySchema>) => void;

/**
 * Records canonical mutation operations without owning transaction state or execution.
 */
export class MutationRecorder {
  readonly #record: RecordMutationOperation;

  constructor(record: RecordMutationOperation) {
    this.#record = record;
  }

  forSchema<TSchema extends AnySchema>(
    schema: TSchema,
    namespace?: string | null,
  ): SchemaMutationRecorder<TSchema> {
    return new SchemaMutationRecorder(schema, namespace, this.#record);
  }
}

/** The schema-bound mutation API shared by UnitOfWork and portable planners. */
export class SchemaMutationRecorder<TSchema extends AnySchema> {
  readonly #schema: TSchema;
  readonly #namespace: string | null | undefined;
  readonly #record: RecordMutationOperation;

  constructor(
    schema: TSchema,
    namespace: string | null | undefined,
    record: RecordMutationOperation,
  ) {
    this.#schema = schema;
    this.#namespace = namespace;
    this.#record = record;
  }

  now(): DbNow {
    return dbNow();
  }

  interval(input: DbIntervalInput): DbInterval {
    return dbInterval(input);
  }

  generateId(tableName: keyof TSchema["tables"] & string): FragnoId {
    return generateId(this.#schema, tableName);
  }

  create<TableName extends keyof TSchema["tables"] & string>(
    tableName: TableName,
    values: TableToInsertValues<TSchema["tables"][TableName]>,
    options: CreateOptions = {},
  ): FragnoId {
    const table = this.#schema.tables[tableName];
    if (!table) {
      throw new Error(`Table ${tableName} not found in schema`);
    }

    const idColumn = table.getIdColumn();
    const providedId = (values as Record<string, unknown>)[idColumn.name];
    let externalId: string;
    let recordedValues = values;

    if (providedId !== undefined) {
      externalId =
        typeof providedId === "object" && providedId !== null && "externalId" in providedId
          ? (providedId as FragnoId).externalId
          : (providedId as string);
    } else {
      const generatedId = idColumn.generateDefaultValue();
      if (generatedId === undefined) {
        throw new Error(
          `No ID value provided and ID column ${idColumn.name} has no default generator`,
        );
      }
      externalId = generatedId as string;
      recordedValues = {
        ...values,
        [idColumn.name]: externalId,
      };
    }

    this.#record({
      type: "create",
      schema: this.#schema,
      namespace: this.#namespace,
      table: tableName,
      values: recordedValues,
      generatedExternalId: externalId,
      ...(options.retryOnUniqueConflict
        ? { retryOnUniqueConflict: options.retryOnUniqueConflict }
        : {}),
    });

    return FragnoId.fromExternal(externalId, 0);
  }

  update<TableName extends keyof TSchema["tables"] & string>(
    tableName: TableName,
    id: FragnoId | string,
    buildUpdate: (
      builder: Omit<UpdateBuilder<TSchema["tables"][TableName]>, "build">,
    ) => Omit<UpdateBuilder<TSchema["tables"][TableName]>, "build"> | void,
  ): void {
    const builder = new UpdateBuilder<TSchema["tables"][TableName]>(tableName, id);
    buildUpdate(builder);
    const { id: operationId, checkVersion, retryOnUniqueConflict, set, outbox } = builder.build();

    this.#record({
      type: "update",
      schema: this.#schema,
      namespace: this.#namespace,
      table: tableName,
      id: operationId,
      checkVersion,
      set,
      outbox,
      ...(retryOnUniqueConflict ? { retryOnUniqueConflict } : {}),
    });
  }

  delete(
    tableName: keyof TSchema["tables"] & string,
    id: FragnoId | string,
    buildDelete?: (builder: Omit<DeleteBuilder, "build">) => Omit<DeleteBuilder, "build"> | void,
  ): void {
    const builder = new DeleteBuilder(tableName, id);
    buildDelete?.(builder);
    const { id: operationId, checkVersion, omitOutbox } = builder.build();

    this.#record({
      type: "delete",
      schema: this.#schema,
      namespace: this.#namespace,
      table: tableName,
      id: operationId,
      checkVersion,
      omitOutbox,
    });
  }

  /** Records one bounded bulk delete while preserving per-row optimistic concurrency checks. */
  deleteMany(
    tableName: keyof TSchema["tables"] & string,
    ids: readonly (FragnoId | string)[],
    buildDelete?: (
      builder: Omit<DeleteManyBuilder, "build">,
    ) => Omit<DeleteManyBuilder, "build"> | void,
  ): void {
    if (ids.length === 0) {
      return;
    }

    const copiedIds = [...ids];
    const externalIds = copiedIds.map((id) => (typeof id === "string" ? id : id.externalId));
    if (new Set(externalIds).size !== externalIds.length) {
      throw new Error(`Cannot delete duplicate IDs from table "${tableName}" in one bulk delete.`);
    }

    const builder = new DeleteManyBuilder(tableName, copiedIds);
    buildDelete?.(builder);
    const { checkVersion, omitOutbox } = builder.build();

    this.#record({
      type: "delete-many",
      schema: this.#schema,
      namespace: this.#namespace,
      table: tableName,
      ids: copiedIds,
      checkVersion,
      omitOutbox,
    });
  }

  check(tableName: keyof TSchema["tables"] & string, id: FragnoId): void {
    this.#record({
      type: "check",
      schema: this.#schema,
      namespace: this.#namespace,
      table: tableName,
      id,
    });
  }

  checkAbsent<
    TTableName extends keyof TSchema["tables"] & string,
    TIndexName extends CheckAbsentIndexName<TSchema["tables"][TTableName]>,
  >(
    tableName: TTableName,
    indexName: TIndexName,
    values: CheckAbsentIndexValues<TSchema["tables"][TTableName], TIndexName>,
  ): void {
    const { normalizedIndexName } = buildCheckAbsentCondition(
      this.#schema,
      tableName,
      indexName,
      values,
    );

    this.#record({
      type: "check-absent",
      schema: this.#schema,
      namespace: this.#namespace,
      table: tableName,
      indexName: normalizedIndexName,
      values: values,
    });
  }
}

export class UpdateBuilder<TTable extends AnyTable> {
  readonly #tableName: string;
  readonly #id: FragnoId | string;

  #checkVersion = false;
  #retryOnUniqueConflict?: UniqueConflictRetryDecider;
  #setValues?: TableToUpdateValues<TTable>;
  #outbox: UpdateOutbox = { kind: "update" };

  constructor(tableName: string, id: FragnoId | string) {
    this.#tableName = tableName;
    this.#id = id;
  }

  set(values: TableToUpdateValues<TTable>): this {
    this.#setValues = values;
    return this;
  }

  now(): DbNow {
    return dbNow();
  }

  interval(input: DbIntervalInput): DbInterval {
    return dbInterval(input);
  }

  check(): this {
    if (typeof this.#id === "string") {
      throw new Error(
        `Cannot use check() with a string ID on table "${this.#tableName}". ` +
          `Version checking requires a FragnoId with version information.`,
      );
    }
    this.#checkVersion = true;
    return this;
  }

  retryOnUniqueConflict(decide: UniqueConflictRetryDecider): this {
    this.#retryOnUniqueConflict = decide;
    return this;
  }

  /** Records nothing in the outbox, for a row replicas no longer hold or never need to see. */
  omitOutbox(): this {
    this.#outbox = { kind: "omit" };
    return this;
  }

  /**
   * Records the update in the outbox as a create of the whole row, `row` as read with the update
   * applied, so a replica that dropped the row holds it again; replicas apply a create to a row
   * they hold as an upsert. `row` must have every column. A replica resolves a reference when it
   * applies it, so no row that references this one may be in the outbox before it: use this only
   * for rows nothing synced references.
   *
   * Checks the row's version, as `check()` does: were the row changed or deleted since it was
   * read, the create would give replicas values, or a row, the database no longer has.
   */
  publishAsCreate(row: Readonly<Record<string, unknown>>): this {
    this.check();
    this.#outbox = { kind: "create", row };
    return this;
  }

  /** @internal */
  build(): {
    id: FragnoId | string;
    checkVersion: boolean;
    retryOnUniqueConflict?: UniqueConflictRetryDecider;
    set: TableToUpdateValues<TTable>;
    outbox: UpdateOutbox;
  } {
    if (!this.#setValues) {
      throw new Error(
        `Must specify values using .set() before finalizing update operation on table "${this.#tableName}"`,
      );
    }

    return {
      id: this.#id,
      checkVersion: this.#checkVersion,
      ...(this.#retryOnUniqueConflict
        ? { retryOnUniqueConflict: this.#retryOnUniqueConflict }
        : {}),
      set: this.#setValues,
      outbox: this.#outbox,
    };
  }
}

export class DeleteManyBuilder {
  readonly #tableName: string;
  readonly #ids: readonly (FragnoId | string)[];

  #checkVersion = false;
  #omitOutbox = false;

  constructor(tableName: string, ids: readonly (FragnoId | string)[]) {
    this.#tableName = tableName;
    this.#ids = ids;
  }

  check(): this {
    if (this.#ids.some((id) => typeof id === "string")) {
      throw new Error(
        `Cannot use check() with string IDs on table "${this.#tableName}". ` +
          `Version checking requires FragnoIds with version information.`,
      );
    }
    this.#checkVersion = true;
    return this;
  }

  /** Prevent these source deletions from producing ordinary outbox delete operations. */
  omitOutbox(): this {
    this.#omitOutbox = true;
    return this;
  }

  /** @internal */
  build(): { checkVersion: boolean; omitOutbox: boolean } {
    return {
      checkVersion: this.#checkVersion,
      omitOutbox: this.#omitOutbox,
    };
  }
}

export class DeleteBuilder {
  readonly #tableName: string;
  readonly #id: FragnoId | string;

  #checkVersion = false;
  #omitOutbox = false;

  constructor(tableName: string, id: FragnoId | string) {
    this.#tableName = tableName;
    this.#id = id;
  }

  check(): this {
    if (typeof this.#id === "string") {
      throw new Error(
        `Cannot use check() with a string ID on table "${this.#tableName}". ` +
          `Version checking requires a FragnoId with version information.`,
      );
    }
    this.#checkVersion = true;
    return this;
  }

  /** Prevent this source deletion from producing an ordinary outbox delete operation. */
  omitOutbox(): this {
    this.#omitOutbox = true;
    return this;
  }

  /** @internal */
  build(): {
    id: FragnoId | string;
    checkVersion: boolean;
    omitOutbox: boolean;
  } {
    return {
      id: this.#id,
      checkVersion: this.#checkVersion,
      omitOutbox: this.#omitOutbox,
    };
  }
}
