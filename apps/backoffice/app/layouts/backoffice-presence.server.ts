import { backofficeScopeOrganization } from "@leyway/api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";

import {
  backofficeOrganizationContextScope,
  backofficeRuntimeScopeFromResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { getBackofficeShellRequest } from "./backoffice-shell-request.server";
import { warmScopeObjects } from "./scope-warmth.server";

/**
 * Records the request as its user's presence and, when they enter a scope, warms that scope's
 * objects ahead of the pages that use them. Best effort: it neither delays nor fails the request.
 */
export async function recordBackofficePresence(
  { url, context }: { url: URL; context: Readonly<RouterContextProvider> },
  next: () => Promise<Response>,
): Promise<Response> {
  const { me, personalScope, resolvedScope } = getBackofficeShellRequest(context);
  const { runtime, ctx } = context.get(BackofficeWorkerContext);
  const organization = me.activeOrganization?.organization ?? null;
  const room = runtime.objects.presence.for(
    organization ? backofficeOrganizationContextScope(organization) : personalScope,
  );
  const pageOrganizationId = backofficeScopeOrganization(resolvedScope)?.organization.id ?? null;
  const scope = backofficeRuntimeScopeFromResolvedScope(resolvedScope);

  ctx.waitUntil(
    room.commands
      .recordActivity({
        user: { id: me.user.id, email: me.user.email },
        // Members see only pages in their own organization; personal and System pages stay private.
        path: pageOrganizationId === organization?.id ? url.pathname : null,
        scope,
      })
      .then(async ({ enteredScope }) => {
        // The layout itself already reaches Automations.
        if (enteredScope) {
          await warmScopeObjects(runtime, scope);
        }
      })
      .catch((error: unknown) => {
        console.warn("Backoffice presence could not be recorded.", error);
      }),
  );
  return await next();
}
