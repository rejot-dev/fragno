import {
  backofficeContextScopesEqual,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";
import { ClientOnly } from "@leyway/design-system/client-only";
import { sidebarNavigationWidth } from "@leyway/design-system/navigation/sidebar-navigation-width";
import { onScreenKeyboardCoversPage } from "@leyway/design-system/overlays/on-screen-keyboard";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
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
import type { OnboardingGuideStep } from "@/fragno/onboarding/contracts";
import { assistantRequest } from "@/routes/backoffice/agents/assistant-request";
import { piAgentsPath } from "@/routes/backoffice/agents/path";
import { isBackofficeSystemAdministrator } from "@/routes/backoffice/scope-labels";

import { assistantAgentPath } from "./agent-chat-data";
import {
  AgentDrawer,
  preloadAgentDrawer,
  preloadAgentDrawerWhenIdle,
  type AgentDrawerAssistant,
} from "./agent-drawer";
import { agentDrawerFitsBesidePage, type AgentDrawerScreen } from "./agent-drawer-sizes";
import { AGENT_BESIDE_PHONE_QUERY, AskAgentContext, type AgentDraft } from "./ask-agent";
import { BackofficeClsDebugger } from "./cls-debugger";
import { CurrentBackofficeProvider } from "./current-context";
import type { CurrentBackofficeContext } from "./current-context-state";
import { GlobalHotkeysProvider, useGlobalHotkey } from "./global-hotkeys";
import { OpenAgentDrawerContext } from "./open-agent-drawer";
import { PageBanners } from "./page-banners";
import type { PageScope } from "./page-scope";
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
  /** The question the person's assistant asks to finish their onboarding; null once it is done. */
  onboardingGuide: OnboardingGuideStep | null;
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
      // Only administrators may open System.
      case "system":
        return me && isBackofficeSystemAdministrator(me.user) ? scope : null;
      // Their pages name them by slugs, or another owner's, which this page does not know.
      case "project":
      case "app":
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

/**
 * Where each screen keeps whether the reader left the assistant open or closed, as it was left.
 * Until the reader chooses, desktops and phones open it when it fits beside the page, so it never
 * covers the page unasked. Narrower phones, where it always covers the page, start with it closed
 * and keep nothing.
 */
const AGENT_BESIDE_PHONE_CLOSED_STORAGE_KEY = "backoffice:phone-agent-closed";

const AGENT_DRAWER_CLOSED_STORAGE_KEYS: Record<AgentDrawerScreen, string | null> = {
  desktop: "backoffice:agent-drawer-closed",
  phone: AGENT_BESIDE_PHONE_CLOSED_STORAGE_KEY,
  "narrow-phone": null,
};

/** Whether the reader left the assistant closed; null until they chose, or without storage. */
function readStoredAgentDrawerClosed(key: string): boolean | null {
  try {
    const stored = window.localStorage.getItem(key);
    return stored === null ? null : stored === "true";
  } catch {
    return null;
  }
}

function storeAgentDrawerClosed(key: string, closed: boolean) {
  try {
    window.localStorage.setItem(key, String(closed));
  } catch {
    // Remembering the assistant is optional when storage is unavailable.
  }
}

/** Whether the media query matches; `assumed` on the server and in the hydrating render. */
function useMediaQuery(query: string, assumed: boolean): boolean {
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
    () => assumed,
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
  onboardingGuide,
  resolvedScope,
  administeredMember,
  accessTokenExpiresAt,
  projectList,
  scopeProbe,
  sitesDomain,
  isLoading,
}: BackofficeShellProps) {
  // The assistant starts open, on a desktop until the screen is known, so it is there from the first
  // paint; once mounted, the screen's own choice closes it where the reader left it closed.
  const [agentDrawerOpen, setAgentDrawerOpen] = useState(true);
  const [agentDraft, setAgentDraft] = useState<AgentDraft | null>(null);
  const agentBesidePhone = useMediaQuery(AGENT_BESIDE_PHONE_QUERY, false);
  const desktop = useMediaQuery(DESKTOP_QUERY, true);
  const agentDrawerScreen: AgentDrawerScreen = agentBesidePhone
    ? "phone"
    : desktop
      ? "desktop"
      : "narrow-phone";
  const agentDrawerClosedKey = AGENT_DRAWER_CLOSED_STORAGE_KEYS[agentDrawerScreen];
  // The drawer always holds the person's own assistant, whichever scope the page is in.
  const personalScope = me?.user.personalScope ?? null;
  const assistant = useMemo(
    (): AgentDrawerAssistant | null =>
      me && personalScope
        ? {
            personalScope,
            agentPath: assistantAgentPath(
              piAgentsPath(backofficeRouteScopeFromResolvedScope(personalScope)),
            ),
            resolveScope: resolveScopeFor(me, personalScope),
            sitesDomain,
            guide:
              onboardingGuide === null ? null : { step: onboardingGuide, personName: me.user.name },
          }
        : null,
    [me, personalScope, sitesDomain, onboardingGuide],
  );
  const drawerAgentPath = assistant?.agentPath ?? null;
  // The assistant the drawer's conversation already read its data for: it stays mounted while
  // closed, so reaching for it again reads nothing.
  const drawerReadAgentPathRef = useRef<string | null>(null);
  useEffect(() => {
    if (agentDrawerOpen) {
      drawerReadAgentPathRef.current = drawerAgentPath;
    }
  }, [agentDrawerOpen, drawerAgentPath]);
  const reachAgentDrawer = useCallback(() => {
    preloadAgentDrawer(drawerAgentPath === drawerReadAgentPathRef.current ? null : drawerAgentPath);
  }, [drawerAgentPath]);
  const hasAssistant = assistant !== null;
  useEffect(() => (hasAssistant ? preloadAgentDrawerWhenIdle() : undefined), [hasAssistant]);
  // Every way of opening or closing the assistant goes through here, so the screen keeps it.
  const changeAgentDrawerOpen = useCallback(
    (open: boolean) => {
      if (open) {
        reachAgentDrawer();
      }
      setAgentDrawerOpen(open);
      if (agentDrawerClosedKey !== null) {
        storeAgentDrawerClosed(agentDrawerClosedKey, !open);
      }
    },
    [agentDrawerClosedKey, reachAgentDrawer],
  );
  const showAgent = useCallback(() => {
    if (assistant === null) {
      return;
    }
    changeAgentDrawerOpen(true);
  }, [assistant, changeAgentDrawerOpen]);
  const [agentWorkGivenAt, setAgentWorkGivenAt] = useState<number | null>(null);
  const openAgentDrawer = useMemo(
    () =>
      assistant && {
        personalScope: assistant.personalScope,
        open: () => {
          setAgentWorkGivenAt(Date.now());
          showAgent();
        },
        write: () => {
          showAgent();
          setAgentDraft((current) => ({ id: (current?.id ?? 0) + 1, text: null, highlight: true }));
        },
      },
    [assistant, showAgent],
  );
  const askAgent = useCallback(
    (request: string, scope: BackofficeScopeSelection) => {
      if (assistant === null) {
        return;
      }
      showAgent();
      const text = assistantRequest({
        personalScope: assistant.personalScope,
        pageScope: backofficeRuntimeScopeFromResolvedScope(scope),
        pageLabel: scope.label,
        request,
      });
      setAgentDraft((current) => ({ id: (current?.id ?? 0) + 1, text, highlight: true }));
    },
    [assistant, showAgent],
  );
  const sections = useBackofficeSections(resolvedScope, me);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const sidebarRail = useMediaQuery(SIDEBAR_RAIL_QUERY, false);
  // What the drawer covers at its full width is inert meanwhile: the page and the top bar but for
  // its part above the sidebar, and on phones, which have no sidebar beside it, their chrome too.
  const [agentCoversPage, setAgentCoversPage] = useState(false);
  const toggleAgentDrawer = () => {
    changeAgentDrawerOpen(!agentDrawerOpen);
  };
  const sidebarShownCollapsed = sidebarCollapsed || sidebarRail;
  const sidebarRestoredRef = useRef(false);
  const [sidebarRestoring, setSidebarRestoring] = useState(true);
  const shellRef = useRef<HTMLDivElement>(null);
  useKeyboardClosingMark(shellRef);
  const terminalScope = useMemo(
    () =>
      resolvedScope
        ? backofficeTerminalScopeSelection(resolvedScope, me, administeredMember)
        : null,
    [resolvedScope, me, administeredMember],
  );
  // The scope the page shows, which the assistant's messages name so it works there by default.
  const pageScope = useMemo(
    (): PageScope | null =>
      terminalScope && {
        scope: backofficeRuntimeScopeFromResolvedScope(terminalScope),
        label: terminalScope.label,
      },
    [terminalScope],
  );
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
  // The assistant shows as the screen last left it, once the screen is known after mount, so the
  // server and the first client render agree; the shell keeps transitions off until it has
  // painted, so it closes in place rather than sliding shut on every load. Narrow phones, where it
  // covers the page, start with it closed.
  useEffect(() => {
    if (agentDrawerClosedKey === null) {
      setAgentDrawerOpen(false);
      return;
    }
    const closed = readStoredAgentDrawerClosed(agentDrawerClosedKey);
    const open =
      closed === null
        ? agentDrawerFitsBesidePage(
            agentDrawerScreen,
            desktop ? sidebarNavigationWidth(sidebarShownCollapsed) : "0px",
          )
        : !closed;
    if (open) {
      reachAgentDrawer();
    }
    setAgentDrawerOpen(open);
    // Restored when the screen changes, not as the sidebar collapses on it.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [agentDrawerClosedKey]);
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
      storeAgentDrawerClosed(AGENT_BESIDE_PHONE_CLOSED_STORAGE_KEY, false);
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
      // Opened from the keyboard to write: the composer takes focus, without the highlight that
      // calls a reader who clicked elsewhere.
      if (!agentDrawerOpen) {
        setAgentDraft((current) => ({ id: (current?.id ?? 0) + 1, text: null, highlight: false }));
      }
      changeAgentDrawerOpen(!agentDrawerOpen);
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
        <BackofficeTopBar
          me={me}
          resolvedScope={resolvedScope}
          administeredMember={administeredMember}
          projectList={projectList}
          scopeProbe={scopeProbe}
          isLoading={isLoading}
          sidebarCollapsed={sidebarShownCollapsed}
          coveredByAgent={agentCoversPage}
          agentDrawer={{
            assistant,
            open: agentDrawerOpen,
            onToggle: toggleAgentDrawer,
            onReach: reachAgentDrawer,
          }}
        />
        <div className="flex min-w-0 flex-1">
          {/* Phones reach sections through the tab bar instead. */}
          <div className="hidden desktop:contents">
            <BackofficeSidebarNav
              sections={sections}
              feedbackScope={resolvedScope}
              collapsed={sidebarShownCollapsed}
              onCollapsedChange={sidebarRail ? null : setSidebarCollapsed}
            />
          </div>
          <main inert={agentCoversPage} className="relative z-10 flex min-w-0 flex-1 flex-col">
            <PageBanners
              me={me}
              resolvedScope={resolvedScope}
              administeredMember={administeredMember}
            />
            <OpenAgentDrawerContext value={openAgentDrawer}>
              <div className="flex min-w-0 flex-1 flex-col">
                <AskAgentContext.Provider value={askAgent}>{children}</AskAgentContext.Provider>
              </div>
            </OpenAgentDrawerContext>
          </main>
        </div>
        <BackofficePhoneTabBar
          sections={sections}
          agentBeside={agentBesidePhone}
          assistant={assistant}
          agentDrawerOpen={agentDrawerOpen}
          onAgentDrawerToggle={toggleAgentDrawer}
          onAgentDrawerReach={reachAgentDrawer}
          me={me}
          isLoading={isLoading ?? false}
        />
      </div>
      <AgentDrawer
        open={agentDrawerOpen}
        screen={agentDrawerScreen}
        draft={agentDraft}
        halfScreenRequest={agentHalfScreenRequest}
        fullWidthInset={desktop ? sidebarNavigationWidth(sidebarShownCollapsed) : "0px"}
        onCoverPageChange={setAgentCoversPage}
        assistant={assistant}
        pageScope={pageScope}
        workGivenAt={agentWorkGivenAt}
        onClose={() => {
          changeAgentDrawerOpen(false);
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
