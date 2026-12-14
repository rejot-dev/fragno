import {
  backofficeScopePathSegment,
  isBackofficeScopeParseError,
  parseBackofficeScopePathSegment,
} from "@leyway/api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";

import { authorizeBackofficeContextThroughMembership } from "@/fragno/auth/backoffice-principal.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

export type ScopedWorkflowsRouteParams = {
  scopeSegment?: string;
  "*"?: string;
};

export async function forwardScopedWorkflowsRequest({
  request,
  context,
  params,
}: {
  request: Request;
  context: Readonly<RouterContextProvider>;
  params: ScopedWorkflowsRouteParams;
}): Promise<Response> {
  if (!params.scopeSegment) {
    return new Response("Missing Workflows scope", { status: 400 });
  }

  let scope;
  try {
    scope = parseBackofficeScopePathSegment(params.scopeSegment);
  } catch (error) {
    if (isBackofficeScopeParseError(error)) {
      return new Response(error.message, { status: 400 });
    }
    throw error;
  }
  // A run's card beside the page, such as one the assistant showed, takes input for organizations
  // other than the one the browser's token acts in.
  const authorization = await authorizeBackofficeContextThroughMembership(request, context, scope);
  if (!authorization.ok) {
    return authorization.response;
  }
  const { execution } = authorization;

  const { runtime, kernel } = context.get(BackofficeWorkerContext);
  const automationsObject = kernel.scoped("AUTOMATIONS", scope, runtime.objects.automations);
  const suffix = params["*"] ? `/${params["*"]}` : "";
  const url = new URL(request.url);
  url.pathname = `/api/workflows${suffix}`;
  url.searchParams.set("scope", backofficeScopePathSegment(scope));

  return await automationsObject.http.fetchAuthorized(new Request(url.toString(), request), {
    execution,
    propagationContext: null,
  });
}
