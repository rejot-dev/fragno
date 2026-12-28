import type {
  AutomationActors,
  AutomationRouteDefinition,
  AutomationRouteSteward,
} from "@leyway/api/v0/automation";
import type { AutomationEvent } from "@leyway/api/v0/events";

import type { HookFn, TypedUnitOfWork } from "@fragno-dev/db";

import type { AutomationEventIdentity } from "./contracts";
import {
  automationFragmentSchema,
  type EventExpiryPass,
  type EventFoldReplayPass,
  type RunStepExpiryPass,
} from "./schema";

export type AutomationEventIngestionPayload = {
  event: AutomationEvent;
  reclassificationChain: readonly AutomationEventIdentity[];
  route?: AutomationRouteDefinition;
};

/**
 * One matched route acting on one event. The route is snapshotted when the event matches it, so a
 * route changed or deleted while this hook waits to retry still acts as it was matched.
 */
export type AutomationRouteDispatchPayload = {
  event: AutomationEvent;
  route: AutomationRouteDefinition;
  reclassificationChain: readonly AutomationEventIdentity[];
};

export type AutomationRouteScheduleDispatchPayload =
  | {
      kind: "initialize";
      routeId: string;
    }
  | {
      kind: "dispatch";
      routeId: string;
      scheduledFor: string;
    }
  | {
      kind: "manual";
      eventId: string;
      route: AutomationRouteDefinition;
    };

/** One event to keep in its type's state, under the key its key path read as it was stored. */
export type EventStateEntry = {
  eventId: string;
  source: string;
  eventType: string;
  key: string;
  keyPath: string;
};

/** A route as it was created, for whoever reports that it was. */
export type AutomationRouteCreation = {
  actors: AutomationActors;
  steward: AutomationRouteSteward["kind"];
  trigger: AutomationRouteDefinition["trigger"]["kind"];
};

/**
 * Shared by storage runtimes that emit fragment hooks. Keeping the complete hook contract here
 * prevents unrelated feature runtimes from importing one another when a new hook is added.
 */
export type AutomationInternalHooks = {
  internalIngestEvent: HookFn<AutomationEventIngestionPayload>;
  internalDispatchRoute: HookFn<AutomationRouteDispatchPayload>;
  internalDispatchRouteSchedule: HookFn<AutomationRouteScheduleDispatchPayload>;
  internalReplayEventFold: HookFn<EventFoldReplayPass>;
  internalExpireEvents: HookFn<EventExpiryPass>;
  internalExpireRunSteps: HookFn<RunStepExpiryPass>;
  internalKeepEventState: HookFn<EventStateEntry>;
  internalReportRouteCreated: HookFn<AutomationRouteCreation>;
  internalPublishProjectWiring: HookFn<Record<string, never>>;
  internalAskProjectWiring: HookFn<{ projectId: string }>;
};

export type AutomationHookUnitOfWork = TypedUnitOfWork<
  typeof automationFragmentSchema,
  [],
  unknown,
  AutomationInternalHooks
>;
