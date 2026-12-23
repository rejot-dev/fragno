import { internalSchema } from "../fragments/internal-fragment.schema";
import { dbNow, getDbNowOffsetMs, isDbNow } from "../query/db-now";
import type { MutationOperation } from "../query/unit-of-work/mutation-recorder";
import type { AnySchema, AnyTable } from "../schema/create";
import { FragnoId, FragnoReference, getTableForeignKey } from "../schema/create";
import type {
  OutboxOperation,
  OutboxPayload,
  OutboxRefLookup,
  OutboxTruncateNotificationDraft,
} from "./outbox";
import { encodeVersionstamp, versionstampToHex } from "./outbox";

const INTERNAL_TABLE_NAMES = new Set(Object.keys(internalSchema.tables));

type OutboxOperationDraft = OutboxOperation extends infer T
  ? T extends OutboxOperation
    ? Omit<T, "versionstamp"> & { versionstamp?: string }
    : never
  : never;

export type OutboxPlan = {
  drafts: OutboxOperationDraft[];
  lookups: OutboxRefLookup[];
};

export function buildOutboxPlan(
  operations: MutationOperation<AnySchema>[],
  notifications: readonly OutboxTruncateNotificationDraft[] = [],
): OutboxPlan {
  const drafts: OutboxOperationDraft[] = [];
  const lookups: OutboxRefLookup[] = [];

  for (const op of operations) {
    if (op.type === "check" || op.type === "check-absent") {
      continue;
    }

    if (isInternalMutation(op)) {
      continue;
    }

    const table = getTable(op.schema, op.table);
    const schemaName = op.namespace ?? "";
    const namespace = op.namespace ? op.namespace : undefined;
    const mutationIndex = drafts.length;

    if (op.type === "create") {
      drafts.push({
        op: "create",
        schema: schemaName,
        namespace,
        table: op.table,
        externalId: op.generatedExternalId,
        values: encodeOutboxCreateValues({
          table,
          values: op.values,
          mutationIndex,
          namespace,
          lookups,
        }),
      });
      continue;
    }

    if (op.type === "update" && op.outbox.kind === "omit") {
      continue;
    }

    if (op.type === "update" && op.outbox.kind === "create") {
      drafts.push({
        op: "create",
        schema: schemaName,
        namespace,
        table: op.table,
        externalId: getExternalId(op.id),
        values: encodeOutboxValues({
          table,
          values: wholeRow(table, op.outbox.row, op.set),
          mutationIndex,
          namespace,
          lookups,
        }),
      });
      continue;
    }

    if (op.type === "update") {
      const checkVersion = op.checkVersion && op.id instanceof FragnoId ? op.id.version : undefined;

      drafts.push({
        op: "update",
        schema: schemaName,
        namespace,
        table: op.table,
        externalId: getExternalId(op.id),
        set: encodeOutboxValues({
          table,
          values: op.set,
          mutationIndex,
          namespace,
          lookups,
        }),
        ...(checkVersion === undefined ? {} : { checkVersion }),
      });
      continue;
    }

    if (op.type === "delete") {
      if (op.omitOutbox) {
        continue;
      }

      const checkVersion = op.checkVersion && op.id instanceof FragnoId ? op.id.version : undefined;

      drafts.push({
        op: "delete",
        schema: schemaName,
        namespace,
        table: op.table,
        externalId: getExternalId(op.id),
        ...(checkVersion === undefined ? {} : { checkVersion }),
      });
      continue;
    }

    if (op.type === "delete-many" && !op.omitOutbox) {
      for (const id of op.ids) {
        const checkVersion = op.checkVersion && id instanceof FragnoId ? id.version : undefined;
        drafts.push({
          op: "delete",
          schema: schemaName,
          namespace,
          table: op.table,
          externalId: getExternalId(id),
          ...(checkVersion === undefined ? {} : { checkVersion }),
        });
      }
    }
  }

  drafts.push(...notifications);

  return { drafts, lookups };
}

export function finalizeOutboxPayload(
  plan: OutboxPlan,
  transactionVersion: bigint,
  options: { now: Date },
): OutboxPayload {
  const operations: OutboxOperation[] = plan.drafts.map((draft, index) => {
    const versionstamp = versionstampToHex(encodeVersionstamp(transactionVersion, index));
    const materialized = materializeOutboxOperationDbNow(draft, options.now);
    return { ...materialized, versionstamp };
  });

  return {
    version: 2,
    operations,
  };
}

function materializeOutboxOperationDbNow(
  mutation: OutboxOperationDraft,
  now: Date,
): OutboxOperationDraft {
  if (mutation.op === "create") {
    return { ...mutation, values: materializeOutboxDbNowValues(mutation.values, now) };
  }

  if (mutation.op === "update") {
    return { ...mutation, set: materializeOutboxDbNowValues(mutation.set, now) };
  }

  return mutation;
}

function materializeOutboxDbNowValues(
  values: Record<string, unknown>,
  now: Date,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, materializeOutboxDbNowValue(value, now)]),
  );
}

function materializeOutboxDbNowValue(value: unknown, now: Date): unknown {
  if (isDbNow(value)) {
    return new Date(now.getTime() + getDbNowOffsetMs(value));
  }

  return value;
}

/** The row's columns as read, with the update's values applied; every column must be present. */
function wholeRow(
  table: AnyTable,
  row: Readonly<Record<string, unknown>>,
  set: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(table.columns)) {
    if (column.role === "internal-id" || column.isHidden) {
      continue;
    }
    const value = set[key] === undefined ? row[key] : set[key];
    if (value === undefined) {
      throw new Error(
        `Publishing an update of ${table.name} as a create needs the whole row; it lacks ${key}.`,
      );
    }
    values[key] = value;
  }
  return values;
}

function encodeOutboxCreateValues(options: {
  table: AnyTable;
  values: Record<string, unknown>;
  mutationIndex: number;
  namespace?: string;
  lookups: OutboxRefLookup[];
}): Record<string, unknown> {
  const output = encodeOutboxValues(options);

  for (const [key, column] of Object.entries(options.table.columns)) {
    if (
      column.role === "internal-id" ||
      column.isHidden ||
      Object.prototype.hasOwnProperty.call(output, key)
    ) {
      continue;
    }

    if (column.default && "value" in column.default) {
      output[key] = column.default.value;
      continue;
    }

    if (column.default && "dbSpecial" in column.default && column.default.dbSpecial === "now") {
      output[key] = dbNow();
    }
  }

  return output;
}

function encodeOutboxValues(options: {
  table: AnyTable;
  values: Record<string, unknown>;
  mutationIndex: number;
  namespace?: string;
  lookups: OutboxRefLookup[];
}): Record<string, unknown> {
  const { table, values, mutationIndex, namespace, lookups } = options;
  const output: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(values)) {
    const column = table.columns[key];
    if (value === undefined || column?.isHidden) {
      continue;
    }

    if (column?.role === "reference") {
      const resolved = resolveReferenceValue({
        value,
        mutationIndex,
        columnName: key,
        table,
        namespace,
        lookups,
      });
      output[key] = resolved;
      continue;
    }

    if (value instanceof FragnoId) {
      output[key] = value.externalId;
      continue;
    }

    output[key] = value;
  }

  return output;
}

function resolveReferenceValue(options: {
  value: unknown;
  mutationIndex: number;
  columnName: string;
  table: AnyTable;
  namespace?: string;
  lookups: OutboxRefLookup[];
}): unknown {
  const { value, mutationIndex, columnName, table, namespace, lookups } = options;

  if (value === null) {
    return null;
  }

  if (value instanceof FragnoId) {
    return value.externalId;
  }

  if (typeof value === "string") {
    return value;
  }

  if (value instanceof FragnoReference) {
    return createReferencePlaceholder({
      internalId: value.internalId,
      mutationIndex,
      columnName,
      table,
      namespace,
      lookups,
    });
  }

  if (typeof value === "bigint" || typeof value === "number") {
    return createReferencePlaceholder({
      internalId: value,
      mutationIndex,
      columnName,
      table,
      namespace,
      lookups,
    });
  }

  return value;
}

function createReferencePlaceholder(options: {
  internalId: bigint | number;
  mutationIndex: number;
  columnName: string;
  table: AnyTable;
  namespace?: string;
  lookups: OutboxRefLookup[];
}): { __fragno_ref: string } {
  const { internalId, mutationIndex, columnName, table, namespace, lookups } = options;
  const key = `${mutationIndex}.${columnName}`;
  const referencedTable = resolveReferencedTable(table, columnName);

  lookups.push({
    key,
    internalId,
    table: referencedTable,
    namespace,
  });

  return { __fragno_ref: key };
}

function resolveReferencedTable(table: AnyTable, columnName: string): AnyTable {
  const foreignKey = getTableForeignKey(table, columnName);
  if (foreignKey) {
    return foreignKey.referencedTable;
  }

  throw new Error(`Reference column ${columnName} not found in table ${table.name}`);
}

function getExternalId(id: FragnoId | string): string {
  return typeof id === "string" ? id : id.externalId;
}

function isInternalMutation(op: MutationOperation<AnySchema>): boolean {
  if (op.schema === internalSchema) {
    return true;
  }

  return op.namespace === "" && INTERNAL_TABLE_NAMES.has(op.table);
}

function getTable(schema: AnySchema, tableName: string): AnyTable {
  const table = schema.tables[tableName];
  if (!table) {
    throw new Error(`Invalid table name ${tableName}.`);
  }
  return table;
}
