import { PaneMessage, PaneSpinner } from "@leyway/design-system/feedback/pane-message";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { BackofficeResolvedScope } from "@/backoffice-runtime/resolved-scope";
import type { Organization } from "@/fragno/auth/contracts";
import { requestAutomationReplicaSource } from "@/fragno/automation/lofi/replica";
import { isPiAssistant } from "@/fragno/pi/agent/agent-definitions";
import { piAgentTint } from "@/fragno/pi/agent/pi-agent-tint";
import { AgentConversation } from "@/routes/backoffice/agents/agent-conversation";
import { describeUnwritablePiAgent } from "@/routes/backoffice/agents/agent-labels";
import { AgentStartComposer } from "@/routes/backoffice/agents/agent-start-composer";

import {
  fetchAgentChatData,
  takePrefetchedAgentChatData,
  type AgentChatData,
} from "./agent-chat-data";
import type { AgentDrawerAssistant } from "./agent-drawer";
import { AgentDrawerHeader } from "./agent-drawer-header";
import type { AgentDrawerScreen } from "./agent-drawer-sizes";
import type { ComposerDraft } from "./ask-agent";
import {
  AssistantGuideFollowUp,
  AssistantGuideWelcome,
  type AssistantGuideFor,
} from "./assistant-guide";
import { CurrentBackofficeProvider } from "./current-context";
import type { AutomationReplicaSourceState } from "./current-context-state";
import { PageScopeContext, type PageScope } from "./page-scope";

/**
 * The person's assistant's conversation in the agent drawer, under the drawer's toolbar. Its
 * profile is on its page; the drawer is for talking to it. The conversation reads its personal
 * scope, whichever scope the page shows.
 */
export function AgentDrawerScope({
  open,
  assistant,
  screen,
  draft,
  pageScope,
  workGivenAt,
  onClose,
}: {
  open: boolean;
  assistant: AgentDrawerAssistant;
  screen: AgentDrawerScreen;
  /** A message a page asked the assistant, for its composer. */
  draft: ComposerDraft | null;
  pageScope: PageScope | null;
  /** See `AgentDrawer`. */
  workGivenAt: number | null;
  onClose: () => void;
}) {
  const { personalScope, agentPath, resolveScope, sitesDomain } = assistant;
  const { state, reload } = useAgentChatData(agentPath, open, workGivenAt);
  // The page describes only its own scope's replica, so the drawer asks for the personal scope's.
  const [automationReplicaSource] = useState(() =>
    requestAutomationReplicaSource(personalScope, null).then(
      ({ adapterIdentity }): AutomationReplicaSourceState<Organization> => ({
        status: "ready",
        source: { resolvedScope: personalScope, adapterIdentity },
      }),
      (error: unknown): AutomationReplicaSourceState<Organization> => ({
        status: "unavailable",
        resolvedScope: personalScope,
        message:
          error instanceof Error ? error.message : "Workflow synchronization is unavailable.",
      }),
    ),
  );
  const context = useMemo(
    () => ({ resolvedScope: personalScope, automationReplicaSource, resolveScope, sitesDomain }),
    [personalScope, automationReplicaSource, resolveScope, sitesDomain],
  );
  return (
    <CurrentBackofficeProvider value={context}>
      <PageScopeContext value={pageScope}>
        <AgentChat
          state={state}
          reload={reload}
          // Narrow phones have only the full screen to give it.
          header={
            <AgentDrawerHeader
              assistant={assistant}
              fullWidth={screen !== "narrow-phone"}
              onClose={onClose}
            />
          }
          agentPath={agentPath}
          resolvedScope={personalScope}
          personalScope
          draft={draft}
          guide={assistant.guide === null ? null : { ...assistant.guide, inView: open }}
        />
      </PageScopeContext>
    </CurrentBackofficeProvider>
  );
}

/**
 * The agent's conversation, or what stands in for it until the agent has one, with what it
 * renders: the chat, its markdown, and the results of generated UIs. The drawer and the agent's
 * page each import it on their own, so other pages render without it. `header` heads it in the
 * drawer; the page heads it itself.
 */
export function AgentChat({
  state,
  reload,
  header,
  agentPath,
  resolvedScope,
  personalScope,
  draft,
  guide,
}: {
  state: AgentChatDataState;
  reload: () => void;
  header: ReactNode | null;
  agentPath: string;
  resolvedScope: BackofficeResolvedScope;
  /** Whether `resolvedScope` is the person's own, where the main agent is their assistant. */
  personalScope: boolean;
  draft: ComposerDraft | null;
  /** The question the assistant asks to finish onboarding, in the drawer; null elsewhere. */
  guide: AssistantGuideFor | null;
}) {
  // Answering the welcome moves onboarding on, and the layout's data brings the next question in
  // the same render as the answer, which unmounts the welcome. An integration handed to the
  // assistant started it, so its conversation, read again, replaces the start.
  const question = guide?.step.question ?? null;
  const previousQuestion = useRef(question);
  useEffect(() => {
    if (previousQuestion.current === "connect-integration" && question !== "connect-integration") {
      reload();
    }
    previousQuestion.current = question;
  }, [question, reload]);
  if (state.status !== "ready") {
    return (
      <>
        {header}
        {state.status === "loading" ? (
          <PaneSpinner label="Loading agent" />
        ) : (
          <PaneMessage tone="failed">{state.message}</PaneMessage>
        )}
      </>
    );
  }
  const { data } = state;
  if (!data.lookup.found) {
    return (
      <>
        {header}
        <PaneMessage tone="failed">{data.lookup.message}</PaneMessage>
      </>
    );
  }
  const { agent } = data.lookup;
  if (!agent.provisioned && !isPiAssistant(agent)) {
    return (
      <>
        {header}
        <PaneMessage tone="muted">
          {`${describeUnwritablePiAgent(agent.agentName)} Its conversation appears here once an agent or workflow gives it work.`}
        </PaneMessage>
      </>
    );
  }
  const tint = piAgentTint(agent.agentName, resolvedScope, personalScope);
  // The welcome hands an integration to the assistant, which moves onboarding on to the first
  // workflow before the chat, read again, shows the assistant started. Until then the welcome
  // stays, as it was, so the start panel does not flash in between.
  if (!agent.provisioned && guide !== null && tint !== null) {
    return (
      <AssistantGuideWelcome
        header={header}
        tint={tint}
        personName={guide.personName}
        inView={guide.inView}
      />
    );
  }
  if (!agent.provisioned) {
    return (
      <>
        {header}
        <AgentStartComposer
          action={agentPath}
          agentName={agent.agentName}
          builtIn={agent.steward.kind === "backoffice"}
          availableModelOptions={data.availableModelOptions}
          description={agent.description}
          permissions={agent.permissions}
          resolvedScope={resolvedScope}
          personalScope={personalScope}
          draft={draft}
          onDraftChange={null}
          onStarted={reload}
        />
      </>
    );
  }
  const firstWorkflow =
    guide?.step.question === "first-workflow" ? { step: guide.step, inView: guide.inView } : null;
  return (
    <AgentConversation
      agent={agent}
      agentPath={agentPath}
      availableModelOptions={data.availableModelOptions}
      dictationMountRoute={data.dictationMountRoute}
      header={header}
      draft={draft}
      onDraftChange={null}
      resolvedScope={resolvedScope}
      personalScope={personalScope}
      followUp={
        firstWorkflow !== null && tint !== null
          ? (turn) => (
              <AssistantGuideFollowUp
                tint={tint}
                step={firstWorkflow.step}
                assistantAnswered={turn === "answered"}
                inView={firstWorkflow.inView}
              />
            )
          : null
      }
    />
  );
}

export type AgentChatDataState =
  | { status: "loading" }
  | { status: "ready"; data: AgentChatData }
  | { status: "failed"; message: string };

/**
 * The agent's chat data, read outside the router (see `fetchAgentChatData`); the first load takes
 * a read the drawer started as the user reached for it.
 */
export function useAgentChatData(
  agentPath: string,
  open: boolean,
  /**
   * When the agent's latest work happened, as its synchronized events record it; null where nothing
   * follows them. An agent that had not started reloads once work arrives, from an agent, a workflow,
   * or elsewhere, so its conversation replaces the first-turn placeholder.
   */
  activityAt: number | null,
) {
  const [state, setState] = useState<AgentChatDataState>({ status: "loading" });
  const [reloads, setReloads] = useState(0);
  const [seenActivityAt, setSeenActivityAt] = useState(activityAt);
  // Work handed over before the chat mounted, such as by Connect, which a prefetch may predate.
  const [mountedAfterActivityAt] = useState(activityAt);
  if (activityAt !== seenActivityAt) {
    setSeenActivityAt(activityAt);
    // A read still loading may have started before the work did, so it is read again too.
    if (
      state.status === "loading" ||
      (state.status === "ready" && state.data.lookup.found && !state.data.lookup.agent.provisioned)
    ) {
      setReloads((count) => count + 1);
    }
  }
  // The drawer stays mounted while closed, so an agent started meanwhile elsewhere, such as in
  // another tab, would still show the first-turn composer. A started agent is not reloaded, which keeps its stream.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (
      open &&
      state.status === "ready" &&
      state.data.lookup.found &&
      !state.data.lookup.agent.provisioned
    ) {
      setReloads((count) => count + 1);
    }
  }

  useEffect(() => {
    let ignore = false;
    const controller = new AbortController();
    async function loadAgentDrawerData() {
      try {
        // A reload follows a change, such as the agent starting, which an earlier read missed.
        const data = await ((reloads === 0
          ? takePrefetchedAgentChatData(
              agentPath,
              Date.now(),
              mountedAfterActivityAt,
              controller.signal,
            )
          : null) ?? fetchAgentChatData(agentPath, controller.signal));
        if (!ignore) {
          setState({ status: "ready", data });
        }
      } catch (cause) {
        if (!ignore) {
          setState({
            status: "failed",
            message: cause instanceof Error ? cause.message : String(cause),
          });
        }
      }
    }
    void loadAgentDrawerData();
    return () => {
      ignore = true;
      controller.abort();
    };
  }, [agentPath, reloads, mountedAfterActivityAt]);

  const reload = useCallback(() => {
    setReloads((count) => count + 1);
  }, []);
  return { state, reload };
}
