import type {
  PiCompactionMessageMetadata,
  PiConversationCompaction,
  PiConversationQueueLabel,
  PiNotificationsMessageMetadata,
  PiResetMessageMetadata,
} from "@fragno-private/backoffice-conversation/projection/assistant-runtime";
import {
  ChatAttachmentDropZone,
  ChatComposerAttachButton,
  ChatComposerAttachments,
  type ChatComposerAttachmentItem,
} from "@leyway/design-system/agents/chat-attachment";
import {
  ChatComposer,
  ChatComposerActionMenu,
  type ChatComposerMode,
  ChatComposerButton,
  ChatComposerDictationButton,
  ChatComposerNotice,
  ChatComposerQueueItem,
  ChatComposerSplit,
  ChatComposerStatus,
  ChatComposerToolbar,
  chatComposerInputClassName,
} from "@leyway/design-system/agents/chat-composer";
import { ChatBoundaryDivider } from "@leyway/design-system/agents/chat-divider";
import {
  ChatClearedStart,
  ChatStartIntro,
  ChatStartSuggestions,
} from "@leyway/design-system/agents/chat-start";
import {
  ChatColumn,
  ChatHistoryControls,
  ChatScrollToLatestButton,
  ChatThreadNotice,
  ChatTurnSpacer,
  ChatThread,
  ChatViewport,
  ChatViewportFooter,
} from "@leyway/design-system/agents/chat-thread";
import { ContextUsageMeter } from "@leyway/design-system/agents/context-usage-meter";
import { Button } from "@leyway/design-system/controls/button";
import { OperationNotice } from "@leyway/design-system/feedback/operation-notice";
import { useEffect, useRef, type ReactNode } from "react";

import {
  ComposerPrimitive,
  QueueItemPrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  useThreadViewport,
} from "@assistant-ui/react";

import { useChatExtensions } from "../extensions";
import {
  AssistantMessage,
  CompactionMessage,
  NotificationsMessage,
  ResetMessage,
  UserMessage,
} from "../messages/messages";

const OUT_OF_CONTEXT_HISTORY =
  "Earlier messages are still visible but out of context for the agent due to compaction or a reset.";
// Every other boundary starts at an entry a compaction kept.
const COMPACTED_HISTORY =
  "Earlier messages are still visible but out of context for the agent due to compaction.";
const CLEARED_HISTORY =
  "Context cleared. Earlier messages are still visible but out of context for the agent.";

/** How the agent introduces itself once its context is cleared, as it did before its first turn. */
export type SessionThreadStart = {
  mark: ReactNode;
  title: string;
  description: string;
  suggestions: readonly string[];
};

/** What the composer's send does; clearing the context is no mode, it happens as it is chosen. */
export type ComposerAction = "message" | "compact";

/** What the reader does with the agent's context from the composer: compact it, or clear it. */
export type ContextControls = {
  action: ComposerAction;
  onActionChange: (value: ComposerAction) => void;
  onCompact: () => unknown;
  /** Starts the agent on a new, empty context; earlier messages stay in its history. */
  onClear: () => unknown;
  compactionError: string | null;
  compactionNotice: string | null;
  /** `window` is null when the session's model is missing from the available catalog. */
  usage: { tokens: number; window: number | null };
};

/** Files waiting to go with the next message; they upload as soon as they are added. */
export type ComposerAttachments = {
  items: readonly ChatComposerAttachmentItem[];
  add: (files: File[]) => void;
  /** Sends the files without text, which the composer's own send refuses. */
  sendFiles: () => void;
  /** A sent message is waiting for its files to finish uploading. */
  sending: boolean;
};

function composerModes(readyForInput: boolean): ChatComposerMode<ComposerAction>[] {
  return [
    {
      value: "message",
      label: "Send message",
      description: "Start or continue the conversation",
      disabled: false,
    },
    {
      value: "compact",
      label: "Compact context",
      description: "Summarize durable history using the instructions above",
      disabled: !readyForInput,
    },
  ];
}

/**
 * The runtime scrolls to the newest message and keeps chasing it while a reply streams, then
 * follows the reply; a scroll of its own would stop short and leave the thread unfollowed. The
 * jump is instant because each streamed chunk would restart a smooth scroll.
 */
function ScrollToLatest() {
  const atBottom = useThreadViewport((viewport) => viewport.isAtBottom);
  if (atBottom) {
    return null;
  }
  return (
    <ThreadPrimitive.ScrollToBottom behavior="instant" asChild>
      <ChatScrollToLatestButton />
    </ThreadPrimitive.ScrollToBottom>
  );
}

const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA")
  );
}

/**
 * Where the reader is: the messages from the first they see to the last, by id, with how far below
 * the viewport's top each starts, and how far the bottom is. History that lands above can join the
 * first with the earlier half of its turn, which renames it, so the ones after it hold the place
 * then; when it was the last, all that changed lies above, and the bottom does.
 */
type ScrollAnchor = {
  messages: readonly { messageId: string; offset: number }[];
  fromBottom: number;
};

function readingPlace(viewport: HTMLElement): ScrollAnchor {
  const viewportTop = viewport.getBoundingClientRect().top;
  const messages = [...viewport.querySelectorAll<HTMLElement>("[data-message-id]")].flatMap(
    (message) => {
      const { top, bottom } = message.getBoundingClientRect();
      const { messageId } = message.dataset;
      return messageId !== undefined && bottom > viewportTop
        ? [{ messageId, offset: top - viewportTop }]
        : [];
    },
  );
  return { messages, fromBottom: viewport.scrollHeight - viewport.scrollTop };
}

/** How far the reader's place has moved: the first anchored message still shown, or the bottom. */
function anchorDrift(viewport: HTMLElement, { messages, fromBottom }: ScrollAnchor) {
  const viewportTop = viewport.getBoundingClientRect().top;
  for (const { messageId, offset } of messages) {
    const message = viewport.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`);
    if (message !== null) {
      return message.getBoundingClientRect().top - viewportTop - offset;
    }
  }
  return viewport.scrollHeight - viewport.scrollTop - fromBottom;
}

/** Sends what the composer holds, including files without text. */
function SendButton({
  label,
  joined,
  sendFiles,
}: {
  label: string;
  joined: boolean;
  /** Null while no files wait in the composer. */
  sendFiles: (() => void) | null;
}) {
  const empty = useAuiState((state) => state.composer.isEmpty);
  if (empty && sendFiles !== null) {
    return (
      <ChatComposerButton tone="accent" joined={joined} onClick={sendFiles}>
        {label}
      </ChatComposerButton>
    );
  }
  return (
    <ComposerPrimitive.Send asChild>
      <ChatComposerButton tone="accent" joined={joined}>
        {label}
      </ChatComposerButton>
    </ComposerPrimitive.Send>
  );
}

/** A paused queue resumes with an empty composer; a message resumes it too, at the queue's end. */
function SendOrResume({
  joined,
  paused,
  onResume,
  sendFiles,
}: {
  /** Joined to the menu of what the composer sends. */
  joined: boolean;
  paused: boolean;
  onResume: () => unknown;
  sendFiles: (() => void) | null;
}) {
  const empty = useAuiState((state) => state.composer.isEmpty);
  if (paused && empty && sendFiles === null) {
    return (
      <ChatComposerButton tone="accent" joined={joined} onClick={() => void onResume()}>
        Resume
      </ChatComposerButton>
    );
  }
  return <SendButton label="Send" joined={joined} sendFiles={sendFiles} />;
}

/** Sends or compacts, as the reader chose from its menu, which also clears the context. */
function ComposerActionSplit({
  context,
  readyForInput,
  compacting,
  paused,
  onResume,
  sendFiles,
}: {
  context: ContextControls;
  readyForInput: boolean;
  compacting: boolean;
  paused: boolean;
  onResume: () => unknown;
  sendFiles: (() => void) | null;
}) {
  return (
    <ChatComposerSplit>
      {context.action === "compact" ? (
        <ChatComposerButton
          tone="accent"
          joined
          disabled={!readyForInput || compacting}
          onClick={() => void context.onCompact()}
        >
          Compact
        </ChatComposerButton>
      ) : (
        <SendOrResume joined paused={paused} onResume={onResume} sendFiles={sendFiles} />
      )}
      <ChatComposerActionMenu
        label="Choose composer action"
        mode={context.action}
        modes={composerModes(readyForInput)}
        onModeChange={context.onActionChange}
        commands={[
          {
            id: "clear",
            label: "Clear context",
            description: "Start a new, empty context now; earlier messages stay in history",
            // An empty active context, as right after a reset, has nothing to clear.
            disabled: !readyForInput || context.usage.tokens === 0,
            onSelect: () => {
              void context.onClear();
            },
          },
        ]}
      />
    </ChatComposerSplit>
  );
}

/** Speech lands in the composer as the user talks; nothing is sent until they send it. */
function DictationButton() {
  const dictation = useAuiState((state) => state.composer.dictation?.status.type ?? null);
  if (dictation === null) {
    return (
      <ComposerPrimitive.Dictate asChild>
        <ChatComposerDictationButton state="idle" aria-label="Dictate" title="Dictate" />
      </ComposerPrimitive.Dictate>
    );
  }
  return (
    <ComposerPrimitive.StopDictation asChild>
      <ChatComposerDictationButton
        state={dictation === "running" ? "listening" : "starting"}
        aria-label="Stop dictation"
        title="Stop dictation"
      />
    </ComposerPrimitive.StopDictation>
  );
}

export function SessionThread({
  disabledReason,
  error,
  queueLabels,
  paused,
  onResume,
  model,
  needsNudge,
  onContinue,
  onStop,
  readyForInput,
  running,
  subagentsRunning,
  showThinking,
  showToolCalls,
  showUsage,
  statusText,
  compaction,
  context,
  activeContextStartMessageId,
  earlierHistoryOutOfContext,
  hasMoreHistory,
  historyLoading,
  historyError,
  onLoadMoreHistory,
  onRetryHistory,
  dictation,
  attachments,
  start,
  followUp,
}: {
  disabledReason: string | null;
  error: string | null;
  /** Keyed by queue item id: steers join the running turn, everything else waits for a turn. */
  queueLabels: ReadonlyMap<string, PiConversationQueueLabel>;
  /**
   * Stopping the agent paused its queue with items or subagents waiting; sending anything resumes
   * it.
   */
  paused: boolean;
  onResume: () => unknown;
  /** The model answering, or a control choosing it; null shows none. */
  model: ReactNode;
  needsNudge: boolean;
  onContinue: () => unknown;
  onStop: () => unknown;
  readyForInput: boolean;
  running: boolean;
  /** Subagents run beside the conversation, so Stop shows while it is idle too; it stops them. */
  subagentsRunning: boolean;
  showThinking: boolean;
  showToolCalls: boolean;
  showUsage: boolean;
  statusText: string | null;
  /** Whether and where the agent's context is being compacted, whoever started it. */
  compaction: PiConversationCompaction;
  /** Null where the reader leaves the agent's context to the agent. */
  context: ContextControls | null;
  /** The message the context divider precedes; null while no earlier history is shown. */
  activeContextStartMessageId: string | null;
  /** Whether the history not yet shown is known to be outside the agent's context. */
  earlierHistoryOutOfContext: boolean;
  hasMoreHistory: boolean;
  historyLoading: boolean;
  historyError: string | null;
  onLoadMoreHistory: () => Promise<void>;
  /** Runs the history load that failed again; null while none has. */
  onRetryHistory: (() => Promise<void>) | null;
  /** Whether the runtime has a dictation adapter to drive the microphone button. */
  dictation: boolean;
  /** Null where the agent cannot read uploaded files. */
  attachments: ComposerAttachments | null;
  /** Shown under the earlier messages while a cleared context is empty; null shows nothing. */
  start: SessionThreadStart | null;
  /**
   * What follows the conversation's newest message that is not the agent's, such as a guide's
   * offer that picks up from it; null shows nothing.
   */
  followUp: ReactNode;
}) {
  const { agentLabel, composerHeader, systemMessages } = useChatExtensions();
  const composerAction = context?.action ?? "message";
  const disabled = disabledReason !== null;
  const compacting = compaction !== "none";
  // Steers reach a running turn; without one, what the reader sends waits for the next turn.
  const steering = running && compaction !== "between turns";
  // Clearing takes no text, so nothing can be written for it.
  // Compaction instructions and clearing say nothing to the agent, so carry no files.
  const attachingDisabled = disabled || composerAction !== "message" || attachments === null;
  // Files added while a message waits for its uploads go with the next message, after it.
  const sendFiles =
    attachments !== null && attachments.items.length > 0 && !attachments.sending
      ? attachments.sendFiles
      : null;
  const aui = useAui();
  // A reset that is the newest message leaves the agent's context empty. The host's own system
  // messages, such as subagents someone else asked for, sit beside the context, and one asked for
  // in the turn before the reset lands after it, since a reset has no time to place it by.
  const resetId = useAuiState((state) => {
    const { messages } = state.thread;
    for (let index = messages.length - 1; index >= 0; index--) {
      const message = messages[index];
      const kind =
        message.role === "system"
          ? (message.metadata.custom as ChatSystemMessageMetadata).kind
          : null;
      if (kind === null || !Object.hasOwn(systemMessages, kind)) {
        return kind === "reset" ? message.id : null;
      }
    }
    return null;
  });
  const cleared = start !== null && resetId !== null && !running && !compacting;
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Once older history is asked for, what the reader sees stays where it is while history and its
  // rendering land above it, until the reader scrolls or a run starts.
  const historyScrollAnchorRef = useRef<ScrollAnchor | null>(null);

  // Clearing shows the agent's start, wherever the reader was in the thread; the start fills the
  // viewport by now, as its layout effect ran first.
  const clearedResetId = cleared ? resetId : null;
  useEffect(() => {
    const viewport = viewportRef.current;
    if (clearedResetId === null || viewport === null) {
      return;
    }
    historyScrollAnchorRef.current = null;
    viewport.scrollTo({ top: viewport.scrollHeight, behavior: "instant" });
  }, [clearedResetId]);

  // The runtime follows a new run to the bottom; holding the reader's place would fight it.
  useEffect(() => {
    if (running) {
      historyScrollAnchorRef.current = null;
    }
  }, [running]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      const anchor = historyScrollAnchorRef.current;
      if (anchor === null) {
        return;
      }
      const drift = anchorDrift(viewport, anchor);
      if (drift !== 0) {
        viewport.scrollTo({ top: viewport.scrollTop + drift, behavior: "instant" });
      }
    });
    const release = () => {
      historyScrollAnchorRef.current = null;
    };
    const releaseOnScrollKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key) && !isEditable(event.target)) {
        release();
      }
    };
    const listening = new AbortController();
    observer.observe(content);
    for (const type of ["wheel", "touchmove", "pointerdown"]) {
      viewport.addEventListener(type, release, { passive: true, signal: listening.signal });
    }
    viewport.addEventListener("keydown", releaseOnScrollKey, { signal: listening.signal });
    return () => {
      observer.disconnect();
      listening.abort();
    };
  }, []);

  // Loaded history lands above the reader, so the place they are reading stays put.
  const loadHistory = (load: () => Promise<void>) => {
    const viewport = viewportRef.current;
    historyScrollAnchorRef.current = viewport && readingPlace(viewport);
    void load();
  };
  return (
    <ChatAttachmentDropZone
      disabled={attachingDisabled}
      onFiles={(files) => {
        attachments?.add(files);
      }}
    >
      <ThreadPrimitive.Root asChild>
        <ChatThread>
          <ThreadPrimitive.Viewport ref={viewportRef} autoScroll asChild>
            <ChatViewport>
              <ChatColumn ref={contentRef}>
                {hasMoreHistory || historyError ? (
                  <ChatHistoryControls
                    // Once history shows, the divider below it carries this explanation.
                    explanation={earlierHistoryOutOfContext ? OUT_OF_CONTEXT_HISTORY : null}
                    hasMore={hasMoreHistory}
                    loading={historyLoading}
                    error={historyError}
                    onLoadMore={() => {
                      loadHistory(onLoadMoreHistory);
                    }}
                    onRetry={
                      onRetryHistory === null
                        ? null
                        : () => {
                            loadHistory(onRetryHistory);
                          }
                    }
                  />
                ) : null}

                <ThreadPrimitive.Messages>
                  {({ message }) => {
                    const systemKind =
                      message.role === "system"
                        ? (message.metadata.custom as ChatSystemMessageMetadata).kind
                        : null;
                    // The cleared start below heads itself with the boundary.
                    if (cleared && message.id === resetId) {
                      return null;
                    }
                    // A context that starts at a reset needs one boundary, not the reset's marker too.
                    if (message.id === activeContextStartMessageId && systemKind === "reset") {
                      return <ChatBoundaryDivider>{CLEARED_HISTORY}</ChatBoundaryDivider>;
                    }
                    return (
                      <>
                        {message.id === activeContextStartMessageId ? (
                          <ChatBoundaryDivider>{COMPACTED_HISTORY}</ChatBoundaryDivider>
                        ) : null}
                        {systemKind !== null ? (
                          <SystemMessage kind={systemKind} />
                        ) : message.role === "user" ? (
                          <UserMessage />
                        ) : (
                          <AssistantMessage
                            showThinking={showThinking}
                            showToolCalls={showToolCalls}
                            showUsage={showUsage}
                          />
                        )}
                      </>
                    );
                  }}
                </ThreadPrimitive.Messages>

                {cleared ? (
                  <ChatClearedStart>
                    <ChatBoundaryDivider>{CLEARED_HISTORY}</ChatBoundaryDivider>
                    <ChatStartIntro
                      mark={start.mark}
                      title={start.title}
                      description={start.description}
                    />
                    <ChatStartSuggestions
                      suggestions={start.suggestions}
                      disabled={disabled}
                      // Sent as the composer's Send would; where it holds off, such as while a
                      // message waits for its uploads, the suggestion stays in the composer.
                      onPick={(suggestion) => {
                        const composer = aui.thread.composer();
                        composer.setText(suggestion);
                        composer.send();
                      }}
                    />
                  </ChatClearedStart>
                ) : null}

                {compacting ? (
                  <ChatThreadNotice>
                    <OperationNotice
                      tone="progress"
                      title="Compacting context"
                      description="Selecting history and writing a durable summary…"
                    />
                  </ChatThreadNotice>
                ) : context?.compactionError ? (
                  <ChatThreadNotice>
                    <OperationNotice
                      tone="failed"
                      title="Context compaction failed"
                      description={context.compactionError}
                      onRetry={context.onCompact}
                    />
                  </ChatThreadNotice>
                ) : context?.compactionNotice ? (
                  <ChatThreadNotice>
                    <OperationNotice
                      tone="neutral"
                      title="Context was not compacted"
                      description={context.compactionNotice}
                    />
                  </ChatThreadNotice>
                ) : null}
                {followUp}
                <ChatTurnSpacer />
              </ChatColumn>

              <ThreadPrimitive.ViewportFooter asChild>
                <ChatViewportFooter alert={error}>
                  <ScrollToLatest />
                  {composerHeader}
                  <ComposerPrimitive.Root
                    onSubmit={(event) => {
                      if (context === null || composerAction === "message") {
                        return;
                      }
                      event.preventDefault();
                      if (composerAction === "compact" && readyForInput && !compacting) {
                        void context.onCompact();
                      }
                    }}
                    asChild
                  >
                    <ChatComposer disabled={disabled}>
                      <ComposerPrimitive.Queue>
                        {({ queueItem }) => (
                          <ChatComposerQueueItem label={queueLabels.get(queueItem.id)}>
                            <QueueItemPrimitive.Text />
                          </ChatComposerQueueItem>
                        )}
                      </ComposerPrimitive.Queue>
                      {attachments === null ? null : (
                        <ChatComposerAttachments attachments={attachments.items} />
                      )}
                      {disabledReason === null ? (
                        <>
                          <ComposerPrimitive.Input
                            submitMode="enter"
                            // A message is not a form field, so iOS keeps its AutoFill bar
                            // (passwords, cards, locations) off the keyboard.
                            autoComplete="off"
                            placeholder={
                              composerAction === "compact"
                                ? `Tell ${agentLabel} what the compaction summary must preserve`
                                : steering
                                  ? `Steer ${agentLabel}; it reads this after the current step`
                                  : running
                                    ? `Message ${agentLabel}; it reads this once compaction ends`
                                    : `Message ${agentLabel}`
                            }
                            rows={1}
                            className={chatComposerInputClassName}
                          />
                          <ChatComposerToolbar
                            start={
                              <>
                                {attachments === null ? null : (
                                  <ChatComposerAttachButton
                                    disabled={attachingDisabled}
                                    onFiles={attachments.add}
                                  />
                                )}
                                {model}
                                {context === null ? null : (
                                  <ContextUsageMeter
                                    tokens={context.usage.tokens}
                                    contextWindow={context.usage.window}
                                  />
                                )}
                                {running ? (
                                  <ChatComposerStatus working>
                                    {statusText ?? "Working…"}
                                  </ChatComposerStatus>
                                ) : attachments?.sending ? (
                                  <ChatComposerStatus working>Uploading files…</ChatComposerStatus>
                                ) : null}
                              </>
                            }
                            end={
                              <>
                                {dictation ? <DictationButton /> : null}
                                {needsNudge ? (
                                  <Button variant="ghost" onClick={() => void onContinue()}>
                                    Continue
                                  </Button>
                                ) : null}
                                {running ? (
                                  <>
                                    <ChatComposerButton
                                      tone="neutral"
                                      joined={false}
                                      onClick={() => void onStop()}
                                    >
                                      Stop
                                    </ChatComposerButton>
                                    <SendButton
                                      label={steering ? "Steer" : "Send"}
                                      joined={false}
                                      sendFiles={sendFiles}
                                    />
                                  </>
                                ) : (
                                  <>
                                    {subagentsRunning ? (
                                      <ChatComposerButton
                                        tone="neutral"
                                        joined={false}
                                        onClick={() => void onStop()}
                                      >
                                        Stop
                                      </ChatComposerButton>
                                    ) : null}
                                    {context === null ? (
                                      <SendOrResume
                                        joined={false}
                                        paused={paused}
                                        onResume={onResume}
                                        sendFiles={sendFiles}
                                      />
                                    ) : (
                                      <ComposerActionSplit
                                        context={context}
                                        readyForInput={readyForInput}
                                        compacting={compacting}
                                        paused={paused}
                                        onResume={onResume}
                                        sendFiles={sendFiles}
                                      />
                                    )}
                                  </>
                                )}
                              </>
                            }
                          />
                        </>
                      ) : (
                        <>
                          <ChatComposerNotice>{disabledReason}</ChatComposerNotice>
                          {/* Stopping and resuming govern the agent's queue, not what the
                          reader may write, so they stay. */}
                          {running || subagentsRunning || paused ? (
                            <ChatComposerToolbar
                              start={
                                running ? (
                                  <ChatComposerStatus working>
                                    {statusText ?? "Working…"}
                                  </ChatComposerStatus>
                                ) : null
                              }
                              end={
                                <>
                                  {running || subagentsRunning ? (
                                    <ChatComposerButton
                                      tone="neutral"
                                      joined={false}
                                      onClick={() => void onStop()}
                                    >
                                      Stop
                                    </ChatComposerButton>
                                  ) : null}
                                  {paused ? (
                                    <ChatComposerButton
                                      tone="accent"
                                      joined={false}
                                      onClick={() => void onResume()}
                                    >
                                      Resume
                                    </ChatComposerButton>
                                  ) : null}
                                </>
                              }
                            />
                          ) : null}
                        </>
                      )}
                    </ChatComposer>
                  </ComposerPrimitive.Root>
                </ChatViewportFooter>
              </ThreadPrimitive.ViewportFooter>
            </ChatViewport>
          </ThreadPrimitive.Viewport>
        </ChatThread>
      </ThreadPrimitive.Root>
    </ChatAttachmentDropZone>
  );
}

/** The chat's own system messages, or those of a kind the host adds, such as subagent batches. */
type ChatSystemMessageMetadata =
  | PiCompactionMessageMetadata
  | PiNotificationsMessageMetadata
  | PiResetMessageMetadata
  | { kind: string };

/** System messages are compactions, resets, events, or the host's; their metadata names which. */
function SystemMessage({ kind }: { kind: ChatSystemMessageMetadata["kind"] }) {
  const { systemMessages } = useChatExtensions();
  switch (kind) {
    case "notifications":
      return <NotificationsMessage />;
    case "compaction":
      return <CompactionMessage />;
    case "reset":
      return <ResetMessage />;
  }
  const HostMessage = systemMessages[kind];
  if (HostMessage === undefined) {
    throw new Error("Unsupported system message kind.");
  }
  return <HostMessage />;
}
