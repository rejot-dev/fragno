import { getTableForeignKey, type AnyColumn, type AnyTable } from "@fragno-dev/db/schema";
import {
  createLofiSqliteTableStatements,
  lofiSqliteTableName,
  quoteSqliteIdentifier,
} from "@fragno-dev/lofi/sqlite";
import { workflowsSchema } from "@fragno-dev/workflows/schema";

import {
  PI_AGENT_AUTOMATION_EVENTS,
  PI_AUTOMATION_SOURCE,
  piAgentActivityByEventType,
} from "@/fragno/backoffice-capabilities/capabilities/pi";
import { BUILT_IN_PI_AGENT_DEFINITIONS } from "@/fragno/pi/agent/agent-definitions";
import { PI_AGENT_ACTIVITY } from "@/fragno/pi/agent/pi-agent-records";
import {
  integrationConnectionKindLabels,
  kindsByNamespace,
} from "@/fragno/runtime-tools/families/integrations/integration-connections";
import {
  connectionEventStates,
  INTEGRATIONS_EVENT_SOURCE,
} from "@/fragno/runtime-tools/families/integrations/integration-events";

import { EVENT_ORDER_SQL } from "../event-order";
import { automationFragmentSchema } from "../schema";
import { AUTOMATION_REPLICA_SCHEMAS } from "./replica-schemas";

/** How a relation's column reads in SQL. */
export type PageRelationColumnType =
  | "text"
  | "integer"
  | "number"
  | "boolean"
  | "time"
  | "json"
  | "blob";

export type PageRelationColumn = {
  name: string;
  type: PageRelationColumnType;
  nullable: boolean;
  /** Strings the column holds, when its writer stores only these. */
  values?: readonly string[];
};

/** A relation pages read, with what page-schema.d.ts tells authors about it. */
export type PageRelation = {
  name: string;
  description: string;
  columns: PageRelationColumn[];
};

const RUN_STATUSES = ["active", "paused", "waiting", "complete", "errored", "terminated"] as const;

type TableRelation = {
  name: string;
  description: string;
  schema: typeof automationFragmentSchema | typeof workflowsSchema;
  table: string;
  /** Reference columns, by the name the relation gives the referenced row's id. */
  references?: Record<string, string>;
  values?: Record<string, readonly string[]>;
};

/**
 * The synchronized tables pages read, each as a view of its columns: `id` is the row's id, a
 * reference holds the referenced row's id, and `position` orders rows as the backend created them.
 * The replica's other bookkeeping columns are left out.
 */
const TABLE_RELATIONS: TableRelation[] = [
  {
    name: "runs",
    description:
      "Workflow runs. workflowName is the runner's internal name, and remoteWorkflowName the workflow's own name, or null.",
    schema: workflowsSchema,
    table: "workflow_instance",
    values: { status: RUN_STATUSES },
  },
  {
    name: "steps",
    description: "Steps of workflow runs; runId is the run's id.",
    schema: workflowsSchema,
    table: "workflow_step",
    references: { instanceRef: "runId" },
  },
  {
    name: "workflow_events",
    description: "Events delivered to workflow runs; runId is the run's id.",
    schema: workflowsSchema,
    table: "workflow_event",
    references: { instanceRef: "runId" },
  },
  {
    name: "events",
    description:
      "Automation events. payload, actors, and subject are JSON; read fields with ->> such as payload ->> '$.action'. Events are deleted 30 days after they were stored, so what must last comes from event_state.",
    schema: automationFragmentSchema,
    table: "automation_event",
  },
  {
    name: "event_state",
    description:
      "Each key's state for event types whose definition has a keyPath: a copy of the latest event with that key, which outlives the event. key is what keyPath read, keyPath the key path that read it, eventId the event's id, and payload its payload, such as payload ->> '$.status'. States read with a key path the type no longer has stay until an agent deletes them.",
    schema: automationFragmentSchema,
    table: "automation_event_state",
  },
  {
    name: "event_sources",
    description: "The sources events come from.",
    schema: automationFragmentSchema,
    table: "automation_event_source",
  },
  {
    name: "event_definitions",
    description: "The event types sources define.",
    schema: automationFragmentSchema,
    table: "automation_event_definition",
  },
  {
    name: "routes",
    description:
      "Automation routes. trigger and action are JSON, such as trigger ->> '$.kind'; route_schedules holds a scheduled route's next occurrence by the same id.",
    schema: automationFragmentSchema,
    table: "automation_route",
  },
  {
    name: "route_schedules",
    description: "When each scheduled route next fires, by the route's id.",
    schema: automationFragmentSchema,
    table: "automation_route_schedule_state",
  },
  {
    name: "route_dispatches",
    description: "Each time a route led an event to its action.",
    schema: automationFragmentSchema,
    table: "automation_route_dispatch",
  },
  {
    name: "projects",
    description: "The scope's projects.",
    schema: automationFragmentSchema,
    table: "project",
  },
  {
    name: "kv_store",
    description: "Values stored with the store provider.",
    schema: automationFragmentSchema,
    table: "kv_store",
  },
];

function columnType(column: AnyColumn): PageRelationColumnType {
  if (column.role === "reference" || column.role === "external-id") {
    return "text";
  }
  if (column.type.startsWith("varchar(")) {
    return "text";
  }
  switch (column.type) {
    case "string":
    case "text":
      return "text";
    case "integer":
    case "bigint":
      return "integer";
    case "decimal":
      return "number";
    case "bool":
      return "boolean";
    case "date":
    case "timestamp":
      return "time";
    case "json":
      return "json";
    case "binary":
      return "blob";
    default:
      throw new Error(`Unknown column type ${column.type}.`);
  }
}

const POSITION_COLUMN = "position";

function tableView(relation: TableRelation): { sql: string; columns: PageRelationColumn[] } {
  const registration = { schema: relation.schema };
  const table = relation.schema.tables[relation.table as never] as AnyTable;
  const selected: string[] = [];
  const joins: string[] = [];
  const columns: PageRelationColumn[] = [];
  for (const column of Object.values(table.columns)) {
    if (column.role === "internal-id" || column.role === "version") {
      continue;
    }
    const name = relation.references?.[column.name] ?? column.name;
    if (column.role === "reference") {
      // Joined on the referenced row's internal id, so filtering by the id it reads can use the
      // referencing table's index.
      const alias = quoteSqliteIdentifier(`ref_${column.name}`);
      const referenced = getTableForeignKey(table, column.name)!.referencedTable;
      joins.push(
        `LEFT JOIN ${quoteSqliteIdentifier(lofiSqliteTableName(registration, referenced.name))} AS ${alias} ON ${alias}.${quoteSqliteIdentifier(referenced.getInternalIdColumn().name)} = "row".${quoteSqliteIdentifier(column.name)}`,
      );
      selected.push(
        `${alias}.${quoteSqliteIdentifier(referenced.getIdColumn().name)} AS ${quoteSqliteIdentifier(name)}`,
      );
    } else {
      selected.push(
        `"row".${quoteSqliteIdentifier(column.name)} AS ${quoteSqliteIdentifier(name)}`,
      );
    }
    columns.push({
      name,
      type: columnType(column),
      nullable: column.isNullable,
      ...(relation.values?.[name] ? { values: relation.values[name] } : {}),
    });
  }
  // The replica's internal id follows outbox order. Rows one transaction creates share their
  // `createdAt`, and their ids are random, so only this orders them.
  selected.push(
    `"row".${quoteSqliteIdentifier(table.getInternalIdColumn().name)} AS ${quoteSqliteIdentifier(POSITION_COLUMN)}`,
  );
  columns.push({ name: POSITION_COLUMN, type: "integer", nullable: false });
  return {
    sql: `SELECT ${selected.join(", ")} FROM ${quoteSqliteIdentifier(lofiSqliteTableName(registration, relation.table))} AS "row" ${joins.join(" ")}`.trim(),
    columns,
  };
}

const automationTable = (name: keyof typeof automationFragmentSchema.tables) =>
  quoteSqliteIdentifier(lofiSqliteTableName({ schema: automationFragmentSchema }, name));
const workflowTable = (name: keyof typeof workflowsSchema.tables) =>
  quoteSqliteIdentifier(lofiSqliteTableName({ schema: workflowsSchema }, name));

function sqlString(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Agents as `piAgentRecord` reads them: each built-in agent, and each agent with events, whose
 * latest definition takes the place of a built-in agent's. Built-in agents and activity labels
 * come from code, so they are written into the SQL, which changes with it.
 */
function agentsSql() {
  const builtIns = BUILT_IN_PI_AGENT_DEFINITIONS.map(
    (definition) =>
      `(${sqlString(definition.agentName)}, ${sqlString(JSON.stringify(definition))})`,
  ).join(", ");
  const cases = (entries: Record<string, string>) =>
    Object.entries(entries)
      .map(([value, result]) => `WHEN ${sqlString(value)} THEN ${sqlString(result)}`)
      .join(" ");
  const eventTypes = Object.keys(piAgentActivityByEventType).map(sqlString).join(", ");
  const aspects = cases({
    [PI_AGENT_AUTOMATION_EVENTS.created.eventType]: "definition",
    [PI_AGENT_AUTOMATION_EVENTS.updated.eventType]: "definition",
    [PI_AGENT_AUTOMATION_EVENTS.deleted.eventType]: "definition",
    [PI_AGENT_AUTOMATION_EVENTS.stopped.eventType]: "pause",
    [PI_AGENT_AUTOMATION_EVENTS.resumed.eventType]: "pause",
  });
  const later = `ORDER BY ${EVENT_ORDER_SQL}`;
  // Of the states of an agent's events: the latest, the latest definition change and stop or
  // resume, and the queue of the highest revision, as `piAgentsOfStates` reads them.
  return `WITH "builtIn"("agentName", "definition") AS (VALUES ${builtIns}),
    "state" AS (
      SELECT "payload" ->> '$.agentName' AS "agentName", "eventType", "payload", "occurredAt",
        row_number() OVER (PARTITION BY "payload" ->> '$.agentName' ${later}) AS "latest",
        row_number() OVER (
          PARTITION BY "payload" ->> '$.agentName', CASE "eventType" ${aspects} END ${later}
        ) AS "latestOfAspect",
        CASE "eventType" ${aspects} END AS "aspect",
        row_number() OVER (
          PARTITION BY "payload" ->> '$.agentName', "payload" ->> '$.queue' IS NULL
          ORDER BY "payload" ->> '$.queue.revision' DESC
        ) AS "latestQueue"
      FROM ${automationTable("automation_event_state")}
      WHERE "source" = ${sqlString(PI_AUTOMATION_SOURCE)} AND "eventType" IN (${eventTypes})
    ),
    "agent" AS (
      SELECT "latest"."agentName",
        CASE "latest"."eventType" ${cases(piAgentActivityByEventType)} END AS "latestKind",
        "latest"."occurredAt" AS "latestAt",
        CASE WHEN "definition"."eventType" = ${sqlString(PI_AGENT_AUTOMATION_EVENTS.deleted.eventType)}
          THEN NULL ELSE "definition"."payload" -> '$.definition' END AS "definition",
        coalesce("pause"."eventType" = ${sqlString(PI_AGENT_AUTOMATION_EVENTS.stopped.eventType)}, 0)
          AS "paused",
        coalesce("queue"."payload" ->> '$.queue.running', 0) AS "running",
        coalesce("queue"."payload" ->> '$.queue.queued', 0) AS "queued",
        coalesce("queue"."payload" ->> '$.queue.steering', 0) AS "steering"
      FROM "state" AS "latest"
      LEFT JOIN "state" AS "definition" ON "definition"."agentName" = "latest"."agentName"
        AND "definition"."aspect" = 'definition' AND "definition"."latestOfAspect" = 1
      LEFT JOIN "state" AS "pause" ON "pause"."agentName" = "latest"."agentName"
        AND "pause"."aspect" = 'pause' AND "pause"."latestOfAspect" = 1
      LEFT JOIN "state" AS "queue" ON "queue"."agentName" = "latest"."agentName"
        AND "queue"."payload" ->> '$.queue' IS NOT NULL AND "queue"."latestQueue" = 1
      WHERE "latest"."latest" = 1
    ),
    "names" AS (SELECT "agentName" FROM "agent" UNION SELECT "agentName" FROM "builtIn")
    SELECT "names"."agentName",
      coalesce("agent"."definition", "builtIn"."definition") AS "definition",
      "agent"."definition" IS NULL AS "builtIn",
      "agent"."latestKind", "agent"."latestAt",
      coalesce("agent"."running", 0) > 0 AS "answering",
      coalesce("agent"."queued", 0) AS "queued",
      coalesce("agent"."steering", 0) AS "steering",
      coalesce("agent"."paused", 0) AS "paused",
      CASE
        WHEN "agent"."latestKind" IS NULL THEN ${sqlString(PI_AGENT_ACTIVITY.none)}
        WHEN "agent"."running" > 0 THEN ${sqlString(PI_AGENT_ACTIVITY.answering)}
        WHEN "agent"."paused" THEN ${sqlString(PI_AGENT_ACTIVITY.stopped)}
        ELSE CASE "agent"."latestKind" ${cases(PI_AGENT_ACTIVITY.latest)} END
      END AS "activity"
    FROM "names"
    LEFT JOIN "agent" ON "agent"."agentName" = "names"."agentName"
    LEFT JOIN "builtIn" ON "builtIn"."agentName" = "names"."agentName"
    WHERE coalesce("agent"."definition", "builtIn"."definition") IS NOT NULL`;
}

/**
 * `integrationConnectionsOfStates` as SQL: each connection's state from the latest of its events'
 * states, and its label from the latest that carries one. Keep the two alike.
 */
function connectionsSql() {
  const cases = (entries: Record<string, string>) =>
    Object.entries(entries)
      .map(([value, result]) => `WHEN ${sqlString(value)} THEN ${sqlString(result)}`)
      .join(" ");
  const eventTypes = Object.keys(connectionEventStates).map(sqlString).join(", ");
  const namespace = `substr("connectionId", 1, instr("connectionId", '#') - 1)`;
  return `WITH "state" AS (
      SELECT "key" AS "connectionId", "payload" ->> '$.service' AS "service", "eventType",
        "eventId", "occurredAt", "payload" ->> '$.name' AS "name",
        "payload" ->> '$.authMethod' AS "authMethod",
        row_number() OVER (PARTITION BY "key" ORDER BY ${EVENT_ORDER_SQL}) AS "latest",
        row_number() OVER (
          PARTITION BY "key", "payload" ->> '$.name' IS NULL ORDER BY ${EVENT_ORDER_SQL}
        ) AS "labeled"
      FROM ${automationTable("automation_event_state")}
      WHERE "source" = ${sqlString(INTEGRATIONS_EVENT_SOURCE)} AND "eventType" IN (${eventTypes})
    ),
    "connection" AS (
      SELECT "latest"."connectionId", "latest"."service",
        CASE ${namespace.replaceAll('"connectionId"', '"latest"."connectionId"')} ${cases(kindsByNamespace)} END AS "kind",
        CASE "latest"."eventType" ${cases(connectionEventStates)} END AS "state",
        "label"."name", "label"."authMethod", "latest"."eventId", "latest"."occurredAt" AS "changedAt"
      FROM "state" AS "latest"
      LEFT JOIN "state" AS "label" ON "label"."connectionId" = "latest"."connectionId"
        AND "label"."name" IS NOT NULL AND "label"."labeled" = 1
      WHERE "latest"."latest" = 1
    )
    SELECT *,
      CASE
        WHEN "kind" = 'connector' THEN
          CASE WHEN "name" IS NULL OR "name" = "service" THEN "service"
            ELSE "service" || ' · ' || "name" END
        WHEN "name" IS NOT NULL THEN "name"
        WHEN ${namespace} = 'backoffice' THEN "service"
        ELSE substr("connectionId", instr("connectionId", '#') + 1)
      END AS "displayName",
      CASE "kind" ${cases(integrationConnectionKindLabels)} END
        || CASE WHEN "kind" IN ('connector', 'native') THEN ' · ' || "service" ELSE '' END
        AS "kindLabel"
    FROM "connection"
    WHERE "kind" IS NOT NULL`;
}

/**
 * `pendingWaitEventTypes` from `@fragno-dev/workflows/pending-waits` as SQL: a row of `instanceRef`
 * and `eventType` for each run and type it still needs sent. Waiting steps outnumbering the queued
 * events of their type is what leaves one without an event. Keep the two alike.
 *
 * A step's ancestors are read from the replica's steps, which hold every step;
 * `isAbandonedWorkflowStep` also reads a missing ancestor's key off its child's.
 */
function pendingWaitsSql() {
  const steps = workflowTable("workflow_step");
  const waitingStep = `"status" = 'waiting' AND "type" = 'waitForEvent'
      AND "waitEventType" IS NOT NULL`;
  // UNION drops repeated rows, so a cycle of parent keys ends. 'system' is the workflows
  // package's system actor, whose events no wait takes.
  return `WITH RECURSIVE "ancestry"("instanceRef", "stepKey", "ancestorKey") AS (
    SELECT "instanceRef", "stepKey", "parentStepKey" FROM ${steps}
    WHERE ${waitingStep} AND "parentStepKey" IS NOT NULL
    UNION
    SELECT "ancestry"."instanceRef", "ancestry"."stepKey", "parent"."parentStepKey"
    FROM "ancestry" JOIN ${steps} AS "parent"
      ON "parent"."instanceRef" = "ancestry"."instanceRef"
      AND "parent"."stepKey" = "ancestry"."ancestorKey"
    WHERE "parent"."parentStepKey" IS NOT NULL
  ),
  "waiting" AS (
    SELECT "step"."instanceRef", "step"."waitEventType" AS "eventType", count(*) AS "count"
    FROM ${steps} AS "step"
    WHERE ${waitingStep}
      AND NOT EXISTS (
        SELECT 1 FROM "ancestry" JOIN ${steps} AS "ancestor"
          ON "ancestor"."instanceRef" = "ancestry"."instanceRef"
          AND "ancestor"."stepKey" = "ancestry"."ancestorKey"
        WHERE "ancestry"."instanceRef" = "step"."instanceRef"
          AND "ancestry"."stepKey" = "step"."stepKey"
          AND "ancestor"."status" IN ('completed', 'errored')
      )
    GROUP BY 1, 2
  ),
  "queued" AS (
    SELECT "instanceRef", "type" AS "eventType", count(*) AS "count"
    FROM ${workflowTable("workflow_event")}
    WHERE "consumedByStepKey" IS NULL AND "actor" <> 'system'
    GROUP BY 1, 2
  )
  SELECT "waiting"."instanceRef", "waiting"."eventType"
  FROM "waiting" LEFT JOIN "queued"
    ON "queued"."instanceRef" = "waiting"."instanceRef"
    AND "queued"."eventType" = "waiting"."eventType"
  WHERE "waiting"."count" > coalesce("queued"."count", 0)`;
}

/**
 * What waiting runs wait for, by `pendingWaitsSql`. A run whose output holds no interface asks a
 * person to answer through its latest completed step's interface, as `latestWorkflowRunGeneratedUi`
 * finds it: a value with a `$ui` key is an interface, whether or not it is a valid one.
 */
function workflowWaitsSql() {
  const internalId = (table: keyof typeof workflowsSchema.tables) =>
    quoteSqliteIdentifier(workflowsSchema.tables[table].getInternalIdColumn().name);
  return `SELECT "run"."id" || ':' || "wait"."eventType" AS "id", "run"."id" AS "runId",
      "wait"."eventType",
      CASE WHEN json_type("run"."output", '$."$ui"') IS NULL THEN (
        SELECT "step"."stepKey" FROM ${workflowTable("workflow_step")} AS "step"
        WHERE "step"."instanceRef" = "run".${internalId("workflow_instance")}
          AND "step"."status" = 'completed' AND json_type("step"."result", '$."$ui"') IS NOT NULL
        ORDER BY "step"."createdAt" DESC, "step".${internalId("workflow_step")} DESC
        LIMIT 1
      ) END AS "interfaceStepKey"
    FROM (${pendingWaitsSql()}) AS "wait"
    JOIN ${workflowTable("workflow_instance")} AS "run"
      ON "run".${internalId("workflow_instance")} = "wait"."instanceRef"
    WHERE "run"."status" = 'waiting'`;
}

/** Relations SQL computes from the replica's tables, beyond the tables themselves. */
const QUERY_RELATIONS: (PageRelation & { sql: string })[] = [
  {
    name: "connections",
    description:
      "Integration connections as their latest state change reports them, disconnected ones included; name and authMethod are null until a change carries a label. displayName is what people call the connection and kindLabel its kind, such as MCP.",
    sql: connectionsSql(),
    columns: [
      { name: "connectionId", type: "text", nullable: false },
      { name: "service", type: "text", nullable: false },
      { name: "kind", type: "text", nullable: false },
      {
        name: "state",
        type: "text",
        nullable: false,
        values: ["ready", "unavailable", "disconnected"],
      },
      { name: "name", type: "text", nullable: true },
      { name: "authMethod", type: "text", nullable: true },
      { name: "eventId", type: "text", nullable: false },
      { name: "changedAt", type: "time", nullable: false },
      { name: "displayName", type: "text", nullable: false },
      { name: "kindLabel", type: "text", nullable: false },
    ],
  },
  {
    name: "agents",
    description:
      "Pi agents, built-in ones included, as their events record them now; latestKind and latestAt are null for an agent with no recorded activity. activity is what the agent does or did last, such as Answered. definition is JSON holding description, permissions, steward, and category, which is null or absent for an assistant.",
    sql: agentsSql(),
    columns: [
      { name: "agentName", type: "text", nullable: false },
      { name: "definition", type: "json", nullable: false },
      { name: "builtIn", type: "boolean", nullable: false },
      { name: "latestKind", type: "text", nullable: true },
      { name: "latestAt", type: "time", nullable: true },
      { name: "answering", type: "boolean", nullable: false },
      { name: "queued", type: "integer", nullable: false },
      { name: "steering", type: "integer", nullable: false },
      { name: "paused", type: "boolean", nullable: false },
      { name: "activity", type: "text", nullable: false },
    ],
  },
  {
    name: "workflow_waits",
    description:
      "Event types waiting runs wait for, one row each; runId is the run's id. interfaceStepKey names the completed step whose interface asks a person to answer, or is null.",
    sql: workflowWaitsSql(),
    columns: [
      { name: "id", type: "text", nullable: false },
      { name: "runId", type: "text", nullable: false },
      { name: "eventType", type: "text", nullable: false },
      { name: "interfaceStepKey", type: "text", nullable: true },
    ],
  },
];

const tableViews = TABLE_RELATIONS.map((relation) => ({ relation, ...tableView(relation) }));

/** Every relation pages read, as page-schema.d.ts describes them. */
export const AUTOMATION_PAGE_RELATIONS: PageRelation[] = [
  ...tableViews.map(({ relation, columns }) => ({
    name: relation.name,
    description: relation.description,
    columns,
  })),
  ...QUERY_RELATIONS.map(({ name, description, columns }) => ({ name, description, columns })),
];

/** Each relation, as the SELECT that reads it from the replica's tables. */
export const AUTOMATION_PAGE_VIEWS_SQL: Readonly<Record<string, string>> = Object.fromEntries([
  ...tableViews.map(({ relation, sql }) => [relation.name, sql]),
  ...QUERY_RELATIONS.map(({ name, sql }) => [name, sql]),
]);

/**
 * Creates an empty database that page queries read as they read the replica: the replica's
 * tables, and the relations computed from them as views.
 */
export const AUTOMATION_PAGE_DATABASE_SCHEMA: readonly string[] = [
  ...createLofiSqliteTableStatements(AUTOMATION_REPLICA_SCHEMAS),
  ...Object.entries(AUTOMATION_PAGE_VIEWS_SQL).map(
    ([name, sql]) => `CREATE VIEW ${quoteSqliteIdentifier(name)} AS ${sql}`,
  ),
];
