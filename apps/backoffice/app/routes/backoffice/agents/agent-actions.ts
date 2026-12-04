import { requireRouteScope } from "@/layouts/backoffice-shell-request.server";

import type { Route } from "./+types/agent-actions";
import type { PiAgentActionData } from "./agent-conversation";
import { sendPiAgentMessage } from "./agent-message.server";
import { resumePiManagerAgent, resetPiManagerAgent, stopPiManagerAgent } from "./data";

/** Stops, resumes, resets, or starts the agent, from its conversation in the agent drawer. */
export async function action(args: Route.ActionArgs): Promise<PiAgentActionData> {
  const { request, params, context } = args;
  const agentName = params.agentName;
  const { scope } = requireRouteScope(context).execution;
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "stop") {
    const error = await stopPiManagerAgent(request, context, scope, agentName);
    return error ? { ok: false, intent, error } : { ok: true, intent };
  }
  if (intent === "resume") {
    const error = await resumePiManagerAgent(request, context, scope, agentName);
    return error ? { ok: false, intent, error } : { ok: true, intent };
  }
  if (intent === "reset") {
    const error = await resetPiManagerAgent(request, context, scope, agentName);
    return error ? { ok: false, intent, error } : { ok: true, intent };
  }
  // Starting is sending the first turn; the separate intent reloads the agent, which it provisions.
  // A provisioned agent's conversation sends through `messages`.
  if (intent !== "start") {
    return { ok: false, intent: "start", error: "Unsupported agent action." };
  }
  const result = await sendPiAgentMessage({
    request,
    context,
    scope,
    agentName,
    requestId: crypto.randomUUID(),
    formData,
  });
  return result.ok
    ? { ok: true, intent, receipt: result.receipt }
    : { ok: false, intent, error: result.error };
}
