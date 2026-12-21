import type { BackofficeUserContextScope } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

export const LEYWAY_MCP_PATH = "/api/v0/mcp";
export const LEYWAY_MCP_RESOURCE_METADATA_PATH = `/.well-known/oauth-protected-resource${LEYWAY_MCP_PATH}`;
export const LEYWAY_OAUTH_SERVER_METADATA_PATH = "/.well-known/oauth-authorization-server";
export const LEYWAY_MCP_OAUTH_SCOPE = "mcp";
export const LEYWAY_MCP_OAUTH_SCOPES = [LEYWAY_MCP_OAUTH_SCOPE, "offline_access"] as const;

/**
 * Leyway's MCP server at an address of its own, such as https://mcp.leyway.com/mcp, the resource
 * its tokens are bound to. Its authorization server is the app's origin, which signs people in.
 */
export type LeywayMcpServer = { url: string; authorizationServer: string };

/** Where an MCP server's RFC 9728 metadata is served: the well-known path, then the server's. */
export function mcpResourceMetadataPath(mcpUrl: string): string {
  return `/.well-known/oauth-protected-resource${new URL(mcpUrl).pathname}`;
}

/** What Auth needs of an MCP request to verify its Bearer or DPoP credential. */
export const leywayMcpRequestCredentialsSchema = z.object({
  url: z.url(),
  method: z.string().min(1),
  authorization: z.string().nullable(),
  dpop: z.string().nullable(),
});

export type LeywayMcpRequestCredentials = z.infer<typeof leywayMcpRequestCredentialsSchema>;

/** A rejection is the complete HTTP answer, such as the challenge that starts OAuth sign-in. */
export type LeywayMcpRequestAuthorization =
  | { kind: "authorized"; scope: BackofficeUserContextScope }
  | { kind: "rejected"; status: number; headers: [string, string][]; body: string };
