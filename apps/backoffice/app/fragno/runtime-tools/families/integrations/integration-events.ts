import {
  integrationAuthMethodSchema,
  integrationConnectionIdSchema,
  type IntegrationConnection,
  type IntegrationInspection,
} from "@leyway/api/v0/integrations";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import { type BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import type {
  AutomationsCommands,
  BackofficeRpcContext,
} from "@/backoffice-runtime/object-registry";
import { AUTOMATION_SYSTEM_INITIATOR } from "@/fragno/automation/actors";

export const INTEGRATIONS_EVENT_SOURCE = "integrations";

/** Starts the ID of an event a backfill records: a state that was already so, not a change. */
export const INTEGRATION_BACKFILL_EVENT_PREFIX = "integrations-backfill:";

/** Workers AI's connection, which every scope has without anyone connecting it. */
export const WORKERS_AI_CONNECTION_ID = "backoffice#workers-ai";

/** An existing connection is ready or unavailable; only removal reports disconnected. */
export type IntegrationConnectionState = "ready" | "unavailable";

/** How an existing connection presents itself; its state events carry it so views need no source read. */
export type IntegrationConnectionLabel = Pick<IntegrationConnection, "name" | "authMethod">;

const integrationConnectionLabelShape = {
  name: z.string().describe("The connection's display name, as integrations.list reports it."),
  authMethod: integrationAuthMethodSchema.nullable(),
};

/** For sources whose readiness is exactly stored configuration plus authorization. */
export function connectionStateOfInspection(
  inspection: IntegrationInspection,
): IntegrationConnectionState {
  if (inspection.configuration.status === "missing") {
    return "unavailable";
  }
  // Not-checked comes from sources that keep no authorization state beyond the saved configuration.
  switch (inspection.authorization.status) {
    case "available":
    case "not-required":
    case "not-checked":
      return "ready";
    case "missing":
    case "expired":
      return "unavailable";
    default:
      throw new Error("Integration authorization status is unsupported.", {
        cause: inspection.authorization satisfies never,
      });
  }
}

/**
 * Each event names its connection in its payload too, as the key its state is kept under, so the
 * latest event of each state is the connection's state.
 */
export const INTEGRATION_CONNECTION_KEY_PATH = "$.connectionId";

const integrationConnectionPayloadShape = {
  connectionId: integrationConnectionIdSchema.describe(
    "Integration address, e.g. api#billing; the same as the subject's.",
  ),
  service: z.string().min(1).describe("Service ID from integrations.discover, e.g. api."),
};

/** What the state of a connection event holds; events stored before payloads named it hold no more. */
export type IntegrationConnectionStatePayload = {
  connectionId: string;
  service: string;
} & ({} | IntegrationConnectionLabel);

// Pages load a profile's icon and link to its website, so it holds none but secure addresses.
const integrationConnectionProfileShape = {
  title: z.string().nullable().describe("What the service calls itself."),
  description: z.string().nullable(),
  websiteUrl: z.url({ protocol: /^https$/ }).nullable(),
  icon: z
    .strictObject({
      lightUrl: z.url({ protocol: /^https$/ }),
      darkUrl: z.url({ protocol: /^https$/ }),
    })
    .nullable()
    .describe("The service's own icon for each theme; the URLs match when it has one for both."),
};

/** How a connection's service presents itself, in its own words; null where it says nothing. */
export type IntegrationConnectionProfile = z.output<
  z.ZodObject<typeof integrationConnectionProfileShape>
>;

const integrationConnectionSubjectSchema = z.object({
  scope: z.looseObject({ kind: z.string().min(1) }),
  orgId: z.string().min(1).optional(),
  service: z.string().min(1).describe("Service ID from integrations.discover, e.g. api."),
  // Any principal may fire this source, so a stored address is parsed, not trusted.
  connectionId: integrationConnectionIdSchema.describe(
    "Integration address, e.g. api#billing; it resolves in the event's scope.",
  ),
});

export const connectionEventStates = {
  "connection.ready": "ready",
  "connection.unavailable": "unavailable",
  "connection.disconnected": "disconnected",
} as const satisfies Record<string, IntegrationConnectionState | "disconnected">;

/** Reports how a connection's service presents itself, and nothing about the connection's state. */
export const CONNECTION_DESCRIBED = "connection.described";

/** What the state of a `connection.described` event holds. */
export type IntegrationConnectionDescribedPayload = {
  connectionId: string;
  service: string;
} & IntegrationConnectionProfile;

/**
 * Whether an event describes a connection. Pages load a profile's icon, and only the connection's
 * source can check it against the service's address. So unlike a connection's state, nobody may fire
 * one, and no route may forward or reclassify an event into one.
 */
export function isIntegrationConnectionProfileEvent(type: { source: string; eventType: string }) {
  return type.source === INTEGRATIONS_EVENT_SOURCE && type.eventType === CONNECTION_DESCRIBED;
}

export const CONNECTION_PROFILE_RESERVED =
  "integrations connection.described events are reserved: only a connection's source records how its service presents itself.";

/** Whether events of this type report a connection's state. */
export function isIntegrationConnectionEvent(type: { source: string; eventType: string }) {
  return (
    type.source === INTEGRATIONS_EVENT_SOURCE &&
    Object.hasOwn(connectionEventStates, type.eventType)
  );
}

/**
 * Reads a stored event as a connection state change, or null if it is not one. Any principal that
 * may emit events can use this source, so stored events are validated rather than trusted.
 */
export function readIntegrationConnectionEvent(event: {
  source: string;
  eventType: string;
  payload: unknown;
  subject: unknown;
}) {
  const subject = integrationConnectionSubjectSchema.safeParse(event.subject);
  if (!isIntegrationConnectionEvent(event) || !subject.success) {
    return null;
  }
  // Reads the label off a payload that also names the connection.
  const label = z.object(integrationConnectionLabelShape).safeParse(event.payload);
  return {
    state: connectionEventStates[event.eventType as keyof typeof connectionEventStates],
    service: subject.data.service,
    connectionId: subject.data.connectionId,
    // Disconnections carry none, and neither do events recorded before state events carried labels.
    label: label.success ? label.data : null,
  };
}

// Every change that leaves the state fires, so consumers must tolerate repeats.
const repeatNote =
  "Fires for changes made through integrations.*, native pages, OAuth callbacks, and provider webhooks, each time a change leaves the connection in this state.";

/** Connection state changes every integration service reports, keyed by the integration address. */
export const integrationConnectionEvents = [
  {
    source: INTEGRATIONS_EVENT_SOURCE,
    eventType: "connection.ready",
    label: "Integration connection ready",
    description: `The connection's stored configuration and authorization are in place. Providers can still reject requests; integrations.verify checks live access. ${repeatNote}`,
    payloadSchema: z.strictObject({
      ...integrationConnectionPayloadShape,
      ...integrationConnectionLabelShape,
    }),
    subjectSchema: integrationConnectionSubjectSchema,
    example: {
      connectionId: "api#billing",
      service: "api",
      name: "Billing API",
      authMethod: "bearer",
    },
    keyPath: INTEGRATION_CONNECTION_KEY_PATH,
  },
  {
    source: INTEGRATIONS_EVENT_SOURCE,
    eventType: "connection.unavailable",
    label: "Integration connection unavailable",
    description: `The connection exists but cannot be used, for example while consent is pending, after credentials were cleared or rejected, or while the provider installation is suspended. It also fires when an API or MCP access token without a refresh token expires. integrations.get lists the next steps. ${repeatNote}`,
    payloadSchema: z.strictObject({
      ...integrationConnectionPayloadShape,
      ...integrationConnectionLabelShape,
    }),
    subjectSchema: integrationConnectionSubjectSchema,
    example: {
      connectionId: "api#billing",
      service: "api",
      name: "Billing API",
      authMethod: "bearer",
    },
    keyPath: INTEGRATION_CONNECTION_KEY_PATH,
  },
  {
    source: INTEGRATIONS_EVENT_SOURCE,
    eventType: "connection.disconnected",
    label: "Integration connection disconnected",
    description: `The connection was removed; its address resolves again only after setup. ${repeatNote}`,
    payloadSchema: z.strictObject(integrationConnectionPayloadShape),
    subjectSchema: integrationConnectionSubjectSchema,
    example: { connectionId: "api#billing", service: "api" },
    keyPath: INTEGRATION_CONNECTION_KEY_PATH,
  },
] as const;

/**
 * Separate from the state events, so learning a service's icon never runs what is routed on a
 * connection becoming ready.
 */
export const integrationConnectionDescribedEvent = {
  source: INTEGRATIONS_EVENT_SOURCE,
  eventType: CONNECTION_DESCRIBED,
  label: "Integration connection described",
  description:
    "The connection's service said how it presents itself: its title, description, website, and icon, in its own words. MCP servers do, when Leyway first reaches them and when any of it changes. It says nothing about whether the connection works.",
  payloadSchema: z.strictObject({
    ...integrationConnectionPayloadShape,
    ...integrationConnectionProfileShape,
  }),
  subjectSchema: integrationConnectionSubjectSchema,
  example: {
    connectionId: "mcp#docs",
    service: "mcp",
    title: "Acme Docs",
    description: "Search Acme's documentation.",
    websiteUrl: "https://docs.acme.example",
    icon: {
      lightUrl: "https://docs.acme.example/icon.svg",
      darkUrl: "https://docs.acme.example/icon-dark.svg",
    },
  },
  keyPath: INTEGRATION_CONNECTION_KEY_PATH,
} as const;

/**
 * Records a state change reported by the source that owns the connection. Sources call this from
 * their own durable hooks, because native pages, OAuth callbacks, and provider webhooks change
 * connections without passing through integrations.*.
 */
export async function recordIntegrationConnectionState(
  automations: Pick<AutomationsCommands, "ingestEvent">,
  change: ConnectionReport &
    (
      | { state: IntegrationConnectionState; label: IntegrationConnectionLabel }
      | { state: "disconnected" }
    ),
  context: BackofficeRpcContext,
) {
  await ingestConnectionEvent(
    automations,
    `connection.${change.state}`,
    change,
    {
      connectionId: change.connectionId,
      service: change.service,
      ...(change.state === "disconnected" ? {} : change.label),
    } satisfies IntegrationConnectionStatePayload,
    context,
  );
}

type ConnectionReport = {
  /** Unique per source change, such as the durable hook ID, so redelivery records one event. */
  id: string;
  scope: BackofficeContextScope;
  service: string;
  connectionId: string;
  occurredAt: Date;
  /** The durable hook's `order`, when a hook records the change; see `AutomationEvent.sequence`. */
  sequence: string | null;
};

/** Records how the connection's service presents itself, as its source learned it. */
export async function recordIntegrationConnectionProfile(
  automations: Pick<AutomationsCommands, "ingestEvent">,
  report: ConnectionReport & { profile: IntegrationConnectionProfile },
  context: BackofficeRpcContext,
) {
  await ingestConnectionEvent(
    automations,
    CONNECTION_DESCRIBED,
    report,
    {
      connectionId: report.connectionId,
      service: report.service,
      ...report.profile,
    } satisfies IntegrationConnectionDescribedPayload,
    context,
  );
}

async function ingestConnectionEvent(
  automations: Pick<AutomationsCommands, "ingestEvent">,
  eventType: string,
  report: ConnectionReport,
  payload: Record<string, unknown>,
  context: BackofficeRpcContext,
) {
  await automations.ingestEvent(
    {
      id: `${report.id}:${eventType}`,
      scopeRestriction: null,
      scope: report.scope,
      source: INTEGRATIONS_EVENT_SOURCE,
      eventType,
      occurredAt: report.occurredAt.toISOString(),
      sequence: report.sequence,
      payload,
      allocation: UNALLOCATED,
      actors: { initiator: AUTOMATION_SYSTEM_INITIATOR, principal: null, delegation: [] },
      subject: {
        scope: report.scope,
        service: report.service,
        connectionId: report.connectionId,
      },
      causation: { kind: "origin" },
    },
    context,
  );
}

/**
 * Outbox item a singleton configuration slot writes when it is saved or cleared. It carries its
 * scope because clearing removes the stored configuration the item is dispatched after.
 */
export type IntegrationSlotOutboxItem = {
  id: string;
  type: "connection.ready" | "connection.disconnected";
  createdAt: string;
  scope: BackofficeContextScope;
};

/** Records a slot outbox item as the connection state it reports. */
export async function recordIntegrationSlotChange(
  automationsFor: (scope: BackofficeContextScope) => Pick<AutomationsCommands, "ingestEvent">,
  item: IntegrationSlotOutboxItem,
  slot: Pick<IntegrationConnection, "connectionId" | "integrationId" | "name" | "authMethod">,
) {
  const change = {
    id: item.id,
    scope: item.scope,
    service: slot.integrationId,
    connectionId: slot.connectionId,
    occurredAt: new Date(item.createdAt),
    sequence: null,
  };
  await recordIntegrationConnectionState(
    automationsFor(item.scope),
    item.type === "connection.ready"
      ? { ...change, state: "ready", label: { name: slot.name, authMethod: slot.authMethod } }
      : { ...change, state: "disconnected" },
    { propagationContext: null },
  );
}
