import type { McpCommands } from "@/backoffice-runtime/object-registry";
import type { PublicFragmentRoute } from "@/fragno/public-fragment-route.server";
import {
  MCP_INTERNAL_OAUTH_CALLBACK_PATH,
  MCP_INTERNAL_PREFIX,
  MCP_PUBLIC_PREFIX,
} from "@/fragno/scoped-public-fragment-routes";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { integrationOAuthReturn } from "../backoffice/integrations/connection-paths";

export const mcpPublicRoute = {
  publicPrefix: MCP_PUBLIC_PREFIX,
  internalPrefix: MCP_INTERNAL_PREFIX,
  getObjectForScope: (context, scope) =>
    context.get(BackofficeWorkerContext).runtime.objects.mcp.for(scope),
  publicIngress: null,
  oauth: {
    internalCallbackPath: MCP_INTERNAL_OAUTH_CALLBACK_PATH,
    invalidResponse: (message) => new Response(message, { status: 502 }),
    redirect: ({ request, pageScope, status, message }) => {
      return integrationOAuthReturn({
        request,
        routeScope: pageScope,
        outcome: status === "success" ? { status } : { status, message: message ?? null },
      });
    },
  },
} satisfies PublicFragmentRoute<McpCommands>;
