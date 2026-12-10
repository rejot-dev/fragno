import { PaneMessage, PaneSpinner } from "@fragno-private/design-system/feedback/pane-message";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import type { BackofficeResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { isPiAssistant } from "@/fragno/pi/agent/agent-definitions";
import { MAIN_PI_AGENT_NAME } from "@/fragno/pi/agent/pi-agent-name";
import { AgentConversation } from "@/routes/backoffice/agents/agent-conversation";
import type { loader as agentDrawerLoader } from "@/routes/backoffice/agents/agent-drawer-data";
import { describeUnwritablePiAgent } from "@/routes/backoffice/agents/agent-labels";
import { AgentStartComposer } from "@/routes/backoffice/agents/agent-start-composer";

import { AgentDrawerHeader } from "./agent-drawer-header";
import type { AgentDrawerScreen } from "./agent-drawer-sizes";
import type { ComposerDraft } from "./ask-agent";

/**
 * The assistant's conversation in the agent drawer, under the drawer's toolbar. Its profile is on
 * its page; the drawer is for talking to it.
 */
export function AgentDrawerScope({
  open,
  resolvedScope,
  agentsPath,
  screen,
  draft,
  onClose,
}: {
  open: boolean;
  resolvedScope: BackofficeResolvedScope;
  agentsPath: string;
  screen: AgentDrawerScreen;
  /** A message a page asked the assistant, for its composer. */
  draft: ComposerDraft | null;
  onClose: () => void;
}) {
  const agentPath = `${agentsPath}/${encodeURIComponent(MAIN_PI_AGENT_NAME)}`;
  const { state, reload } = useAgentChatData(agentPath, open, null);
  return (
    <AgentChat
      state={state}
      reload={reload}
      // Narrow phones have only the full screen to give it.
      header={<AgentDrawerHeader fullWidth={screen !== "narrow-phone"} onClose={onClose} />}
      agentPath={agentPath}
      resolvedScope={resolvedScope}
      draft={draft}
    />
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
  draft,
}: {
  state: AgentChatDataState;
  reload: () => void;
  header: ReactNode | null;
  agentPath: string;
  resolvedScope: BackofficeResolvedScope;
  draft: ComposerDraft | null;
}) {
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
  if (!agent.provisioned) {
    return (
      <>
        {header}
        <div className="backoffice-scroll-invisible flex min-h-0 flex-1 flex-col overflow-y-auto">
          <AgentStartComposer
            action={agentPath}
            agentName={agent.agentName}
            builtIn={agent.steward.kind === "backoffice"}
            availableModelOptions={data.availableModelOptions}
            description={agent.description}
            permissions={agent.permissions}
            usageLabel={data.usageLabel}
            resolvedScope={resolvedScope}
            draft={draft}
            onDraftChange={null}
            onStarted={reload}
          />
        </div>
      </>
    );
  }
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
    />
  );
}

type AgentChatData = Awaited<ReturnType<typeof agentDrawerLoader>>;

export type AgentChatDataState =
  | { status: "loading" }
  | { status: "ready"; data: AgentChatData }
  | { status: "failed"; message: string };

/**
 * Read outside the router, like the agents' other resource routes: a fetcher's first load that a
 * navigation interrupts is not retried until the router has discovered the route, which left the
 * drawer loading forever.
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
  const url = `${agentPath}/drawer`;
  const [state, setState] = useState<AgentChatDataState>({ status: "loading" });
  const [reloads, setReloads] = useState(0);
  const [seenActivityAt, setSeenActivityAt] = useState(activityAt);
  if (activityAt !== seenActivityAt) {
    setSeenActivityAt(activityAt);
    if (
      state.status === "ready" &&
      state.data.lookup.found &&
      !state.data.lookup.agent.provisioned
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
        const response = await fetch(url, {
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`The agent could not be loaded (status ${response.status}).`);
        }
        // This application-owned resource route returns its loader data unchanged.
        const data = await response.json<AgentChatData>();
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
  }, [url, reloads]);

  const reload = useCallback(() => {
    setReloads((count) => count + 1);
  }, []);
  return { state, reload };
}
