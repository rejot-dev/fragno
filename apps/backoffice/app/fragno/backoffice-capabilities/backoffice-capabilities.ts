import type { z } from "zod";

import type { AutomationExternalEntityDefinition } from "@/fragno/automation/contracts";
import { zodSchemaToJsonSchema } from "@/lib/zod/zod-formatter";

import { apiCapability } from "./capabilities/api";
import {
  AUTH_AUTOMATION_EVENT_ORGANIZATION_CREATED,
  AUTH_AUTOMATION_EVENT_ORGANIZATION_UPDATED,
  AUTH_AUTOMATION_SOURCE,
  authCapability,
} from "./capabilities/auth";
import { automationsCapability } from "./capabilities/automations";
import { codemodeCapability } from "./capabilities/codemode";
import { feedbackCapability } from "./capabilities/feedback";
import { githubCapability } from "./capabilities/github";
import { integrationsCapability } from "./capabilities/integrations";
import { mcpCapability } from "./capabilities/mcp";
import { otpCapability } from "./capabilities/otp";
import { piCapability } from "./capabilities/pi";
import { connectorCapability } from "./capabilities/project-connector";
import {
  EMAIL_AUTOMATION_EVENT_MESSAGE_RECEIVED,
  MAILBOX_EMAIL_STATUS_AUTOMATION_EVENTS,
  EMAIL_AUTOMATION_SOURCE,
  resendCapability,
} from "./capabilities/resend";
import { sandboxCapability } from "./capabilities/sandbox";
import { telegramCapability } from "./capabilities/telegram";

export type BackofficeCapabilityKind = "connection" | "system";

export type BackofficeCapabilityId =
  | "api"
  | "automations"
  | "auth"
  | "codemode"
  | "feedback"
  | "github"
  | "integrations"
  | "mcp"
  | "connector"
  | "otp"
  | "pi"
  | "resend"
  | "sandbox"
  | "telegram"
  | "upload";

type BackofficeAutomationEventDescriptor = {
  source: string;
  eventType: string;
  label: string;
  description?: string;
  payloadSchema?: z.ZodType;
  actorSchema?: z.ZodType;
  subjectSchema?: z.ZodType;
  example?: unknown;
  /**
   * Shrinks the validated payload a stored event keeps, for deliveries whose body the receiving
   * integration retains. Routes still see the whole payload. Omitted, events are stored whole.
   */
  storedPayload?: (payload: Record<string, unknown>) => Record<string, unknown>;
  /** Where its events hold the key their state is kept under; omitted, no state is kept. */
  keyPath?: string;
};

/** Declares a user-facing event producer independently from lifecycle events a capability emits. */
type CapabilityEventSourceContribution = {
  source: string;
  label: string;
  description: string;
};

/** Collects the independent product roles contributed by one Backoffice capability. */
type CapabilityContributions = {
  eventSources: readonly CapabilityEventSourceContribution[];
  actionProviders: readonly string[];
  skillPaths: readonly string[];
  externalEntities: readonly AutomationExternalEntityDefinition[];
  automationEvents: readonly BackofficeAutomationEventDescriptor[];
};

export type BackofficeCapability = {
  id: BackofficeCapabilityId;
  label: string;
  contributions: CapabilityContributions;
};

export const backofficeCapabilities: readonly BackofficeCapability[] = [
  apiCapability,
  telegramCapability,
  mcpCapability,
  connectorCapability,
  resendCapability,
  piCapability,
  sandboxCapability,
  otpCapability,
  automationsCapability,
  githubCapability,
  integrationsCapability,
  authCapability,
  codemodeCapability,
  feedbackCapability,
];

export type BackofficeConnectionCatalogEntry = {
  id: BackofficeCapabilityId;
  label: string;
  kind: BackofficeCapabilityKind;
  configurable: boolean;
  description: string;
  routeSegment?: string;
};

export const backofficeConnectionCatalog: readonly BackofficeConnectionCatalogEntry[] = [
  {
    id: "telegram",
    label: "Telegram",
    kind: "connection",
    configurable: true,
    description: "Capture chat activity, configure webhooks, and send messages as a bot.",
    routeSegment: "telegram",
  },
  {
    id: "resend",
    label: "Resend",
    kind: "connection",
    configurable: true,
    description: "Send emails, register webhooks, and monitor delivery status.",
    routeSegment: "resend",
  },
  {
    id: "upload",
    label: "Upload",
    kind: "connection",
    configurable: false,
    description: "Inspect workspace files and run manual upload actions.",
    routeSegment: "upload",
  },
  {
    id: "sandbox",
    label: "Sandbox",
    kind: "connection",
    configurable: false,
    description: "Start isolated Cloudflare sandboxes and execute shell commands.",
  },
  {
    id: "github",
    label: "GitHub",
    kind: "connection",
    configurable: false,
    description: "Track installation webhooks, link repositories, and inspect pull requests.",
    routeSegment: "github",
  },
];

export function listCapabilityEventSources() {
  return backofficeCapabilities.flatMap((capability) =>
    capability.contributions.eventSources.map((eventSource) => ({
      ...eventSource,
      capabilityId: capability.id,
    })),
  );
}

function describeAutomationEvents() {
  return backofficeCapabilities.flatMap((capability) =>
    capability.contributions.automationEvents.map((event) => ({
      ...event,
      capabilityId: capability.id,
      payloadSchema: zodSchemaToJsonSchema(event.payloadSchema),
      actorSchema: zodSchemaToJsonSchema(event.actorSchema),
      subjectSchema: zodSchemaToJsonSchema(event.subjectSchema),
    })),
  );
}

let automationEventDescriptors: Readonly<ReturnType<typeof describeAutomationEvents>> | null = null;

/** Converting the schemas takes milliseconds, and every Automations object starts by listing them. */
export function listAutomationEventDescriptors() {
  automationEventDescriptors ??= describeAutomationEvents();
  return automationEventDescriptors;
}

export const AUTOMATION_SOURCES = {
  auth: AUTH_AUTOMATION_SOURCE,
  telegram: "telegram",
  email: EMAIL_AUTOMATION_SOURCE,
  otp: "otp",
  pi: "pi",
} as const;

export const AUTOMATION_SOURCE_EVENT_TYPES = {
  [AUTOMATION_SOURCES.auth]: {
    organizationCreated: AUTH_AUTOMATION_EVENT_ORGANIZATION_CREATED,
    organizationUpdated: AUTH_AUTOMATION_EVENT_ORGANIZATION_UPDATED,
  },
  [AUTOMATION_SOURCES.telegram]: {
    messageReceived: "message.received",
  },
  [AUTOMATION_SOURCES.email]: {
    messageReceived: EMAIL_AUTOMATION_EVENT_MESSAGE_RECEIVED,
    messageDelivered: MAILBOX_EMAIL_STATUS_AUTOMATION_EVENTS.delivered.eventType,
    messageBounced: MAILBOX_EMAIL_STATUS_AUTOMATION_EVENTS.bounced.eventType,
    messageComplained: MAILBOX_EMAIL_STATUS_AUTOMATION_EVENTS.complained.eventType,
  },
  [AUTOMATION_SOURCES.otp]: {
    identityClaimCompleted: "identity.claim.completed",
  },
  [AUTOMATION_SOURCES.pi]: {
    capabilityConfigured: "capability.configured",
  },
} as const;

export type AutomationSource = (typeof AUTOMATION_SOURCES)[keyof typeof AUTOMATION_SOURCES];

export type AutomationEventTypeForSource<S extends AutomationSource> =
  (typeof AUTOMATION_SOURCE_EVENT_TYPES)[S][keyof (typeof AUTOMATION_SOURCE_EVENT_TYPES)[S]];
