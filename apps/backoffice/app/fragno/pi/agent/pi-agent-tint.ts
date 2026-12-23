// Apart from pi-agent-name.ts, which the automation replica's worker imports: the assistant's face
// is React, and its module cannot load in a worker.
import {
  assistantTintFromId,
  type AssistantTint,
} from "@leyway/design-system/brand/assistant-face";

import type { BackofficeResolvedScope } from "@/backoffice-runtime/resolved-scope";

import { MAIN_PI_AGENT_NAME } from "./pi-agent-name";

/**
 * The tint of the round face an agent of a scope wears, or null for an agent's square one. Only the
 * person's assistant, the main agent of their own personal scope, wears one: the one its owner's ID
 * picks, the same on every page and device.
 */
export function piAgentTint(
  agentName: string,
  resolvedScope: BackofficeResolvedScope,
  personalScope: boolean,
): AssistantTint | null {
  return agentName === MAIN_PI_AGENT_NAME && personalScope && resolvedScope.kind === "user"
    ? assistantTintFromId(resolvedScope.userId)
    : null;
}
