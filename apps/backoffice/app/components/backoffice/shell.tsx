import {
  backofficeContextScopesEqual,
  type BackofficeContextScope,
} from "@fragno-dev/backoffice-api/v0/shared/scope";
import { ClientOnly } from "@fragno-private/design-system/client-only";
import { sidebarNavigationWidth } from "@fragno-private/design-system/navigation/sidebar-navigation-width";
import { onScreenKeyboardCoversPage } from "@fragno-private/design-system/overlays/on-screen-keyboard";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";

import {
  backofficeRouteScopeFromResolvedScope,
  backofficeRuntimeScopeFromResolvedScope,
  type BackofficeNamedProject,
  type BackofficeResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { scheduleBackofficeTokenRefresh } from "@/fragno/auth/browser-auth.client";
import type { AdministeredMember, BackofficeMeData } from "@/fragno/auth/contracts";
import type { AutomationProjectList } from "@/fragno/automation/project-list";
import { piAgentsPath } from "@/routes/backoffice/agents/path";

import { AgentDrawer } from "./agent-drawer";
import {
  AGENT_BESIDE_PHONE_QUERY,
  AskAgentContext,
  type AgentDraft,
  type AgentRequest,
} from "./ask-agent";
import { BackofficeClsDebugger } from "./cls-debugger";
import { CurrentBackofficeProvider } from "./current-context";
import type { CurrentBackofficeContext } from "./current-context-state";
import { GlobalHotkeysProvider, useGlobalHotkey } from "./global-hotkeys";
import { MemberWorkspaceBanner } from "./member-workspace-banner";
import { OpenAgentDrawerContext } from "./open-agent-drawer";
import { BackofficePhoneHeader, BackofficePhoneTabBar } from "./phone-chrome";
import type { ScopeProbe } from "./scope-probe";
import { BackofficeSidebarNav, useBackofficeSections } from "./sidebar-nav";
import { BackofficeTopBar } from "./top-bar";

// The terminal renders only in browsers, so the server imports none of it.
const QuakeTerminal = lazy(async () => ({
  default: (await import("./quake-terminal")).QuakeTerminal,
}));

type BackofficeShellResolvedScope = BackofficeResolvedScope<
  BackofficeMeData["organizations"][number]["organization"],
  BackofficeNamedProject
>;

type BackofficeShellProps = {
  children: ReactNode;
  me: BackofficeMeData | null;
  resolvedScope: BackofficeShellResolvedScope | null;
  administeredMember: AdministeredMember | null;
  accessTokenExpiresAt: string | null;
  automationReplicaSource: CurrentBackofficeContext["automationReplicaSource"] | null;
  /** The project owner's projects, streamed in after the page; null without a project owner. */
  projectList: Promise<AutomationProjectList> | null;
  /** Streamed after the page; null where the layout's loader did not run. */
  scopeProbe: Promise<ScopeProbe> | null;
  sitesDomain: string | null;
  isLoading?: boolean;
};

function backofficeTerminalScopeSelection(
  scope: BackofficeShellResolvedScope,
  me: BackofficeMeData | null,
  administeredMember: AdministeredMember | null,
): BackofficeScopeSelection {
  switch (scope.kind) {
    case "system":
      return { ...scope, label: "System" };
    case "org":
      return { ...scope, label: scope.organization.name };
    case "project":
      return {
        ...scope,
        label: `${backofficeTerminalScopeSelection(scope.owner, me, administeredMember).label} / ${scope.project.name}`,
      };
    case "user":
      return {
        ...scope,
        label:
          me?.user.id === scope.userId
            ? (me.user.email ?? scope.userId)
            : administeredMember?.userId === scope.userId
              ? administeredMember.email
              : scope.userId,
      };
    case "app":
      return {
        ...scope,
        label: `${backofficeTerminalScopeSelection(scope.owner, me, administeredMember).label} / ${scope.appId}`,
      };
  }

  scope satisfies never;
  throw new Error("Backoffice terminal scope selection received an unsupported scope kind.");
}

/** The scopes this page can link to; see `CurrentBackofficeContext.resolveScope`. */
function resolveScopeFor(
  me: BackofficeMeData | null,
  current: BackofficeShellResolvedScope,
): CurrentBackofficeContext["resolveScope"] {
  return (scope: BackofficeContextScope) => {
    if (backofficeContextScopesEqual(scope, backofficeRuntimeScopeFromResolvedScope(current))) {
      return current;
    }
    switch (scope.kind) {
      case "org": {
        const membership = me?.organizations.find(
          ({ organization }) => organization.id === scope.orgId,
        );
        return membership ? { kind: "org", organization: membership.organization } : null;
      }
      case "user":
        // Personal scopes are named by user ID, which the scope carries.
        return scope;
      // Their pages name them by slugs, or another owner's, which this page does not know.
      case "project":
      case "app":
      case "system":
        return null;
    }
    scope satisfies never;
    throw new Error("Backoffice scope resolution received an unsupported scope kind.");
  };
}

export function BackofficeShell(props: BackofficeShellProps) {
  const shell = (
    <GlobalHotkeysProvider>
      <BackofficeShellFrame {...props} />
    </GlobalHotkeysProvider>
  );
  const currentContext =
    props.resolvedScope && props.automationReplicaSource
      ? {
          resolvedScope: props.resolvedScope,
          automationReplicaSource: props.automationReplicaSource,
          resolveScope: resolveScopeFor(props.me, props.resolvedScope),
          sitesDomain: props.sitesDomain,
        }
      : null;
  return currentContext ? (
    <CurrentBackofficeProvider value={currentContext}>{shell}</CurrentBackofficeProvider>
  ) : (
    shell
  );
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = "backoffice:sidebar-collapsed";

function readStoredSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

// Below this the sidebar is a rail of icons whatever was saved, so pages keep their room.
const SIDEBAR_RAIL_QUERY = "(width < 960px)";

// The `desktop` variant in app.css.
const DESKTOP_QUERY =
  "((width >= 40rem) and (not (pointer: coarse))), ((width >= 720px) and (min-device-width: 744px) and (min-device-height: 744px))";

// Such phones open the agent until it is closed there; desktops start with it closed.
const PHONE_AGENT_CLOSED_STORAGE_KEY = "backoffice:phone-agent-closed";

function readStoredPhoneAgentClosed(): boolean {
  try {
    return window.localStorage.getItem(PHONE_AGENT_CLOSED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function storePhoneAgentClosed(closed: boolean) {
  try {
    window.localStorage.setItem(PHONE_AGENT_CLOSED_STORAGE_KEY, String(closed));
  } catch {
    // Remembering the agent is optional when storage is unavailable.
  }
}

/** Whether the media query matches; false on the server and in the hydrating render. */
function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => {
        list.removeEventListener("change", onChange);
      };
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/**
 * Marks the shell with data-keyboard-closing from when a field loses the focus until the on-screen
 * keyboard has gone, so the tab bar, which phones hide for the keyboard (app.css), returns after
 * it. A tap on a button beside the field, such as Send, takes the focus before its click lands;
 * the tab bar returning in between moves the button, and Safari drops the click.
 */
function useKeyboardClosingMark(shellRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const shell = shellRef.current;
    // Undefined rather than null where the browser lacks it, such as in happy-dom.
    const viewport = window.visualViewport as VisualViewport | null | undefined;
    if (shell === null || !viewport) {
      return undefined;
    }
    // Set on the element rather than through state: a render would come after the click.
    const markClosing = () => {
      if (onScreenKeyboardCoversPage(viewport)) {
        shell.setAttribute("data-keyboard-closing", "");
      }
    };
    const unmarkOnceClosed = () => {
      if (!onScreenKeyboardCoversPage(viewport)) {
        shell.removeAttribute("data-keyboard-closing");
      }
    };
    document.addEventListener("focusout", markClosing);
    viewport.addEventListener("resize", unmarkOnceClosed);
    return () => {
      document.removeEventListener("focusout", markClosing);
      viewport.removeEventListener("resize", unmarkOnceClosed);
      shell.removeAttribute("data-keyboard-closing");
    };
  }, [shellRef]);
}

function BackofficeShellFrame({
  children,
  me,
  resolvedScope,
  administeredMember,
  accessTokenExpiresAt,
  automationReplicaSource,
  projectList,
  scopeProbe,
  isLoading,
}: BackofficeShellProps) {
  const [agentDrawerOpen, setAgentDrawerOpen] = useState(false);
  const [agentRequest, setAgentRequest] = useState<AgentRequest | null>(null);
  const [agentDraft, setAgentDraft] = useState<AgentDraft | null>(null);
  const agentsPath = resolvedScope
    ? piAgentsPath(backofficeRouteScopeFromResolvedScope(resolvedScope))
    : null;
  const showAgent = useCallback(
    (agentName: string) => {
      if (agentsPath === null) {
        return;
      }
      setAgentRequest((current) => ({ id: (current?.id ?? 0) + 1, agentsPath, agentName }));
      setAgentDrawerOpen(true);
    },
    [agentsPath],
  );
  const askAgent = useCallback(
    ({ agentName, text }: { agentName: string; text: string }) => {
      if (agentsPath === null) {
        return;
      }
      showAgent(agentName);
      setAgentDraft((current) => ({ id: (current?.id ?? 0) + 1, agentsPath, agentName, text }));
    },
    [agentsPath, showAgent],
  );
  const sections = useBackofficeSections(resolvedScope, me);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const sidebarRail = useMediaQuery(SIDEBAR_RAIL_QUERY);
  const agentBesidePhone = useMediaQuery(AGENT_BESIDE_PHONE_QUERY);
  const desktop = useMediaQuery(DESKTOP_QUERY);
  // What the drawer covers at its full width is inert meanwhile: the page and the top bar, and on
  // phones, which have no sidebar beside it, their chrome too.
  const [agentCoversPage, setAgentCoversPage] = useState(false);
  const toggleAgentDrawer = () => {
    if (agentBesidePhone) {
      storePhoneAgentClosed(agentDrawerOpen);
    }
    setAgentDrawerOpen(!agentDrawerOpen);
  };
  const sidebarShownCollapsed = sidebarCollapsed || sidebarRail;
  const sidebarRestoredRef = useRef(false);
  const [sidebarRestoring, setSidebarRestoring] = useState(true);
  const shellRef = useRef<HTMLDivElement>(null);
  useKeyboardClosingMark(shellRef);
  const terminalScope = resolvedScope
    ? backofficeTerminalScopeSelection(resolvedScope, me, administeredMember)
    : null;
  useEffect(() => {
    if (!accessTokenExpiresAt) {
      return undefined;
    }
    return scheduleBackofficeTokenRefresh(accessTokenExpiresAt, () => {
      window.location.replace("/backoffice/login");
    });
  }, [accessTokenExpiresAt]);
  // Restored after mount so the server and the first client render agree; saved on every change
  // after that.
  useEffect(() => {
    if (!sidebarRestoredRef.current) {
      sidebarRestoredRef.current = true;
      if (readStoredSidebarCollapsed()) {
        setSidebarCollapsed(true);
      }
      return;
    }
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(sidebarCollapsed));
    } catch {
      // Remembering the sidebar is optional when storage is unavailable.
    }
  }, [sidebarCollapsed]);
  // Phones with room for the agent open it on load until it is closed there.
  useEffect(() => {
    if (agentBesidePhone && !readStoredPhoneAgentClosed()) {
      setAgentDrawerOpen(true);
    }
  }, [agentBesidePhone]);
  // A phone that unfolds, or turns, to make the room opens the agent over half the screen, whether
  // or not it was closed, beside the page in the other half: on a foldable, either side of the fold.
  // Only a change of the screen counts, so a page load keeps the width the reader left.
  const [agentHalfScreenRequest, setAgentHalfScreenRequest] = useState<number | null>(null);
  useEffect(() => {
    const list = window.matchMedia(AGENT_BESIDE_PHONE_QUERY);
    const openOverHalf = (event: MediaQueryListEvent) => {
      if (!event.matches) {
        return;
      }
      storePhoneAgentClosed(false);
      setAgentDrawerOpen(true);
      setAgentHalfScreenRequest((current) => (current ?? 0) + 1);
    };
    list.addEventListener("change", openOverHalf);
    return () => {
      list.removeEventListener("change", openOverHalf);
    };
  }, []);
  // Transitions stay off until a frame has painted the restored sidebar, so a saved collapse
  // snaps into place instead of replaying its animation on load.
  useEffect(() => {
    let paintedFrame = 0;
    const restoredFrame = requestAnimationFrame(() => {
      paintedFrame = requestAnimationFrame(() => {
        setSidebarRestoring(false);
      });
    });
    return () => {
      cancelAnimationFrame(restoredFrame);
      cancelAnimationFrame(paintedFrame);
    };
  }, []);
  useGlobalHotkey({
    id: "toggle-sidebar",
    key: "b",
    code: "KeyB",
    modifiers: { primary: true },
    handler() {
      if (!sidebarRail) {
        setSidebarCollapsed((collapsed) => !collapsed);
      }
    },
  });
  useGlobalHotkey({
    id: "toggle-agent-drawer",
    key: "i",
    modifiers: { primary: true },
    handler() {
      setAgentDrawerOpen((open) => !open);
    },
  });

  return (
    <div
      ref={shellRef}
      data-backoffice-root
      data-backoffice-shell
      data-sidebar-restoring={sidebarRestoring || undefined}
      className="relative isolate flex min-h-dvh bg-[var(--bo-bg)] text-[var(--bo-fg)]"
    >
      <BackofficeClsDebugger />
      <div inert={agentCoversPage && !desktop} className="relative flex min-w-0 flex-1 flex-col">
        <div className="bo-grid-backdrop pointer-events-none absolute inset-0" />
        <BackofficePhoneHeader
          sections={sections}
          me={me}
          resolvedScope={resolvedScope}
          administeredMember={administeredMember}
          projectList={projectList}
          scopeProbe={scopeProbe}
          isLoading={isLoading ?? false}
        />
        <div inert={agentCoversPage} className="contents">
          <BackofficeTopBar
            me={me}
            resolvedScope={resolvedScope}
            administeredMember={administeredMember}
            projectList={projectList}
            scopeProbe={scopeProbe}
            isLoading={isLoading}
            sidebarCollapsed={sidebarShownCollapsed}
            agentDrawerOpen={agentDrawerOpen}
            onAgentDrawerToggle={toggleAgentDrawer}
          />
        </div>
        <div className="flex min-w-0 flex-1">
          {/* Phones reach sections through the tab bar instead. */}
          <div className="hidden desktop:contents">
            <BackofficeSidebarNav
              sections={sections}
              collapsed={sidebarShownCollapsed}
              onCollapsedChange={sidebarRail ? null : setSidebarCollapsed}
            />
          </div>
          <main inert={agentCoversPage} className="relative z-10 flex min-w-0 flex-1 flex-col">
            <MemberWorkspaceBanner
              me={me}
              resolvedScope={resolvedScope}
              administeredMember={administeredMember}
            />
            <OpenAgentDrawerContext value={showAgent}>
              <div className="flex min-w-0 flex-1 flex-col">
                <AskAgentContext.Provider value={askAgent}>{children}</AskAgentContext.Provider>
              </div>
            </OpenAgentDrawerContext>
          </main>
        </div>
        <BackofficePhoneTabBar
          sections={sections}
          agentBeside={agentBesidePhone}
          agentDrawerOpen={agentDrawerOpen}
          onAgentDrawerToggle={toggleAgentDrawer}
          me={me}
          isLoading={isLoading ?? false}
        />
      </div>
      <AgentDrawer
        open={agentDrawerOpen}
        screen={agentBesidePhone ? "phone" : desktop ? "desktop" : "narrow-phone"}
        request={agentRequest}
        draft={agentDraft}
        halfScreenRequest={agentHalfScreenRequest}
        fullWidthInset={desktop ? sidebarNavigationWidth(sidebarShownCollapsed) : "0px"}
        onCoverPageChange={setAgentCoversPage}
        // Agents read their directory from the scope's Automations replica.
        resolvedScope={automationReplicaSource ? resolvedScope : null}
        onClose={() => {
          if (agentBesidePhone) {
            storePhoneAgentClosed(true);
          }
          setAgentDrawerOpen(false);
        }}
      />
      {terminalScope ? (
        <ClientOnly>
          <Suspense fallback={null}>
            <QuakeTerminal pageScope={terminalScope} me={me} />
          </Suspense>
        </ClientOnly>
      ) : null}
    </div>
  );
}
