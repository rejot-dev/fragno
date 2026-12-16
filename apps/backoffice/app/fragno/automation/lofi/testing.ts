import { assert } from "vitest";

import type {
  LofiSqliteClient,
  LofiSqliteGuardedResult,
  SqliteValue,
} from "@fragno-dev/lofi/sqlite";
import type { PageQuery } from "@fragno-private/backoffice-ui/pages/definition";
import { pageQueryParams } from "@fragno-private/backoffice-ui/pages/rows";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { BackofficeScenarioContext } from "@/fragno/automation/scenario";
import {
  readScenarioReplicaView,
  type ScenarioReplicaScope,
} from "@/fragno/lofi/scenario-replica-database";

import { automationReadView, type AutomationReadArgs, type AutomationReadName } from "./replica";
import { AUTOMATION_PAGE_VIEWS } from "./replica-schemas";

/**
 * What one of `automationReads` returns for everything the replica applied, read through the
 * replica's worker as a page reads it.
 */
export function readAutomationReplica<TName extends AutomationReadName>(
  replica: LofiSqliteClient,
  read: TName,
  args: AutomationReadArgs<TName>,
) {
  return readScenarioReplicaView(automationReadView(replica, read, args));
}

/**
 * A page query's result at `now` for everything the replica applied, read through the replica's
 * worker as the page reads it. Fails when the query cannot run.
 */
export async function readAutomationPageQuery(
  replica: LofiSqliteClient,
  query: PageQuery,
  now: number,
) {
  const result = await readScenarioReplicaView(
    replica.view<LofiSqliteGuardedResult>(AUTOMATION_PAGE_VIEWS, {
      sql: query.sql,
      params: pageQueryParams(query, now),
    }),
  );
  if (result.status === "error") {
    throw new Error(result.message);
  }
  return result;
}

/**
 * The rows SQL over the page relations, such as `runs` and `events`, returns once the scope's
 * replica holds what the runtime wrote so far, by column, as the replica stores them: times in
 * milliseconds, booleans as 0 or 1, and JSON as text. For checking what reached the browser; drain
 * the scope first to read what pending work writes.
 */
export async function queryAutomationReplica(
  scope: ScenarioReplicaScope,
  sql: string,
  params: readonly SqliteValue[] = [],
): Promise<Record<string, SqliteValue>[]> {
  await scope.sync();
  const result = await readScenarioReplicaView(
    scope.replica.view<LofiSqliteGuardedResult>(AUTOMATION_PAGE_VIEWS, { sql, params }),
  );
  if (result.status === "error") {
    throw new Error(result.message);
  }
  return result.rows.map((row) =>
    Object.fromEntries(result.columns.map((column, index) => [column, row[index] ?? null])),
  );
}

type ReplayedOperation = { op: string; table: string; externalId?: string; externalIds?: string[] };

/** Everything a browser opening the scope for the first time downloads, in order. */
export async function replayAutomationOutbox(
  ctx: BackofficeScenarioContext,
  scope: BackofficeContextScope,
) {
  const automations = new BackofficeKernel(ctx.runtime.services).scoped(
    "AUTOMATIONS",
    scope,
    ctx.runtime.objects.automations,
  );
  const operations: ReplayedOperation[] = [];
  let afterVersionstamp: string | null = null;
  for (;;) {
    const url = new URL("http://scenario.local/api/automations/_internal/outbox?limit=50");
    if (afterVersionstamp !== null) {
      url.searchParams.set("afterVersionstamp", afterVersionstamp);
    }
    const response = await automations.http.fetch(new Request(url));
    assert.equal(response.status, 200);
    const entries =
      await response.json<
        { versionstamp: string; payload: { json: { operations: ReplayedOperation[] } } }[]
      >();
    if (entries.length === 0) {
      return operations;
    }
    operations.push(...entries.flatMap((entry) => entry.payload.json.operations));
    afterVersionstamp = entries.at(-1)!.versionstamp;
  }
}
