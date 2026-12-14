import type { DriverConfig } from "../adapters/generic-sql/driver-config";
import type { SQLiteStorageMode } from "../adapters/generic-sql/sqlite-storage";
import type { NamingResolver } from "../naming/sql-naming";
import { FragnoId, type AnyColumn, type AnyTable } from "../schema/create";
import { createSQLSerializer } from "./serialize/create-sql-serializer";
import { resolveFragnoIdValue } from "./value-encoding";

/**
 * Cursor object containing all information needed for pagination
 */
export class Cursor {
  readonly #indexName: string;
  readonly #orderDirection: "asc" | "desc";
  readonly #pageSize: number;
  readonly #indexValues: Record<string, unknown>;

  constructor(data: {
    indexName: string;
    orderDirection: "asc" | "desc";
    pageSize: number;
    indexValues: Record<string, unknown>;
  }) {
    this.#indexName = data.indexName;
    this.#orderDirection = data.orderDirection;
    this.#pageSize = data.pageSize;
    this.#indexValues = data.indexValues;
  }

  /**
   * Get the index name being used for pagination
   */
  get indexName(): string {
    return this.#indexName;
  }

  /**
   * Get the ordering direction
   */
  get orderDirection(): "asc" | "desc" {
    return this.#orderDirection;
  }

  /**
   * Get the page size
   */
  get pageSize(): number {
    return this.#pageSize;
  }

  /**
   * Get the cursor position values
   */
  get indexValues(): Record<string, unknown> {
    return this.#indexValues;
  }

  /**
   * Encode cursor to an opaque base64 string (safe to send to client)
   */
  encode(): string {
    assertSerializableIndexValues(this.#indexValues);
    const data: CursorData = {
      v: 1,
      indexName: this.#indexName,
      orderDirection: this.#orderDirection,
      pageSize: this.#pageSize,
      indexValues: this.#indexValues,
    };
    return encodeCursorData(data);
  }
}

/**
 * The columns a query ordered by an index sorts and resumes by: the index's own, then the internal
 * ID, unless the index already orders every row uniquely. Without a tie-breaker, rows that tie on
 * the index would sit on both sides of a cursor, and a cursor taken from one would skip the rest.
 * The internal ID keeps tied rows in the order they were created, which SQLite and MySQL already
 * give them.
 */
export function cursorColumns(table: AnyTable, indexName: string): AnyColumn[] {
  const idColumn = table.getIdColumn();
  if (indexName === "_primary") {
    return [idColumn];
  }
  const index = table.indexes[indexName];
  if (!index) {
    throw new Error(`Index "${indexName}" not found on table "${table.name}".`);
  }
  // A unique index still admits any number of rows with a null in it.
  const ordersUniquely = index.unique && index.columns.every((column) => !column.isNullable);
  if (ordersUniquely || index.columns.some((column) => column.name === idColumn.name)) {
    return index.columns;
  }
  return [...index.columns, table.getInternalIdColumn()];
}

/**
 * Result of a cursor-based query containing items and pagination cursor
 */
export interface CursorResult<T> {
  /**
   * The query results
   */
  items: T[];
  /**
   * Cursor to fetch the next page (undefined if no more results)
   */
  cursor?: Cursor;
  /**
   * Whether there are more results available after this page
   */
  hasNextPage: boolean;
}

/**
 * Cursor data structure for serialization
 */
export interface CursorData {
  v: number; // version
  indexName: string;
  orderDirection: "asc" | "desc";
  pageSize: number;
  indexValues: Record<string, unknown>;
}

/**
 * Encode cursor data to a base64 string (internal)
 */
function encodeCursorData(data: CursorData): string {
  let json: string;
  try {
    json = JSON.stringify(data);
  } catch (error) {
    throw new Error(`Invalid cursor: ${error instanceof Error ? error.message : "malformed data"}`);
  }
  // Use Buffer in Node.js or btoa in browsers
  if (typeof Buffer !== "undefined") {
    return Buffer.from(json, "utf-8").toString("base64");
  }
  return btoa(json);
}

/**
 * Decode a base64 cursor string back to a Cursor object
 *
 * @param cursor - The base64-encoded cursor string
 * @returns Decoded Cursor object
 * @throws Error if cursor is invalid or malformed
 *
 * @example
 * ```ts
 * const cursor = decodeCursor("eyJpbmRleFZhbHVlcyI6e30sImRpcmVjdGlvbiI6ImZvcndhcmQifQ==");
 * ```
 */
export function getCursorMetadata(cursor: Cursor | string): Cursor {
  if (typeof cursor !== "string") {
    return cursor;
  }
  return decodeCursor(cursor);
}

export function decodeCursor(cursor: string): Cursor {
  try {
    let json: string;
    if (typeof Buffer !== "undefined") {
      json = Buffer.from(cursor, "base64").toString("utf-8");
    } else {
      json = atob(cursor);
    }
    const data = JSON.parse(json);
    const record = data as Record<string, unknown>;

    // Validate structure
    if (
      !isPlainObject(data) ||
      !isPlainObject(record["indexValues"]) ||
      typeof record["indexName"] !== "string" ||
      record["indexName"].length === 0 ||
      typeof record["orderDirection"] !== "string" ||
      (record["orderDirection"] !== "asc" && record["orderDirection"] !== "desc") ||
      typeof record["pageSize"] !== "number" ||
      !Number.isFinite(record["pageSize"]) ||
      !Number.isInteger(record["pageSize"]) ||
      record["pageSize"] <= 0
    ) {
      throw new Error("Invalid cursor structure");
    }

    // Only support v1
    if (typeof record["v"] !== "number") {
      throw new Error("Unsupported cursor version: missing. Only v1 is supported.");
    }
    const version = record["v"];
    if (version !== 1) {
      throw new Error(`Unsupported cursor version: ${version}. Only v1 is supported.`);
    }

    return new Cursor({
      indexName: record["indexName"],
      orderDirection: record["orderDirection"],
      pageSize: record["pageSize"],
      indexValues: record["indexValues"],
    });
  } catch (error) {
    throw new Error(`Invalid cursor: ${error instanceof Error ? error.message : "malformed data"}`);
  }
}

/**
 * Create a cursor from a record and pagination metadata
 *
 * @param record - The database record
 * @param indexColumns - The columns that make up the index
 * @param metadata - Pagination metadata (index name, order direction, page size)
 * @returns Cursor object
 *
 * @example
 * ```ts
 * const cursor = createCursorFromRecord(
 *   { id: "abc", name: "Alice", createdAt: 123 },
 *   [table.columns.createdAt, table.columns.id],
 *   {
 *     indexName: "idx_created",
 *     orderDirection: "asc",
 *     pageSize: 10
 *   }
 * );
 * ```
 */
export function createCursorFromRecord(
  record: Record<string, unknown>,
  indexColumns: AnyColumn[],
  metadata: {
    indexName: string;
    orderDirection: "asc" | "desc";
    pageSize: number;
  },
): Cursor {
  const indexValues: Record<string, unknown> = {};

  for (const col of indexColumns) {
    // A decoded record carries its internal ID inside its FragnoId, when it selected the ID.
    const value =
      record[col.name] === undefined && col.role === "internal-id"
        ? Object.values(record).find((field) => field instanceof FragnoId)
        : record[col.name];
    if (value === undefined) {
      throw new Error(`Record is missing value for index column "${col.name}".`);
    }
    // Resolve FragnoId/FragnoReference to primitive values for cursor serialization.
    const resolved = resolveFragnoIdValue(value, col);
    // BigInt values are not JSON-serializable, so store them as strings.
    indexValues[col.name] = typeof resolved === "bigint" ? resolved.toString() : resolved;
  }

  return new Cursor({
    indexName: metadata.indexName,
    orderDirection: metadata.orderDirection,
    pageSize: metadata.pageSize,
    indexValues,
  });
}

/**
 * The record a cursor is made from, with the internal ID read from its row as the database
 * returned it. Decoding hides the internal ID, and keeps it only in the record's FragnoId when the
 * query selected the ID; every query fetches it, so the tie-breaker never depends on the selection.
 */
export function withRowInternalId(
  record: Record<string, unknown>,
  row: Record<string, unknown>,
  table: AnyTable,
  resolver: NamingResolver | undefined,
): Record<string, unknown> {
  const internalId = table.getInternalIdColumn().name;
  const value =
    row[internalId] ?? (resolver ? row[resolver.getColumnName(table.name, internalId)] : undefined);
  return value === undefined || value === null
    ? record
    : { ...record, [internalId]: BigInt(value as bigint | number | string) };
}

/**
 * Serialize cursor values for database queries
 *
 * Converts cursor values (which are in JSON-compatible format after decode)
 * to database format using the column serialization rules.
 *
 * This function performs a two-step process:
 * 1. Deserialize from JSON format to application format (e.g., ISO string → Date)
 * 2. Serialize from application format to database format (e.g., Date → driver format)
 *
 * @param cursor - The cursor object
 * @param indexColumns - The columns that make up the index
 * @param driverConfig - The driver configuration
 * @param sqliteStorageMode - Optional SQLite storage mode override
 * @returns Serialized values ready for database queries
 *
 * @example
 * ```ts
 * const serialized = serializeCursorValues(
 *   cursor,
 *   [table.columns.createdAt],
 *   driverConfig
 * );
 * ```
 */
export function serializeCursorValues(
  cursor: Cursor,
  indexColumns: AnyColumn[],
  driverConfig: DriverConfig,
  sqliteStorageMode?: SQLiteStorageMode,
): Record<string, unknown> {
  const serializer = createSQLSerializer(driverConfig, sqliteStorageMode);
  const serialized: Record<string, unknown> = {};
  const missingColumns: string[] = [];

  for (const col of indexColumns) {
    const value = cursor.indexValues[col.name];
    if (value === undefined) {
      missingColumns.push(col.name);
      continue;
    }

    // Cursor objects created from query records already contain application-level Date values.
    // Deserializing them again would apply driver-specific read conversions twice.
    if (value instanceof Date) {
      serialized[col.name] = serializer.serialize(value, col);
      continue;
    }

    // If the cursor value is already a FragnoId/FragnoReference, resolve it directly
    // to avoid deserializing non-JSON objects.
    const resolvedDirect = resolveFragnoIdValue(value, col);
    if (resolvedDirect !== value) {
      serialized[col.name] = serializer.serialize(resolvedDirect, col);
      continue;
    }

    // First deserialize from JSON format to application format
    // (e.g., "2025-11-07T09:36:57.959Z" string → Date object)
    const deserialized = serializer.deserialize(value, col);
    // Resolve FragnoId/FragnoReference to primitive values (if present)
    const resolved = resolveFragnoIdValue(deserialized, col);
    // Then serialize to database format
    // (e.g., Date → database driver format)
    serialized[col.name] = serializer.serialize(resolved, col);
  }

  if (missingColumns.length > 0) {
    const suffix = cursor.indexName ? ` for index "${cursor.indexName}"` : "";
    const columns = missingColumns.map((name) => `"${name}"`).join(", ");
    const plural = missingColumns.length === 1 ? "" : "s";
    throw new Error(`Cursor is missing values for index column${plural} ${columns}${suffix}.`);
  }

  return serialized;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const assertSerializableIndexValues = (values: Record<string, unknown>): void => {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) {
      throw new Error(`Cursor index value "${key}" is undefined.`);
    }
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new Error(`Cursor index value "${key}" must be a finite number.`);
    }
    if (typeof value === "bigint") {
      throw new Error(`Cursor index value "${key}" must not be a BigInt.`);
    }
    if (typeof value === "function" || typeof value === "symbol") {
      throw new Error(`Cursor index value "${key}" is not JSON-serializable.`);
    }
  }
};
