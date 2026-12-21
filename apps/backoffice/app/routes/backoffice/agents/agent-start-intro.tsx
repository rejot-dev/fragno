import type { SessionThreadStart } from "@fragno-private/backoffice-chat/thread/session-thread";
import { AgentMonogram } from "@leyway/design-system/agents/agent-monogram";
import { AgentFace } from "@leyway/design-system/brand/agent-face";

import { piAgentDisplayName } from "@/fragno/pi/agent/pi-agent-name";

// Only the assistant starts a conversation, so its suggestions are what Leyway is for.
const ASSISTANT_SUGGESTIONS = [
  "What can you do for me in Leyway?",
  "Automate a task I do every week",
  "Walk me through setting up my first workflow",
];

/**
 * How the assistant introduces itself before its first turn and once its context is cleared. In
 * the person's own scope it is their assistant, with the face; elsewhere it is the scope's agent.
 */
export function assistantStartIntro(
  agentName: string,
  description: string,
  personalScope: boolean,
): SessionThreadStart {
  const displayName = piAgentDisplayName(agentName, personalScope);
  return {
    mark: personalScope ? (
      <AgentFace size="peel" motion="lively" />
    ) : (
      <AgentMonogram agentName={agentName} displayName={displayName} size="header" />
    ),
    title: displayName,
    description,
    suggestions: ASSISTANT_SUGGESTIONS,
  };
}
