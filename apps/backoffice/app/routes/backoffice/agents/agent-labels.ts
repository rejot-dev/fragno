import type { PiAgentSteward } from "@leyway/api/v0/pi";

import { formatPiAgentName } from "@/fragno/pi/agent/pi-agent-name";

/** Who keeps an agent, as people read it. */
export function describePiAgentSteward(steward: PiAgentSteward): string {
  if (steward.kind === "backoffice") {
    return "Built in";
  }
  return steward.kind === "package"
    ? `Installed by package ${steward.listingId}`
    : "Defined in this workspace";
}

/** Why people cannot write to an agent other than the assistant, as one sentence. */
export function describeUnwritablePiAgent(agentName: string): string {
  return `${formatPiAgentName(agentName)} takes work from agents and workflows, not messages.`;
}
