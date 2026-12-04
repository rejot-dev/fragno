import { PaneMessage, PaneSpinner } from "@fragno-private/design-system/feedback/pane-message";
import {
  SIDE_DRAWER_MIN_WIDTH,
  SideDrawer,
} from "@fragno-private/design-system/overlays/side-drawer";
import { lazy, Suspense, useState } from "react";

import {
  backofficeRouteScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import { MAIN_PI_AGENT_NAME } from "@/fragno/pi/agent/pi-agent-name";
import { piAgentsPath } from "@/routes/backoffice/agents/path";

import { AgentDrawerHeader } from "./agent-drawer-header";
import type { AgentDraft, AgentRequest } from "./ask-agent";

export const AGENT_DRAWER_ID = "agent-drawer";

// The conversation is imported on its own, so the server, which renders the drawer closed, never
// loads the chat.
const loadAgentDrawerScope = () => import("./agent-drawer-scope");
const AgentDrawerScope = lazy(async () => ({
  default: (await loadAgentDrawerScope()).AgentDrawerScope,
}));

/**
 * Starts loading the conversation when the user reaches for the drawer. Its ~1 MB of chat, Markdown,
 * and diagram code would otherwise compete with every page's first interactions.
 */
export function preloadAgentDrawer() {
  void loadAgentDrawerScope();
}

/**
 * Desktops; phones wide enough to keep the agent beside the page; and narrower phones, which cover
 * the page with it.
 */
export type AgentDrawerScreen = "desktop" | "phone" | "narrow-phone";

// Phones keep their own width: the page beside the drawer has little room to give.
const AGENT_DRAWER_SIZES = {
  desktop: { defaultWidth: 520, storageKey: "backoffice:agent-drawer-width" },
  phone: { defaultWidth: SIDE_DRAWER_MIN_WIDTH, storageKey: "backoffice:phone-agent-drawer-width" },
  "narrow-phone": {
    defaultWidth: "full",
    storageKey: "backoffice:narrow-phone-agent-drawer-width",
  },
} as const;

/** A conversation with one of the scope's agents beside every page, starting with the main agent. */
export function AgentDrawer({
  open,
  screen,
  request,
  draft,
  halfScreenRequest,
  fullWidthInset,
  onCoverPageChange,
  resolvedScope,
  onClose,
}: {
  open: boolean;
  screen: AgentDrawerScreen;
  /** The agent a page last asked for, which the drawer opens on. */
  request: AgentRequest | null;
  /** What a page last asked an agent, for its composer. */
  draft: AgentDraft | null;
  /** Changes with each request to open over half the screen; null until the first. */
  halfScreenRequest: number | null;
  /** What the drawer leaves uncovered at its full width: the sidebar, where there is one. */
  fullWidthInset: string;
  /** Called as the drawer starts and stops covering the page, which is inert meanwhile. */
  onCoverPageChange: (covers: boolean) => void;
  /** Null where the page has no scope to hold agents. */
  resolvedScope: BackofficeResolvedScope | null;
  onClose: () => void;
}) {
  // The choice belongs to the scope it was made in, until a page asks for an agent; another scope
  // starts with its main agent.
  const [selection, setSelection] = useState<{
    agentsPath: string;
    requestId: number | null;
    agentName: string;
  } | null>(null);
  const agentsPath = resolvedScope
    ? piAgentsPath(backofficeRouteScopeFromResolvedScope(resolvedScope))
    : null;
  const [filledDraftId, setFilledDraftId] = useState<number | null>(null);
  const scopeDraft = draft?.agentsPath === agentsPath ? draft : null;
  const scopeRequest = request?.agentsPath === agentsPath ? request : null;
  const requestId = scopeRequest?.id ?? null;
  const agentName =
    selection?.agentsPath === agentsPath && selection.requestId === requestId
      ? selection.agentName
      : (scopeRequest?.agentName ?? MAIN_PI_AGENT_NAME);

  return (
    <SideDrawer
      id={AGENT_DRAWER_ID}
      label="Agent conversation"
      open={open}
      defaultWidth={AGENT_DRAWER_SIZES[screen].defaultWidth}
      storageKey={AGENT_DRAWER_SIZES[screen].storageKey}
      halfScreenRequest={halfScreenRequest}
      fullWidthInset={fullWidthInset}
      onCoverPageChange={onCoverPageChange}
    >
      {resolvedScope && agentsPath ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense
            fallback={
              <>
                <AgentDrawerHeader
                  start={null}
                  fullWidth={screen !== "narrow-phone"}
                  onClose={onClose}
                />
                <PaneSpinner label="Loading agent" />
              </>
            }
          >
            <AgentDrawerScope
              key={`${agentsPath}/${agentName}`}
              open={open}
              resolvedScope={resolvedScope}
              agentsPath={agentsPath}
              agentName={agentName}
              screen={screen}
              draft={
                scopeDraft !== null &&
                scopeDraft.agentName === agentName &&
                scopeDraft.id !== filledDraftId
                  ? {
                      text: scopeDraft.text,
                      onFilled: () => {
                        setFilledDraftId(scopeDraft.id);
                      },
                    }
                  : null
              }
              onAgentChange={(nextAgentName) => {
                setSelection({ agentsPath, requestId, agentName: nextAgentName });
              }}
              onClose={onClose}
            />
          </Suspense>
        </div>
      ) : (
        <>
          <AgentDrawerHeader start={null} fullWidth={screen !== "narrow-phone"} onClose={onClose} />
          <PaneMessage tone="muted">Agents are unavailable on this page.</PaneMessage>
        </>
      )}
    </SideDrawer>
  );
}
