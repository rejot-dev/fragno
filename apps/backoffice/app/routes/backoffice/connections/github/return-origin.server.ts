import { redirect, type RouterContextProvider } from "react-router";

import { getGitHubWebhookRouterDurableObject } from "@/worker-runtime/durable-objects";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

// GitHub's returns, by the state each names.
const GITHUB_RETURNS: Readonly<Record<string, "install" | "sign-in">> = {
  "/backoffice/connections/github/setup-callback": "install",
  "/backoffice/connections/github/oauth-callback": "sign-in",
};

/**
 * GitHub returns to the one URL its app registers, on Leyway's public origin, while a flow may have
 * started on another origin the app is served on, where the person is signed in. Before sign-in is
 * checked, the return goes on to that origin, which finishes the flow with its own session.
 */
export async function forwardGitHubReturnToStartingOrigin(
  args: { request: Request; context: Readonly<RouterContextProvider>; url: URL },
  next: () => Promise<Response>,
): Promise<Response> {
  const { request, context, url } = args;
  const kind = GITHUB_RETURNS[url.pathname];
  const state = url.searchParams.get("state")?.trim();
  if (kind !== undefined && state && request.method === "GET") {
    const startedOn = await getGitHubWebhookRouterDurableObject(context).commands.returnStartedOn({
      kind,
      state,
    });
    const { appOrigins } = context.get(BackofficeWorkerContext).runtime.config;
    if (startedOn !== null && startedOn !== url.origin && appOrigins.includes(startedOn)) {
      throw redirect(`${startedOn}${url.pathname}${url.search}`);
    }
  }
  return await next();
}
