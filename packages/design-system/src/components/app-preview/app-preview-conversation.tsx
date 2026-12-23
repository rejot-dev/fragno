import { type ReactNode, useState } from "react";

import { ChatActivity, ChatActivityStep } from "../agents/chat-activity";
import { ChatAssistantMessage, ChatUserMessage } from "../agents/chat-message";
import { DEFAULT_ASSISTANT_TINT } from "../brand/assistant-tint";
import type { IconName } from "../icon";

export type AppPreviewAgentStep = {
  icon: IconName;
  title: string;
  detail: string | null;
  durationMs: number;
};

/** What the agent does for a request: a headline while it works, and its tool calls. */
export type AppPreviewAgentWork = { headline: string; steps: readonly AppPreviewAgentStep[] };

/**
 * How far a turn has come: not yet sent, sent with the agent's `step` under way, or answered.
 * Steps after `step` have not started.
 */
export type AppPreviewTurnProgress =
  | { kind: "unsent" }
  | { kind: "sent" }
  | { kind: "working"; step: number }
  | { kind: "worked" }
  | { kind: "answered" };

/** One exchange in the agent drawer: the person's request, the agent's work, and its reply. */
export function AppPreviewTurn({
  request,
  work,
  reply,
  progress,
}: {
  request: string;
  work: AppPreviewAgentWork;
  reply: ReactNode;
  progress: AppPreviewTurnProgress;
}) {
  if (progress.kind === "unsent") {
    return null;
  }
  return (
    <>
      <ChatUserMessage time={null} attachments={null}>
        <p>{request}</p>
      </ChatUserMessage>
      {progress.kind === "sent" ? null : (
        <div className="mb-space-150">
          <AgentWork work={work} runningStep={progress.kind === "working" ? progress.step : null} />
        </div>
      )}
      {progress.kind === "answered" ? (
        <ChatAssistantMessage
          tint={DEFAULT_ASSISTANT_TINT}
          running={false}
          author={{ name: "Assistant", time: null }}
          footer={null}
        >
          {reply}
        </ChatAssistantMessage>
      ) : null}
    </>
  );
}

function AgentWork({
  work,
  runningStep,
}: {
  work: AppPreviewAgentWork;
  /** The step under way, or null once the work is done. */
  runningStep: number | null;
}) {
  // The running card counts up against the real clock, from when the work first showed.
  const [startedAt] = useState(() => new Date());
  const shown = runningStep === null ? work.steps : work.steps.slice(0, runningStep + 1);
  return (
    <ChatActivity
      status={
        runningStep === null
          ? {
              kind: "settled",
              outcome: "done",
              durationMs: work.steps.reduce((total, entry) => total + entry.durationMs, 0),
              note: `${work.steps.length} tools`,
              failedSteps: 0,
            }
          : { kind: "running", headline: work.headline, startedAt }
      }
    >
      {shown.map((entry, index) => {
        const stepRunning = index === runningStep;
        return (
          <ChatActivityStep
            key={entry.title}
            icon={entry.icon}
            state={stepRunning ? "running" : "done"}
            title={entry.title}
            detail={entry.detail}
            durationMs={stepRunning ? null : entry.durationMs}
          >
            {null}
          </ChatActivityStep>
        );
      })}
    </ChatActivity>
  );
}
