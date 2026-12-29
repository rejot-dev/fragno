import type {
  ProjectConnectorTriggerAccountGateway,
  ProjectConnectorTriggerEventPayload,
} from "@fragno-dev/project-connector-fragment/definition";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import type { BackofficeOrganizationContextScope } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import type { AutomationsCommands } from "@/backoffice-runtime/object-registry";
import { AUTOMATION_SYSTEM_INITIATOR } from "@/fragno/automation/actors";

/**
 * Turns one OOMOL trigger into one Leyway event of its service. OOMOL's payload is OOMOL's
 * contract, so the translator is the edge: it validates the payload and builds one Backoffice
 * trusts, and a workflow binds to the Leyway event, which survives OOMOL changing its payload.
 */
/**
 * How often a new subscription to a polled trigger polls, until its owner changes it. OOMOL polls
 * every two minutes unless told otherwise; half an hour takes a fifteenth of the polls, so a polled
 * trigger reports up to half an hour late.
 */
const CONNECTOR_TRIGGER_POLL_INTERVAL_SECONDS = 30 * 60;

type ConnectorTriggerTranslator = {
  service: string;
  eventType: string;
  label: string;
  description: string;
  triggerId: string;
  /** What Backoffice subscribes with; the event carries every message the trigger reports. */
  config: Record<string, unknown>;
  /**
   * How often OOMOL polls a new subscription, and the least its owner can set, from the trigger
   * type's `minIntervalSeconds`; null for a push trigger, which it does not poll.
   */
  pollInterval: { defaultSeconds: number; minimumSeconds: number } | null;
  payloadSchema: z.ZodType;
  example: Record<string, unknown>;
  translate(
    delivery: ProjectConnectorTriggerEventPayload,
    gateway: ProjectConnectorTriggerAccountGateway,
  ): Promise<{ payload: Record<string, unknown>; sender: string; occurredAt: string } | null>;
};

const gmailTriggerPayloadSchema = z.object({
  messageId: z.string().min(1),
  threadId: z.string().min(1),
  labelIds: z.array(z.string()),
  subject: z.string(),
  sender: z.string(),
  to: z.string(),
  messageTimestamp: z.string(),
});

const gmailMessageReceivedPayloadSchema = z.strictObject({
  messageId: z.string().describe("Gmail's message ID, which differs per mailbox."),
  threadId: z.string(),
  internetMessageId: z
    .string()
    .nullable()
    .describe("The RFC Message-ID header, the same in every mailbox; null when the mail has none."),
  emailKey: z
    .string()
    .describe(
      "Names the email across mailboxes: SHA-256 of internetMessageId, or messageId without one. Build instanceIdTemplate from it to act once per email when several members share.",
    ),
  sender: z.string().describe("The From header as Gmail reports it."),
  to: z.string().describe("The To header as Gmail reports it."),
  subject: z.string(),
  labelIds: z.array(z.string()),
  receivedAt: z.iso.datetime(),
});

// `format: "metadata"` answers with the headers alone; `gmail.get_message` has no Message-ID.
const gmailMessageHeadersSchema = z.object({
  payload: z
    .object({ headers: z.array(z.object({ name: z.string(), value: z.string() })) })
    .nullable(),
});

const gmailMessageReceived: ConnectorTriggerTranslator = {
  service: "gmail",
  eventType: "message.received",
  label: "Gmail message received",
  description:
    "A message arrived in a connected Gmail mailbox, while the connection has a subscription to it (triggers.subscribe). The principal is the mailbox's owner; subject names the connection and its address. OOMOL polls the mailbox every 30 minutes unless the owner changed it (triggers.setInterval), so the event can follow the message by that long. Read the body with the connection's gmail actions.",
  triggerId: "gmail.on_message_received",
  config: {},
  pollInterval: { defaultSeconds: CONNECTOR_TRIGGER_POLL_INTERVAL_SECONDS, minimumSeconds: 120 },
  payloadSchema: gmailMessageReceivedPayloadSchema,
  example: {
    messageId: "18f2b6c1d2e3f4a5",
    threadId: "18f2b6c1d2e3f4a5",
    internetMessageId: "<CAF1234@mail.gmail.com>",
    emailKey: "9f2c3a1e…",
    sender: "Customer <customer@acme.com>",
    to: "you@example.com",
    subject: "Invoice question",
    labelIds: ["INBOX", "UNREAD"],
    receivedAt: "2026-12-29T09:14:00.000Z",
  } satisfies z.input<typeof gmailMessageReceivedPayloadSchema>,
  async translate(delivery, gateway) {
    const parsed = gmailTriggerPayloadSchema.safeParse(delivery.payload);
    if (!parsed.success) {
      return null;
    }
    const message = parsed.data;
    const internetMessageId = await readGmailMessageId(gateway, message.messageId);
    const payload: z.output<typeof gmailMessageReceivedPayloadSchema> = {
      messageId: message.messageId,
      threadId: message.threadId,
      internetMessageId,
      emailKey: internetMessageId ? await sha256Hex(internetMessageId) : message.messageId,
      sender: message.sender,
      to: message.to,
      subject: message.subject,
      labelIds: message.labelIds,
      receivedAt: receivedAt(message.messageTimestamp, delivery.createdAt),
    };
    return { payload, sender: message.sender, occurredAt: payload.receivedAt };
  },
};

const connectorTriggerTranslators: readonly ConnectorTriggerTranslator[] = [gmailMessageReceived];

/** The event types a service's connections can subscribe to. */
export function connectorTriggerTranslatorsOf(service: string) {
  return connectorTriggerTranslators.filter((translator) => translator.service === service);
}

/** Whether a service's connections can share events, which needs a translator. */
/** The translator of one OOMOL trigger, or null for a trigger Backoffice does not translate. */
export function connectorTriggerTranslatorOf(triggerId: string) {
  return (
    connectorTriggerTranslators.find((translator) => translator.triggerId === triggerId) ?? null
  );
}

export const CONNECTOR_TRIGGER_SOURCES = [
  ...new Set(connectorTriggerTranslators.map(({ service }) => service)),
];

const SHARING_CHANGED_EVENT_TYPE = "sharing.changed";

export const connectorSharingChangedPayloadSchema = z.strictObject({
  share: z
    .string()
    .describe("<userId>:<connectionId>:<eventType>, which keeps each share's state."),
  userId: z.string(),
  connectionId: z.string(),
  account: z.string().nullable().describe("The connection's address, when the provider has one."),
  eventType: z.string(),
  shared: z.boolean(),
});

const connectorTriggerSubjectSchema = z.object({
  scope: z.object({ kind: z.literal("user"), userId: z.string() }),
  userId: z.string(),
  connectionId: z.string(),
  account: z.string().nullable(),
});

/** The Connector capability's events: each translated trigger, and each service's sharing. */
export const connectorTriggerEvents = [
  ...connectorTriggerTranslators.map((translator) => ({
    source: translator.service,
    eventType: translator.eventType,
    label: translator.label,
    description: translator.description,
    payloadSchema: translator.payloadSchema,
    subjectSchema: connectorTriggerSubjectSchema,
    example: translator.example,
  })),
  ...CONNECTOR_TRIGGER_SOURCES.map((service) => ({
    source: service,
    eventType: SHARING_CHANGED_EVENT_TYPE,
    label: "Connection sharing changed",
    description:
      "A member started or stopped sharing a connection's events of one type with this organization (triggers.share, triggers.unshare). Kept as state per share, so the latest says whose connections flow in.",
    payloadSchema: connectorSharingChangedPayloadSchema,
    example: {
      share: "user_B:connector#n_AbC:message.received",
      userId: "user_B",
      connectionId: "connector#n_AbC",
      account: "b@example.com",
      eventType: "message.received",
      shared: true,
    } satisfies z.input<typeof connectorSharingChangedPayloadSchema>,
    keyPath: "$.share",
  })),
];

/** Records in the organization that a member started or stopped sharing a connection's events. */
export async function recordConnectorSharingChanged(
  automations: Pick<AutomationsCommands, "ingestEvent">,
  {
    organizationScope,
    service,
    change,
  }: {
    organizationScope: BackofficeOrganizationContextScope;
    service: string;
    change: Omit<z.output<typeof connectorSharingChangedPayloadSchema>, "share">;
  },
) {
  const share = `${change.userId}:${change.connectionId}:${change.eventType}`;
  await automations.ingestEvent({
    id: `connector-sharing:${crypto.randomUUID()}`,
    scopeRestriction: null,
    scope: organizationScope,
    source: service,
    eventType: SHARING_CHANGED_EVENT_TYPE,
    occurredAt: new Date().toISOString(),
    sequence: null,
    payload: { share, ...change },
    allocation: UNALLOCATED,
    actors: {
      // Backoffice records it; the member who shared is its principal.
      initiator: AUTOMATION_SYSTEM_INITIATOR,
      principal: { scope: "internal", type: "user", id: change.userId, role: "principal" },
      delegation: [],
    },
    subject: { scope: organizationScope, userId: change.userId, connectionId: change.connectionId },
    causation: { kind: "origin" },
  });
}

/**
 * The message's RFC Message-ID, or null when it has none or the account's configuration does not
 * allow reading it. A gateway outage throws, so the hook retries.
 */
async function readGmailMessageId(
  gateway: ProjectConnectorTriggerAccountGateway,
  messageId: string,
): Promise<string | null> {
  const execution = await gateway.execute("gmail.fetch_message_by_message_id", {
    messageId,
    format: "metadata",
  });
  if (execution.status === "refused") {
    console.warn("Gmail message headers could not be read", { code: execution.code });
    return null;
  }
  const parsed = gmailMessageHeadersSchema.safeParse(execution.output);
  if (!parsed.success || !parsed.data.payload) {
    return null;
  }
  return (
    parsed.data.payload.headers.find(({ name }) => name.toLowerCase() === "message-id")?.value ??
    null
  );
}

/** Gmail reports milliseconds since the epoch as a string; the envelope's time stands in otherwise. */
function receivedAt(messageTimestamp: string, envelopeCreatedAt: number): string {
  const epochMs = /^\d+$/.test(messageTimestamp)
    ? Number(messageTimestamp)
    : Date.parse(messageTimestamp);
  return new Date(Number.isFinite(epochMs) ? epochMs : envelopeCreatedAt).toISOString();
}

async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
