import { createContext, useContext } from "react";

/**
 * A message waiting in the assistant's composer for the person to edit and send. Opening the drawer
 * again keeps it waiting. `id` tells one draft from the next, so asking the same thing twice fills
 * the composer again.
 */
export type AgentDraft = { id: number; agentsPath: string; text: string };

/**
 * A draft for a composer to fill once. The composer reports it filled, so a conversation that
 * mounts again, such as after switching scopes and back, does not put it back.
 */
export type ComposerDraft = { text: string; onFilled: () => void };

/** Opens the assistant in the agent drawer with `text` in its composer, unsent. */
type AskAgent = (text: string) => void;

export const AskAgentContext = createContext<AskAgent | null>(null);

/** How a page asks the assistant about what it shows; null outside the shell, where no drawer opens. */
export function useAskAgent(): AskAgent | null {
  return useContext(AskAgentContext);
}

/**
 * Phones wide enough to keep the agent beside the page, such as an unfolded iPhone Duo on its
 * side: the phone chrome (the opposite of the `desktop` variant in app.css) from 768px wide.
 */
export const AGENT_BESIDE_PHONE_QUERY =
  "(pointer: coarse) and (width >= 768px) and (not ((min-device-width: 744px) and (min-device-height: 744px)))";
