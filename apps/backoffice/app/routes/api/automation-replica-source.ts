import type {
  BackofficeContextScope,
  BackofficeProjectOwner,
  BackofficeScopeIdNames,
} from "@leyway/api/v0/shared/scope";
import { isBackofficeScopeParseError } from "@leyway/api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";

import {
  backofficeOrganizationIdentity,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import { requireBackofficeContextScopeFromRouteParams } from "@/backoffice-runtime/scope-codec";
import { getBackofficeMe } from "@/fragno/auth/auth-server";
import { authorizeBackofficeContextThroughMembership } from "@/fragno/auth/backoffice-principal.server";
import type { BackofficeMeData } from "@/fragno/auth/contracts";
import type { AutomationReplicaSource } from "@/fragno/automation/lofi/replica-source";
import { fetchAutomationReplicaSource } from "@/fragno/automation/lofi/replica-source.server";
import { lookupAutomationProject } from "@/routes/backoffice/automations/project-lookup.server";

import type { Route } from "./+types/automation-replica-source";

/**
 * Describes the Automations replica of a scope the viewer can reach, for views that read it beside
 * the page's own, such as a run the assistant started in another scope. Scopes are named by ID, as
 * work remembers them; the description names them as pages do, for links and files.
 */
export async function loader({ request, context, params }: Route.LoaderArgs) {
  let scope: BackofficeContextScope;
  try {
    scope = requireBackofficeContextScopeFromRouteParams(params);
  } catch (error) {
    if (isBackofficeScopeParseError(error)) {
      return new Response(error.message, { status: 400 });
    }
    throw error;
  }
  const authorization = await authorizeBackofficeContextThroughMembership(request, context, scope);
  if (!authorization.ok) {
    return authorization.response;
  }
  const headers = new Headers(authorization.headers);
  const authentication = await getBackofficeMe(request, context);
  if (authentication.status !== "authenticated") {
    return new Response("Forbidden", { status: 403, headers });
  }
  const resolvedScope = await resolveScope(context, authentication.me, scope);
  if (resolvedScope === null) {
    return new Response("Not Found", { status: 404, headers });
  }
  let source: AutomationReplicaSource;
  try {
    source = await fetchAutomationReplicaSource(request, context, resolvedScope);
  } catch (error) {
    return new Response(
      error instanceof Error ? error.message : "Workflow synchronization is unavailable.",
      { status: 502, headers },
    );
  }
  return Response.json(source, { headers });
}

/** Null when the scope's organization or project is not one the viewer has. */
async function resolveScope(
  context: Readonly<RouterContextProvider>,
  me: BackofficeMeData,
  scope: BackofficeContextScope,
): Promise<BackofficeResolvedScope | null> {
  switch (scope.kind) {
    case "system":
    case "user":
      return scope;
    case "org":
    case "app":
      return resolveProjectOwner(me, scope);
    case "project": {
      const owner = resolveProjectOwner(me, scope.owner);
      if (owner === null) {
        return null;
      }
      const lookup = await lookupAutomationProject(context, scope.owner, {
        projectId: scope.projectId,
      });
      if (lookup.status === "error") {
        throw new Response(lookup.message, { status: 502 });
      }
      if (lookup.status === "not-found") {
        return null;
      }
      const { slug, archivedAt } = lookup.project;
      // An archived project is no longer a workspace, and pages name projects by slug.
      return archivedAt || !slug
        ? null
        : { kind: "project", owner, project: { id: scope.projectId, slug } };
    }
    default:
      throw new Error("Backoffice scope kind is unsupported.", { cause: scope satisfies never });
  }
}

function resolveProjectOwner(
  me: BackofficeMeData,
  owner: BackofficeProjectOwner<BackofficeScopeIdNames>,
): Extract<BackofficeResolvedScope, { kind: "project" }>["owner"] | null {
  if (owner.kind === "org") {
    return resolveOrganization(me, owner.orgId);
  }
  const appOwner =
    owner.owner.kind === "user" ? owner.owner : resolveOrganization(me, owner.owner.orgId);
  return appOwner && { kind: "app", owner: appOwner, appId: owner.appId };
}

/** The viewer's own organizations are the ones pages name; null for any other. */
function resolveOrganization(
  me: BackofficeMeData,
  orgId: string,
): Extract<BackofficeResolvedScope, { kind: "org" }> | null {
  const membership = me.organizations.find(({ organization }) => organization.id === orgId);
  return membership
    ? { kind: "org", organization: backofficeOrganizationIdentity(membership.organization) }
    : null;
}
