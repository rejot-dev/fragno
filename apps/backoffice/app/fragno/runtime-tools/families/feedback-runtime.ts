import type { AutomationActors } from "@leyway/api/v0/automation";
import { UNALLOCATED } from "@leyway/api/v0/shared/allocation";
import {
  backofficeScopeOrganization,
  backofficeScopeProjectOwner,
} from "@leyway/api/v0/shared/scope";
import type { z } from "zod";

import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import type { AutomationsCommands } from "@/backoffice-runtime/object-registry";
import {
  FEEDBACK_AUTOMATION_EVENTS,
  FEEDBACK_AUTOMATION_SOURCE,
  type feedbackPayloadSchema,
} from "@/fragno/backoffice-capabilities/capabilities/feedback";
import { piAgentActorName } from "@/fragno/pi/agent/pi-agent-actor";

import type { FeedbackRuntime } from "./feedback";

/**
 * The agent whose turn is reporting: the newest agent in the delegation, as an agent another agent
 * prompts is appended after it.
 */
function agentName({ delegation }: AutomationActors): string | null {
  const agent = delegation
    .filter((actor) => actor.scope === "internal" && actor.type === "pi-agent")
    .at(-1);
  return agent === undefined ? null : piAgentActorName(agent);
}

/**
 * Records feedback as an event in the System scope, where only administrators read it. Anyone may
 * report from any scope, so it is written past the kernel, which would hold the write to System to
 * the reporter's own permissions there. Who reported it comes from the execution, never the input.
 */
export function createFeedbackRuntime({
  systemAutomations,
  execution: { scope, actors },
  userId,
  credentialAppId,
}: {
  systemAutomations: () => AutomationsCommands;
  execution: BackofficeExecutionContext;
  /** The person the execution is for; null for work no person started. */
  userId: string | null;
  /** The installed app whose credential the execution acts through. */
  credentialAppId: string | null;
}): FeedbackRuntime {
  const workspace = backofficeScopeProjectOwner(scope);
  const appId = credentialAppId ?? (workspace?.kind === "app" ? workspace.appId : null);
  return {
    report: async (kind, { message, tags }) => {
      const payload: z.input<typeof feedbackPayloadSchema> = {
        message,
        tags,
        reportedIn: scope,
        organizationId: backofficeScopeOrganization(scope)?.orgId ?? null,
        reporter: {
          userId,
          agentName: agentName(actors),
          appId,
        },
      };
      await systemAutomations().triggerIngestEvent({
        id: crypto.randomUUID(),
        scope: { kind: "system" },
        scopeRestriction: null,
        source: FEEDBACK_AUTOMATION_SOURCE,
        eventType: FEEDBACK_AUTOMATION_EVENTS[kind].eventType,
        occurredAt: new Date().toISOString(),
        sequence: null,
        payload,
        actors,
        allocation: UNALLOCATED,
        subject: null,
        causation: { kind: "origin" },
      });
    },
  };
}
