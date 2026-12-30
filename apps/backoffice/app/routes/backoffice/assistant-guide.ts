import { data } from "react-router";
import { z } from "zod";

import type { OnboardingAnswer } from "@/fragno/onboarding/contracts";
import { MAIN_PI_AGENT_NAME } from "@/fragno/pi/agent/pi-agent-name";
import { getBackofficeShellRequest } from "@/layouts/backoffice-shell-request.server";
import { captureBackofficeServerEvent } from "@/posthog.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/assistant-guide";
import { submitPiManagerPrompt } from "./agents/data";

const answerSchema = z.discriminatedUnion("intent", [
  // The integration the person wants to connect, which the assistant then helps them connect.
  z.strictObject({ intent: z.literal("connect"), integration: z.string().trim().min(1).max(200) }),
  // A first workflow with the connection the guide offered it for.
  z.strictObject({ intent: z.literal("workflow"), connection: z.string().trim().min(1).max(200) }),
  z.strictObject({ intent: z.literal("skip") }),
]);

/**
 * Answers the question the person's assistant asks to finish their onboarding. Connecting and
 * building a workflow hand the request to their real assistant, in their own workspace; skipping
 * finishes onboarding. Only the question asked now is answered, so a page left open on an earlier
 * one asks the assistant nothing.
 */
export async function action({ request, context }: Route.ActionArgs) {
  const { me, personalScope, onboardingGuide } = getBackofficeShellRequest(context);
  const parsed = answerSchema.safeParse(Object.fromEntries(await request.formData()));
  if (!parsed.success) {
    return data({ error: "Answer the assistant's question." }, { status: 400 });
  }
  const intent = parsed.data;
  if (onboardingGuide === null) {
    return data({ error: "Onboarding is already finished." }, { status: 409 });
  }
  if (
    (intent.intent === "connect" && onboardingGuide.question !== "connect-integration") ||
    (intent.intent === "workflow" && onboardingGuide.question !== "first-workflow")
  ) {
    return data({ error: "The assistant has moved on from this question." }, { status: 409 });
  }
  const answer: OnboardingAnswer =
    intent.intent === "skip"
      ? onboardingGuide.question === "connect-integration"
        ? { question: "connect-integration", answer: { integration: null } }
        : { question: "first-workflow", answer: { connection: null } }
      : intent.intent === "connect"
        ? { question: "connect-integration", answer: { integration: intent.integration } }
        : { question: "first-workflow", answer: { connection: intent.connection } };
  if (intent.intent !== "skip") {
    const result = await submitPiManagerPrompt(
      request,
      context,
      personalScope,
      MAIN_PI_AGENT_NAME,
      {
        requestId: crypto.randomUUID(),
        content:
          intent.intent === "connect"
            ? `Help me connect ${intent.integration}.`
            : // The assistant asks what it should do, answered in its own composer like any message.
              `Help me create my first workflow with ${intent.connection}. Ask me what it should do first.`,
        whenBusy: "steer",
        whenPaused: "resume",
        model: null,
      },
    );
    if (result.error !== null) {
      return data({ error: result.error }, { status: 502 });
    }
  }
  await context
    .get(BackofficeWorkerContext)
    .runtime.objects.automations.singleton()
    .commands.answerUserOnboarding({ userId: me.user.id, answer });
  // As the onboarding page reports its answers, so one funnel follows onboarding to its end. The
  // integration the person typed is not sent, as the names they type there are not.
  captureBackofficeServerEvent(context, {
    event: "onboarding_question_answered",
    userId: me.user.id,
    scope: null,
    properties: {
      question: answer.question,
      answer:
        intent.intent === "skip" ? "skip" : intent.intent === "connect" ? "connect" : "create",
    },
  });
  return { error: null };
}
