import { isbot } from "isbot";
import { renderToReadableStream } from "react-dom/server";
import type { EntryContext, HandleErrorFunction, RouterContextProvider } from "react-router";
import { ServerRouter } from "react-router";

import {
  backofficePostHogServerInstrumentation,
  captureBackofficeServerException,
} from "./posthog.server";
import { cloudflareReactRouterServerInstrumentation } from "./worker-runtime/cloudflare-react-router-instrumentation";

/**
 * How long React Router waits for a loader's streamed promise before rejecting it. Its default,
 * under five seconds, cuts off Connect's catalog, whose Connector gateway calls may each take ten
 * and can run one after another.
 */
export const streamTimeout = 30_000;

/** Observes React Router request and route-handler boundaries without changing route behavior. */
export const instrumentations = [
  cloudflareReactRouterServerInstrumentation,
  backofficePostHogServerInstrumentation,
];

export default async function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  routerContext: EntryContext,
  loadContext: RouterContextProvider,
) {
  let shellRendered = false;
  const userAgent = request.headers.get("user-agent");

  const body = await renderToReadableStream(
    <ServerRouter context={routerContext} url={request.url} />,
    {
      onError(error: unknown) {
        responseStatusCode = 500;
        if (!request.signal.aborted) {
          captureBackofficeServerException(loadContext, error);
        }
        // Log streaming rendering errors from inside the shell.  Don't log
        // errors encountered during initial shell rendering since they'll
        // reject and get logged in handleDocumentRequest.
        if (shellRendered) {
          console.error(error);
        }
        console.error("ServerRouter Error", {
          error,
          stack: error instanceof Error ? error.stack : undefined,
        });
      },
    },
  );
  shellRendered = true;

  // Ensure requests from bots and SPA Mode renders wait for all content to load before responding
  // https://react.dev/reference/react-dom/server/renderToPipeableStream#waiting-for-all-content-to-load-for-crawlers-and-static-generation
  if ((userAgent && isbot(userAgent)) || routerContext.isSpaMode) {
    await body.allReady;
  }

  responseHeaders.set("Content-Type", "text/html");
  return new Response(body, {
    headers: responseHeaders,
    status: responseStatusCode,
  });
}

export const handleError: HandleErrorFunction = (error, { request, context }) => {
  // React Router may abort some interrupted requests, don't log those
  if (!request.signal.aborted) {
    captureBackofficeServerException(context, error);
    console.error("Request Errored", {
      request,
      error,
      stack: error instanceof Error ? error.stack : undefined,
    });
    // make sure to still log the error so you can see it
    console.error(error);
  }
};
