import { z } from "zod";

import type { BackofficeApiOperation } from "../api";
import {
  type AutomationActors,
  automationActorsSchema,
  automationStewardSchema,
} from "./automation";
import { ACTION_HINTS, reachingOutside } from "./shared/action-hints";
import { type BackofficeAllocation, storedBackofficeAllocationSchema } from "./shared/allocation";
import { BACKOFFICE_PERMISSION } from "./shared/permissions";
import { type BackofficeContextScope, backofficeContextScopeSchema } from "./shared/scope";

export type AutomationEventPayload = Record<string, unknown>;

/**
 * What an event is about. `scope` is where it lives, named in full by the Backoffice code that
 * fires the event, so routes can forward to it without asking where its objects are kept. `userId`
 * names a person the event concerns, such as whoever completed an identity claim.
 */
export type AutomationEventSubject = {
  scope?: BackofficeContextScope;
  userId?: string;
  [key: string]: unknown;
};

/** The event that led to another event, and the origin event its causal tree grows from. */
export type AutomationEventParent = {
  eventId: string;
  rootEventId: string;
};

/**
 * Why an event exists. Origins enter from outside automations, such as a webhook or a user
 * action. Routes derive events by reclassifying their parent, or forward it into another scope.
 * Workflows fire events while they run; a manually started workflow has no parent event.
 */
export type AutomationEventCausation =
  | { kind: "origin" }
  | { kind: "route"; routeId: string; parent: AutomationEventParent }
  | {
      kind: "forward";
      /** The scope the event was forwarded from, and the route there that forwarded it. */
      from: { scope: BackofficeContextScope; routeId: string; routeName: string };
      /** Names events in `from.scope`, which the receiving scope cannot read. */
      parent: AutomationEventParent;
    }
  | {
      kind: "workflow";
      workflowName: string;
      instanceId: string;
      parent: AutomationEventParent | null;
    };

export type AutomationEvent = {
  id: string;
  scope: BackofficeContextScope;
  scopeRestriction: BackofficeContextScope | null;
  source: string;
  eventType: string;
  occurredAt: string;
  /**
   * Orders the event among the events its source recorded in the same millisecond, such as the
   * order of the durable hook that recorded it. Lowercase hex digits, compared as text. Null when
   * the source has none.
   */
  sequence: string | null;
  payload: AutomationEventPayload;
  actors: AutomationActors;
  /** Whom the work the event starts is for; see `BackofficeAllocation`. */
  allocation: BackofficeAllocation;
  subject?: AutomationEventSubject | null;
  causation: AutomationEventCausation;
};

/**
 * Origin events, and events of manually started workflows, root their own causal tree. So do
 * forwarded events: a scope holds only its own events, so the tree a forward continues stays in
 * the scope it came from, which `causation.parent` names.
 */
export function automationEventRootId(event: Pick<AutomationEvent, "id" | "causation">): string {
  const { causation } = event;
  return causation.kind === "origin" || causation.kind === "forward" || causation.parent === null
    ? event.id
    : causation.parent.rootEventId;
}

/** The parent link for events derived from `event`. */
export function automationEventParentOf(
  event: Pick<AutomationEvent, "id" | "causation">,
): AutomationEventParent {
  return { eventId: event.id, rootEventId: automationEventRootId(event) };
}

export const idSchema = z.lazy(() =>
  z.preprocess((value) => {
    if (typeof value === "string") {
      return value;
    }
    if (value && typeof value === "object" && "valueOf" in value) {
      const primitive = value.valueOf();
      if (typeof primitive === "string" || typeof primitive === "number") {
        return String(primitive);
      }
    }
    return value;
  }, z.string()),
);

const automationEventSubjectSchema: z.ZodType<AutomationEventSubject> = z.lazy(() =>
  z
    .object({
      scope: backofficeContextScopeSchema.optional(),
      userId: z.string().trim().min(1).optional(),
    })
    .catchall(z.unknown()),
);

const automationEventParentSchema = z.lazy(() =>
  z.strictObject({
    eventId: z.string().trim().min(1),
    rootEventId: z.string().trim().min(1),
  }),
);

export const automationEventCausationSchema: z.ZodType<AutomationEventCausation> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("origin") }),
    z.strictObject({
      kind: z.literal("route"),
      routeId: z.string().trim().min(1),
      parent: automationEventParentSchema,
    }),
    z.strictObject({
      kind: z.literal("forward"),
      from: z.strictObject({
        scope: backofficeContextScopeSchema,
        routeId: z.string().trim().min(1),
        routeName: z.string().trim().min(1),
      }),
      parent: automationEventParentSchema,
    }),
    z.strictObject({
      kind: z.literal("workflow"),
      workflowName: z.string().trim().min(1),
      instanceId: z.string().trim().min(1),
      parent: automationEventParentSchema.nullable(),
    }),
  ]),
);

export const automationEventSchema = z.lazy(() =>
  z.object({
    id: idSchema,
    scope: backofficeContextScopeSchema,
    scopeRestriction: backofficeContextScopeSchema.nullable(),
    source: z.string().trim().min(1),
    eventType: z.string().trim().min(1),
    occurredAt: z.iso.datetime(),
    // Events recorded before sequences existed have none.
    sequence: z.preprocess(
      (value) => value ?? null,
      z
        .string()
        .regex(/^[0-9a-f]+$/u, "A sequence is lowercase hex digits.")
        .nullable(),
    ),
    payload: z.record(z.string(), z.unknown()),
    actors: automationActorsSchema,
    // Events recorded before allocations existed are unallocated.
    allocation: storedBackofficeAllocationSchema,
    subject: z.preprocess((value) => value ?? null, automationEventSubjectSchema.nullable()),
    // Events recorded before causation was tracked read as origins.
    causation: z.preprocess((value) => value ?? { kind: "origin" }, automationEventCausationSchema),
  }),
) satisfies z.ZodType<AutomationEvent>;

export const automationEventRecordSchema = z.lazy(() =>
  automationEventSchema._zod.innerType.extend({
    createdAt: z.iso.datetime().optional(),
  }),
);

export type AutomationEventRecord = z.infer<typeof automationEventRecordSchema>;

export const automationEventListInputSchema = z.lazy(() =>
  z.object({
    limit: z.number().int().positive().max(500).optional(),
  }),
);

export const automationEventListResultSchema = z.lazy(() =>
  z.object({
    events: z.array(automationEventDetailSchema),
    nextCursor: z.string().optional(),
    hasNextPage: z.boolean(),
  }),
);

/**
 * Why a matched route did nothing. `no_linked_external_sender`: a linked-user route only acts for
 * an external sender linked to a user, and the event had none. `workflow_instance_unresolved`: the
 * route's target instance id rendered empty. `workflow_instance_exists`: a run with the instance id
 * the route rendered exists already, running or finished, so the route left it as it is.
 * `caused_by_notified_agent`: the agent's own turns produced the event, and notifying it would let
 * the agent wake itself. `caused_by_notified_app`: the app caused the event, even through a
 * reclassifying or forwarding route, and notifying it could let the app answer each notification
 * with another. `app_not_installed`: the app is not installed, or its
 * installation does not reach the event's scope. `app_cannot_read_events`: the installation lacks
 * `events.read`, so the app could not read the event it would be told about. `route_retired`: the
 * product retired the built-in route after the event matched it, along with what it ran.
 */
export type AutomationRouteDispatchSkipReason =
  | "no_linked_external_sender"
  | "workflow_instance_unresolved"
  | "workflow_instance_exists"
  | "caused_by_notified_agent"
  | "caused_by_notified_app"
  | "app_not_installed"
  | "app_cannot_read_events"
  | "route_retired";

/**
 * What a matched route did with an event. Derived events also record the route in their own
 * causation.
 */
export type AutomationRouteDispatchOutcome =
  | { kind: "workflow_started"; workflowName: string; instanceId: string }
  | { kind: "workflow_event_sent"; workflowName: string; instanceId: string; eventType: string }
  | { kind: "event_forwarded"; eventId: string; scope: BackofficeContextScope }
  | { kind: "event_reclassified"; eventId: string }
  | { kind: "agent_notified"; agentName: string }
  | { kind: "app_notified"; appId: string }
  | { kind: "skipped"; reason: AutomationRouteDispatchSkipReason };

/**
 * Where a matched route stands. `failedAttempts` counts the attempts that threw; a completed route
 * keeps the count, so one that only acted after retries stays visible. `retrying` and `failed`
 * keep the last error; `failed` is final, because no retry can fix the error or the route ran out
 * of attempts.
 */
export type AutomationRouteDispatchState =
  | { status: "pending" }
  | { status: "retrying"; failedAttempts: number; error: string }
  | { status: "completed"; outcome: AutomationRouteDispatchOutcome; failedAttempts: number }
  | { status: "failed"; failedAttempts: number; error: string };

/** One route an event matched, and where it stands. */
export type AutomationEventRouteDispatch = AutomationRouteDispatchState & {
  routeId: string;
  /** The route's name when it matched; routes can be renamed or deleted after they act. */
  routeName: string;
  matchedAt: string;
};

/**
 * Which routes an event matched. Routes are matched shortly after an event is stored, so a
 * `matching` event's routes are not known yet.
 */
export type AutomationEventRouting =
  | { status: "matching" }
  | { status: "matched"; routes: AutomationEventRouteDispatch[] };

const automationRouteDispatchOutcomeSchema: z.ZodType<AutomationRouteDispatchOutcome> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("workflow_started"),
      workflowName: z.string(),
      instanceId: z.string(),
    }),
    z.strictObject({
      kind: z.literal("workflow_event_sent"),
      workflowName: z.string(),
      instanceId: z.string(),
      eventType: z.string(),
    }),
    z.strictObject({
      kind: z.literal("event_forwarded"),
      eventId: z.string(),
      scope: backofficeContextScopeSchema,
    }),
    z.strictObject({ kind: z.literal("event_reclassified"), eventId: z.string() }),
    z.strictObject({ kind: z.literal("agent_notified"), agentName: z.string() }),
    z.strictObject({ kind: z.literal("app_notified"), appId: z.string() }),
    z.strictObject({
      kind: z.literal("skipped"),
      reason: z.enum([
        "no_linked_external_sender",
        "workflow_instance_unresolved",
        "workflow_instance_exists",
        "caused_by_notified_agent",
        "caused_by_notified_app",
        "app_not_installed",
        "app_cannot_read_events",
        "route_retired",
      ]),
    }),
  ]),
);

export const automationEventRouteDispatchSchema: z.ZodType<AutomationEventRouteDispatch> = z.lazy(
  () => {
    const route = {
      routeId: z.string(),
      routeName: z.string(),
      matchedAt: z.iso.datetime(),
    };
    return z.discriminatedUnion("status", [
      z.strictObject({ ...route, status: z.literal("pending") }),
      z.strictObject({
        ...route,
        status: z.literal("retrying"),
        failedAttempts: z.number().int().positive(),
        error: z.string(),
      }),
      z.strictObject({
        ...route,
        status: z.literal("completed"),
        outcome: automationRouteDispatchOutcomeSchema,
        failedAttempts: z.number().int().nonnegative(),
      }),
      z.strictObject({
        ...route,
        status: z.literal("failed"),
        failedAttempts: z.number().int().positive(),
        error: z.string(),
      }),
    ]);
  },
);

const automationEventRoutingSchema: z.ZodType<AutomationEventRouting> = z.lazy(() =>
  z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("matching") }),
    z.strictObject({
      status: z.literal("matched"),
      routes: z.array(automationEventRouteDispatchSchema),
    }),
  ]),
);

/** A stored event with what the routes it matched did with it. */
export const automationEventDetailSchema = z.lazy(() =>
  automationEventRecordSchema._zod.innerType.extend({ routing: automationEventRoutingSchema }),
);

export type AutomationEventDetail = z.infer<typeof automationEventDetailSchema>;

export const automationEventRoutesListInputSchema = z.lazy(() =>
  z.object({
    /** The state of the routes to list, such as `failed` or `retrying`. */
    status: z.enum(["pending", "retrying", "completed", "failed"]),
    limit: z.number().int().positive().max(500).optional(),
    cursor: z.string().trim().min(1).optional(),
  }),
);

export type AutomationEventRoutesListInput = z.infer<typeof automationEventRoutesListInputSchema>;

/** Routes in one state, each with the event it matched, by when it matched, newest first. */
export const automationEventRoutesListResultSchema = z.lazy(() =>
  z.object({
    routes: z.array(z.object({ eventId: z.string(), route: automationEventRouteDispatchSchema })),
    nextCursor: z.string().optional(),
    hasNextPage: z.boolean(),
  }),
);

export type AutomationEventRoutesListResult = z.infer<typeof automationEventRoutesListResultSchema>;

const jsonSchemaDocumentSchema = z.lazy(() => z.record(z.string(), z.unknown()));

const AUTOMATION_EVENT_KEY_PATH_DESCRIPTION =
  "Where events of this type hold the key of what they are about, such as $.entityId: $ and .field names of letters, digits, and underscores. The key is a string or number; an event without one is refused. The event_state relation keeps a copy of each key's latest event, which outlives the events. Changing the key path, or deleting the definition, leaves the state as it is: events.state.list shows each key's state with the key path it was read with, and events.state.delete deletes what is no longer wanted.";

/** An event definition's key path; see `AUTOMATION_EVENT_KEY_PATH_DESCRIPTION`. */
const automationEventKeyPathSchema = z
  .string()
  .max(200)
  .regex(
    /^\$(?:\.[A-Za-z0-9_]+)+$/u,
    "A key path is $ followed by .field names, such as $.entityId.",
  )
  .nullable()
  .optional()
  .describe(AUTOMATION_EVENT_KEY_PATH_DESCRIPTION);

/**
 * An event definition a workspace adds to the catalog. Members define their own; a package's are
 * declared by the package and only change when it is installed again or uninstalled.
 */
export const automationEventDefinitionSchema = z.lazy(() =>
  z.object({
    id: z.string().trim().min(1),
    source: z.string().trim().min(1),
    eventType: z.string().trim().min(1),
    label: z.string().trim().min(1),
    description: z.string().nullable().optional(),
    payloadSchema: jsonSchemaDocumentSchema.nullable().optional(),
    actorSchema: jsonSchemaDocumentSchema.nullable().optional(),
    subjectSchema: jsonSchemaDocumentSchema.nullable().optional(),
    example: z.unknown().nullable().optional(),
    keyPath: automationEventKeyPathSchema,
    enabled: z.boolean(),
    capabilityId: z.string(),
    steward: automationStewardSchema,
    createdAt: z.iso.datetime().optional(),
    updatedAt: z.iso.datetime().optional(),
  }),
);

export type AutomationEventDefinition = z.infer<typeof automationEventDefinitionSchema>;

export const automationEventDefinitionCreateInputSchema = z.lazy(() =>
  z.object({
    source: z.string().trim().min(1),
    eventType: z.string().trim().min(1),
    label: z.string().trim().min(1),
    description: z.string().nullable().optional(),
    payloadSchema: jsonSchemaDocumentSchema.nullable().optional(),
    actorSchema: jsonSchemaDocumentSchema.nullable().optional(),
    subjectSchema: jsonSchemaDocumentSchema.nullable().optional(),
    example: z.unknown().nullable().optional(),
    keyPath: automationEventKeyPathSchema,
    enabled: z.boolean().default(true),
  }),
);

export type AutomationEventDefinitionCreateInput = z.input<
  typeof automationEventDefinitionCreateInputSchema
>;

export const automationEventDefinitionUpdatePayloadSchema = z.lazy(() =>
  z
    .object({
      label: z.string().trim().min(1).optional(),
      description: z.string().nullable().optional(),
      payloadSchema: jsonSchemaDocumentSchema.nullable().optional(),
      actorSchema: jsonSchemaDocumentSchema.nullable().optional(),
      subjectSchema: jsonSchemaDocumentSchema.nullable().optional(),
      example: z.unknown().nullable().optional(),
      keyPath: automationEventKeyPathSchema,
      enabled: z.boolean().optional(),
    })
    .refine((patch) => Object.values(patch).some((value) => typeof value !== "undefined"), {
      message: "At least one event definition field must be provided.",
    }),
);

export const automationEventDefinitionUpdateInputSchema = z.lazy(() =>
  z.object({
    source: z.string().trim().min(1),
    eventType: z.string().trim().min(1),
    patch: automationEventDefinitionUpdatePayloadSchema,
  }),
);

export type AutomationEventDefinitionUpdateInput = z.input<
  typeof automationEventDefinitionUpdateInputSchema
>;

/** One key's state: a copy of the latest event of its type with that key. */
export const automationEventStateSchema = z.lazy(() =>
  z.object({
    key: z.string(),
    keyPath: z
      .string()
      .describe(
        "The key path the key was read with. One other than the type's keyPath now is left from before the key path changed.",
      ),
    eventId: z.string(),
    payload: z.record(z.string(), z.unknown()),
    occurredAt: z.string(),
    sequence: z.string().nullable(),
    storedAt: z.string(),
  }),
);

export type AutomationEventState = z.infer<typeof automationEventStateSchema>;

export const automationEventStateListInputSchema = z.lazy(() =>
  z.object({
    source: z.string().trim().min(1),
    eventType: z.string().trim().min(1),
    limit: z.number().int().positive().max(500).optional(),
    cursor: z.string().trim().min(1).optional(),
  }),
);

export type AutomationEventStateListInput = z.infer<typeof automationEventStateListInputSchema>;

/** A type's states by key. */
export const automationEventStateListResultSchema = z.lazy(() =>
  z.object({
    states: z.array(automationEventStateSchema),
    nextCursor: z.string().optional(),
    hasNextPage: z.boolean(),
  }),
);

export type AutomationEventStateListResult = z.infer<typeof automationEventStateListResultSchema>;

export const automationEventStateGetInputSchema = z.lazy(() =>
  z.object({
    source: z.string().trim().min(1),
    eventType: z.string().trim().min(1),
    // Bounds one call's work and response; callers with more keys make more calls.
    keys: z.array(z.string().min(1)).min(1).max(50),
  }),
);

export type AutomationEventStateGetInput = z.infer<typeof automationEventStateGetInputSchema>;

export const automationEventStateGetResultSchema = z.lazy(() =>
  z.object({
    states: z
      .array(automationEventStateSchema)
      .describe("The states of the keys that have one, ordered by key; the others are left out."),
  }),
);

export type AutomationEventStateGetResult = z.infer<typeof automationEventStateGetResultSchema>;

export const automationEventStateDeleteInputSchema = z.lazy(() =>
  z.object({
    source: z.string().trim().min(1),
    eventType: z.string().trim().min(1),
    // Bounds one call's work and response; callers with more keys make more calls.
    keys: z.array(z.string().min(1)).min(1).max(50),
  }),
);

export type AutomationEventStateDeleteInput = z.infer<typeof automationEventStateDeleteInputSchema>;

export const automationEventStateDeleteResultSchema = z.lazy(() =>
  z.object({
    deleted: z.array(z.string()).describe("The keys whose state was deleted; the others had none."),
  }),
);

export type AutomationEventStateDeleteResult = z.infer<
  typeof automationEventStateDeleteResultSchema
>;

const eventListInputSchema = z.lazy(() =>
  automationEventListInputSchema._zod.innerType.extend({
    cursor: z.string().trim().min(1).optional(),
    ofType: z
      .strictObject({
        source: z.string().trim().min(1),
        eventType: z.string().trim().min(1),
      })
      .nullable()
      .default(null)
      .describe(
        "Only one source's events of one type, such as feedback/feedback.reported; null for all. A cursor continues the listing it came from.",
      ),
  }),
);

export type EventListInput = z.infer<typeof eventListInputSchema>;

const eventEmitInputSchema = z.lazy(() =>
  z.strictObject({
    eventType: z.string().trim().min(1),
    source: z.string().trim().min(1).optional(),
    subjectUserId: z.string().trim().min(1).optional(),
    payload: z.record(z.string(), z.unknown()).optional(),
    targetScope: backofficeContextScopeSchema.optional(),
    idempotencyKey: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .optional()
      .describe(
        "Names the event, so firing it again, such as after a lost response, stores nothing more: the first event fired with the key from the same source in the target scope stands, and the receipt names it.",
      ),
    occurredAt: z.iso
      .datetime()
      .optional()
      .describe(
        "When what the event reports happened, if earlier than now, such as for an event sent late or again. It orders the event's type's state, which keeps each key's latest event.",
      ),
  }),
);

const eventEmitOutputSchema = z.lazy(() =>
  z.object({
    accepted: z.boolean(),
    eventId: z.string().trim().min(1),
    scope: backofficeContextScopeSchema,
    source: z.string().trim().min(1),
    eventType: z.string().trim().min(1),
  }),
);

const automationEventDescriptorSchema = z.lazy(() =>
  z.object({
    source: z.string(),
    eventType: z.string(),
    label: z.string(),
    description: z.string().optional(),
    capabilityId: z.string(),
    payloadSchema: z.record(z.string(), z.unknown()).optional(),
    actorSchema: z.record(z.string(), z.unknown()).optional(),
    subjectSchema: z.record(z.string(), z.unknown()).optional(),
    example: z.unknown().optional(),
    keyPath: z.string().optional().describe(AUTOMATION_EVENT_KEY_PATH_DESCRIPTION),
  }),
);

const automationEventsCatalogListOutputSchema = z.lazy(() =>
  z.array(
    automationEventDescriptorSchema._zod.innerType.omit({
      payloadSchema: true,
      actorSchema: true,
      subjectSchema: true,
    }),
  ),
);

const automationEventCatalogGetInputSchema = z.lazy(() =>
  z.object({
    source: z.string().trim().min(1),
    eventType: z.string().trim().min(1),
  }),
);

export const eventsOperations = {
  "events.fire": {
    description:
      "Fire an automation event for the current context or a selected target scope. Sources starting with `app:` belong to installed apps, and only an app's own credential emits them. With an `idempotencyKey`, firing it again stores nothing more and returns the first event's receipt.",
    hints: reachingOutside(ACTION_HINTS.changes),
    permissions: [BACKOFFICE_PERMISSION.events.emit],
    input: eventEmitInputSchema,
    output: eventEmitOutputSchema,
  },
  "events.list": {
    description:
      "List stored automation events in the current scope, newest first, each with the routes it matched and where they stand. With ofType, only one source's events of one type.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.events.read],
    input: eventListInputSchema,
    output: automationEventListResultSchema,
  },
  "events.get": {
    description:
      "Get one stored automation event by id in the current scope, with each route it matched and where that route stands: about to act, retrying after an error, completed with what it did, or failed for good. Null when the scope has no event with that id, including one deleted since, as events are 30 days after they were stored.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.events.read],
    input: z.lazy(() => z.object({ id: z.string().trim().min(1) })),
    output: z.lazy(() => automationEventDetailSchema.nullable()),
  },
  "events.routes.list": {
    description:
      "List the routes in one state on stored events in the current scope, such as those that failed for good or are retrying, each with the event it matched, newest match first. Use events.get for the whole event.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.events.read],
    input: automationEventRoutesListInputSchema,
    output: automationEventRoutesListResultSchema,
  },
  "events.routes.retry": {
    description:
      "Retry a route that failed for good on a stored event, with a fresh set of attempts. The route acts as it was when the event matched it, with the route's current permissions, so retry after fixing what it depends on, such as a missing workflow run or permission; changes to the route's action apply only to new events. Returns the route, now pending, or null when the event did not match it.",
    hints: reachingOutside(ACTION_HINTS.changes),
    permissions: [BACKOFFICE_PERMISSION.router.modify],
    input: z.lazy(() =>
      z.object({ eventId: z.string().trim().min(1), routeId: z.string().trim().min(1) }),
    ),
    output: z.lazy(() => automationEventRouteDispatchSchema.nullable()),
  },
  "events.state.list": {
    description:
      "List an event type's state, which the event_state relation holds: for a type whose definition has a keyPath, each key's latest event, ordered by key. Each state names the key path its key was read with.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.events.read],
    input: automationEventStateListInputSchema,
    output: automationEventStateListResultSchema,
  },
  "events.state.get": {
    description:
      "Get the state of up to 50 keys of an event type: each key's latest event, as the event_state relation holds it, such as whether one incident's triage is running. Keys without state are left out.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.events.read],
    input: automationEventStateGetInputSchema,
    output: automationEventStateGetResultSchema,
  },
  "events.state.delete": {
    description:
      "Delete the state of an event type's keys, such as keys read with a key path the type no longer has. The events stay. A key's next event starts its state again.",
    hints: ACTION_HINTS.replaces,
    permissions: [BACKOFFICE_PERMISSION.events.manage],
    input: automationEventStateDeleteInputSchema,
    output: automationEventStateDeleteResultSchema,
  },
  "events.catalog.list": {
    description:
      "List known automation event source/type pairs from the Backoffice capability registry.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.events.read],
    input: z.void(),
    output: automationEventsCatalogListOutputSchema,
  },
  "events.catalog.get": {
    description: "Get one automation event descriptor and its JSON schemas.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.events.read],
    input: automationEventCatalogGetInputSchema,
    output: z.lazy(() => automationEventDescriptorSchema.nullable()),
  },
  "events.catalog.create": {
    description: "Create a scoped dynamic automation event definition with optional JSON schemas.",
    hints: ACTION_HINTS.adds,
    permissions: [BACKOFFICE_PERMISSION.events.manage],
    input: automationEventDefinitionCreateInputSchema,
    output: automationEventDefinitionSchema,
  },
  "events.catalog.update": {
    description:
      "Change a scoped dynamic automation event definition; the patch names only the fields that change. Returns null when the scope defines no such type.",
    hints: ACTION_HINTS.replaces,
    permissions: [BACKOFFICE_PERMISSION.events.manage],
    input: automationEventDefinitionUpdateInputSchema,
    output: z.lazy(() => automationEventDefinitionSchema.nullable()),
  },
} satisfies Record<string, BackofficeApiOperation>;

export type AutomationEventCatalogEntry = z.infer<typeof automationEventDescriptorSchema>;

export type AutomationEventsCatalogListOutput = z.infer<
  typeof automationEventsCatalogListOutputSchema
>;

export type AutomationEventCatalogGetInput = z.infer<typeof automationEventCatalogGetInputSchema>;
