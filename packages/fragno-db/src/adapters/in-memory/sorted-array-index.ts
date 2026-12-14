export type IndexKey = readonly unknown[];

export type SortedArrayIndexEntry<T> = {
  key: IndexKey;
  value: T;
};

import { UniqueConstraintError } from "./errors";

export type CompareValue = (left: unknown, right: unknown) => number;

export type SortedArrayIndexOptions = {
  unique?: boolean;
  uniqueConstraint?: {
    table?: string;
    constraint?: string;
    columns?: string[];
  };
};

export type UniqueEnforcementOptions = {
  enforceUnique?: boolean;
};

export type IndexScanOptions = {
  start?: IndexKey;
  startInclusive?: boolean;
  end?: IndexKey;
  endInclusive?: boolean;
  direction?: "asc" | "desc";
  limit?: number;
  /** Narrows the scan to keys whose leading values equal these. */
  prefix?: IndexKey;
};

const compareKeys = (left: IndexKey, right: IndexKey, compareValue: CompareValue): number => {
  const length = Math.min(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const result = compareValue(left[i], right[i]);
    if (result !== 0) {
      return result;
    }
  }

  return left.length - right.length;
};

const compareKeyPrefix = (key: IndexKey, prefix: IndexKey, compareValue: CompareValue): number => {
  for (let i = 0; i < prefix.length; i += 1) {
    const result = compareValue(key[i], prefix[i]);
    if (result !== 0) {
      return result;
    }
  }

  return 0;
};

export class SortedArrayIndex<T> {
  readonly #entries: SortedArrayIndexEntry<T>[] = [];
  readonly #compareValue: CompareValue;
  readonly #unique: boolean;
  readonly #uniqueConstraint?: SortedArrayIndexOptions["uniqueConstraint"];

  constructor(compareValue: CompareValue, options: SortedArrayIndexOptions = {}) {
    this.#compareValue = compareValue;
    this.#unique = options.unique ?? false;
    this.#uniqueConstraint = options.uniqueConstraint;
  }

  get size(): number {
    return this.#entries.length;
  }

  entries(): SortedArrayIndexEntry<T>[] {
    return this.#entries.slice();
  }

  insert(key: IndexKey, value: T, options: UniqueEnforcementOptions = {}): void {
    const enforceUnique = options.enforceUnique ?? true;
    if (this.#unique && enforceUnique) {
      this.#assertUnique(key);
    }
    const entry = { key, value };
    const index = this.#upperBound(key);
    this.#entries.splice(index, 0, entry);
  }

  remove(key: IndexKey, value?: T): boolean {
    const start = this.#lowerBound(key);
    const end = this.#upperBound(key);
    if (start === end) {
      return false;
    }

    if (value === undefined) {
      this.#entries.splice(start, 1);
      return true;
    }

    for (let i = start; i < end; i += 1) {
      if (this.#entries[i]?.value === value) {
        this.#entries.splice(i, 1);
        return true;
      }
    }

    return false;
  }

  update(
    oldKey: IndexKey,
    newKey: IndexKey,
    value: T,
    options: UniqueEnforcementOptions = {},
  ): void {
    const enforceUnique = options.enforceUnique ?? true;
    if (this.#unique && enforceUnique) {
      const range = this.#rangeForKey(newKey);
      if (range.start !== range.end) {
        const sameKey = compareKeys(oldKey, newKey, this.#compareValue) === 0;
        const singleEntry = range.end - range.start === 1;
        const entry = this.#entries[range.start];
        const isSameEntry = sameKey && singleEntry && entry?.value === value;
        if (!isSameEntry) {
          throw this.#uniqueConstraintError(newKey);
        }
        if (sameKey) {
          return;
        }
      }
    }
    const removed = this.remove(oldKey, value);
    if (!removed) {
      throw new Error("SortedArrayIndex update failed to locate existing entry.");
    }
    this.insert(newKey, value, { enforceUnique });
  }

  scan(options: IndexScanOptions = {}): SortedArrayIndexEntry<T>[] {
    const direction = options.direction ?? "asc";
    const limit = options.limit ?? Number.POSITIVE_INFINITY;

    let start = options.start
      ? options.startInclusive === false
        ? this.#upperBound(options.start)
        : this.#lowerBound(options.start)
      : 0;

    let end = options.end
      ? options.endInclusive === true
        ? this.#upperBound(options.end)
        : this.#lowerBound(options.end)
      : this.#entries.length;

    if (options.prefix) {
      start = Math.max(start, this.#prefixBound(options.prefix, false));
      end = Math.min(end, this.#prefixBound(options.prefix, true));
    }

    if (start >= end || limit <= 0) {
      return [];
    }

    const results: SortedArrayIndexEntry<T>[] = [];

    if (direction === "desc") {
      for (let i = end - 1; i >= start && results.length < limit; i -= 1) {
        results.push(this.#entries[i]);
      }
      return results;
    }

    for (let i = start; i < end && results.length < limit; i += 1) {
      results.push(this.#entries[i]);
    }

    return results;
  }

  /** A shorter key bounds every entry it is a prefix of, as a cursor without its tie-breaker. */
  #compareEntryWithKey(entry: SortedArrayIndexEntry<T>, key: IndexKey): number {
    return compareKeyPrefix(entry.key, key, this.#compareValue);
  }

  #rangeForKey(key: IndexKey): { start: number; end: number } {
    return {
      start: this.#lowerBound(key),
      end: this.#upperBound(key),
    };
  }

  #assertUnique(key: IndexKey): void {
    const range = this.#rangeForKey(key);
    if (range.start !== range.end) {
      throw this.#uniqueConstraintError(key);
    }
  }

  #uniqueConstraintError(key: IndexKey): UniqueConstraintError {
    return new UniqueConstraintError({
      message: `Unique constraint violation for key ${this.#formatKey(key)}.`,
      ...this.#uniqueConstraint,
    });
  }

  #formatKey(key: IndexKey): string {
    const parts = key.map((value) => this.#formatKeyValue(value));
    return `[${parts.join(", ")}]`;
  }

  #formatKeyValue(value: unknown): string {
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (typeof value === "bigint") {
      return `${value}n`;
    }
    return String(value);
  }

  /** The first entry at or past `prefix`, or with `upper` the first entry past all its keys. */
  #prefixBound(prefix: IndexKey, upper: boolean): number {
    let low = 0;
    let high = this.#entries.length;

    while (low < high) {
      const mid = (low + high) >>> 1;
      const comparison = compareKeyPrefix(this.#entries[mid].key, prefix, this.#compareValue);
      if (comparison < 0 || (upper && comparison === 0)) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    return low;
  }

  #lowerBound(key: IndexKey): number {
    let low = 0;
    let high = this.#entries.length;

    while (low < high) {
      const mid = (low + high) >>> 1;
      const entry = this.#entries[mid];
      const comparison = entry ? this.#compareEntryWithKey(entry, key) : 0;
      if (comparison < 0) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    return low;
  }

  #upperBound(key: IndexKey): number {
    let low = 0;
    let high = this.#entries.length;

    while (low < high) {
      const mid = (low + high) >>> 1;
      const entry = this.#entries[mid];
      const comparison = entry ? this.#compareEntryWithKey(entry, key) : 0;
      if (comparison <= 0) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    return low;
  }
}
