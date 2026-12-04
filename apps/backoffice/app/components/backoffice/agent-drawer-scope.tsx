import { BarButton } from "@fragno-private/design-system/controls/bar-button";
import {
  SelectorMenu,
  SelectorMenuChoice,
  SelectorMenuGroup,
  SelectorMenuPopup,
  SelectorMenuTrigger,
} from "@fragno-private/design-system/controls/selector-menu";
import { PaneMessage, PaneSpinner } from "@fragno-private/design-system/feedback/pane-message";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import type { BackofficeResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { builtInPiAgentDefinition, isPiAssistant } from "@/fragno/pi/agent/agent-definitions";
import { formatPiAgentName } from "@/fragno/pi/agent/pi-agent-name";
import { AgentConversation } from "@/routes/backoffice/agents/agent-conversation";
import { usePiAgentDirectory } from "@/routes/backoffice/agents/agent-directory";
import type { loader as agentDrawerLoader } from "@/routes/backoffice/agents/agent-drawer-data";
import { describePiAgentWithCategory } from "@/routes/backoffice/agents/agent-labels";
import { AgentStartComposer } from "@/routes/backoffice/agents/agent-start-composer";
import type { PiAgentDirectoryState } from "@/routes/backoffice/agents/agent-types";

import type { AgentDrawerScreen } from "./agent-drawer";
import { AgentDrawerConfig } from "./agent-drawer-config";
import { AgentDrawerHeader } from "./agent-drawer-header";
import type { ComposerDraft } from "./ask-agent";

/**
 * The conversation in the agent drawer, with what it renders: the chat, its markdown, and the
 * results of generated UIs. `AgentDrawer` imports it on its own, so pages render without it.
 */
export function AgentDrawerScope({
  open,
  resolvedScope,
  agentsPath,
  agentName,
  screen,
  draft,
  onAgentChange,
  onClose,
}: {
  open: boolean;
  resolvedScope: BackofficeResolvedScope;
  agentsPath: string;
  agentName: string;
  screen: AgentDrawerScreen;
  /** A message a page asked this agent, for its composer. */
  draft: ComposerDraft | null;
  onAgentChange: (agentName: string) => void;
  onClose: () => void;
}) {
  const directory = usePiAgentDirectory();
  const agentPath = `${agentsPath}/${encodeURIComponent(agentName)}`;
  const { state, reload } = useAgentDrawerData(`${agentPath}/drawer`, open);
  // The drawer keys this by agent, so another agent opens on its chat.
  const [view, setView] = useState<"chat" | "config">("chat");

  const header = (
    <AgentDrawerHeader
      start={
        <>
          <AgentSelect directory={directory} agentName={agentName} onChange={onAgentChange} />
          <BarButton
            side="start"
            icon="sliders"
            label={view === "chat" ? "Agent config" : "Back to chat"}
            text={{ value: "Agent config", shown: "always" }}
            pressed={view === "config"}
            onClick={() => {
              setView(view === "chat" ? "config" : "chat");
            }}
          />
        </>
      }
      // Narrow phones have only the full screen to give it.
      fullWidth={screen !== "narrow-phone"}
      onClose={onClose}
    />
  );

  return (
    <>
      {view === "config" ? (
        <>
          {header}
          <AgentDrawerConfig
            directory={directory}
            agentName={agentName}
            agentPath={agentPath}
            availableModelOptions={
              state.status === "ready" ? state.data.availableModelOptions : null
            }
          />
        </>
      ) : null}
      {/* Hidden rather than unmounted, so the conversation keeps its stream behind the config. */}
      <div hidden={view === "config"} className="flex min-h-0 flex-1 flex-col">
        <AgentDrawerChat
          state={state}
          reload={reload}
          header={header}
          agentPath={agentPath}
          resolvedScope={resolvedScope}
          draft={draft}
        />
      </div>
    </>
  );
}

/** The agent's conversation, or what stands in for it until the agent has one. */
function AgentDrawerChat({
  state,
  reload,
  header,
  agentPath,
  resolvedScope,
  draft,
}: {
  state: AgentDrawerDataState;
  reload: () => void;
  header: ReactNode;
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
        <PaneMessage tone="muted">{describePiAgentWithCategory(agent.agentName)}</PaneMessage>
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

type AgentDrawerData = Awaited<ReturnType<typeof agentDrawerLoader>>;

type AgentDrawerDataState =
  | { status: "loading" }
  | { status: "ready"; data: AgentDrawerData }
  | { status: "failed"; message: string };

/**
 * Read outside the router, like the agents' other resource routes: a fetcher's first load that a
 * navigation interrupts is not retried until the router has discovered the route, which left the
 * drawer loading forever.
 */
function useAgentDrawerData(url: string, open: boolean) {
  const [state, setState] = useState<AgentDrawerDataState>({ status: "loading" });
  const [reloads, setReloads] = useState(0);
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
        const data = await response.json<AgentDrawerData>();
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

/** Picks the drawer's agent, styled as the top bar's project selector. */
function AgentSelect({
  directory,
  agentName,
  onChange,
}: {
  directory: PiAgentDirectoryState;
  agentName: string;
  onChange: (agentName: string) => void;
}) {
  // Until the directory is read, the selected agent is the only one known, described only when it
  // is built in. People write to assistants, so the others are listed only while one is open.
  const agents =
    directory.status === "ready"
      ? directory.agents
          .filter(
            ({ definition }) => isPiAssistant(definition) || definition.agentName === agentName,
          )
          .map(({ definition }) => ({
            agentName: definition.agentName,
            description: definition.description,
          }))
      : [{ agentName, description: builtInPiAgentDefinition(agentName)?.description ?? null }];
  const current = formatPiAgentName(agentName);
  return (
    // A cell, as the project selector is in the top bar.
    <div className="flex max-w-72 min-w-0 flex-1 items-stretch self-stretch border-r border-[color:var(--bo-border)]">
      <SelectorMenu>
        <SelectorMenuTrigger
          label="Agent"
          value={current}
          ariaLabel={`Switch agent. Current agent: ${current}`}
          layout={{ kind: "fill" }}
        />
        {/* The drawer's edge and the cell's divider sit just outside the trigger; one extra pixel
            each way lays the menu's side borders over them instead of beside them. */}
        <SelectorMenuPopup
          align="start"
          height="capped"
          width="trigger"
          className="-ml-px min-w-[calc(var(--anchor-width)+2px)]"
        >
          <SelectorMenuGroup label={null}>
            {agents.map((agent) => (
              <SelectorMenuChoice
                tile={null}
                key={agent.agentName}
                label={formatPiAgentName(agent.agentName)}
                description={agent.description}
                badge={null}
                current={agent.agentName === agentName}
                onSelect={() => {
                  onChange(agent.agentName);
                }}
              />
            ))}
          </SelectorMenuGroup>
        </SelectorMenuPopup>
      </SelectorMenu>
    </div>
  );
}
