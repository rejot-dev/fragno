/** Agent names are lowercase file stems such as `code-reviewer`; people read them as "Code Reviewer". */
export function formatPiAgentName(agentName: string) {
  return agentName
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** The built-in agent every scope has, which people talk to first. */
export const MAIN_PI_AGENT_NAME = "assistant";

/**
 * The name people read for an agent of a scope. The main agent is the person's assistant only in
 * their own personal scope; in every other scope it is that scope's agent, named "Agent".
 */
export function piAgentDisplayName(agentName: string, personalScope: boolean): string {
  return agentName === MAIN_PI_AGENT_NAME && !personalScope
    ? "Agent"
    : formatPiAgentName(agentName);
}
