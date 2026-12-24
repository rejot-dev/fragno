import { createContext, useContext } from "react";

import type { BackofficeScopeSelection } from "@/backoffice-runtime/resolved-scope";

/**
 * A message waiting in the assistant's composer for the person to edit and send, or, with no
 * `text`, a call to write there: either way the drawer focuses the composer, and with `highlight`
 * highlights it, to call a reader who did not ask for it there. Opening the drawer again keeps it
 * waiting. `id` tells one draft from the next, so asking the same thing twice fills the composer
 * again.
 */
export type AgentDraft = { id: number; text: string | null; highlight: boolean };

/**
 * A draft for a composer to fill once; with no `text` it keeps what the composer holds. The
 * composer reports it filled, so a conversation that mounts again, such as once the assistant
 * starts, does not put it back.
 */
export type ComposerDraft = { text: string | null; onFilled: () => void };

/**
 * Opens the assistant in the agent drawer with `text` in its composer, unsent. `scope` is where the
 * page found what it asks about: the assistant works in the person's own scope, so a request about
 * another names it.
 */
type AskAgent = (text: string, scope: BackofficeScopeSelection) => void;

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
