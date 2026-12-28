import System from "typebox/system";
import * as serverBuild from "virtual:react-router/server-build";

import { siteHostOf } from "../app/artifacts/sites/site-host-names";
import { isBackofficeApiPath } from "../app/backoffice-api/api-path";
import { BackofficeKernel } from "../app/backoffice-runtime/kernel";
import { createCloudflareBackofficeRuntimeServices } from "../app/backoffice-runtime/runtime-services";
import { BackofficePostHogContext, captureBackofficeServerException } from "../app/posthog.server";
import { createBackofficeRouterContextProvider } from "../app/worker-runtime/router-context-provider.server";
import { createLazyRequestHandler } from "./lazy-request-handler";
import { createCloudflarePostHog, shutdownCloudflarePostHog } from "./lib/cloudflare-posthog";

System.Settings.Set({ useAcceleration: false });

// Site Workers reach them through `ctx.exports`, as `env.ASSETS` and `env.DATA`.
export { SiteAssets } from "./site-assets";
export { SiteData } from "./site-data";
export { SiteTail } from "./site-tail";

const requestHandler = createLazyRequestHandler(serverBuild, import.meta.env.MODE);
// Imported on the first API request, so a cold Worker serving pages does not compile the API.
const loadBackofficeApiRouter = async () =>
  (await import("../app/backoffice-api/backoffice-api-router")).backofficeApiRouter;
const loadMcpServerHost = async () =>
  (await import("../app/backoffice-api/leyway-mcp")).serveLeywayMcpServerHost;
// Imported on the first request to a site host, so a Worker serving only Backoffice does not
// compile sites.
const loadSiteHost = async () =>
  (await import("../app/artifacts/sites/site-host.server")).serveSiteHostRequest;

export default {
  async fetch(request, env, ctx) {
    const requestId = crypto.randomUUID();

    return ctx.tracing.enterSpan("backoffice.request", async (span) => {
      span.setAttribute("backoffice.request_id", requestId);

      const runtime = createCloudflareBackofficeRuntimeServices(env);
      const kernel = new BackofficeKernel(runtime);
      const context = createBackofficeRouterContextProvider(request, {
        runtime,
        kernel,
        env,
        ctx,
      });
      const client = await createCloudflarePostHog(env);
      context.set(
        BackofficePostHogContext,
        client
          ? {
              client,
              requestId,
              userId: null,
              route: null,
              scope: null,
              capturedErrors: new WeakSet<Error>(),
              waitUntil: (promise) => {
                ctx.waitUntil(promise);
              },
            }
          : null,
      );
      const analytics = context.get(BackofficePostHogContext);
      const startedAt = performance.now();
      let statusCode = 500;

      try {
        const url = new URL(request.url);
        const { sitesDomain, docsPublicBaseUrl, mcpServer } = runtime.config;
        // The sites domain serves only sites, never Backoffice, whose cookies it must not see.
        // Backoffice's own host is never a site's, even within the sites domain, as when a dev
        // server serves both under one domain; claimed hosts are three words, so none is it.
        const siteHost =
          sitesDomain === null ||
          (docsPublicBaseUrl !== undefined && url.host === new URL(docsPublicBaseUrl).host)
            ? undefined
            : siteHostOf(url, sitesDomain);
        const response =
          siteHost !== undefined
            ? await (
                await loadSiteHost()
              )({ request, ctx, runtime, kernel, host: siteHost })
            : mcpServer !== null && url.origin === new URL(mcpServer.url).origin
              ? await (
                  await loadMcpServerHost()
                )(request, { runtime, kernel }, mcpServer)
              : isBackofficeApiPath(url.pathname)
                ? await (await loadBackofficeApiRouter()).fetch(request, { runtime, kernel }, ctx)
                : await requestHandler(request, context);
        statusCode = response.status;
        // A socket travels only with the response that accepted it, so it cannot be rebuilt.
        if (response.webSocket) {
          return response;
        }
        const headers = new Headers(response.headers);
        headers.set("backoffice-request-id", requestId);

        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      } catch (error) {
        if (!request.signal.aborted) {
          captureBackofficeServerException(context, error);
        }
        throw error;
      } finally {
        if (analytics) {
          try {
            analytics.client.capture({
              distinctId: analytics.userId ?? requestId,
              event: "backoffice_request_completed",
              properties: {
                request_id: requestId,
                // Null when the request carried no verified Backoffice credential.
                user_id: analytics.userId,
                source: "cloudflare-worker",
                release: env.CF_VERSION_METADATA.id,
                route: analytics.route,
                scope: analytics.scope?.scope ?? null,
                scope_kind: analytics.scope?.scopeKind ?? null,
                organization_id: analytics.scope?.orgId ?? null,
                organization_slug: analytics.scope?.orgSlug ?? null,
                ...(analytics.scope?.orgId
                  ? { $groups: { organization: analytics.scope.orgId } }
                  : {}),
                http_method: request.method,
                status_code: statusCode,
                handler_duration_ms: performance.now() - startedAt,
                aborted: request.signal.aborted,
                // A request ID is nobody: processing it would create a profile per request.
                $process_person_profile: analytics.userId !== null,
              },
            });
          } catch {
            console.warn("PostHog backend request capture failed.");
          }
          ctx.waitUntil(shutdownCloudflarePostHog(analytics.client));
        }
      }
    });
  },
} satisfies ExportedHandler<CloudflareEnv>;
