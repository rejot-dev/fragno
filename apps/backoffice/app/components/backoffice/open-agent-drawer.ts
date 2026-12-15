import {
  backofficeContextScopesEqual,
  type BackofficeUserContextScope,
} from "@leyway/api/v0/shared/scope";
import { createContext, useContext } from "react";

import {
  backofficeRuntimeScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";

/**
 * Opens the person's assistant, which works in their personal scope, in the agent drawer, after a
 * page gave it work or to write to it; the drawer looks again for a conversation work started.
 */
export const OpenAgentDrawerContext = createContext<{
  personalScope: BackofficeUserContextScope;
  open: () => void;
} | null>(null);

/** Opens the person's assistant in the agent drawer beside the page; null where no person is known. */
export function useOpenAgentDrawer(): (() => void) | null {
  return useContext(OpenAgentDrawerContext)?.open ?? null;
}

/**
 * Opens the assistant of `scope` in the drawer when it is the person's own; null for another
 * scope's assistant, which the drawer does not hold and its page shows instead.
 */
export function useOpenScopeAssistant(scope: BackofficeResolvedScope): (() => void) | null {
  const context = useContext(OpenAgentDrawerContext);
  return context !== null && isPersonalScope(scope, context.personalScope) ? context.open : null;
}

/**
 * Whether `scope` is the person's own personal scope, the only one whose main agent is their
 * assistant; false where no person is known.
 */
export function useIsPersonalScope(scope: BackofficeResolvedScope): boolean {
  const context = useContext(OpenAgentDrawerContext);
  return context !== null && isPersonalScope(scope, context.personalScope);
}

function isPersonalScope(
  scope: BackofficeResolvedScope,
  personalScope: BackofficeUserContextScope,
): boolean {
  return backofficeContextScopesEqual(
    backofficeRuntimeScopeFromResolvedScope(scope),
    personalScope,
  );
}
