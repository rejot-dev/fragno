import type { AutomationActors } from "@leyway/api/v0/automation";
import {
  type AutomationEvent,
  type AutomationEventCausation,
  automationEventDetailSchema,
  automationEventListResultSchema,
  automationEventRoutesListResultSchema,
  automationEventRouteDispatchSchema,
  automationEventStateDeleteResultSchema,
  automationEventStateGetResultSchema,
  automationEventStateListResultSchema,
  automationEventParentOf,
} from "@leyway/api/v0/events";
import {
  backofficeContextScopesEqual,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";

import { isSiteEventSource } from "@/artifacts/sites/site-events";
import {
  backofficeExecutionScopeRestriction,
  type BackofficeExecutionContext,
} from "@/backoffice-runtime/context";
import { BackofficeForbiddenError, BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { BackofficeObjectRegistry } from "@/backoffice-runtime/object-registry";
import {
  BackofficeOperationError,
  backofficeOperationErrorKindForStatus,
} from "@/backoffice-runtime/operation-error";

import { isInstalledAppEventSource } from "../../app-installations/authority";
import { automationRouteFromActor } from "../../automation/authority";
import { rethrowAutomationEventDefinitionFailure } from "../../automation/event-definitions";
import { packageOfEventSource } from "../../automation/package-event-source";
import { createAutomationsRouteCaller } from "../../automation/route-callers";
import type { EventRuntime } from "./event";
import {
  CONNECTION_PROFILE_RESERVED,
  isIntegrationConnectionProfileEvent,
} from "./integrations/integration-events";

export type { EventRuntime };

/**
 * Who fires events through the runtime. Events a workflow fires inherit the source and subject of
 * the event it runs with, and record the workflow as their cause.
 */
export type EventEmitter =
  | { kind: "caller" }
  | {
      kind: "workflow";
      workflowName: string;
      instanceId: string;
      /** A manual start synthesizes this event; it was never recorded, so it cannot be a parent. */
      startedBy: "event" | "manual";
      event: AutomationEvent;
    };

export type CreateEventRuntimeOptions = {
  objects: BackofficeObjectRegistry;
  emitter: EventEmitter;
  kernel: BackofficeKernel;
  execution: BackofficeExecutionContext;
  emittedEventActors?: AutomationActors;
  /** Installed apps always emit as `app:<appId>`, so automations can trust that source. */
  emittedEventSource?: string;
};

/**
 * Refuses an event of a package's source unless the work firing it runs as a route the package's
 * installation keeps in this workspace, as its principal or a delegate.
 */
async function assertPackageMayFire(
  options: CreateEventRuntimeOptions,
  source: string,
  listingId: string,
  receivingScope: BackofficeContextScope,
): Promise<void> {
  const { execution, objects } = options;
  // The installation's routes live in the workspace they fire from; another workspace's events of
  // the source belong to that workspace's own installation.
  if (!backofficeContextScopesEqual(receivingScope, execution.scope)) {
    throw new BackofficeForbiddenError(
      `The event source '${source}' belongs to the package ${listingId}; its installation's routes fire it only into their own workspace.`,
    );
  }
  for (const actor of [execution.actors.principal, ...execution.actors.delegation]) {
    if (actor === null || actor.role === "assistant") {
      continue;
    }
    const actorRoute = automationRouteFromActor(actor);
    // A route acts for its own workspace; one elsewhere cannot speak for this installation.
    if (
      actorRoute === null ||
      (actorRoute.routeScope !== null &&
        !backofficeContextScopesEqual(actorRoute.routeScope, execution.scope))
    ) {
      continue;
    }
    const route = await objects.automations
      .for(execution.scope)
      .commands.getRouteForAuthority({ id: actorRoute.routeId });
    if (
      route?.enabled &&
      route.steward.kind === "package" &&
      route.steward.listingId === listingId
    ) {
      return;
    }
  }
  throw new BackofficeForbiddenError(
    `The event source '${source}' belongs to the package ${listingId}; only its installation's routes fire it.`,
  );
}

const normalizeEventPayload = (payload: Record<string, unknown> | undefined) =>
  payload !== null && !Array.isArray(payload) && typeof payload === "object" ? payload : {};

function emittedEventCausation(emitter: EventEmitter): AutomationEventCausation {
  if (emitter.kind === "caller") {
    return { kind: "origin" };
  }
  return {
    kind: "workflow",
    workflowName: emitter.workflowName,
    instanceId: emitter.instanceId,
    parent: emitter.startedBy === "event" ? automationEventParentOf(emitter.event) : null,
  };
}

/**
 * The ID of the event a source fires under `idempotencyKey`. Each scope stores its own events, so
 * the key needs to be unique only among its source's events in the target scope.
 */
async function idempotentEventId(source: string, idempotencyKey: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify([source, idempotencyKey])),
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Builds an event runtime whose reads authorize against the same scope as emission. */
export function createEventRuntime(options: CreateEventRuntimeOptions): EventRuntime {
  const callRoute = createAutomationsRouteCaller({
    object: options.kernel.scoped(
      "AUTOMATIONS",
      options.execution.scope,
      options.objects.automations,
    ),
    context: { execution: options.execution },
  });
  return {
    listEvents: async ({ limit, cursor, ofType }) => {
      const query: Record<string, string> = {};
      if (limit !== undefined) {
        query.limit = limit.toString();
      }
      if (cursor !== undefined) {
        query.cursor = cursor;
      }
      if (ofType !== null) {
        query.source = ofType.source;
        query.eventType = ofType.eventType;
      }
      const response = await callRoute("GET", "/events", { query });
      if (response.type === "json") {
        return automationEventListResultSchema.parse(response.data);
      }
      throw new BackofficeOperationError(
        backofficeOperationErrorKindForStatus(response.status),
        `Events backend returned ${response.status}${response.type === "error" ? `: ${response.error.message}` : ""}`,
      );
    },
    listEventRoutes: async ({ status, limit, cursor }) => {
      const query: Record<string, string> = { status };
      if (limit !== undefined) {
        query.limit = limit.toString();
      }
      if (cursor !== undefined) {
        query.cursor = cursor;
      }
      const response = await callRoute("GET", "/event-routes", { query });
      if (response.type === "json") {
        return automationEventRoutesListResultSchema.parse(response.data);
      }
      throw new BackofficeOperationError(
        backofficeOperationErrorKindForStatus(response.status),
        `Events backend returned ${response.status}${response.type === "error" ? `: ${response.error.message}` : ""}`,
      );
    },
    getEvent: async ({ id }) => {
      const response = await callRoute("GET", "/events/:eventId", { pathParams: { eventId: id } });
      if (response.type === "error" && response.status === 404) {
        return null;
      }
      if (response.type === "json") {
        return automationEventDetailSchema.parse(response.data);
      }
      throw new BackofficeOperationError(
        backofficeOperationErrorKindForStatus(response.status),
        `Events backend returned ${response.status}${response.type === "error" ? `: ${response.error.message}` : ""}`,
      );
    },
    retryEventRoute: async ({ eventId, routeId }) => {
      const response = await callRoute("POST", "/events/:eventId/routes/:routeId/retry", {
        pathParams: { eventId, routeId },
      });
      if (response.type === "error" && response.status === 404) {
        return null;
      }
      if (response.type === "json") {
        return automationEventRouteDispatchSchema.parse(response.data);
      }
      throw new BackofficeOperationError(
        backofficeOperationErrorKindForStatus(response.status),
        `Events backend returned ${response.status}${response.type === "error" ? `: ${response.error.message}` : ""}`,
      );
    },
    listEventState: async ({ source, eventType, limit, cursor }) => {
      const query: Record<string, string> = { source, eventType };
      if (limit !== undefined) {
        query.limit = limit.toString();
      }
      if (cursor !== undefined) {
        query.cursor = cursor;
      }
      const response = await callRoute("GET", "/event-state", { query });
      if (response.type === "json") {
        return automationEventStateListResultSchema.parse(response.data);
      }
      throw new BackofficeOperationError(
        backofficeOperationErrorKindForStatus(response.status),
        `Events backend returned ${response.status}${response.type === "error" ? `: ${response.error.message}` : ""}`,
      );
    },
    getEventStates: async (input) => {
      const response = await callRoute("POST", "/event-state/get", { body: input });
      if (response.type === "json") {
        return automationEventStateGetResultSchema.parse(response.data);
      }
      throw new BackofficeOperationError(
        backofficeOperationErrorKindForStatus(response.status),
        `Events backend returned ${response.status}${response.type === "error" ? `: ${response.error.message}` : ""}`,
      );
    },
    deleteEventState: async (input) => {
      const response = await callRoute("POST", "/event-state/delete", { body: input });
      if (response.type === "json") {
        return automationEventStateDeleteResultSchema.parse(response.data);
      }
      throw new BackofficeOperationError(
        backofficeOperationErrorKindForStatus(response.status),
        `Events backend returned ${response.status}${response.type === "error" ? `: ${response.error.message}` : ""}`,
      );
    },
    emitEvent: async ({
      eventType,
      source,
      subjectUserId,
      payload,
      targetScope,
      idempotencyKey,
      occurredAt,
    }) => {
      const { emitter } = options;
      const parentEvent = emitter.kind === "workflow" ? emitter.event : undefined;
      const currentScope = options.execution.scope;
      if (parentEvent && !backofficeContextScopesEqual(parentEvent.scope, currentScope)) {
        throw new Error("Parent automation event scope must match the execution scope.");
      }

      const resolvedTargetScope = targetScope ?? currentScope;

      if (!backofficeContextScopesEqual(resolvedTargetScope, currentScope)) {
        await options.kernel.assertScopeAllowedByOwner({
          ownerScope: currentScope,
          targetScope: resolvedTargetScope,
          operation: "automation.forward-event",
        });
        options.kernel.assertScopedContextAccess(options.execution, resolvedTargetScope);
      }

      const targetProject =
        resolvedTargetScope.kind === "project"
          ? await options.objects.automations
              .for(resolvedTargetScope.owner)
              .commands.resolveProjectForExecution({ projectId: resolvedTargetScope.projectId })
          : null;

      if (resolvedTargetScope.kind === "project" && !targetProject) {
        throw new BackofficeOperationError(
          "not_found",
          `Project '${resolvedTargetScope.projectId}' is not available.`,
        );
      }

      const { emittedEventSource } = options;
      if (source !== undefined && source !== emittedEventSource) {
        if (emittedEventSource !== undefined) {
          throw new BackofficeForbiddenError(
            `Events from this credential have the source '${emittedEventSource}'.`,
          );
        }
        // Inheriting a parent event's app or site source stays allowed: that event came from it.
        if (isInstalledAppEventSource(source)) {
          throw new BackofficeForbiddenError(
            `The event source '${source}' belongs to an installed app.`,
          );
        }
        if (isSiteEventSource(source)) {
          throw new BackofficeForbiddenError(
            `The event source '${source}' belongs to a site's Worker.`,
          );
        }
      }
      const nextSource = emittedEventSource ?? source ?? parentEvent?.source;
      if (!nextSource) {
        throw new Error("events.fire source is required without a parent automation event.");
      }
      if (isIntegrationConnectionProfileEvent({ source: nextSource, eventType })) {
        throw new BackofficeForbiddenError(CONNECTION_PROFILE_RESERVED);
      }
      const packageListingId = packageOfEventSource(nextSource);
      if (packageListingId !== null) {
        await assertPackageMayFire(options, nextSource, packageListingId, resolvedTargetScope);
      }

      const now = new Date();
      const nextEvent: AutomationEvent = {
        // Ingestion stores an event ID once, so an event fired again under its key is the first.
        id:
          idempotencyKey === undefined
            ? crypto.randomUUID()
            : await idempotentEventId(nextSource, idempotencyKey),
        scope: resolvedTargetScope,
        scopeRestriction: backofficeExecutionScopeRestriction(options.execution),
        source: nextSource,
        eventType,
        // A time later than now, as another machine's clock may give, counts as now.
        occurredAt:
          occurredAt === undefined || new Date(occurredAt) > now
            ? now.toISOString()
            : new Date(occurredAt).toISOString(),
        sequence: null,
        payload: normalizeEventPayload(payload),
        actors: options.emittedEventActors ?? options.execution.actors,
        // What the event starts is for whom the work that fired it is.
        allocation: options.execution.allocation,
        subject:
          resolvedTargetScope.kind === "project"
            ? {
                ...parentEvent?.subject,
                scope: resolvedTargetScope,
                ...(subjectUserId ? { userId: subjectUserId } : {}),
              }
            : subjectUserId
              ? { userId: subjectUserId }
              : (parentEvent?.subject ?? null),
        causation: emittedEventCausation(emitter),
      };

      const targetObject = options.kernel.scoped(
        "AUTOMATIONS",
        resolvedTargetScope,
        options.objects.automations,
      );
      await targetObject.commands
        .triggerIngestEvent(nextEvent)
        .catch(rethrowAutomationEventDefinitionFailure);

      return {
        accepted: true,
        eventId: nextEvent.id,
        scope: nextEvent.scope,
        source: nextEvent.source,
        eventType: nextEvent.eventType,
      };
    },
  };
}

/** Provides the same unavailable-runtime failure for stored event reads and emission. */
export function createUnavailableEventRuntime(
  message = "Events runtime is not available in this execution context",
): EventRuntime {
  return {
    emitEvent: async () => {
      throw new Error(message);
    },
    listEvents: async () => {
      throw new Error(message);
    },
    listEventRoutes: async () => {
      throw new Error(message);
    },
    getEvent: async () => {
      throw new Error(message);
    },
    retryEventRoute: async () => {
      throw new Error(message);
    },
    listEventState: async () => {
      throw new Error(message);
    },
    getEventStates: async () => {
      throw new Error(message);
    },
    deleteEventState: async () => {
      throw new Error(message);
    },
  };
}
