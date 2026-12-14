import type { Condition } from "../../../query/condition-builder";
import { decodeCursor, serializeCursorValues, type Cursor } from "../../../query/cursor";
import type { AnyColumn } from "../../../schema/create";
import type { DriverConfig } from "../driver-config";
import type { SQLiteStorageMode } from "../sqlite-storage";

/**
 * Build a cursor condition for pagination.
 *
 * Compares lexicographically across the cursor's columns, placing nulls where the database sorts
 * them. The columns must come from `cursorColumns`, which ends them on one never null.
 *
 * @param cursor - The cursor string or object
 * @param indexColumns - The columns the query orders by, from `cursorColumns`
 * @param orderDirection - Direction of ordering (asc/desc)
 * @param isAfter - True for "after" cursor (forward pagination), false for "before" (backward)
 * @param driverConfig - The driver configuration for value serialization
 * @param sqliteStorageMode - Optional SQLite storage mode for date/bigint serialization
 * @returns A Condition object for the cursor, or undefined if no cursor
 */
export function buildCursorCondition(
  cursor: string | Cursor | undefined,
  indexColumns: AnyColumn[],
  orderDirection: "asc" | "desc",
  isAfter: boolean,
  driverConfig: DriverConfig,
  sqliteStorageMode?: SQLiteStorageMode,
): Condition | undefined {
  if (!cursor || indexColumns.length === 0) {
    return undefined;
  }

  // Decode cursor if it's a string, otherwise use it as-is
  const cursorObj = typeof cursor === "string" ? decodeCursor(cursor) : cursor;
  const tieBreaker = indexColumns.at(-1)!;
  // A cursor made by hand, or before ties were broken by internal ID, may name only the index's
  // values: it resumes past every row that has them.
  const resumeColumns =
    indexColumns.length > 1 &&
    tieBreaker.role === "internal-id" &&
    cursorObj.indexValues[tieBreaker.name] === undefined
      ? indexColumns.slice(0, -1)
      : indexColumns;
  const serializedValues = serializeCursorValues(
    cursorObj,
    resumeColumns,
    driverConfig,
    sqliteStorageMode,
  );

  // Determine comparison operator based on direction and after/before
  const useGreaterThan =
    (isAfter && orderDirection === "asc") || (!isAfter && orderDirection === "desc");
  const operator = useGreaterThan ? ">" : "<";
  // Where the database sorts nulls decides which side of a cursor they fall on: SQLite and MySQL
  // sort them before every value, Postgres after.
  const nullsSortLast = driverConfig.databaseType === "postgresql";
  const nullsFollowCursor = nullsSortLast === useGreaterThan;

  const isNullish = (value: unknown): value is null | undefined =>
    value === null || value === undefined;
  const equalTo = (column: AnyColumn, value: unknown): Condition =>
    isNullish(value)
      ? { type: "compare", a: column, operator: "is", b: null }
      : { type: "compare", a: column, operator: "=", b: value };
  /** Rows past the cursor on this column, or null when none can be. */
  const pastCursor = (column: AnyColumn, value: unknown): Condition | null => {
    if (isNullish(value)) {
      return nullsFollowCursor ? null : { type: "compare", a: column, operator: "is not", b: null };
    }
    const compared: Condition = { type: "compare", a: column, operator, b: value };
    return nullsFollowCursor && column.isNullable
      ? { type: "or", items: [compared, { type: "compare", a: column, operator: "is", b: null }] }
      : compared;
  };

  // Lexicographic: past the cursor on one column, and equal to it on every column before.
  const orConditions: Condition[] = [];
  for (let i = 0; i < resumeColumns.length; i += 1) {
    const past = pastCursor(resumeColumns[i], serializedValues[resumeColumns[i].name]);
    if (!past) {
      continue;
    }
    const equalBefore = resumeColumns
      .slice(0, i)
      .map((column) => equalTo(column, serializedValues[column.name]));
    orConditions.push(
      equalBefore.length === 0 ? past : { type: "and", items: [...equalBefore, past] },
    );
  }

  if (orConditions.length === 0) {
    // Only a cursor without the tie-breaker can end on a null with nothing past it; the internal ID
    // is never null, so this matches no row.
    return { type: "compare", a: tieBreaker, operator: "is", b: null };
  }
  return orConditions.length === 1 ? orConditions[0] : { type: "or", items: orConditions };
}
