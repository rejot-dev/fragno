import { sql, type Kysely } from "kysely";

export type BetterAuthDurableHookName =
  | "onUserCreated"
  | "onUserEmailVerificationRequested"
  | "onUserPasswordResetRequested"
  | "onOrganizationCreated"
  | "onOrganizationUpdated";

export type BetterAuthDurableHookRow = {
  id: string;
  hookName: BetterAuthDurableHookName;
  payload: string;
  status: "pending" | "processing" | "completed" | "failed";
  attempts: number;
  maxAttempts: number;
  lastAttemptAt: number | null;
  nextRetryAt: number | null;
  error: string | null;
  createdAt: number;
  propagationContext: string | null;
};

/** A hook as its queue lists it: without its payload, which can be large. */
export type BetterAuthDurableHookSummaryRow = Omit<BetterAuthDurableHookRow, "payload">;

export type BetterAuthDurableHooksDatabase = {
  better_auth_hooks: BetterAuthDurableHookRow;
};

const CREATE_HOOKS_TABLE_SQL = sql`
  CREATE TABLE IF NOT EXISTS better_auth_hooks (
    id TEXT PRIMARY KEY,
    hookName TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    maxAttempts INTEGER NOT NULL DEFAULT 10,
    lastAttemptAt INTEGER,
    nextRetryAt INTEGER,
    error TEXT,
    createdAt INTEGER NOT NULL,
    propagationContext TEXT
  )
`;

const CREATE_PENDING_INDEX_SQL = sql`
  CREATE INDEX IF NOT EXISTS better_auth_hooks_status_retry
  ON better_auth_hooks(status, nextRetryAt, createdAt, id)
`;

const CREATE_TERMINAL_INDEX_SQL = sql`
  CREATE INDEX IF NOT EXISTS better_auth_hooks_status_last_attempt
  ON better_auth_hooks(status, lastAttemptAt, id)
`;

const CREATE_CREATED_INDEX_SQL = sql`
  CREATE INDEX IF NOT EXISTS better_auth_hooks_created
  ON better_auth_hooks(createdAt, id)
`;

// A claim counts its attempt, so an interrupted hook's count includes the attempt that never
// finished. One out of attempts fails, instead of taking Auth down again on every restart.
const RECOVER_INTERRUPTED_HOOKS_SQL = sql`
  UPDATE better_auth_hooks
  SET
    status = CASE WHEN attempts >= maxAttempts THEN 'failed' ELSE 'pending' END,
    nextRetryAt = CASE WHEN attempts >= maxAttempts THEN NULL ELSE nextRetryAt END,
    error = 'The previous attempt did not finish: Auth restarted while it ran.'
  WHERE status = 'processing'
`;

const CREATE_USER_TRIGGER_SQL = sql`
  CREATE TRIGGER IF NOT EXISTS better_auth_user_created_hook
  AFTER INSERT ON user
  BEGIN
    INSERT INTO better_auth_hooks (
      id,
      hookName,
      payload,
      nextRetryAt,
      createdAt
    ) VALUES (
      'user.created:' || NEW.id,
      'onUserCreated',
      json_object(
        'user', json_object(
          'id', NEW.id,
          'email', NEW.email,
          'name', NEW.name
        )
      ),
      unixepoch() * 1000,
      unixepoch() * 1000
    );
  END
`;

// Store only the verification row's identity: hook inspection must never disclose a reset token.
const CREATE_PASSWORD_RESET_TRIGGER_SQL = sql`
  CREATE TRIGGER IF NOT EXISTS better_auth_password_reset_hook
  AFTER INSERT ON verification
  WHEN NEW.identifier LIKE 'reset-password:%'
  BEGIN
    INSERT INTO better_auth_hooks (
      id, hookName, payload, nextRetryAt, createdAt
    )
    SELECT
      'password-reset:' || NEW.id,
      'onUserPasswordResetRequested',
      json_object(
        'verificationId', NEW.id,
        'user', json_object('id', user.id, 'email', user.email)
      ),
      unixepoch() * 1000,
      unixepoch() * 1000
    FROM user
    WHERE user.id = NEW.value;
  END
`;

const CREATE_ORGANIZATION_TRIGGER_SQL = sql`
  CREATE TRIGGER IF NOT EXISTS better_auth_organization_created_hook
  AFTER INSERT ON organization
  BEGIN
    INSERT INTO better_auth_hooks (
      id,
      hookName,
      payload,
      nextRetryAt,
      createdAt
    ) VALUES (
      'organization.created:' || NEW.id,
      'onOrganizationCreated',
      json_object(
        'organization', json_object(
          'id', NEW.id,
          'name', NEW.name,
          'slug', NEW.slug,
          'logoUrl', NEW.logo,
          'metadata', json(NEW.metadata),
          'createdBy', NEW.createdBy,
          'jurisdiction', NEW.jurisdiction,
          'createdAt', NEW.createdAt,
          'updatedAt', NEW.createdAt,
          'deletedAt', NULL
        ),
        'actor', NULL
      ),
      unixepoch() * 1000,
      unixepoch() * 1000
    );
  END
`;

const UPDATE_ORGANIZATION_TRIGGER_SQL = sql`
  CREATE TRIGGER IF NOT EXISTS better_auth_organization_updated_hook
  AFTER UPDATE OF name, slug, logo, metadata ON organization
  BEGIN
    INSERT INTO better_auth_hooks (
      id,
      hookName,
      payload,
      nextRetryAt,
      createdAt
    ) VALUES (
      'organization.updated:' || lower(hex(randomblob(16))),
      'onOrganizationUpdated',
      json_object(
        'organization', json_object(
          'id', NEW.id,
          'name', NEW.name,
          'slug', NEW.slug,
          'logoUrl', NEW.logo,
          'metadata', json(NEW.metadata),
          'createdBy', NEW.createdBy,
          'jurisdiction', NEW.jurisdiction,
          'createdAt', NEW.createdAt,
          'updatedAt', unixepoch() * 1000,
          'deletedAt', NULL
        ),
        'actor', NULL
      ),
      unixepoch() * 1000,
      unixepoch() * 1000
    );
  END
`;

export async function removeBetterAuthDurableHookTriggers<
  Database extends BetterAuthDurableHooksDatabase,
>(database: Kysely<Database>): Promise<void> {
  await sql`DROP TRIGGER IF EXISTS better_auth_user_created_hook`.execute(database);
  await sql`DROP TRIGGER IF EXISTS better_auth_password_reset_hook`.execute(database);
  await sql`DROP TRIGGER IF EXISTS better_auth_organization_created_hook`.execute(database);
  await sql`DROP TRIGGER IF EXISTS better_auth_organization_updated_hook`.execute(database);
}

// These triggers replace Better Auth `after` database hooks so the row mutation and durable-hook
// intent commit or roll back together. Do not move lifecycle delivery back into `after` hooks.
export async function installBetterAuthDurableHooks<
  Database extends BetterAuthDurableHooksDatabase,
>(database: Kysely<Database>): Promise<void> {
  await CREATE_HOOKS_TABLE_SQL.execute(database);
  await CREATE_PENDING_INDEX_SQL.execute(database);
  await CREATE_TERMINAL_INDEX_SQL.execute(database);
  await CREATE_CREATED_INDEX_SQL.execute(database);
  await RECOVER_INTERRUPTED_HOOKS_SQL.execute(database);
  await CREATE_USER_TRIGGER_SQL.execute(database);
  await CREATE_PASSWORD_RESET_TRIGGER_SQL.execute(database);
  await CREATE_ORGANIZATION_TRIGGER_SQL.execute(database);
  await UPDATE_ORGANIZATION_TRIGGER_SQL.execute(database);
}

export async function insertBetterAuthDurableHook<Database extends BetterAuthDurableHooksDatabase>(
  database: Kysely<Database>,
  input: {
    id: string;
    hookName: BetterAuthDurableHookName;
    payload: string;
    maxAttempts: number;
    propagationContext: string | null;
  },
): Promise<void> {
  await sql`
    INSERT INTO better_auth_hooks (
      id, hookName, payload, status, attempts, maxAttempts,
      lastAttemptAt, nextRetryAt, error, createdAt, propagationContext
    ) VALUES (
      ${input.id}, ${input.hookName}, ${input.payload}, 'pending', 0, ${input.maxAttempts},
      NULL, unixepoch() * 1000, NULL, unixepoch() * 1000, ${input.propagationContext}
    )
  `.execute(database);
}

export async function listDueBetterAuthDurableHooks<
  Database extends BetterAuthDurableHooksDatabase,
>(database: Kysely<Database>, input: { limit: number }): Promise<BetterAuthDurableHookRow[]> {
  const result = await sql<BetterAuthDurableHookRow>`
    SELECT
      id, hookName, payload, status, attempts, maxAttempts,
      lastAttemptAt, nextRetryAt, error, createdAt, propagationContext
    FROM better_auth_hooks
    WHERE status = 'pending' AND nextRetryAt <= unixepoch() * 1000
    ORDER BY nextRetryAt ASC, createdAt ASC, id ASC
    LIMIT ${input.limit}
  `.execute(database);
  return result.rows;
}

/**
 * Claims a pending hook to run. A batch is listed before its hooks run one by one, so a hook an
 * administrator stopped meanwhile is no longer pending, and is not claimed.
 */
export async function claimBetterAuthDurableHook<Database extends BetterAuthDurableHooksDatabase>(
  database: Kysely<Database>,
  input: { id: string },
): Promise<boolean> {
  const result = await sql`
    UPDATE better_auth_hooks
    SET status = 'processing', attempts = attempts + 1, lastAttemptAt = unixepoch() * 1000
    WHERE id = ${input.id} AND status = 'pending'
  `.execute(database);
  return Number(result.numAffectedRows ?? 0) > 0;
}

export async function completeBetterAuthDurableHook<
  Database extends BetterAuthDurableHooksDatabase,
>(database: Kysely<Database>, input: { id: string }): Promise<void> {
  await sql`
    UPDATE better_auth_hooks
    SET status = 'completed', lastAttemptAt = unixepoch() * 1000, nextRetryAt = NULL, error = NULL
    WHERE id = ${input.id} AND status = 'processing'
  `.execute(database);
}

export async function retryBetterAuthDurableHook<Database extends BetterAuthDurableHooksDatabase>(
  database: Kysely<Database>,
  input: {
    id: string;
    retryDelayMs: number;
    error: string;
    terminal: boolean;
  },
): Promise<void> {
  await sql`
    UPDATE better_auth_hooks
    SET
      status = ${input.terminal ? "failed" : "pending"},
      lastAttemptAt = unixepoch() * 1000,
      nextRetryAt = ${input.terminal ? null : sql`unixepoch() * 1000 + ${input.retryDelayMs}`},
      error = ${input.error}
    WHERE id = ${input.id} AND status = 'processing'
  `.execute(database);
}

export async function findNextBetterAuthDurableHookWakeAt<
  Database extends BetterAuthDurableHooksDatabase,
>(database: Kysely<Database>, input: { wakeImmediately: boolean }): Promise<number | null> {
  const result = input.wakeImmediately
    ? await sql<{ nextRetryAt: number }>`
        SELECT unixepoch() * 1000 AS nextRetryAt
      `.execute(database)
    : await sql<{ nextRetryAt: number | null }>`
        SELECT MIN(nextRetryAt) AS nextRetryAt
        FROM better_auth_hooks
        WHERE status = 'pending'
      `.execute(database);
  return result.rows[0]?.nextRetryAt ?? null;
}

export async function deleteBetterAuthDurableHooksForFixture<
  Database extends BetterAuthDurableHooksDatabase,
>(
  database: Kysely<Database>,
  input: { userIds: readonly string[]; organizationIds: readonly string[] },
): Promise<void> {
  await sql`
    DELETE FROM better_auth_hooks
    WHERE
      (hookName IN ('onUserCreated', 'onUserPasswordResetRequested') AND json_extract(payload, '$.user.id') IN (
        SELECT value FROM json_each(${JSON.stringify(input.userIds)})
      ))
      OR
      (hookName IN ('onOrganizationCreated', 'onOrganizationUpdated')
        AND json_extract(payload, '$.organization.id') IN (
          SELECT value FROM json_each(${JSON.stringify(input.organizationIds)})
        ))
  `.execute(database);
}

/**
 * Lists hooks without their payloads: all of them newest first, or those of one status most
 * recently attempted first, never attempted last. The cursor is the last listed hook's ID.
 */
export async function listBetterAuthDurableHooks<Database extends BetterAuthDurableHooksDatabase>(
  database: Kysely<Database>,
  input: {
    cursor: string | null;
    /** Null lists every status. */
    status: BetterAuthDurableHookRow["status"] | null;
    limit: number;
  },
): Promise<BetterAuthDurableHookSummaryRow[]> {
  const columns = sql`
    id, hookName, status, attempts, maxAttempts,
    lastAttemptAt, nextRetryAt, error, createdAt, propagationContext
  `;
  const cursorHook = (column: string) =>
    sql`(SELECT ${sql.ref(column)} FROM better_auth_hooks WHERE id = ${input.cursor})`;

  if (input.status === null) {
    const afterCursor = input.cursor
      ? sql`(createdAt, id) < (${cursorHook("createdAt")}, ${input.cursor})`
      : sql`1 = 1`;
    const result = await sql<BetterAuthDurableHookSummaryRow>`
      SELECT ${columns}
      FROM better_auth_hooks
      WHERE ${afterCursor}
      ORDER BY createdAt DESC, id DESC
      LIMIT ${input.limit}
    `.execute(database);
    return result.rows;
  }

  // SQLite sorts nulls first, so descending puts never-attempted hooks last.
  const lastAttemptAt = cursorHook("lastAttemptAt");
  const afterCursor = input.cursor
    ? sql`(
        lastAttemptAt < ${lastAttemptAt}
        OR (lastAttemptAt = ${lastAttemptAt} AND id < ${input.cursor})
        OR (lastAttemptAt IS NULL AND (${lastAttemptAt} IS NOT NULL OR id < ${input.cursor}))
      )`
    : sql`1 = 1`;
  const result = await sql<BetterAuthDurableHookSummaryRow>`
    SELECT ${columns}
    FROM better_auth_hooks
    WHERE status = ${input.status} AND ${afterCursor}
    ORDER BY lastAttemptAt DESC, id DESC
    LIMIT ${input.limit}
  `.execute(database);
  return result.rows;
}

/**
 * Stops a pending or processing hook for good. An attempt still running finishes, but its outcome
 * is not recorded over this.
 */
export async function failBetterAuthDurableHook<Database extends BetterAuthDurableHooksDatabase>(
  database: Kysely<Database>,
  input: { id: string; error: string },
): Promise<"failed" | "not_active" | "not_found"> {
  const result = await sql`
    UPDATE better_auth_hooks
    SET status = 'failed', nextRetryAt = NULL, error = ${input.error}
    WHERE id = ${input.id} AND status IN ('pending', 'processing')
  `.execute(database);
  if (Number(result.numAffectedRows ?? 0) > 0) {
    return "failed";
  }
  return (await getBetterAuthDurableHook(database, input.id)) ? "not_active" : "not_found";
}

export async function getBetterAuthDurableHook<Database extends BetterAuthDurableHooksDatabase>(
  database: Kysely<Database>,
  id: string,
): Promise<BetterAuthDurableHookRow | null> {
  const result = await sql<BetterAuthDurableHookRow>`
    SELECT
      id, hookName, payload, status, attempts, maxAttempts,
      lastAttemptAt, nextRetryAt, error, createdAt, propagationContext
    FROM better_auth_hooks
    WHERE id = ${id}
    LIMIT 1
  `.execute(database);
  return result.rows[0] ?? null;
}

export async function deleteRetainedBetterAuthDurableHooks<
  Database extends BetterAuthDurableHooksDatabase,
>(database: Kysely<Database>, input: { retentionMs: number }): Promise<number> {
  const result = await sql`
    DELETE FROM better_auth_hooks
    WHERE id IN (
      SELECT id
      FROM better_auth_hooks
      WHERE
        status IN ('completed', 'failed')
        -- A hook stopped before it ever ran has no attempt; it ages from its creation.
        AND (
          lastAttemptAt < unixepoch() * 1000 - ${input.retentionMs}
          OR (lastAttemptAt IS NULL AND createdAt < unixepoch() * 1000 - ${input.retentionMs})
        )
      ORDER BY lastAttemptAt ASC, id ASC
      LIMIT 100
    )
  `.execute(database);
  return Number(result.numAffectedRows ?? 0);
}
