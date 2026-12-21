import {
  parseBackofficeUiResult,
  type BackofficeUiResultV1,
} from "@fragno-private/backoffice-ui/result";
import { BackofficeApiRequestError } from "@leyway/api/v0/client";
import type { PiAgentActivity } from "@leyway/api/v0/pi";
import {
  codemodeRunKey,
  getCodemodeCallsDetail,
  getCodemodeResultDetails,
  isCodemodeTool,
  type CodemodeRun,
} from "@leyway/api/v0/pi-conversation/codemode-result";
import { parsePiNotificationRequest } from "@leyway/api/v0/pi-conversation/notification-entry";
import {
  parsePiAgentPrompt,
  renderPiAgentPrompt,
  type PiAgentAttachment,
} from "@leyway/api/v0/pi-conversation/prompt-attachments";
import { backofficeScopePathSegment } from "@leyway/api/v0/shared/scope";
import * as Crypto from "expo-crypto";

import type { ConversationView, EntryRecord, LiveState } from "@earendil-works/pi-durable";

import { uploadPhoto, type Photo } from "./photos";
import type { Session } from "./session";

/** People write only to the built-in assistant; it reaches everything else for them. */
const assistantAgentName = "assistant";
const promptPollIntervalMs = 1_500;

/** A tool the assistant ran or is running, with a codemode program's calls. */
export type ToolActivity = PiAgentActivity["tools"][number];

/** One thing an assistant's turn showed, in the order it showed them. */
export type AssistantPart =
  | { kind: "text"; text: string }
  /** The tools the turn ran in a row, between what it said. */
  | { kind: "work"; tools: ToolActivity[] }
  /** An interface a codemode program returned as its result. */
  | { kind: "interface"; ui: BackofficeUiResultV1["$ui"] }
  /** A program's result that is no interface, which fails to render or is malformed. */
  | { kind: "invalid-interface"; message: string }
  /** A workflow run a codemode program started or showed. */
  | { kind: "run"; run: CodemodeRun };

/** A photo a message carries: in the workspace once sent, on the phone while it is being sent. */
export type UserPhoto = { kind: "sent"; path: string } | { kind: "sending"; uri: string };

export type ChatItem =
  | {
      kind: "user";
      id: string;
      text: string;
      photos: UserPhoto[];
      /** The names of the other files the message carried, such as a PDF attached on the web. */
      files: string[];
    }
  /** Everything the assistant said and showed between two things the person wrote. */
  | { kind: "assistant"; id: string; startedAt: Date; parts: AssistantPart[] };

// Pi Durable's entry kinds; its runtime exports would pull the harness into the app.
const USER_ENTRY_KIND = "pi.user";
const COMPACTION_ENTRY_KIND = "pi.compaction";
const RESET_ENTRY_KIND = "pi.reset";

const historyPageSize = 100;

type Message = NonNullable<EntryRecord["model"]>[number];

function messageText(content: Extract<Message, { role: "user" }>["content"]) {
  return typeof content === "string"
    ? content
    : content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
}

/** What a codemode program's result adds to the turn: its interface, then the runs it showed. */
function codemodeParts(result: Extract<Message, { role: "toolResult" }>): AssistantPart[] {
  const details = getCodemodeResultDetails(result.details);
  const parsed = parseBackofficeUiResult(details.result);
  return [
    ...(result.isError || parsed.kind === "ordinary"
      ? []
      : parsed.kind === "valid"
        ? [{ kind: "interface" as const, ui: parsed.value.$ui }]
        : [{ kind: "invalid-interface" as const, message: parsed.message }]),
    ...details.runs.map((run) => ({ kind: "run" as const, run })),
  ];
}

/**
 * What a message of the assistant's turn shows: its text, or the tool it ran and, for a codemode
 * program, what the program showed.
 */
function shownParts(message: Exclude<Message, { role: "user" }>): AssistantPart[] {
  if (message.role === "assistant") {
    return message.content.flatMap((block) =>
      block.type === "text" && block.text ? [{ kind: "text", text: block.text }] : [],
    );
  }
  if (message.role !== "toolResult") {
    return [];
  }
  const tool: ToolActivity = {
    toolCallId: message.toolCallId,
    name: message.toolName,
    status: message.isError ? "failed" : "succeeded",
    calls: getCodemodeCallsDetail(message.details),
  };
  return [
    { kind: "work", tools: [tool] },
    ...(isCodemodeTool(message.toolName) ? codemodeParts(message) : []),
  ];
}

/**
 * The conversation as the chat shows it, from entries oldest first: what the person wrote, and for
 * each of the assistant's turns its text, the interfaces its programs returned, and the workflow
 * runs they started or showed, with the tools it ran in between. Thinking and notifications are
 * left out. A run shown more than once stays only where it was shown last, as in the web chat.
 */
export function conversationItems(entries: readonly EntryRecord[]): ChatItem[] {
  // A compaction or clear starts the conversation over, as `pi.agent.messages` reads it.
  const start = entries.findLastIndex(
    (entry) => entry.kind === COMPACTION_ENTRY_KIND || entry.kind === RESET_ENTRY_KIND,
  );
  const items: ChatItem[] = [];
  for (const entry of entries.slice(start + 1)) {
    for (const [index, message] of (entry.model ?? []).entries()) {
      if (message.role === "user") {
        const prompt = messageText(message.content);
        // A notification's delivery is written as the person's message, which it is not.
        if (
          entry.kind === USER_ENTRY_KIND &&
          prompt &&
          parsePiNotificationRequest(prompt) === null
        ) {
          const { text, attachments } = parsePiAgentPrompt(prompt);
          const isPhoto = (attachment: PiAgentAttachment) =>
            attachment.kind === "workspace" && attachment.contentType.startsWith("image/");
          items.push({
            kind: "user",
            id: `${entry.id}:${index}`,
            text,
            photos: attachments.flatMap((attachment) =>
              attachment.kind === "workspace" && isPhoto(attachment)
                ? [{ kind: "sent", path: attachment.path }]
                : [],
            ),
            files: attachments.flatMap((attachment) =>
              isPhoto(attachment)
                ? []
                : [
                    (attachment.kind === "workspace" ? attachment.path : attachment.key)
                      .split("/")
                      .at(-1) ?? "",
                  ],
            ),
          });
        }
        continue;
      }
      const parts = shownParts(message);
      if (parts.length === 0) {
        continue;
      }
      const turn = items.at(-1);
      if (turn?.kind === "assistant") {
        const [first, ...rest] = parts;
        const last = turn.parts.at(-1);
        // Tools run one after another read as one stretch of work.
        if (first?.kind === "work" && last?.kind === "work") {
          last.tools.push(...first.tools);
          turn.parts.push(...rest);
        } else {
          turn.parts.push(...parts);
        }
      } else {
        items.push({
          kind: "assistant",
          id: `${entry.id}:${index}`,
          startedAt: new Date(message.timestamp),
          parts,
        });
      }
    }
  }

  const lastShown = new Map<string, AssistantPart>();
  for (const item of items) {
    for (const part of item.kind === "assistant" ? item.parts : []) {
      if (part.kind === "run") {
        lastShown.set(codemodeRunKey(part.run), part);
      }
    }
  }
  return items.flatMap((item): ChatItem[] => {
    if (item.kind === "user") {
      return [item];
    }
    const parts = item.parts.filter(
      (part) => part.kind !== "run" || lastShown.get(codemodeRunKey(part.run)) === part,
    );
    return parts.length === 0 ? [] : [{ ...item, parts }];
  });
}

/**
 * The newest entries of the assistant's conversation, oldest first. A longer conversation's start
 * is left out.
 */
export async function readHistory(session: Session): Promise<EntryRecord[]> {
  const api = await session.api();
  try {
    const page = await api.call(session.scope, "pi.agent.history", {
      agentName: assistantAgentName,
      order: "descending",
      pageSize: historyPageSize,
    });
    // The API passes Pi Durable's entries through as it stores them.
    return [...(page.entries as EntryRecord[])].reverse();
  } catch (error) {
    // An assistant no one has written to yet has no conversation.
    if (error instanceof BackofficeApiRequestError && error.code === "not_found") {
      return [];
    }
    throw error;
  }
}

/** The entries read once and the ones the live view holds, each once, oldest first. */
export function mergeEntries(
  history: readonly EntryRecord[],
  live: readonly EntryRecord[],
): EntryRecord[] {
  const byId = new Map([...history, ...live].map((entry) => [entry.id, entry]));
  return [...byId.values()].sort((one, other) => one.id - other.id);
}

/** Where the assistant's live view is served: the `pi.agent.watch` WebSocket. */
export function assistantWatchUrl(session: Session): string {
  const url = new URL(
    `/api/v0/scopes/${backofficeScopePathSegment(session.scope)}/pi.agent.watch`,
    session.baseUrl,
  );
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("agentName", assistantAgentName);
  return url.toString();
}

/**
 * What the assistant is doing right now, from its live view: whether it works on something, the
 * reply it is writing, as far as it got, and the tools it is running, with a codemode program's
 * calls so far. Tools that finished are in the conversation's entries.
 */
export function liveTurn(view: ConversationView): {
  working: boolean;
  writing: string;
  tools: ToolActivity[];
} {
  // Pi Durable keeps what a turn has under way in its `pi.live` document, and what waits to be
  // placed in `pi.inbox`.
  const live = view.docs["pi.live"] as LiveState | undefined;
  const inbox = view.docs["pi.inbox"] as { items?: readonly unknown[] } | undefined;
  return {
    working:
      (live !== undefined && Object.keys(live).length > 0) || (inbox?.items?.length ?? 0) > 0,
    writing: (live?.generation?.message?.content ?? [])
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("\n\n"),
    tools: (live?.tools ?? []).map((slot) => ({
      toolCallId: slot.callId,
      name: slot.name,
      status: "running",
      calls: getCodemodeCallsDetail(slot.details),
    })),
  };
}

/**
 * Asks the assistant, with the photos the message carries, and waits until its turn ends; the
 * answer is then in the conversation. The photos upload first, and the message names where they
 * are, as the web chat's does.
 */
/**
 * Sends a prompt to the assistant and returns its request ID. `followUp` waits for a turn of its
 * own; `steer` joins the turn under way at its next tool call, and waits like `followUp` when no
 * turn is under way by then.
 */
export async function submitPrompt(
  session: Session,
  text: string,
  photos: readonly Photo[],
  whenBusy: "followUp" | "steer",
): Promise<string> {
  const attachments = await Promise.all(
    photos.map((photo) => uploadPhoto(session, assistantAgentName, photo)),
  );
  const content = renderPiAgentPrompt(text, attachments, null);
  const requestId = Crypto.randomUUID();
  await (
    await session.api()
  ).call(session.scope, "pi.prompt.submit", {
    agentName: assistantAgentName,
    content,
    requestId,
    whenBusy,
    // A person writing to a stopped assistant resumes it, as in the web app.
    whenPaused: "resume",
  });
  return requestId;
}

/** Waits until the turn that answers a prompt ends; the answer is then in the conversation. */
export async function waitForPrompt(session: Session, requestId: string): Promise<void> {
  for (;;) {
    await new Promise((resolve) => {
      setTimeout(resolve, promptPollIntervalMs);
    });
    const status = await (
      await session.api()
    ).call(session.scope, "pi.prompt.get", { agentName: assistantAgentName, requestId });
    if (status === null || status.status === "queued" || status.status === "running") {
      continue;
    }
    if (status.status === "failed") {
      throw new Error(status.reason);
    }
    return;
  }
}
