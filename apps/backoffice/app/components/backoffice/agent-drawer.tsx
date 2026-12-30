import type { BackofficeUserContextScope } from "@leyway/api/v0/shared/scope";
import {
  focusChatComposer,
  highlightChatComposer,
} from "@leyway/design-system/agents/chat-composer";
import { ClientOnly } from "@leyway/design-system/client-only";
import { PaneMessage, PaneSpinner } from "@leyway/design-system/feedback/pane-message";
import { SideDrawer } from "@leyway/design-system/overlays/side-drawer";
import { lazy, Suspense, useRef, useState, type ComponentProps } from "react";
import { useLocation } from "react-router";

import { prefetchAgentChatData } from "./agent-chat-data";
import { AgentDrawerHeader } from "./agent-drawer-header";
import { AGENT_DRAWER_SIZES, type AgentDrawerScreen } from "./agent-drawer-sizes";
import type { AgentDraft } from "./ask-agent";
import type { OnboardingGuide } from "./assistant-guide";
import type { CurrentBackofficeContext } from "./current-context-state";
import type { PageScope } from "./page-scope";

/**
 * The person's own assistant, in their personal scope, which the drawer shows on every page: it
 * reaches the other scopes the person can, so switching scopes keeps the conversation.
 */
export type AgentDrawerAssistant = {
  personalScope: BackofficeUserContextScope;
  /** The assistant's agent path, under the personal scope's agents. */
  agentPath: string;
  /** Names the scopes the assistant's work ran in, for links and files. */
  resolveScope: CurrentBackofficeContext["resolveScope"];
  sitesDomain: string | null;
  /** The question the assistant asks to finish the person's onboarding, if any, and whom it greets. */
  guide: OnboardingGuide | null;
};

export const AGENT_DRAWER_ID = "agent-drawer";

// The conversation is imported on its own, and only in the browser: the server, which renders the
// drawer open, draws its loading state, and never loads the chat.
type AgentDrawerScopeComponent = typeof import("./agent-chat").AgentDrawerScope;
// Once imported, the chat renders directly: a lazy component suspends on its first render even
// when its code is loaded, and React then holds the fallback for a few hundred milliseconds.
let loadedAgentDrawerScope: AgentDrawerScopeComponent | null = null;
const loadAgentDrawerScope = async () => {
  const { AgentDrawerScope } = await import("./agent-chat");
  loadedAgentDrawerScope = AgentDrawerScope;
  return AgentDrawerScope;
};
const LazyAgentDrawerScope = lazy(async () => ({ default: await loadAgentDrawerScope() }));

/**
 * The chat, directly when its code is loaded, or once it is. Chosen as it mounts, so a chat that
 * mounted lazily is never remounted, which would drop its conversation, when the code arrives.
 */
function AgentDrawerScope(props: ComponentProps<AgentDrawerScopeComponent>) {
  const [Scope] = useState(() => loadedAgentDrawerScope ?? LazyAgentDrawerScope);
  return <Scope {...props} />;
}

// Without `requestIdleCallback`, as in Safari, the code loads this long after the page mounts.
const IDLE_FALLBACK_DELAY_MS = 3_000;

/**
 * Loads the conversation's code once the page is idle, so opening the drawer rarely waits for it.
 * Its ~1 MB of chat, Markdown, and diagram code would otherwise compete with the page's first
 * interactions. Returns what cancels it.
 */
export function preloadAgentDrawerWhenIdle(): () => void {
  const load = () => {
    void loadAgentDrawerScope();
  };
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(load);
    return () => {
      cancelIdleCallback(id);
    };
  }
  const timer = setTimeout(load, IDLE_FALLBACK_DELAY_MS);
  return () => {
    clearTimeout(timer);
  };
}

/**
 * Starts loading the conversation when the user reaches for the drawer, its code and the chat data
 * of the assistant at `agentPath`, which would otherwise be read only once the code runs. Null
 * reads no data: where the shell knows no person, or where the drawer already read it.
 */
export function preloadAgentDrawer(agentPath: string | null) {
  void loadAgentDrawerScope();
  if (agentPath !== null) {
    prefetchAgentChatData(agentPath, Date.now());
  }
}

/** A conversation with the person's assistant beside every page. */
export function AgentDrawer({
  open,
  screen,
  draft,
  halfScreenRequest,
  fullWidthInset,
  onCoverPageChange,
  assistant,
  pageScope,
  workGivenAt,
  onClose,
}: {
  open: boolean;
  screen: AgentDrawerScreen;
  /** What a page last asked the assistant, for its composer. */
  draft: AgentDraft | null;
  /** Changes with each request to open over half the screen; null until the first. */
  halfScreenRequest: number | null;
  /** What the drawer leaves uncovered at its full width: the sidebar, where there is one. */
  fullWidthInset: string;
  /** Called as the drawer starts and stops covering the page, which is inert meanwhile. */
  onCoverPageChange: (covers: boolean) => void;
  /** Null where the shell knows no person, such as on an error page. */
  assistant: AgentDrawerAssistant | null;
  /** The scope of the page beside the drawer, which messages name; null without one. */
  pageScope: PageScope | null;
  /**
   * When a page last gave the assistant work and opened the drawer, such as Connect handing it a
   * setup; null until one does. The drawer may already show the assistant's first turn, so it
   * looks again for the conversation the work started.
   */
  workGivenAt: number | null;
  onClose: () => void;
}) {
  const [filledDraftId, setFilledDraftId] = useState<number | null>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const loading = (
    <>
      <AgentDrawerHeader
        assistant={assistant}
        fullWidth={screen !== "narrow-phone"}
        onClose={onClose}
      />
      <PaneSpinner label="Loading agent" />
    </>
  );

  return (
    <SideDrawer
      id={AGENT_DRAWER_ID}
      label="Agent conversation"
      open={open}
      defaultWidth={AGENT_DRAWER_SIZES[screen].defaultWidth}
      storageKey={AGENT_DRAWER_SIZES[screen].storageKey}
      halfScreenRequest={halfScreenRequest}
      page={pathname}
      fullWidthInset={fullWidthInset}
      onCoverPageChange={onCoverPageChange}
    >
      {assistant === null ? (
        <>
          <AgentDrawerHeader
            assistant={assistant}
            fullWidth={screen !== "narrow-phone"}
            onClose={onClose}
          />
          <PaneMessage tone="muted">Agents are unavailable on this page.</PaneMessage>
        </>
      ) : (
        <ClientOnly fallback={loading}>
          <div ref={conversationRef} className="flex min-h-0 flex-1 flex-col">
            <Suspense fallback={loading}>
              <AgentDrawerScope
                open={open}
                assistant={assistant}
                pageScope={pageScope}
                workGivenAt={workGivenAt}
                screen={screen}
                draft={
                  draft !== null && draft.id !== filledDraftId
                    ? {
                        text: draft.text,
                        onFilled: () => {
                          setFilledDraftId(draft.id);
                          // The composer that filled it is on screen, and holds the text from the
                          // next frame on.
                          requestAnimationFrame(() => {
                            if (conversationRef.current === null) {
                              return;
                            }
                            if (draft.highlight) {
                              highlightChatComposer(conversationRef.current);
                            } else {
                              focusChatComposer(conversationRef.current);
                            }
                          });
                        },
                      }
                    : null
                }
                onClose={onClose}
              />
            </Suspense>
          </div>
        </ClientOnly>
      )}
    </SideDrawer>
  );
}
