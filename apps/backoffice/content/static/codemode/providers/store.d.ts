// Scope-owned key/value store. Read to keep small values across runs.
type StoreCodemodeProvider = {
  /**
   * Get an automation store entry by key.
   * Requires `store.read`.
   * @remarks Read-only.
   */
  get(input: StoreGetInput): Promise<StoreGetOutput>;
  /**
   * Create or update an automation store entry.
   * Requires `store.modify`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  set(input: StoreSetInput): Promise<StoreSetOutput>;
  /**
   * Delete an automation store entry by key.
   * Requires `store.modify`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  delete(input: StoreDeleteInput): Promise<StoreDeleteOutput>;
  /**
   * List automation store entries, optionally filtered by key prefix.
   * Requires `store.read`.
   * @remarks Read-only.
   */
  list(input: StoreListInput): Promise<StoreListOutput>;
};
declare const store: StoreCodemodeProvider;

type StoreGetInput = {
  key: string;
};
type StoreGetOutput = {
  id?: string;
  key: string;
  value: string;
  description?: string | null;
  category: string[];
  /** ISO 8601 datetime string. */
  createdAt?: string;
  /** ISO 8601 datetime string. */
  updatedAt?: string;
} | null;
type StoreSetInput = {
  key: string;
  value: string;
  description?: string | null;
  category?: string[];
  verification?: {
    type: "json-schema";
    schema: unknown;
  }[];
};
type StoreSetOutput = {
  id: string;
  key: string;
  value: string;
  description?: string | null;
  category: string[];
};
type StoreDeleteInput = {
  key: string;
};
type StoreDeleteOutput = {
  ok: true;
  key: string;
} | null;
type StoreListInput = {
  prefix?: string;
  limit?: number;
};
type StoreListOutput = {
  id?: string;
  key: string;
  value: string;
  description?: string | null;
  category: string[];
  /** ISO 8601 datetime string. */
  createdAt?: string;
  /** ISO 8601 datetime string. */
  updatedAt?: string;
}[];
