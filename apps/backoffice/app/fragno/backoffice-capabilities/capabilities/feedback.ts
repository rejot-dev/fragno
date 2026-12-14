import { backofficeContextScopeSchema } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import type { BackofficeCapability } from "@/fragno/backoffice-capabilities/backoffice-capabilities";

export const FEEDBACK_AUTOMATION_SOURCE = "feedback" as const;

/** Feedback a person sent, and problems with Leyway an agent ran into on its own. */
export const FEEDBACK_AUTOMATION_EVENTS = {
  person: { eventType: "feedback.reported", label: "Feedback reported" },
  agent: { eventType: "issue.reported", label: "Issue reported" },
} as const;

export const feedbackPayloadSchema = z.object({
  message: z.string(),
  tags: z.array(z.string()),
  reportedIn: backofficeContextScopeSchema.describe("The scope it was reported in."),
  organizationId: z
    .string()
    .nullable()
    .describe("The organization that owns that scope; null in personal and System scopes."),
  reporter: z.object({
    userId: z.string().nullable().describe("The person; null for work no person started."),
    agentName: z
      .string()
      .nullable()
      .describe("The agent whose turn reported it, in the scope it was reported in."),
    appId: z
      .string()
      .nullable()
      .describe(
        "The installed app whose credential reported it, or else in whose workspace it was reported.",
      ),
  }),
});

const example = {
  message: "web.extract returned an empty page for a PDF link.",
  tags: ["tool-error", "web"],
  reportedIn: { kind: "org", orgId: "org_123", jurisdiction: null },
  organizationId: "org_123",
  reporter: { userId: "user_123", agentName: "assistant", appId: null },
} satisfies z.input<typeof feedbackPayloadSchema>;

export const feedbackCapability: BackofficeCapability = {
  id: "feedback",
  label: "Feedback",
  objectBinding: null,
  contributions: {
    connection: null,
    eventSources: [
      {
        source: FEEDBACK_AUTOMATION_SOURCE,
        label: "Feedback",
        description:
          "Feedback on Leyway that people send, and problems with Leyway agents run into, recorded in the System scope for the Leyway team.",
      },
    ],
    actionProviders: [],
    hookScopes: [],
    skillPaths: [],
    externalEntities: [],
    automationEvents: [
      {
        source: FEEDBACK_AUTOMATION_SOURCE,
        ...FEEDBACK_AUTOMATION_EVENTS.person,
        description: "Fires when a person sends feedback on Leyway with feedback.report.",
        payloadSchema: feedbackPayloadSchema,
        example: { ...example, message: "I want to rerun a failed workflow.", tags: ["workflows"] },
      },
      {
        source: FEEDBACK_AUTOMATION_SOURCE,
        ...FEEDBACK_AUTOMATION_EVENTS.agent,
        description:
          "Fires when an agent reports a problem with Leyway it ran into with feedback.reportIssue.",
        payloadSchema: feedbackPayloadSchema,
        example,
      },
    ],
  },
};
