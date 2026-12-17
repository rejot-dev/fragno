import {
  type BackofficeContextScope,
  backofficeScopeContains,
  backofficeScopeRootOwner,
} from "@leyway/api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";

import {
  type BackofficeIdentityDirectory,
  resolveAdministeredMember,
} from "@/backoffice-runtime/authority-resolver";
import {
  type BackofficeUserAuthority,
  resolveBackofficeUserAuthorityRole,
} from "@/backoffice-runtime/authority-roles";
import {
  createBackofficeRequestExecution,
  type BackofficeExecutionContext,
  type BackofficeRequestExecution,
} from "@/backoffice-runtime/context";
import { BackofficeForbiddenError, isBackofficeForbiddenError } from "@/backoffice-runtime/kernel";
import { backofficeOrganizationContextScope } from "@/backoffice-runtime/resolved-scope";
import { getBackofficeRequestState } from "@/worker-runtime/request-state";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { BackofficeAuthPrincipal, BackofficeTokenOrganization } from "./contracts";
import { authorizeBackofficePrincipal, requireBackofficePrincipal } from "./request-auth.server";

type AdministeredMemberDirectory = Pick<BackofficeIdentityDirectory, "findAdministeredMember">;

/**
 * Verifies the principal's access to the scope and creates its request execution. Only a scope
 * another user owns asks Auth, once, whether the principal administers that user; the execution
 * carries the answer, so its actions never ask again.
 */
export const createBackofficeExecutionForPrincipal = async (
  auth: BackofficeAuthPrincipal,
  scope: BackofficeContextScope,
  identities: AdministeredMemberDirectory,
): Promise<BackofficeRequestExecution> => {
  if (auth.auth.scopeRestriction && !backofficeScopeContains(auth.auth.scopeRestriction, scope)) {
    throw new BackofficeForbiddenError("Credential scope does not permit the requested scope.");
  }
  const organization = auth.auth.organization;
  const authority: BackofficeUserAuthority = {
    userId: auth.user.id,
    personalScope: auth.user.personalScope,
    role: auth.user.role,
    organization: organization && backofficeOrganizationContextScope(organization),
    administeredMember: await resolveAdministeredMember(identities, auth.user.id, scope),
  };
  if (!resolveBackofficeUserAuthorityRole(authority, scope)) {
    throw new BackofficeForbiddenError(
      scope.kind === "system" ? "System context requires an admin user." : "Forbidden",
    );
  }
  return createBackofficeRequestExecution({
    scope,
    verifiedRequestAuthority: {
      ...authority,
      expiresAt: auth.auth.expiresAt,
      scopeRestriction: auth.auth.scopeRestriction,
    },
  });
};

/** Reads Auth only when a request names another user's personal scope. */
export function routerContextIdentities(
  routerContext: Readonly<RouterContextProvider>,
): AdministeredMemberDirectory {
  return {
    findAdministeredMember: async (input) =>
      await routerContext
        .get(BackofficeWorkerContext)
        .runtime.objects.auth.singleton()
        .commands.findAdministeredMember(input),
  };
}

/**
 * Whether a WebSocket upgrade comes from another origin's page. Browsers send a site's cookies
 * with upgrades from any of its origins, and no CORS check guards a WebSocket, so the sockets
 * Backoffice authorizes by cookie refuse them. Clients that send no origin are no browsers.
 */
export function isCrossOriginWebSocket(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin !== null && origin !== new URL(request.url).origin;
}

export const requireBackofficeContext = async (
  request: Request,
  routerContext: Readonly<RouterContextProvider>,
  scope: BackofficeContextScope,
): Promise<BackofficeRequestExecution> => {
  const auth = await requireBackofficePrincipal(request, routerContext);
  return await createBackofficeExecutionForPrincipal(
    auth,
    scope,
    routerContextIdentities(routerContext),
  );
};

type BackofficeContextAuthorization =
  | { ok: true; execution: BackofficeExecutionContext; headers: Array<[string, string]> }
  | { ok: false; response: Response };

type AuthorizedBackofficePrincipal = Extract<
  Awaited<ReturnType<typeof authorizeBackofficePrincipal>>,
  { ok: true }
>;

async function authorizePrincipalForBackofficeScope(
  authorization: AuthorizedBackofficePrincipal,
  scope: BackofficeContextScope,
  identities: AdministeredMemberDirectory,
): Promise<BackofficeContextAuthorization> {
  try {
    return {
      ok: true,
      execution: await createBackofficeExecutionForPrincipal(
        authorization.principal,
        scope,
        identities,
      ),
      headers: authorization.headers,
    };
  } catch (error) {
    if (isBackofficeForbiddenError(error)) {
      return {
        ok: false,
        response: new Response(error.message, {
          status: 403,
          headers: authorization.headers,
        }),
      };
    }
    throw error;
  }
}

export async function authorizeBackofficeContext(
  request: Request,
  routerContext: Readonly<RouterContextProvider>,
  scope: BackofficeContextScope,
): Promise<BackofficeContextAuthorization> {
  const authorization = await authorizeBackofficePrincipal(request, routerContext);
  return authorization.ok
    ? await authorizePrincipalForBackofficeScope(
        authorization,
        scope,
        routerContextIdentities(routerContext),
      )
    : authorization;
}

/**
 * Authorizes the scope as `authorizeBackofficeContext` does, and where the token acts in another
 * organization than the scope's, through the user's live membership of the scope's organization.
 * A browser token acts in one organization, the one whose pages were last open, while views beside
 * the page, such as the assistant's runs, read others the user belongs to. The membership costs a
 * lookup in Auth, made only when the token does not cover the scope; a token restricted to a scope
 * is never widened.
 */
export async function authorizeBackofficeContextThroughMembership(
  request: Request,
  routerContext: Readonly<RouterContextProvider>,
  scope: BackofficeContextScope,
): Promise<BackofficeContextAuthorization> {
  const authorization = await authorizeBackofficePrincipal(request, routerContext);
  if (!authorization.ok) {
    return authorization;
  }
  const identities = routerContextIdentities(routerContext);
  const byToken = await authorizePrincipalForBackofficeScope(authorization, scope, identities);
  if (byToken.ok) {
    return byToken;
  }
  const organization = await liveScopeOrganization(authorization.principal, routerContext, scope);
  return organization === null
    ? byToken
    : await authorizePrincipalForBackofficeScope(
        {
          ...authorization,
          principal: {
            ...authorization.principal,
            auth: { ...authorization.principal.auth, organization },
          },
        },
        scope,
        identities,
      );
}

/**
 * The organization the scope belongs to, with the user's roles there now, when the token acts in
 * another; null when the user has none there, or the token may not reach beyond its own.
 */
async function liveScopeOrganization(
  principal: BackofficeAuthPrincipal,
  routerContext: Readonly<RouterContextProvider>,
  scope: BackofficeContextScope,
): Promise<BackofficeTokenOrganization | null> {
  const owner = backofficeScopeRootOwner(scope);
  if (
    principal.auth.scopeRestriction !== null ||
    owner?.kind !== "org" ||
    owner.orgId === principal.auth.organization?.id
  ) {
    return null;
  }
  const me = await getBackofficeRequestState(routerContext).getBackofficeMe();
  if (me.status !== "authenticated") {
    return null;
  }
  const membership = me.me.organizations.find(
    ({ organization }) => organization.id === owner.orgId,
  );
  return membership
    ? {
        id: membership.organization.id,
        slug: membership.organization.slug,
        jurisdiction: membership.organization.jurisdiction,
        roles: membership.roles,
      }
    : null;
}
