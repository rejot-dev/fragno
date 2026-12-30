import { createReson8DictationAdapter } from "@fragno-private/backoffice-chat/dictation/reson8-dictation";
import { ChatExtensionsProvider } from "@fragno-private/backoffice-chat/extensions";
import {
  SessionThread,
  type ComposerAction,
} from "@fragno-private/backoffice-chat/thread/session-thread";
import {
  usePiAgentViewSocket,
  type PiAgentViewSocket,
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
import { usePiTranscript } from "@fragno-private/backoffice-conversation/projection/transcript";
import type { PiManagerAgent, PiPromptReceipt, PiThinkingLevel } from "@leyway/api/v0/pi";
import { ChatComposerModel } from "@leyway/design-system/agents/chat-composer";
import { PaneMessage, PaneSpinner } from "@leyway/design-system/feedback/pane-message";
import { usePostHog } from "@posthog/react/slim";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useFetcher } from "react-router";

import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type AppendMessage,
  type AssistantRuntime,
  type ExternalThreadQueueAdapter,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import type { ConversationView } from "@earendil-works/pi-durable";

import type { BackofficeResolvedScope } from "@/backoffice-runtime/resolved-scope";
import type { ComposerDraft } from "@/components/backoffice/ask-agent";
import { FileScopeProvider } from "@/components/backoffice/file-scope";
import { usePageScopeFormFields } from "@/components/backoffice/page-scope";
import { useCurrentAutomationReplica } from "@/fragno/automation/lofi/replica";
import { isPiAssistant, piCurrentModel } from "@/fragno/pi/agent/agent-definitions";
import { estimatePiContextTokens } from "@/fragno/pi/agent/context-usage";
import type {
  PiAgentCompactionStatus,
  PiAvailableModel,
} from "@/fragno/pi/agent/pi-agent-contract";
import { piAgentDisplayName } from "@/fragno/pi/agent/pi-agent-name";
import { piAgentTint } from "@/fragno/pi/agent/pi-agent-tint";

import { agentAttachmentTarget, useAgentAttachments } from "./agent-attachments";
import type { action as compactionsAction } from "./agent-compactions";
import { useEntryPageReader } from "./agent-entry-pages";
import { describeUnwritablePiAgent } from "./agent-labels";
import type { action as messagesAction } from "./agent-messages";
import {
  AgentModelMenu,
  agentModelChoiceFormFields,
  availableAgentModelChoice,
  defaultAgentModelChoice,
  type AgentModelChoice,
} from "./agent-model-menu";
import { assistantStartIntro } from "./agent-start-intro";
import {
  AgentSubagentsProvider,
  useAgentSubagentsState,
  withSubagentBatches,
} from "./agent-subagent-batches";
import { backofficeChatExtensions } from "./session-detail/backoffice-chat-extensions";
import { SessionWorkflowsProvider } from "./session-detail/session-workflow";

const PI_COMPACTION_POLL_MS = 250;

export type PiAgentActionData =
  | { ok: true; intent: "start"; receipt: PiPromptReceipt }
  | { ok: true; intent: "stop" | "resume" | "reset" }
  | { ok: false; intent: "start" | "stop" | "resume" | "reset"; error: string };

type AgentConversationProps = {
  /** A provisioned agent. */
  agent: PiManagerAgent;
  /** The agent's detail route, which owns its actions and resource routes. */
  agentPath: string;
  availableModelOptions: PiAvailableModel[];
  dictationMountRoute: string | null;
  /** The frame's header. */
  header: ReactNode;
  /** A message a page asked the agent, which fills the composer unsent. */
  draft: ComposerDraft | null;
  /** Told the unsent message as it changes, for a page that hands it on; null where none does. */
  onDraftChange: ((text: string) => void) | null;
  /** Where the conversation's workspace files, such as the files its messages carry, live. */
  resolvedScope: BackofficeResolvedScope;
  /** Whether `resolvedScope` is the person's own, where the main agent is their assistant. */
  personalScope: boolean;
  /**
   * What follows the newest message, such as the assistant's guide, given whether the agent has
   * answered it or is still at work; null shows nothing.
   */
  followUp: ((turn: "answered" | "working") => ReactNode) | null;
};

async function waitForPiCompaction(url: string, signal: AbortSignal) {
  for (;;) {
    const response = await fetch(url, { headers: { accept: "application/json" }, signal });
    if (!response.ok) {
      throw new Error(`Pi compaction status request failed with status ${response.status}.`);
    }
    // This application-owned resource route returns the manager's public compaction projection.
    const status = await response.json<PiAgentCompactionStatus>();
    if (status.status !== "running") {
      return status;
    }
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(resolve, PI_COMPACTION_POLL_MS);
      signal.addEventListener(
        "abort",
        () => {
          window.clearTimeout(timer);
          reject(
            signal.reason instanceof Error
              ? signal.reason
              : new Error("Pi compaction polling was aborted."),
          );
        },
        { once: true },
      );
    });
  }
}

async function startPiCompaction(url: string, instructions: string, signal: AbortSignal) {
  const response = await fetch(url, {
    method: "POST",
    headers: { accept: "application/json" },
    body: new URLSearchParams({ instructions }),
    signal,
  });
  if (!response.ok) {
    throw new Error(`Pi compaction request failed with status ${response.status}.`);
  }
  // This application-owned resource route returns its action data unchanged.
  const result = await response.json<Awaited<ReturnType<typeof compactionsAction>>>();
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.taskId;
}

async function postPiAgentMessage(url: string, fields: Record<string, string>) {
  const response = await fetch(url, {
    method: "POST",
    headers: { accept: "application/json" },
    body: new URLSearchParams(fields),
  });
  if (!response.ok) {
    throw new Error(`Pi message request failed with status ${response.status}.`);
  }
  // This application-owned resource route returns its action data unchanged.
  return await response.json<Awaited<ReturnType<typeof messagesAction>>>();
}

/** A compaction requested here; the view stream shows every running compaction, wherever started. */
type PiCompactionRequest =
  | { status: "idle" }
  | { status: "compacting" }
  | { status: "unchanged"; message: string }
  | { status: "failed"; message: string };

/** Requests a compaction and follows its task until it settles, from the event that asked for it. */
function usePiCompaction(agentPath: string, onFailed: (instructions: string) => void) {
  const [request, setRequest] = useState<PiCompactionRequest>({ status: "idle" });
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  const compact = useCallback(
    async (instructions: string) => {
      const controller = new AbortController();
      controllerRef.current = controller;
      setRequest({ status: "compacting" });
      try {
        const taskId = await startPiCompaction(
          `${agentPath}/compactions`,
          instructions,
          controller.signal,
        );
        const status = await waitForPiCompaction(
          `${agentPath}/compactions/${encodeURIComponent(String(taskId))}`,
          controller.signal,
        );
        if (status.status === "completed") {
          setRequest({ status: "idle" });
        } else if (status.status === "unchanged") {
          setRequest({
            status: "unchanged",
            message: status.message ?? "Pi context did not need compaction.",
          });
        } else {
          onFailed(instructions);
          setRequest({ status: "failed", message: status.message ?? "Context compaction failed." });
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          onFailed(instructions);
          setRequest({
            status: "failed",
            message: cause instanceof Error ? cause.message : String(cause),
          });
        }
      }
    },
    [agentPath, onFailed],
  );
  const dismiss = useCallback(() => {
    setRequest({ status: "idle" });
  }, []);
  return { request, compact, dismiss };
}

/**
 * The conversation renders from the view socket, a window over its newest entries; earlier history
 * loads a page at a time.
 */
export function AgentConversation(props: AgentConversationProps) {
  const stream = usePiAgentViewSocket({
    key: props.agentPath,
    url: () => `${props.agentPath}/view-socket`,
  });
  if (stream.status === "connecting") {
    return (
      <AgentConversationStatus header={props.header}>
        <PaneSpinner label="Loading conversation" />
      </AgentConversationStatus>
    );
  }
  if (stream.status === "failed") {
    return (
      <AgentConversationStatus header={props.header}>
        <PaneMessage tone="failed">{stream.message}</PaneMessage>
      </AgentConversationStatus>
    );
  }
  return <AgentConversationThread {...props} socket={stream} />;
}

function AgentConversationStatus({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {header}
      {children}
    </div>
  );
}

/** The model answering the conversation, and for built-in agents the reader's choice of the next. */
function useConversationModel({
  agent,
  view,
  availableModelOptions,
}: {
  agent: PiManagerAgent;
  view: ConversationView;
  availableModelOptions: PiAvailableModel[];
}) {
  // Null until the reader picks one; their messages then carry it.
  const [pickedModel, setPickedModel] = useState<AgentModelChoice | null>(null);
  // The definition can change models between turns; the conversation's stored agent is current.
  // Pi's agent document stores the conversation's model as a provider and model id.
  const conversationAgent = view.docs["pi.agent"] as
    | { model?: { provider: string; modelId: string }; thinkingLevel?: PiThinkingLevel }
    | undefined;
  // A conversation on a model Backoffice replaced runs its successor.
  const conversationModel = conversationAgent?.model && piCurrentModel(conversationAgent.model);
  const sessionModel = availableModelOptions.find(
    (model) =>
      model.provider === conversationModel?.provider && model.modelId === conversationModel.modelId,
  );
  const modelLabel = sessionModel?.label ?? conversationModel?.modelId ?? null;
  // Built-in agents run the model their messages choose. The menu starts on the conversation's,
  // and on the default when that is no longer available, which the next message then switches to.
  const conversationChoice =
    conversationModel && conversationAgent?.thinkingLevel
      ? availableAgentModelChoice(
          { ...conversationModel, thinkingLevel: conversationAgent.thinkingLevel },
          availableModelOptions,
        )
      : null;
  const shown =
    agent.steward.kind === "backoffice"
      ? (pickedModel ?? conversationChoice ?? defaultAgentModelChoice(availableModelOptions))
      : null;
  return {
    /** What the next message sends; null keeps the conversation's model. */
    sent: pickedModel ?? (conversationChoice ? null : shown),
    control: shown ? (
      <AgentModelMenu
        choice={shown}
        availableModels={availableModelOptions}
        onChoose={setPickedModel}
      />
    ) : modelLabel === null ? null : (
      <ChatComposerModel>{modelLabel}</ChatComposerModel>
    ),
    contextWindow: (shown?.model ?? sessionModel)?.contextWindow ?? null,
  };
}

function AgentConversationThread({
  agent,
  agentPath,
  availableModelOptions,
  dictationMountRoute,
  header,
  draft,
  onDraftChange,
  resolvedScope,
  personalScope,
  followUp,
  socket,
}: AgentConversationProps & { socket: Extract<PiAgentViewSocket, { status: "ready" }> }) {
  const { view, queue: agentQueue } = socket;
  const automation = useCurrentAutomationReplica();
  const posthog = usePostHog();
  const fetcher = useFetcher<PiAgentActionData>();
  const [composerAction, setComposerAction] = useState<ComposerAction>("message");
  const runtimeRef = useRef<AssistantRuntime | null>(null);
  // Failed instructions return to the composer for a retry, unless the reader started a message.
  const restoreCompactionInstructions = useCallback((instructions: string) => {
    const composer = runtimeRef.current?.thread.composer;
    if (composer?.getState().text === "") {
      composer.setText(instructions);
      setComposerAction("compact");
    }
  }, []);
  const compaction = usePiCompaction(agentPath, restoreCompactionInstructions);
  const requestingCompaction = compaction.request.status === "compacting";
  const dismissCompaction = compaction.dismiss;
  const history = usePiTranscript(view, useEntryPageReader(`${agentPath}/entries`));
  const { activeContextStart, transcript } = history;
  const running = isPiConversationRunning(view) || requestingCompaction;
  // The manager dispatches a requested compaction alone, between turns.
  const compactionState = requestingCompaction ? "between turns" : piConversationCompaction(view);
  const compacting = compactionState !== "none";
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
  // A message sent during a run waits in the queue; otherwise it starts a turn in the thread.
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
  const contextTokens = useMemo(() => estimatePiContextTokens(view.entries), [view.entries]);
  const statusText = compacting ? "Compacting…" : running ? "Working…" : null;
  // The subagents of the history shown: since the entry before it, or all once it is all shown.
  const subagents = useAgentSubagentsState(
    agentPath,
    socket,
    history.hasMore ? (transcript[0]?.id ?? 1) - 1 : 0,
  );
  const { assistantMessages, activeContextStartMessageId, subagentBatches } = useMemo(() => {
    const converted = createAssistantUiMessages({
      draftAgentMessage,
      messages,
      activeContextStartIndex,
      readyForInput: !running,
      statusText,
    });
    const placed = withSubagentBatches(converted.messages, subagents.listed);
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
      assistantMessages: [...placed.messages, ...sending],
      activeContextStartMessageId: converted.activeContextStartMessageId,
      subagentBatches: placed.batches,
    };
  }, [
    activeContextStartIndex,
    draftAgentMessage,
    messages,
    running,
    statusText,
    subagents.listed,
    pendingMessages,
  ]);
  const attachments = useAgentAttachments(
    useMemo(
      () => agentAttachmentTarget(resolvedScope, agent.agentName, agent.permissions),
      [resolvedScope, agent.agentName, agent.permissions],
    ),
  );
  const takeAttachments = attachments?.take ?? null;
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [messageError, setMessageError] = useState<string | null>(null);
  const actionError = fetcher.data?.ok === false ? fetcher.data.error : null;
  const model = useConversationModel({ agent, view, availableModelOptions });
  const pageScopeFields = usePageScopeFormFields();
  // The agent's route owns its actions, wherever its conversation is shown.
  const submitAction = useCallback(
    (data: Record<string, string>) => {
      void fetcher.submit(data, { method: "post", action: agentPath });
    },
    [fetcher, agentPath],
  );

  // A message shows at once, then waits for the files it carries to upload, and goes with those
  // that did.
  const send = useCallback(
    async (text: string) => {
      setAttachmentError(null);
      setMessageError(null);
      // The conversation moved on from how the last compaction ended.
      dismissCompaction();
      const requestId = crypto.randomUUID();
      if (text) {
        addPendingMessage(requestId, text);
      }
      const files = takeAttachments === null ? null : await takeAttachments();
      if (files !== null && files.failed.length > 0) {
        setAttachmentError(`Not attached, because the upload failed: ${files.failed.join(", ")}.`);
      }
      const locations = files?.locations ?? [];
      if (!text && locations.length === 0) {
        return;
      }
      if (posthog) {
        posthog.capture("agent_message_sent", {
          agent_name: agent.agentName,
          agent_running: running,
        });
      }
      setSendingMessage(true);
      const error = await postPiAgentMessage(`${agentPath}/messages`, {
        requestId,
        content: text,
        ...pageScopeFields,
        ...(locations.length === 0 ? {} : { attachments: JSON.stringify(locations) }),
        ...(model.sent ? agentModelChoiceFormFields(model.sent) : {}),
      }).then(
        (result) => (result.ok ? null : result.error),
        (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
      );
      setSendingMessage(false);
      setMessageError(error);
      if (error !== null) {
        withdrawPendingMessage(requestId);
        // The text returns to the composer unless the reader already started another message.
        const composer = runtimeRef.current?.thread.composer;
        if (composer?.getState().text === "") {
          composer.setText(text);
        }
      }
    },
    [
      dismissCompaction,
      takeAttachments,
      posthog,
      addPendingMessage,
      withdrawPendingMessage,
      agentPath,
      running,
      agent.agentName,
      model.sent,
      pageScopeFields,
    ],
  );
  const handleSend = useCallback(
    async (message: AppendMessage) => {
      await send(getAppendMessageText(message));
    },
    [send],
  );

  // The agent's queue and Pi's `pi.inbox` own what waits; this adapter keeps the composer usable
  // during a run.
  const chatExtensions = useMemo(
    () => ({
      ...backofficeChatExtensions,
      agentLabel: piAgentDisplayName(agent.agentName, personalScope),
      agentTint: piAgentTint(agent.agentName, resolvedScope, personalScope),
    }),
    [agent.agentName, resolvedScope, personalScope],
  );
  const queue = useMemo<ExternalThreadQueueAdapter>(
    () => ({
      items: conversationQueue.items,
      enqueue: (message) => {
        void handleSend(message);
      },
      // The server decides whether a message steers or waits when it is submitted.
      steer: () => undefined,
      // The thread renders no remove control; queued items cannot be withdrawn yet.
      remove: () => undefined,
      // Aborting the agent withdraws queued input on the server.
      clear: () => undefined,
    }),
    [handleSend, conversationQueue.items],
  );

  const dictation = useMemo(
    () =>
      dictationMountRoute
        ? createReson8DictationAdapter(async () => `${dictationMountRoute}/realtime`)
        : undefined,
    [dictationMountRoute],
  );
  const runtime = useExternalStoreRuntime({
    messages: assistantMessages,
    convertMessage: (message) => message,
    isRunning: running,
    // A message waiting for its uploads would otherwise be overtaken by the next one. A stop or
    // reset in flight could withdraw or clear a message that reached the agent first.
    isSendDisabled: sendingMessage || attachments?.sending === true || fetcher.state !== "idle",
    onNew: handleSend,
    queue,
    adapters: { dictation },
  });

  useEffect(() => {
    runtimeRef.current = runtime;
    return () => {
      runtimeRef.current = null;
    };
  }, [runtime]);

  useEffect(() => {
    if (draft === null) {
      return;
    }
    if (draft.text !== null) {
      runtime.thread.composer.setText(draft.text);
    }
    draft.onFilled();
  }, [draft, runtime]);

  useEffect(() => {
    if (onDraftChange === null) {
      return undefined;
    }
    const { composer } = runtime.thread;
    return composer.subscribe(() => {
      onDraftChange(composer.getState().text);
    });
  }, [onDraftChange, runtime]);

  const handleCompact = useCallback(() => {
    // One compaction at a time: another would summarize the same history again.
    if (running || compacting) {
      return;
    }
    const instructions = runtimeRef.current?.thread.composer.getState().text.trim() ?? "";
    if (posthog) {
      posthog.capture("agent_compaction_requested", {
        agent_name: agent.agentName,
        has_instructions: Boolean(instructions),
      });
    }
    // The instructions went with the request, so the composer is free for what follows it.
    runtimeRef.current?.thread.composer.setText("");
    setComposerAction("message");
    void compaction.compact(instructions);
  }, [posthog, compaction, running, compacting, agent.agentName]);

  const handleStop = useCallback(() => {
    submitAction({ intent: "stop" });
  }, [submitAction]);
  const handleResume = useCallback(() => {
    submitAction({ intent: "resume" });
  }, [submitAction]);
  const handleClear = useCallback(() => {
    if (running) {
      return;
    }
    compaction.dismiss();
    if (posthog) {
      posthog.capture("agent_context_reset_requested", { agent_name: agent.agentName });
    }
    submitAction({ intent: "reset" });
    setComposerAction("message");
  }, [posthog, submitAction, compaction, running, agent.agentName]);

  const conversation = (
    <AgentSubagentsProvider
      agentName={agent.agentName}
      agentPath={agentPath}
      socket={socket}
      listed={subagents.listed}
      outside={subagentBatches}
    >
      <SessionThread
        dictation={dictation !== undefined}
        attachments={
          attachments === null
            ? null
            : {
                items: attachments.items,
                add: attachments.add,
                sendFiles: () => void send(""),
                sending: attachments.sending,
              }
        }
        disabledReason={isPiAssistant(agent) ? null : describeUnwritablePiAgent(agent.agentName)}
        error={attachments?.refusal ?? attachmentError ?? messageError ?? actionError}
        queueLabels={conversationQueue.labels}
        // Stopping and resuming the agent concern its subagents too.
        paused={
          agentQueue.paused && (agentQueue.items.length > 0 || agentQueue.waitingSubagents > 0)
        }
        onResume={handleResume}
        model={model.control}
        needsNudge={false}
        onContinue={() => undefined}
        onStop={handleStop}
        readyForInput={!running}
        running={running}
        subagentsRunning={subagents.summary.running}
        showThinking
        showToolCalls
        showUsage={false}
        statusText={statusText}
        compaction={compactionState}
        context={{
          action: composerAction,
          onActionChange: setComposerAction,
          onCompact: handleCompact,
          onClear: handleClear,
          compactionError:
            compaction.request.status === "failed" ? compaction.request.message : null,
          compactionNotice:
            compaction.request.status === "unchanged" ? compaction.request.message : null,
          usage: { tokens: contextTokens, window: model.contextWindow },
        }}
        activeContextStartMessageId={activeContextStartMessageId}
        earlierHistoryOutOfContext={history.earlierHistoryOutOfContext}
        hasMoreHistory={history.hasMore}
        historyLoading={history.loading}
        // Subagents of earlier turns load with them, so a page of them that failed shows there.
        historyError={history.error ?? subagents.failure?.message ?? null}
        onLoadMoreHistory={history.loadMore}
        onRetryHistory={history.retry ?? subagents.failure?.retry ?? null}
        // A message still being sent has not started its run, but the agent has yet to answer it.
        followUp={
          followUp?.(running || pendingMessages.length > 0 ? "working" : "answered") ?? null
        }
        start={
          isPiAssistant(agent)
            ? assistantStartIntro(agent.agentName, agent.description, resolvedScope, personalScope)
            : null
        }
      />
    </AgentSubagentsProvider>
  );

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <FileScopeProvider scope={resolvedScope}>
        <SessionWorkflowsProvider resolvedScope={resolvedScope} automation={automation}>
          <ChatExtensionsProvider value={chatExtensions}>
            <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
              <h2 className="sr-only">{piAgentDisplayName(agent.agentName, personalScope)}</h2>
              {header}
              {conversation}
            </div>
          </ChatExtensionsProvider>
        </SessionWorkflowsProvider>
      </FileScopeProvider>
    </AssistantRuntimeProvider>
  );
}
