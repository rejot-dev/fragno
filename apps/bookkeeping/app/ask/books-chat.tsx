import { createReson8DictationAdapter } from "@fragno-private/backoffice-chat/dictation/reson8-dictation";
import {
  ChatExtensionsProvider,
  type ChatExtensions,
  type ChatToolCall,
} from "@fragno-private/backoffice-chat/extensions";
import { MarkdownImage, MarkdownText } from "@fragno-private/backoffice-chat/messages/markdown";
import { SessionThread } from "@fragno-private/backoffice-chat/thread/session-thread";
import {
  usePiAgentViewSocket,
  type PiAgentQueueState,
} from "@fragno-private/backoffice-conversation/live/view-socket";
import {
  createAssistantUiMessages,
  getAppendMessageText,
  isPiConversationRunning,
  piConversationCompaction,
  piConversationDraftAgentMessage,
  piConversationMessages,
  piConversationQueue,
  type PiUserMessageMetadata,
} from "@fragno-private/backoffice-conversation/projection/assistant-runtime";
import { usePiPendingMessages } from "@fragno-private/backoffice-conversation/projection/pending-messages";
import {
  usePiTranscript,
  type PiEntryPageReader,
} from "@fragno-private/backoffice-conversation/projection/transcript";
import { MarkdownTextProvider } from "@fragno-private/backoffice-ui/markdown-text";
import { ChatActivityStep } from "@leyway/design-system/agents/chat-activity";
import { ChatMessageAttachments } from "@leyway/design-system/agents/chat-attachment";
import {
  ChatComposer,
  ChatComposerButton,
  ChatComposerDictationButton,
  ChatComposerToolbar,
  chatComposerInputClassName,
} from "@leyway/design-system/agents/chat-composer";
import { ChatStartPanel, ChatStartSuggestions } from "@leyway/design-system/agents/chat-start";
import { PaneMessage, PaneSpinner } from "@leyway/design-system/feedback/pane-message";
import { Icon } from "@leyway/design-system/icon";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { Link } from "react-router";
import { z } from "zod";

import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type AppendMessage,
  type AssistantRuntime,
  type DictationAdapter,
  type ExternalThreadQueueAdapter,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-durable";

import { agentStepLine, agentSteps, type AgentStep } from "../books/agent-steps";
import type { BooksOutletContext } from "../books/layout";
import type { BooksAgentAnswer } from "./agent";
import { booksRehypePlugins } from "./books-links";
import { sentDocumentItems, useChatDocuments } from "./chat-documents";

/** The steps of one of the agent's tool calls, as Bookkeeping names them. */
function toolCallSteps(call: ChatToolCall): AgentStep[] {
  const status = call.state === "done" ? "succeeded" : call.state;
  return agentSteps([{ status, calls: call.calls?.items ?? null }]);
}

/**
 * One of the agent's tool calls, as the steps of its work the books' people know: Bookkeeping's
 * actions and its reads of files, without the code that ran them.
 */
function BooksToolCall({ call }: { call: ChatToolCall }) {
  return toolCallSteps(call)
    .map(agentStepLine)
    .map((line, position) => (
      <ChatActivityStep
        // Steps have no IDs, and a step keeps its place as the work goes on.
        key={position}
        icon={line.state === "failed" ? "alert-triangle" : line.icon}
        state={line.state}
        title={line.label}
        detail={line.detail}
        durationMs={null}
      >
        {null}
      </ChatActivityStep>
    ));
}

/**
 * What the chat shows of Bookkeeping: what the agent is called, its work as steps, and the
 * documents messages carried, each opening its page under `base`.
 */
function useBooksChatExtensions(
  base: string,
): Partial<ChatExtensions> & Pick<ChatExtensions, "agentLabel" | "agentTint"> {
  return useMemo(
    () => ({
      agentLabel: "Assistant",
      // The books' assistant is the app's, not a person's, so it keeps the agent's square face.
      agentTint: null,
      toolCalls: {
        Step: BooksToolCall,
        headline: (call) =>
          toolCallSteps(call)
            .map(agentStepLine)
            .filter((line) => line.state === "running")
            .at(-1)?.label ?? "Working",
      },
      UserAttachments: ({ attachments }) => (
        <ChatMessageAttachments attachments={sentDocumentItems(attachments, base)} />
      ),
    }),
    [base],
  );
}

type Books = BooksOutletContext["books"];

/** A link the agent wrote to the books, to the page `rehypeBooksLinks` resolved. */
function BooksLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to}>{children}</Link>;
}

const booksMarkdownComponents = {
  img: MarkdownImage,
  // Only rehypeBooksLinks creates these elements, with a path it resolved in these books.
  "books-link": BooksLink as ComponentType,
};

/** Markdown whose links to the books lead to their pages (see `BOOKS_LINKS`). */
function useBooksMarkdown(books: Books, base: string) {
  return useMemo(() => {
    const rehypePlugins = booksRehypePlugins(books, base);
    return function BooksMarkdownText({ text, className }: { text: string; className?: string }) {
      return (
        <MarkdownText
          text={text}
          className={className}
          components={booksMarkdownComponents}
          rehypePlugins={rehypePlugins}
        />
      );
    };
  }, [books, base]);
}

/** Asks, stops, or resumes the agent through `agentPath`; returns why Backoffice refused, or null. */
async function postToAgent(agentPath: string, fields: Record<string, string>) {
  const response = await fetch(agentPath, {
    method: "POST",
    headers: { accept: "application/json" },
    body: new URLSearchParams(fields),
  }).catch(() => null);
  if (!response?.headers.get("content-type")?.includes("application/json")) {
    return "Bookkeeping could not be reached. Try again shortly.";
  }
  // Bookkeeping's own resource route answers in this shape.
  const answer = await response.json<BooksAgentAnswer>();
  return answer.error;
}

/** A new URL of a socket `path` answers with, with a ticket for one connection. */
async function socketUrl(path: string): Promise<string> {
  const response = await fetch(path, { headers: { accept: "application/json" } });
  if (!response.ok) {
    throw new Error(`The socket could not be opened (HTTP ${response.status}).`);
  }
  return z.object({ url: z.string() }).parse(await response.json()).url;
}

/** Questions the start panel offers; picking one fills the field without sending it. */
const SUGGESTIONS = [
  "How are we doing this year so far?",
  "What do customers still owe us?",
  "What were our largest expenses last month?",
  "Which documents still need booking?",
];

/** `text` and then `more`, a space apart. */
function joinSpoken(text: string, more: string) {
  return text && more ? `${text} ${more}` : text || more;
}

/**
 * Dictates into the start panel's question as the chat's composer does: interim text as the person
 * speaks, then each final segment, after what they had written. The start panel is a plain form, not
 * assistant-ui's composer, so it drives the dictation session itself.
 */
function useStartDictation(
  dictationPath: string,
  setQuestion: (question: string) => void,
  setError: (error: string | null) => void,
) {
  const adapter = useMemo(
    () => createReson8DictationAdapter(() => socketUrl(dictationPath)),
    [dictationPath],
  );
  const sessionRef = useRef<DictationAdapter.Session | null>(null);
  const [state, setState] = useState<"idle" | "starting" | "listening">("idle");
  // Leaving the page releases the microphone.
  useEffect(() => () => sessionRef.current?.cancel(), []);
  const start = (question: string) => {
    let spoken = question.trim();
    // The session ends when it does or when the page unmounts (the effect above), which releases
    // its listeners; `listen` here is no subscription of its own.
    // react-doctor-disable-next-line react-doctor/effect-needs-cleanup
    const session = adapter.listen();
    sessionRef.current = session;
    setState("starting");
    setError(null);
    session.onSpeechStart(() => {
      setState("listening");
    });
    session.onSpeech(({ transcript, isFinal }) => {
      if (isFinal) {
        spoken = joinSpoken(spoken, transcript);
      }
      setQuestion(isFinal ? spoken : joinSpoken(spoken, transcript));
    });
    session.onSpeechEnd(() => {
      // Interim text Reson8 never confirmed leaves with the session.
      setQuestion(spoken);
      sessionRef.current = null;
      setState("idle");
      if (session.status.type === "ended" && session.status.reason === "error") {
        setError("Dictation stopped unexpectedly. What was transcribed is kept; try again.");
      }
    });
  };
  const stop = () => {
    void sessionRef.current?.stop();
  };
  return { state, start, stop };
}

/**
 * Asks the agent its first question, which starts its conversation; `onStarted` then shows the
 * conversation, which opens only once it started.
 */
export function BooksChatStart({
  agentPath,
  dictationPath,
  onStarted,
}: {
  agentPath: string;
  dictationPath: string;
  onStarted: () => void;
}) {
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dictation = useStartDictation(dictationPath, setQuestion, setError);
  const ask = async (text: string) => {
    const content = text.trim();
    // Dictation writes the question until it stops, so what shows may not be final yet.
    if (!content || sending || dictation.state !== "idle") {
      return;
    }
    setSending(true);
    setError(null);
    const refusal = await postToAgent(agentPath, {
      intent: "ask",
      requestId: crypto.randomUUID(),
      content,
    });
    setSending(false);
    if (refusal === null) {
      onStarted();
    } else {
      setError(refusal);
    }
  };
  return (
    <ChatStartPanel
      mark={
        <span className="flex size-10 items-center justify-center rounded-[8px] bg-[var(--bo-accent-bg)] text-[var(--bo-accent-fg)]">
          <Icon name="book-open" className="size-5" />
        </span>
      }
      title="Ask about your books"
      description="An assistant reads these books and answers your questions: what was booked and why, balances, open items, and what the numbers mean. Everyone in this workspace shares the conversation."
      suggestions={
        <ChatStartSuggestions
          suggestions={SUGGESTIONS}
          disabled={sending || dictation.state !== "idle"}
          onPick={(suggestion) => {
            setQuestion(suggestion);
            void ask(suggestion);
          }}
        />
      }
      note="The assistant reads the books and changes nothing."
      alert={error}
      composer={
        <ChatComposer
          disabled={false}
          onSubmit={(event) => {
            event.preventDefault();
            void ask(question);
          }}
        >
          <textarea
            aria-label="Question"
            name="content"
            required
            autoFocus
            // Dictation writes the question while it listens; typing then would be overwritten.
            readOnly={dictation.state !== "idle"}
            rows={1}
            value={question}
            onChange={(event) => {
              setQuestion(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder="What did we spend on rent this year?"
            // The field grows with the question, up to the composer's own limit.
            className={`${chatComposerInputClassName} field-sizing-content`}
          />
          <ChatComposerToolbar
            start={null}
            end={
              <>
                {dictation.state === "idle" ? (
                  <ChatComposerDictationButton
                    state="idle"
                    aria-label="Dictate"
                    title="Dictate"
                    onClick={() => {
                      dictation.start(question);
                    }}
                  />
                ) : (
                  <ChatComposerDictationButton
                    state={dictation.state}
                    aria-label="Stop dictation"
                    title="Stop dictation"
                    onClick={dictation.stop}
                  />
                )}
                <ChatComposerButton
                  tone="accent"
                  joined={false}
                  type="submit"
                  disabled={sending || dictation.state !== "idle" || !question.trim()}
                >
                  {sending ? "Sending…" : "Send"}
                </ChatComposerButton>
              </>
            }
          />
        </ChatComposer>
      }
    />
  );
}

/**
 * Where the chat asks the agent, reads its earlier history, uploads the documents messages carry,
 * and finds where dictation streams; see `ask/agent`, `ask/history`, `ask/documents`, and
 * `ask/dictation`.
 */
type BooksChatPaths = {
  agentPath: string;
  historyPath: string;
  documentsPath: string;
  dictationPath: string;
};

/** The agent's conversation, live from its socket, with what came before its newest compaction. */
export function BooksChat({
  paths,
  books,
  base,
}: {
  paths: BooksChatPaths;
  books: Books;
  base: string;
}) {
  const stream = usePiAgentViewSocket({
    key: paths.agentPath,
    url: () => socketUrl(paths.agentPath),
  });
  const BooksMarkdownText = useBooksMarkdown(books, base);
  const extensions = useBooksChatExtensions(base);
  if (stream.status === "connecting") {
    return <PaneSpinner label="Loading conversation" />;
  }
  if (stream.status === "failed") {
    return <PaneMessage tone="failed">{stream.message}</PaneMessage>;
  }
  return (
    <MarkdownTextProvider component={BooksMarkdownText}>
      <ChatExtensionsProvider value={extensions}>
        <BooksChatThread paths={paths} view={stream.view} queue={stream.queue} />
      </ChatExtensionsProvider>
    </MarkdownTextProvider>
  );
}

/** Reads entry pages through `historyPath`, as the person reading the chat. */
function useHistoryPageReader(historyPath: string): PiEntryPageReader {
  return useCallback(
    async ({ minEntryId, maxEntryId, order, pageSize }) => {
      const query = new URLSearchParams({ order, pageSize: String(pageSize) });
      if (minEntryId !== null) {
        query.set("minEntryId", String(minEntryId));
      }
      if (maxEntryId !== null) {
        query.set("maxEntryId", String(maxEntryId));
      }
      const response = await fetch(`${historyPath}?${query}`, {
        headers: { accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(`Earlier messages could not be loaded (HTTP ${response.status}).`);
      }
      return historyPageSchema.parse(await response.json());
    },
    [historyPath],
  );
}

// Entries pass as Pi Durable wrote them: Backoffice answered them, and the projection reads them.
const historyPageSchema = z.object({
  entries: z.array(z.custom<EntryRecord>()),
  more: z.boolean(),
});

/**
 * The conversation as Backoffice's chat shows it, without what only Backoffice offers: files,
 * models, and managing the agent's context, which the agent compacts itself.
 */
function BooksChatThread({
  paths: { agentPath, historyPath, documentsPath, dictationPath },
  view,
  queue: agentQueue,
}: {
  paths: BooksChatPaths;
  view: ConversationView;
  queue: PiAgentQueueState;
}) {
  const runtimeRef = useRef<AssistantRuntime | null>(null);
  const documents = useChatDocuments(documentsPath);
  const takeDocuments = documents.take;
  const history = usePiTranscript(view, useHistoryPageReader(historyPath));
  const { activeContextStart, transcript } = history;
  const running = isPiConversationRunning(view);
  const compaction = piConversationCompaction(view);
  const { messages, activeContextStartIndex } = useMemo(
    () => piConversationMessages(transcript, activeContextStart),
    [activeContextStart, transcript],
  );
  const draftAgentMessage = useMemo(() => piConversationDraftAgentMessage(view), [view]);
  const {
    messages: pendingMessages,
    add: addPendingMessage,
    withdraw: withdrawPendingMessage,
  } = usePiPendingMessages(view, agentQueue.items);
  // A question asked during a run waits in the queue; otherwise it starts a turn in the thread.
  const conversationQueue = useMemo(() => {
    const queue = piConversationQueue(view, agentQueue.items);
    if (!running) {
      return queue;
    }
    const labels = new Map(queue.labels);
    const sending = pendingMessages.map(({ requestId, text }) => {
      const id = `pending:${requestId}`;
      labels.set(id, "Sending");
      return { id, prompt: text };
    });
    return { items: [...queue.items, ...sending], labels };
  }, [view, agentQueue.items, running, pendingMessages]);
  const statusText = compaction !== "none" ? "Compacting…" : running ? "Working…" : null;
  const { assistantMessages, activeContextStartMessageId } = useMemo(() => {
    const converted = createAssistantUiMessages({
      draftAgentMessage,
      messages,
      activeContextStartIndex,
      readyForInput: !running,
      statusText,
    });
    const sending = running
      ? []
      : pendingMessages.map(
          ({ requestId, text }): ThreadMessageLike => ({
            id: `pending-${requestId}`,
            role: "user",
            content: [{ type: "text", text }],
            metadata: {
              custom: { kind: "user", attachments: [] } satisfies PiUserMessageMetadata,
            },
          }),
        );
    return {
      assistantMessages: [...converted.messages, ...sending],
      activeContextStartMessageId: converted.activeContextStartMessageId,
    };
  }, [activeContextStartIndex, draftAgentMessage, messages, running, statusText, pendingMessages]);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [controlling, setControlling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A question shows at once, then waits for the documents it carries to upload, and goes with
  // those that did; it is withdrawn when Backoffice refuses it.
  const send = useCallback(
    async (text: string) => {
      setError(null);
      const requestId = crypto.randomUUID();
      if (text) {
        addPendingMessage(requestId, text);
      }
      setSendingMessage(true);
      const uploaded = await takeDocuments();
      const notAttached =
        uploaded.failed.length === 0 ? null : `Not attached: ${uploaded.failed.join("; ")}`;
      if (!text && uploaded.documents.length === 0) {
        setSendingMessage(false);
        setError(notAttached);
        return;
      }
      const refusal = await postToAgent(agentPath, {
        intent: "ask",
        requestId,
        content: text,
        documents: uploaded.documents.join(","),
      });
      setSendingMessage(false);
      setError(refusal ?? notAttached);
      if (refusal !== null) {
        withdrawPendingMessage(requestId);
        // The text returns to the composer unless the reader already started another question.
        const composer = runtimeRef.current?.thread.composer;
        if (composer?.getState().text === "") {
          composer.setText(text);
        }
      }
    },
    [agentPath, addPendingMessage, withdrawPendingMessage, takeDocuments],
  );
  const sendMessage = useCallback(
    async (message: AppendMessage) => {
      await send(getAppendMessageText(message));
    },
    [send],
  );

  // The agent's queue owns what waits; this adapter keeps the composer usable during a run.
  const queue = useMemo<ExternalThreadQueueAdapter>(
    () => ({
      items: conversationQueue.items,
      enqueue: (message) => {
        void sendMessage(message);
      },
      // Bookkeeping asks every question to join the running turn.
      steer: () => undefined,
      // The thread renders no remove control; queued items cannot be withdrawn yet.
      remove: () => undefined,
      // Stopping the agent withdraws queued input on the server.
      clear: () => undefined,
    }),
    [sendMessage, conversationQueue.items],
  );
  const dictation = useMemo(
    () => createReson8DictationAdapter(() => socketUrl(dictationPath)),
    [dictationPath],
  );
  const runtime = useExternalStoreRuntime({
    messages: assistantMessages,
    convertMessage: (message) => message,
    isRunning: running,
    // A stop or resume in flight could overtake a question that reached the agent first.
    isSendDisabled: sendingMessage || controlling,
    onNew: sendMessage,
    queue,
    adapters: { dictation },
  });
  useEffect(() => {
    runtimeRef.current = runtime;
    return () => {
      runtimeRef.current = null;
    };
  }, [runtime]);

  const control = (intent: "stop" | "resume") => async () => {
    setControlling(true);
    setError(await postToAgent(agentPath, { intent }));
    setControlling(false);
  };

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <SessionThread
        dictation
        attachments={{
          items: documents.items,
          add: documents.add,
          sendFiles: () => void send(""),
          sending: documents.sending,
        }}
        disabledReason={null}
        error={documents.refusal ?? error}
        queueLabels={conversationQueue.labels}
        paused={agentQueue.paused && agentQueue.items.length > 0}
        onResume={control("resume")}
        model={null}
        needsNudge={false}
        onContinue={() => undefined}
        onStop={control("stop")}
        readyForInput={!running}
        running={running}
        subagentsRunning={false}
        showThinking
        showToolCalls
        showUsage={false}
        statusText={statusText}
        compaction={compaction}
        context={null}
        activeContextStartMessageId={activeContextStartMessageId}
        earlierHistoryOutOfContext={history.earlierHistoryOutOfContext}
        hasMoreHistory={history.hasMore}
        historyLoading={history.loading}
        historyError={history.error}
        onLoadMoreHistory={history.loadMore}
        onRetryHistory={history.retry}
        start={null}
        followUp={null}
      />
    </AssistantRuntimeProvider>
  );
}
