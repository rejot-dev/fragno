import { mcpOAuthClientMetadataDocument } from "@fragno-dev/mcp-fragment/types";

import {
  MCP_PUBLIC_PREFIX,
  mcpOAuthClientMetadataUrl,
  mcpPublicAddress,
  scopedPublicPathSegment,
} from "@/fragno/scoped-public-fragment-routes";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/mcp-oauth-client-metadata";

/**
 * Identifies Backoffice to MCP authorization servers, which fetch this document without
 * Backoffice authentication when a consent names its URL as the client ID. The document's
 * `client_id` must equal that URL, so it is built from the path as requested.
 */
export function loader({ request, context }: Route.LoaderArgs) {
  const publicOrigin = context.get(BackofficeWorkerContext).runtime.config.docsPublicBaseUrl;
  const scopePathSegment = scopedPublicPathSegment(
    new URL(request.url).pathname,
    MCP_PUBLIC_PREFIX,
  );
  if (publicOrigin === undefined || scopePathSegment === null) {
    return new Response("Not Found", { status: 404 });
  }
  const redirectUri = new URL(mcpPublicAddress(publicOrigin, scopePathSegment).oauthRedirectUri);
  const clientId = mcpOAuthClientMetadataUrl(redirectUri);
  if (clientId === null) {
    return new Response("Not Found", { status: 404 });
  }
  return Response.json(
    mcpOAuthClientMetadataDocument({ clientId, clientName: "Leyway", redirectUri }),
  );
}
