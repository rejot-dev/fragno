import { useState, type ReactNode } from "react";

import { AgentFace } from "../brand/agent-face";
import { OperationNotice } from "../feedback/operation-notice";
import { PaneMessage, PaneSpinner } from "../feedback/pane-message";
import {
  ChatComposer,
  ChatComposerButton,
  ChatComposerModel,
  ChatComposerToolbar,
  chatComposerInputClassName,
} from "./chat-composer";
import { ChatBoundaryDivider } from "./chat-divider";
import {
  ChatClearedStart,
  ChatStartIntro,
  ChatStartPanel,
  ChatStartSuggestions,
} from "./chat-start";
import { SampleComposer, SampleConversation } from "./chat-story-support";
import {
  ChatColumn,
  ChatHistoryControls,
  ChatScrollToLatestButton,
  ChatThread,
  ChatThreadNotice,
  ChatTurnSpacer,
  ChatViewport,
  ChatViewportFooter,
} from "./chat-thread";

export default { title: "Agents/Chat window" };

// The pane a chat window fills in Backoffice, below the page's tab header.
function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-[46rem] flex-col overflow-hidden border border-[color:var(--bo-border)]">
      {children}
    </div>
  );
}

export function Conversation() {
  return (
    <Frame>
      <ChatThread>
        <ChatViewport>
          <ChatColumn>
            <ChatHistoryControls
              explanation={null}
              hasMore
              loading={false}
              error={null}
              onLoadMore={() => undefined}
              onRetry={null}
            />
            <SampleConversation />
            <ChatTurnSpacer />
          </ChatColumn>
          <ChatViewportFooter alert={null}>
            <SampleComposer running={false} disabled={null} queue={[]} />
          </ChatViewportFooter>
        </ChatViewport>
      </ChatThread>
    </Frame>
  );
}

export function Running() {
  return (
    <Frame>
      <ChatThread>
        <ChatViewport>
          <ChatColumn>
            <SampleConversation />
            <ChatThreadNotice>
              <OperationNotice
                tone="progress"
                title="Compacting context"
                description="Selecting history and writing a durable summary…"
              />
            </ChatThreadNotice>
            <ChatTurnSpacer />
          </ChatColumn>
          <ChatViewportFooter alert={null}>
            <ChatScrollToLatestButton onClick={() => undefined} />
            <SampleComposer
              running
              disabled={null}
              queue={[
                { label: "Steering", text: "Skip Acme, they paid this morning." },
                { label: "Up next", text: "Then summarize this week's revenue." },
              ]}
            />
          </ChatViewportFooter>
        </ChatViewport>
      </ChatThread>
    </Frame>
  );
}

export function Failed() {
  return (
    <Frame>
      <ChatThread>
        <ChatViewport>
          <ChatColumn>
            <ChatHistoryControls
              explanation="Earlier messages are still visible but out of context for the agent due to compaction."
              hasMore
              loading={false}
              error="Pi history request failed with status 502."
              onLoadMore={() => undefined}
              onRetry={() => undefined}
            />
            <ChatThreadNotice>
              <OperationNotice
                tone="failed"
                title="Context compaction failed"
                description="The summary model did not respond."
                onRetry={() => undefined}
              />
            </ChatThreadNotice>
            <ChatTurnSpacer />
          </ChatColumn>
          <ChatViewportFooter alert="Write a message before sending.">
            <SampleComposer
              running={false}
              disabled={{ reason: "This agent is read-only for you", paused: false }}
              queue={[]}
            />
          </ChatViewportFooter>
        </ChatViewport>
      </ChatThread>
    </Frame>
  );
}

const START_SUGGESTIONS = [
  "What can you do for me in Leyway?",
  "Automate a task I do every week",
  "Walk me through setting up my first workflow",
];

/** After the reader clears the context: the agent introduces itself again, as before its first turn. */
export function Cleared() {
  return (
    <Frame>
      <ChatThread>
        <ChatViewport>
          <ChatColumn>
            <SampleConversation />
            <ChatClearedStart>
              <ChatBoundaryDivider>
                Context cleared. Earlier messages are still visible but out of context for the
                agent.
              </ChatBoundaryDivider>
              <ChatStartIntro
                mark={<AgentFace size="peel" motion="lively" />}
                title="Assistant"
                description="General-purpose agent for everything you can use in Leyway."
              />
              <ChatStartSuggestions
                suggestions={START_SUGGESTIONS}
                disabled={false}
                onPick={() => undefined}
              />
            </ChatClearedStart>
            <ChatTurnSpacer />
          </ChatColumn>
          <ChatViewportFooter alert={null}>
            <SampleComposer running={false} disabled={null} queue={[]} />
          </ChatViewportFooter>
        </ChatViewport>
      </ChatThread>
    </Frame>
  );
}

// The thread keeps to its bottom, as a chat runtime does.
Cleared.play = ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const viewport = canvasElement.querySelector(".overflow-y-auto");
  viewport?.scrollTo({ top: viewport.scrollHeight, behavior: "instant" });
};

export function Loading() {
  return (
    <Frame>
      <PaneSpinner label="Loading conversation" />
    </Frame>
  );
}

export function Unavailable() {
  return (
    <Frame>
      <PaneMessage tone="failed">Invoice Agent is not an agent in this scope.</PaneMessage>
    </Frame>
  );
}

export function Start() {
  const [prompt, setPrompt] = useState("");
  return (
    <Frame>
      <ChatStartPanel
        mark={<AgentFace size="peel" motion="lively" />}
        title="Assistant"
        description="General-purpose agent for everything you can use in Leyway."
        suggestions={
          <ChatStartSuggestions
            suggestions={START_SUGGESTIONS}
            disabled={false}
            onPick={setPrompt}
          />
        }
        note={null}
        alert={null}
        composer={
          <ChatComposer
            disabled={false}
            onSubmit={(event) => {
              event.preventDefault();
            }}
          >
            <textarea
              aria-label="Message Assistant"
              rows={1}
              placeholder="Message Assistant"
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value);
              }}
              className={chatComposerInputClassName}
            />
            <ChatComposerToolbar
              start={<ChatComposerModel>Claude Opus 5.5</ChatComposerModel>}
              end={
                <ChatComposerButton tone="accent" joined={false} type="submit">
                  Send
                </ChatComposerButton>
              }
            />
          </ChatComposer>
        }
      />
    </Frame>
  );
}
