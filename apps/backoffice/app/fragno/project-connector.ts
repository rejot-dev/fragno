import type { ProjectConnectorFragmentConfig } from "@fragno-dev/project-connector-fragment/definition";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";

import { createProjectConnectorFragment } from "@fragno-dev/project-connector-fragment";

import {
  authorizeBackofficeFragmentRequest,
  type BackofficeFragmentHttpAccess,
} from "@/backoffice-runtime/fragment-http-authorization";
import type { BackofficeFragmentRuntimeOptions } from "@/backoffice-runtime/fragment-runtime";
import type { BackofficeKernel } from "@/backoffice-runtime/kernel";

/**
 * Mounts Connector on its owner's scoped database adapter. Provider accounts are user-owned, so an
 * organization's Connector exposes only the catalog, which its API-key providers are set up from.
 */
export function createProjectConnectorServer(
  config: ProjectConnectorFragmentConfig,
  runtime: BackofficeFragmentRuntimeOptions,
  kernel: BackofficeKernel,
  owner: "user" | "org",
) {
  return createProjectConnectorFragment(config, {
    databaseAdapter: runtime.adapters.createAdapter({ kind: "projectConnector" }),
    mountRoute: "/api/project-connector",
  }).withMiddleware(async function authorizeConnectorRoutes({ ifMatchesRoute, requestContext }) {
    let access: BackofficeFragmentHttpAccess = null;
    let readsCatalog = false;
    await ifMatchesRoute("GET", "/provider-configs", () => {
      access = BACKOFFICE_PERMISSION.connections.read;
    });
    await ifMatchesRoute("GET", "/providers", () => {
      access = BACKOFFICE_PERMISSION.connections.read;
      readsCatalog = true;
    });
    await ifMatchesRoute("GET", "/provider-configs/:providerConfigId/actions", () => {
      access = BACKOFFICE_PERMISSION.connections.read;
    });
    await ifMatchesRoute("GET", "/status", () => {
      access = BACKOFFICE_PERMISSION.connections.read;
    });
    await ifMatchesRoute("GET", "/connection-requests/by-name", () => {
      access = BACKOFFICE_PERMISSION.connections.manage;
    });
    await ifMatchesRoute("GET", "/connection-requests/current", () => {
      access = BACKOFFICE_PERMISSION.connections.manage;
    });
    await ifMatchesRoute("POST", "/connection-requests", () => {
      access = BACKOFFICE_PERMISSION.connections.manage;
    });
    await ifMatchesRoute("POST", "/connection-requests/:requestId/refresh", () => {
      access = BACKOFFICE_PERMISSION.connections.manage;
    });
    await ifMatchesRoute("GET", "/accounts", () => {
      access = BACKOFFICE_PERMISSION.connections.read;
    });
    await ifMatchesRoute("GET", "/accounts/by-name", () => {
      access = BACKOFFICE_PERMISSION.connections.read;
    });
    await ifMatchesRoute("DELETE", "/connections/by-name", () => {
      access = BACKOFFICE_PERMISSION.connections.manage;
    });
    await ifMatchesRoute("GET", "/accounts/:accountId/profile", () => {
      access = BACKOFFICE_PERMISSION.connections.read;
    });
    await ifMatchesRoute("POST", "/accounts/:accountId/actions/:actionId", () => {
      access = BACKOFFICE_PERMISSION.integrations.execute;
    });
    await ifMatchesRoute("POST", "/accounts/:accountId/proxy", () => {
      access = BACKOFFICE_PERMISSION.integrations.execute;
    });
    await ifMatchesRoute("GET", "/accounts/:accountId/trigger-subscriptions", () => {
      access = BACKOFFICE_PERMISSION.connections.read;
    });
    await ifMatchesRoute("POST", "/accounts/:accountId/trigger-subscriptions", () => {
      access = BACKOFFICE_PERMISSION.connections.manage;
    });
    await ifMatchesRoute("PATCH", "/trigger-subscriptions/:subscriptionId", () => {
      access = BACKOFFICE_PERMISSION.connections.manage;
    });
    await ifMatchesRoute("DELETE", "/trigger-subscriptions/:subscriptionId", () => {
      access = BACKOFFICE_PERMISSION.connections.manage;
    });
    // The gateway's deliveries carry no session; the Fragment checks their signature.
    await ifMatchesRoute("POST", "/trigger-events", () => {
      access = "public-ingress";
    });
    if (owner === "org" && !readsCatalog) {
      access = null;
    }
    return await authorizeBackofficeFragmentRequest(kernel, requestContext, access, null);
  });
}

/** The route caller derives its response types from the mounted fragment. */
export type ProjectConnectorFragment = ReturnType<typeof createProjectConnectorServer>;
