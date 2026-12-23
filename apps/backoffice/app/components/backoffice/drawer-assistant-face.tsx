import { AgentFace } from "@leyway/design-system/brand/agent-face";
import { AssistantFace, assistantTintFromId } from "@leyway/design-system/brand/assistant-face";

import type { AgentDrawerAssistant } from "./agent-drawer";

/**
 * The face on the drawer's toggles: the person's assistant, round and in the tint its owner's ID
 * picks, as on its page and beside its messages. Where the page has no assistant, an agent's.
 */
export function DrawerAssistantFace({ assistant }: { assistant: AgentDrawerAssistant | null }) {
  return assistant === null ? (
    <AgentFace size="bar" motion="lively" />
  ) : (
    <AssistantFace
      tint={assistantTintFromId(assistant.personalScope.userId)}
      size="bar"
      motion="lively"
    />
  );
}
