import { data } from "react-router";
import { z } from "zod";

import { MAIN_PI_AGENT_NAME } from "@/fragno/pi/agent/pi-agent-name";
import { getBackofficeShellRequest } from "@/layouts/backoffice-shell-request.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/assistant-guide";
import { submitPiManagerPrompt } from "./agents/data";

const answerSchema = z.discriminatedUnion("intent", [
  // The tool the person wants to connect, which the assistant then helps them connect.
  z.strictObject({ intent: z.literal("connect"), tool: z.string().trim().min(1).max(200) }),
  // What the first workflow should do, with the connection the guide offered it for.
  z.strictObject({
    intent: z.literal("workflow"),
    description: z.string().trim().min(1).max(2000),
    connectionId: z.string().min(1),
    connectionName: z.string().min(1),
  }),
  z.strictObject({ intent: z.literal("skip") }),
]);

/**
 * Answers the assistant's guide after onboarding. Connecting and building a workflow hand the
 * person's request to their real assistant, in their own workspace, and move the guide on; skipping
 * finishes it.
 */
export async function action({ request, context }: Route.ActionArgs) {
  const { me, personalScope } = getBackofficeShellRequest(context);
  const answer = answerSchema.safeParse(Object.fromEntries(await request.formData()));
  if (!answer.success) {
    return data({ error: "Answer the assistant's question." }, { status: 400 });
  }
  const auth = context.get(BackofficeWorkerContext).runtime.objects.auth.singleton().commands;
  if (answer.data.intent === "skip") {
    await auth.advanceAssistantGuide({ userId: me.user.id, stage: "finished" });
    return { error: null };
  }
  const result = await submitPiManagerPrompt(request, context, personalScope, MAIN_PI_AGENT_NAME, {
    requestId: crypto.randomUUID(),
    content:
      answer.data.intent === "connect"
        ? `Help me connect ${answer.data.tool}.`
        : firstWorkflowPrompt(answer.data),
    whenBusy: "steer",
    whenPaused: "resume",
    model: null,
  });
  if (result.error !== null) {
    return data({ error: result.error }, { status: 502 });
  }
  await auth.advanceAssistantGuide({
    userId: me.user.id,
    stage: answer.data.intent === "connect" ? "connecting" : "finished",
  });
  return { error: null };
}

function firstWorkflowPrompt({
  description,
  connectionId,
  connectionName,
}: {
  description: string;
  connectionId: string;
  connectionName: string;
}): string {
  return [
    `I just connected ${connectionName} (connection ${connectionId}). Build my first workflow with it: ${description}`,
    "",
    "Ask me anything you need to know first. Then follow the building-automations skill: save the workflow under /workspace/automations and route what starts it, granting only what the workflow uses. Tell me what you built.",
  ].join("\n");
}
