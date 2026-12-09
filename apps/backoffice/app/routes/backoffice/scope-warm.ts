import { backofficeRuntimeScopeFromResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { getBackofficeMe } from "@/fragno/auth/auth-server";
import { authorizeBackofficePrincipal } from "@/fragno/auth/request-auth.server";
import { fetchAutomationReplicaSource } from "@/fragno/automation/lofi/replica-source.server";
import { storedOverridesInScope } from "@/fragno/overrides/overrides.server";
import { resolveBackofficePageScope } from "@/layouts/backoffice-layout-scope";
import { warmScopeObjects } from "@/layouts/scope-warmth.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/scope-warm";

/**
 * Starts the objects a scope's pages wait for while the user is about to switch to it, so the
 * switch does not wait for them to start. Mounted outside the Backoffice layout, which would make
 * the scope the active one. The browser retries a scope whose warming did not succeed.
 */
export async function action({ request, context, params }: Route.ActionArgs) {
  const authorization = await authorizeBackofficePrincipal(request, context);
  // Scope-restricted credentials act for one workspace; switching between a person's workspaces is
  // for the browser, whose credential is not restricted.
  if (!authorization.ok || authorization.principal.auth.scopeRestriction) {
    return new Response(null, { status: 403 });
  }
  const authentication = await getBackofficeMe(request, context);
  if (authentication.status !== "authenticated") {
    return new Response(null, { status: 403 });
  }
  const { me } = authentication;
  const pageScope = await resolveBackofficePageScope({
    params,
    organizations: me.organizations.map(({ organization }) => organization),
    // Only the scopes the user switches to themselves: their organizations and their own
    // workspace, which exists only once onboarding fixes where it is kept.
    findUser: async (userId) => (userId === me.user.id ? me.user.personalScope : null),
    isAppInstalled: async () => false,
    findProject: async () => null,
  });
  if (
    pageScope.status !== "resolved" ||
    (pageScope.scope.kind !== "org" && pageScope.scope.kind !== "user")
  ) {
    return new Response(null, { status: 404 });
  }

  const resolvedScope = pageScope.scope;
  const scope = backofficeRuntimeScopeFromResolvedScope(resolvedScope);
  const { runtime } = context.get(BackofficeWorkerContext);
  // What the Backoffice layout waits for or streams: the Automations description, the overrides
  // behind its feature flags, and the objects behind the section pages. Nothing waits for the
  // answer, so it comes once they have started.
  const warmed = await Promise.allSettled([
    fetchAutomationReplicaSource(request, context, resolvedScope),
    storedOverridesInScope(runtime, scope),
    warmScopeObjects(runtime, scope),
  ]);
  const failures = warmed.flatMap((result) => (result.status === "rejected" ? [result] : []));
  for (const failure of failures) {
    console.warn("Backoffice scope could not be warmed.", failure.reason);
  }
  return new Response(null, { status: failures.length > 0 ? 503 : 204 });
}
