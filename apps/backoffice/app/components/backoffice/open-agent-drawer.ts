import { createContext, useContext } from "react";

/**
 * Opens the agent drawer beside the page on the named agent, for a page that just started a
 * conversation with it. The drawer otherwise reopens whichever agent the person last chose.
 */
export const OpenAgentDrawerContext = createContext<((agentName: string) => void) | null>(null);

export function useOpenAgentDrawer(): (agentName: string) => void {
  const open = useContext(OpenAgentDrawerContext);
  if (!open) {
    throw new Error("useOpenAgentDrawer must be used inside the Backoffice shell.");
  }
  return open;
}
