import type { PiPromptReceipt } from "@leyway/api/v0/pi";
import {
  renderPiAgentPrompt,
  type PiAgentPageScope,
} from "@leyway/api/v0/pi-conversation/prompt-attachments";
import {
  isBackofficeScopeParseError,
  parseBackofficeScopePathSegment,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";

import { isPiAssistant } from "@/fragno/pi/agent/agent-definitions";

import { readPiAgentAttachments } from "./agent-attachments.server";
import { describeUnwritablePiAgent } from "./agent-labels";
import { agentModelChoiceFromFormData } from "./agent-model-menu";
import { contextHandle } from "./assistant-request";
import { fetchPiManagerAgent, submitPiManagerPrompt } from "./data";

/**
 * Submits the reader's message from a composer's form: its text, files, and model. Only the
 * assistant takes messages from people.
 */
export async function sendPiAgentMessage({
  request,
  context,
  scope,
  agentName,
  requestId,
  formData,
}: {
  request: Request;
  context: Readonly<RouterContextProvider>;
  scope: BackofficeContextScope;
  agentName: string;
  requestId: string;
  formData: FormData;
}): Promise<{ ok: true; receipt: PiPromptReceipt } | { ok: false; error: string }> {
  const lookup = await fetchPiManagerAgent(request, context, scope, agentName);
  if (!lookup.found) {
    return { ok: false, error: lookup.message };
  }
  if (!isPiAssistant(lookup.agent)) {
    return { ok: false, error: describeUnwritablePiAgent(agentName) };
  }
  const content = formData.get("content");
  const text = typeof content === "string" ? content.trim() : "";
  const read = await readPiAgentAttachments({
    request,
    context,
    scope,
    agentName,
    field: formData.get("attachments"),
  });
  if ("error" in read) {
    return { ok: false, error: read.error };
  }
  if (!text && read.attachments.length === 0) {
    return { ok: false, error: "Write a message before sending." };
  }
  const pageScope = readPageScope(formData);
  if (pageScope === "invalid") {
    return { ok: false, error: "The page's scope is invalid." };
  }

  // Your message joins your own running turn at its next tool boundary; otherwise it waits in the
  // agent's queue for a turn of its own. Sending to a stopped agent resumes its queue.
  const result = await submitPiManagerPrompt(request, context, scope, agentName, {
    requestId,
    content: renderPiAgentPrompt(text, read.attachments, pageScope),
    whenBusy: "steer",
    whenPaused: "resume",
    model: agentModelChoiceFromFormData(formData),
  });
  return result.error === null
    ? { ok: true, receipt: result.receipt }
    : { ok: false, error: result.error };
}

/**
 * The scope whose pages the message was sent from, as the drawer names it, which the agent works in
 * by default; null without one, as from the agent's own page. System scope has no context handle.
 */
function readPageScope(formData: FormData): PiAgentPageScope | null | "invalid" {
  const segment = formData.get("pageScope");
  const label = formData.get("pageScopeLabel");
  if (segment === null) {
    return null;
  }
  if (typeof segment !== "string" || typeof label !== "string" || label.trim() === "") {
    return "invalid";
  }
  let scope: BackofficeContextScope;
  try {
    scope = parseBackofficeScopePathSegment(segment);
  } catch (error) {
    if (isBackofficeScopeParseError(error)) {
      return "invalid";
    }
    throw error;
  }
  return scope.kind === "system" ? null : { label: label.trim(), context: contextHandle(scope) };
}
