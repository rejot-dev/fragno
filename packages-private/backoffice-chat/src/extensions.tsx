import type { CodemodeRun } from "@leyway/api/v0/pi-conversation/codemode-result";
import type { PiAgentNotification } from "@leyway/api/v0/pi-conversation/notification-entry";
import type { PiAgentAttachment } from "@leyway/api/v0/pi-conversation/prompt-attachments";
import type { StepState } from "@leyway/design-system/agents/chat-activity";
import type { ChatCodemodeCalls } from "@leyway/design-system/agents/chat-codemode-step";
import { ChatEventDisclosure } from "@leyway/design-system/agents/chat-divider";
import type { AssistantTint } from "@leyway/design-system/brand/assistant-tint";
import { createContext, useContext, type ComponentType, type ReactNode } from "react";

/** One of the agent's subagents reporting how it ended, as the thread names it. */
export type ChatSubagentReport = {
  task: string;
  outcome: string;
  /** Brings the reader to its card; null while the thread does not show the card. */
  show: (() => void) | null;
};

/** One of the agent's tool calls, as a host showing them its own way reads it. */
export type ChatToolCall = {
  /** The tool, such as "codemode" or "bash". */
  toolName: string;
  state: StepState;
  durationMs: number | null;
  /** The calls a codemode run made so far; null for other tools, and until the run reports any. */
  calls: ChatCodemodeCalls | null;
};

/** How a host shows the agent's tool calls to readers who need not see their code. */
export type ChatToolCalls = {
  /** One tool call on its turn's activity card. */
  Step: ComponentType<{ call: ChatToolCall }>;
  /** What a running tool call does, for its card's header. */
  headline: (call: ChatToolCall) => string;
};

/**
 * What the chat shows of the host around the conversation: its files, workflows, and subagents.
 * Without one, the chat shows less of the conversation, never something else.
 */
export type ChatExtensions = {
  /** What the thread calls the agent, e.g. as its messages' author. */
  agentLabel: string;
  /** The agent's face beside its messages: a person's assistant's round one in this tint, or null
   * for an agent's square one. */
  agentTint: AssistantTint | null;
  /** How the thread shows tool calls; null shows each with its code, result, and calls. */
  toolCalls: ChatToolCalls | null;
  /** The files a user's message carried; null shows none. */
  UserAttachments: ComponentType<{ attachments: readonly PiAgentAttachment[] }> | null;
  /** A run a codemode program started or showed, after the work that showed it last. */
  WorkflowRun: ComponentType<{ run: CodemodeRun }> | null;
  /** What a tool call started beside the conversation, such as subagents, after its work. */
  ToolCallFollowUps: ComponentType<{ toolCallId: string }> | null;
  /** Above the composer: work beside the conversation, or waiting on the reader. */
  composerHeader: ReactNode;
  /** The thread's system messages of kinds the host adds, by kind. */
  systemMessages: Readonly<Record<string, ComponentType>>;
  /** Which events report one of the agent's subagents ending; null for any other event. */
  useSubagentReports: (
    notifications: readonly PiAgentNotification[],
  ) => (ChatSubagentReport | null)[];
  /** One event delivered to the agent. */
  NotificationLine: ComponentType<{ notification: PiAgentNotification; time: Date | null }>;
};

const noSubagentReports: ChatExtensions["useSubagentReports"] = (notifications) =>
  notifications.map(() => null);

const ChatExtensionsContext = createContext<ChatExtensions>({
  agentLabel: "Agent",
  agentTint: null,
  toolCalls: null,
  UserAttachments: null,
  WorkflowRun: null,
  ToolCallFollowUps: null,
  composerHeader: null,
  systemMessages: {},
  useSubagentReports: noSubagentReports,
  NotificationLine: NotificationEventLine,
});

/** `value` must keep its hooks between renders, as `useSubagentReports` is called as one. */
export function ChatExtensionsProvider({
  value,
  children,
}: {
  // Only the host knows which agent the thread talks to.
  value: Partial<ChatExtensions> & Pick<ChatExtensions, "agentLabel" | "agentTint">;
  children: ReactNode;
}) {
  const defaults = useContext(ChatExtensionsContext);
  return (
    <ChatExtensionsContext value={{ ...defaults, ...value }}>{children}</ChatExtensionsContext>
  );
}

export function useChatExtensions(): ChatExtensions {
  return useContext(ChatExtensionsContext);
}

/** An event delivered to the agent; expanding it shows the event's subject and payload. */
export function NotificationEventLine({
  notification,
  time,
}: {
  notification: PiAgentNotification;
  time: Date | null;
}) {
  return (
    <ChatEventDisclosure
      defaultOpen={false}
      marker="notification"
      title={`${notification.event.source} · ${notification.event.eventType}`}
      note={notification.routeId === null ? null : `via ${notification.routeId}`}
      time={time}
    >
      <NotificationEventDetails notification={notification} />
    </ChatEventDisclosure>
  );
}

/** How an event reached the agent, and its subject and payload. */
export function NotificationEventDetails({ notification }: { notification: PiAgentNotification }) {
  return (
    <>
      <p className="mb-space-100 text-[10px] text-[var(--bo-muted-2)]">
        Event {notification.event.id},{" "}
        {notification.routeId === null
          ? "addressed to this agent."
          : "delivered by an automation route."}
      </p>
      <pre className="overflow-x-auto text-xs leading-5 whitespace-pre-wrap text-[var(--bo-muted)]">
        {JSON.stringify(
          { subject: notification.event.subject, payload: notification.event.payload },
          null,
          2,
        )}
      </pre>
    </>
  );
}
