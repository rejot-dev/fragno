import type { RouterContextProvider } from "react-router";

import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

/**
 * Where people sign up with an access code: the app's own origin, whichever origin the admin
 * shares the link from, or this page's where no app URL is configured.
 */
export function accessCodeSignUpOrigin(context: Readonly<RouterContextProvider>, url: URL): string {
  const { appBaseUrl } = context.get(BackofficeWorkerContext).runtime.config;
  return appBaseUrl === null ? url.origin : new URL(appBaseUrl).origin;
}
