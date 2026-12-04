import { requireRouteScope } from "@/layouts/backoffice-shell-request.server";

import type { Route } from "./+types/agent-skills";
import { fetchPiAgentSkills } from "./agent-profile.server";

/** The skills the agent finds, for its config in the agent drawer. */
export async function loader({ request, params, context }: Route.LoaderArgs) {
  return await fetchPiAgentSkills(
    request,
    context,
    requireRouteScope(context).execution.scope,
    params.agentName,
  );
}
