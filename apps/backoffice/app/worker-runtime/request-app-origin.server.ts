import type { RouterContextProvider } from "react-router";

import { BackofficeWorkerContext } from "./router-context";

/**
 * The origin `request` arrived on when the app is served there, such as https://app.leyway.com, or
 * null on another, such as a local tunnel's. A provider's return goes back to it, where the person
 * is signed in.
 */
export function requestAppOrigin(
  request: Request,
  context: Readonly<RouterContextProvider>,
): string | null {
  const origin = new URL(request.url).origin;
  return context.get(BackofficeWorkerContext).runtime.config.appOrigins.includes(origin)
    ? origin
    : null;
}
