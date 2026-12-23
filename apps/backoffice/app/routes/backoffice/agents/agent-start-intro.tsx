import type { SessionThreadStart } from "@fragno-private/backoffice-chat/thread/session-thread";
import { AgentFace } from "@leyway/design-system/brand/agent-face";
import { AssistantFace } from "@leyway/design-system/brand/assistant-face";

import type { BackofficeResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { piAgentDisplayName } from "@/fragno/pi/agent/pi-agent-name";
import { piAgentTint } from "@/fragno/pi/agent/pi-agent-tint";

// Only the assistant starts a conversation, so its suggestions are what Leyway is for.
const ASSISTANT_SUGGESTIONS = [
  "What can you do for me in Leyway?",
  "Automate a task I do every week",
  "Walk me through setting up my first workflow",
];

/**
 * How the assistant introduces itself before its first turn and once its context is cleared. In
 * the person's own scope it is their assistant, with its round face; elsewhere it is the scope's
 * agent, with the agents' square one.
 */
export function assistantStartIntro(
  agentName: string,
  description: string,
  resolvedScope: BackofficeResolvedScope,
  personalScope: boolean,
): SessionThreadStart {
  const displayName = piAgentDisplayName(agentName, personalScope);
  const tint = piAgentTint(agentName, resolvedScope, personalScope);
  return {
    mark: tint ? (
      <AssistantFace tint={tint} size="peel" motion="lively" />
    ) : (
      <AgentFace size="peel" motion="lively" />
    ),
    title: displayName,
    description,
    suggestions: ASSISTANT_SUGGESTIONS,
  };
}
