import type { RouterContextProvider } from "react-router";

import { removeBackofficeInternalContextHeader } from "@/backoffice-runtime/internal-object-request";
import { requireBackofficeContextScopeFromRouteParams } from "@/backoffice-runtime/scope-codec";
import { authorizeBackofficeContextThroughMembership } from "@/fragno/auth/backoffice-principal.server";
import { isAutomationOutboxPath } from "@/fragno/automation/route-callers";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

export type AutomationsScopedRouteParams = {
  scopeKind?: string;
  scopeId?: string;
  "*"?: string;
};

export const forwardToScopedAutomationsFragment = async ({
  request,
  context,
  params,
  mountRoute,
}: {
  request: Request;
  context: Readonly<RouterContextProvider>;
  params: AutomationsScopedRouteParams;
  mountRoute: "/api/automations";
}) => {
  const scope = requireBackofficeContextScopeFromRouteParams(params);
  // Replicas beside the page, such as those of the assistant's runs, read organizations other than
  // the one the browser's token acts in.
  const authorization = await authorizeBackofficeContextThroughMembership(request, context, scope);
  if (!authorization.ok) {
    return authorization.response;
  }

  const suffix = params["*"] ? `/${params["*"]}` : "";
  if (mountRoute === "/api/automations" && !isAutomationOutboxPath(suffix)) {
    return new Response("Not Found", { status: 404 });
  }

  const { runtime } = context.get(BackofficeWorkerContext);
  const automationsDo = runtime.objects.automations.for(scope);

  const url = new URL(request.url);
  url.pathname = `${mountRoute}${suffix}`;

  // A streaming Response returned through an RpcTarget keeps the JSRPC invocation alive for the
  // body lifetime. Forward outbox streams through the Durable Object fetch boundary so their
  // automatic storage spans remain owned by the stream request's trace.
  // The response passes through untouched: an outbox stream is hundreds of megabytes on a first
  // catch-up, and copying it through JavaScript here cost as much CPU as producing it. The stream
  // writes a heartbeat every few hundred milliseconds, so it notices a client that went away.
  return await automationsDo.http.fetch(
    removeBackofficeInternalContextHeader(new Request(url.toString(), request)),
    { passThrough: true },
  );
};
