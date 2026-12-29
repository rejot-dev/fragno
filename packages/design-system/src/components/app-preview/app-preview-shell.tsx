import { type ReactNode, useEffect, useRef } from "react";

import { ChatComposerAttachButton } from "../agents/chat-attachment";
import {
  ChatComposer,
  ChatComposerActionMenu,
  ChatComposerButton,
  ChatComposerDictationButton,
  ChatComposerModelMenu,
  ChatComposerSplit,
  ChatComposerToolbar,
  chatComposerInputClassName,
} from "../agents/chat-composer";
import { ChatStartPanel, ChatStartSuggestions } from "../agents/chat-start";
import { ChatColumn, ChatThread, ChatViewport, ChatViewportFooter } from "../agents/chat-thread";
import { ContextUsageMeter } from "../agents/context-usage-meter";
import { AssistantFace, DEFAULT_ASSISTANT_TINT } from "../brand/assistant-face";
import { BarButton } from "../controls/bar-button";
import { IconButton } from "../controls/button";
import {
  SelectorMenu,
  SelectorMenuPopup,
  SelectorMenuStill,
  type SelectorMenuTile,
  SelectorMenuTrigger,
} from "../controls/selector-menu";
import { Icon } from "../icon";
import type { NavigationIconName, NavigationItem } from "../navigation/navigation-item";
import { SidebarNavigationButton, SidebarNavigationItem } from "../navigation/navigation-item";
import { BackofficeTabHeader, backofficePageColumnClassName } from "../navigation/tab-header";
import { SideDrawerHeader } from "../overlays/side-drawer";

// The shell renders at a fixed desktop size inside ScreenFrame, which scales it to its screen, so
// its layout never follows the visitor's viewport: no responsive variants below.

// The app's sections, as Backoffice's sidebar lists them (components/backoffice/sidebar-nav.tsx).
const NAVIGATION = [
  { label: "Dashboard", to: "/backoffice/dashboard", icon: "grid" },
  { label: "Integrations", to: "/backoffice/integrations", icon: "integrations" },
  { label: "Agents", to: "/backoffice/agents", icon: "agents" },
  { label: "Artifacts", to: "/backoffice/artifacts", icon: "layers" },
  { label: "Workflows", to: "/backoffice/workflows", icon: "git-branch" },
  { label: "Marketplace", to: "/backoffice/marketplace", icon: "shopping-bag" },
] as const satisfies readonly Omit<NavigationItem, "active">[];

/** The places about the workspace, in the sidebar's footer: its files and computers, and Settings. */
const RESOURCES = {
  label: "Resources",
  to: "/backoffice/files",
  icon: "server",
} as const satisfies Omit<NavigationItem, "active">;

const SETTINGS = {
  label: "Settings",
  to: "/backoffice/settings",
  icon: "settings",
} as const satisfies Omit<NavigationItem, "active">;

/** Where the person is in the app: one of the sidebar's destinations. */
export type AppPreviewDestination =
  | (typeof NAVIGATION)[number]["label"]
  | typeof RESOURCES.label
  | typeof SETTINGS.label;

export type AppPreviewTab = { label: string; icon: NavigationIconName | null; active: boolean };

/**
 * The top bar's two menus, as the app's scope and project menus show them: what each trigger shows,
 * and the groups each popup lists, built from the selector menu's own parts. `open` names the menu
 * lying open, as when someone has just opened it, and the option the pointer is on, by its label.
 */
export type AppPreviewTopBar = {
  /** `label` names the kind of scope, as "Organization" or "Personal", over its name. */
  scope: { label: string; value: string; tile: SelectorMenuTile; menu: ReactNode };
  /**
   * `value` is the current project, or null outside one. Null without a menu where there are no
   * projects, as in a personal workspace.
   */
  project: { value: string | null; menu: ReactNode } | null;
  open: {
    menu: "scope" | "project";
    pointer: { label: string; pressed: boolean } | null;
  } | null;
};

/** The top bar in the person's own workspace, outside a project. */
export function appPreviewPersonalTopBar(): AppPreviewTopBar {
  return {
    scope: {
      label: "Personal",
      value: "Your workspace",
      tile: { mark: { kind: "icon", icon: "user" }, color: { kind: "primary" } },
      menu: null,
    },
    project: null,
    open: null,
  };
}

/** The top bar in the organization named `name`, the person's first, outside a project. */
export function appPreviewOrganizationTopBar(name: string): AppPreviewTopBar {
  return {
    scope: {
      label: "Organization",
      value: name,
      tile: { mark: { kind: "letter", letter: name.charAt(0) }, color: { kind: "primary" } },
      menu: null,
    },
    project: { value: null, menu: null },
    open: null,
  };
}

/**
 * The agent drawer beside the app: whether it is open, what its composer holds, and its thread.
 * Without a thread, the assistant has had no first turn, so the drawer offers to start one, as the
 * app's does for someone new. `composer` replaces the thread's still composer, which shows
 * `draft`, with one the caller runs; null keeps the still one.
 */
export type AppPreviewDrawer = {
  open: boolean;
  draft: string;
  conversation: ReactNode | null;
  composer: ReactNode | null;
};

/**
 * Where the eye should be. The other side is shaded: the app while the person talks to the agent,
 * the drawer while the app shows what the agent did.
 */
export type AppPreviewFocus = "app" | "drawer" | "none";

/**
 * The Leyway app shell as a picture, for previews: top bar, collapsed sidebar, the page's tabs, the
 * page, and the agent drawer. It draws the app's own components with whatever the caller passes;
 * nothing in it is live. Place it in a ScreenFrame, which renders it at a fixed desktop size.
 * `overlay` lies over everything, as a window the app opens would.
 */
export function AppPreviewShell({
  topBar,
  destination,
  tabs,
  tabsTrailing,
  drawer,
  focus,
  overlay,
  children,
}: {
  topBar: AppPreviewTopBar;
  destination: AppPreviewDestination;
  tabs: readonly AppPreviewTab[];
  /** At the end of the tab row, as the dashboard puts its Add page menu. */
  tabsTrailing: ReactNode;
  drawer: AppPreviewDrawer;
  focus: AppPreviewFocus;
  overlay: ReactNode;
  children: ReactNode;
}) {
  // While a menu is open, the pickers and the menu stay sharp and the rest of the screen blurs, as
  // around a highlight (components.css), but without its ring: the open menu already stands out.
  const picking = topBar.open !== null || undefined;
  return (
    <div className="relative flex h-full bg-[var(--bo-bg)] text-[var(--bo-fg)]">
      <div className="relative flex min-w-0 flex-1 flex-col">
        <TopBar topBar={topBar} picking={picking} drawerOpen={drawer.open} />
        <div className="flex min-h-0 flex-1">
          <Sidebar destination={destination} />
          <main className="flex min-w-0 flex-1 flex-col">
            <BackofficeTabHeader
              trail={[]}
              items={tabs.map((tab) => ({
                id: tab.label,
                icon: tab.icon,
                label: tab.label,
                to: "/backoffice",
                active: tab.active,
              }))}
              ariaLabel={destination}
              trailing={tabsTrailing}
              options={null}
            />
            {/* Bounded like the app's page, so content that scrolls inside itself, such as the
                integration catalog's list, fills the screen rather than its own length. */}
            <div
              className={`${backofficePageColumnClassName} flex min-h-0 flex-1 flex-col gap-space-150 p-pane`}
            >
              {children}
            </div>
          </main>
        </div>
        <Shade shown={focus === "drawer"} />
      </div>
      <AgentDrawer drawer={drawer} shaded={focus === "app"} />
      {overlay}
    </div>
  );
}

function TopBar({
  topBar,
  picking,
  drawerOpen,
}: {
  topBar: AppPreviewTopBar;
  picking: true | undefined;
  drawerOpen: boolean;
}) {
  return (
    <header className="flex h-16 shrink-0 items-stretch border-b border-[color:var(--bo-border)] bg-[color:var(--bo-top-bar-bg)]">
      {/* As wide as the collapsed sidebar below it, as the app's top bar is. */}
      <div
        data-preview-highlight={picking}
        className="flex w-16 items-stretch border-r border-[color:var(--bo-border)]"
      >
        <SelectorMenuStill
          open={topBar.open?.menu === "scope"}
          pointer={topBar.open?.menu === "scope" ? topBar.open.pointer : null}
        >
          <SelectorMenuTrigger
            label={topBar.scope.label}
            value={topBar.scope.value}
            ariaLabel={topBar.scope.label}
            layout={{
              kind: "workspace",
              mark: topBar.scope.tile.mark,
              color: topBar.scope.tile.color,
              collapsed: true,
            }}
          />
          {/* As the app's scope menu opens beside a collapsed sidebar (scope-menu.tsx). */}
          <SelectorMenuPopup
            anchor="pinned"
            side="bottom"
            align="start"
            height="capped"
            width="content"
            className="min-w-[calc(var(--anchor-width)+1px)] rounded-bl-none border-l-0 [--selector-menu-leading:28px]"
          >
            {topBar.scope.menu}
          </SelectorMenuPopup>
        </SelectorMenuStill>
      </div>
      {topBar.project === null ? null : (
        <div
          data-preview-highlight={picking}
          className="flex w-72 items-stretch border-r border-[color:var(--bo-border)]"
        >
          <SelectorMenuStill
            open={topBar.open?.menu === "project"}
            pointer={topBar.open?.menu === "project" ? topBar.open.pointer : null}
          >
            <SelectorMenuTrigger
              label="Project"
              value={topBar.project.value}
              ariaLabel="Project"
              layout={{ kind: "fill" }}
            />
            {/* As the app's project menu opens (project-menu.tsx). */}
            <SelectorMenuPopup
              anchor="pinned"
              side="bottom"
              align="start"
              height="capped"
              width="trigger"
              className="-ml-px min-w-[calc(var(--anchor-width)+2px)]"
            >
              {topBar.project.menu}
            </SelectorMenuPopup>
          </SelectorMenuStill>
        </div>
      )}
      <div className="ml-auto flex shrink-0 items-stretch">
        <div className="flex shrink-0 items-center border-l border-[color:var(--bo-border)]">
          <SelectorMenu onOpenChange={null}>
            <SelectorMenuTrigger
              label="Appearance"
              value={null}
              ariaLabel="Appearance"
              layout={{ kind: "icon", icon: "sun" }}
            />
          </SelectorMenu>
        </div>
      </div>
      {/* The assistant button's face, the reader's assistant, pressed while the drawer is open. */}
      <div
        data-agent-drawer-open={drawerOpen || undefined}
        className={`flex w-16 shrink-0 items-center justify-center border-l border-[color:var(--bo-border)] transition-colors duration-150 ${drawerOpen ? "bg-[color:var(--bo-sidebar-bg)]" : ""}`}
      >
        <AssistantFace tint={DEFAULT_ASSISTANT_TINT} size="bar" motion="lively" />
      </div>
    </header>
  );
}

function Sidebar({ destination }: { destination: AppPreviewDestination }) {
  return (
    // The app's sidebar, collapsed to its icons so the page has the room. Drawn here rather than
    // through SidebarNavigation, which pins itself to the window: the preview is a fixed desktop.
    <aside className="flex w-16 shrink-0 flex-col border-r border-[color:var(--bo-border)] bg-[color:var(--bo-sidebar-bg)]">
      <nav aria-label="Leyway" className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-col gap-space-100 px-space-100 py-space-150">
          {NAVIGATION.map((item) => (
            <SidebarNavigationItem
              key={item.label}
              item={{ ...item, active: item.label === destination }}
              collapsed
            />
          ))}
        </div>
        <div className="mt-auto flex flex-col gap-space-100 border-t border-[color:var(--bo-border)] px-space-100 py-space-100">
          <SidebarNavigationButton
            action={{ label: "Feedback", icon: "message-circle", onClick: () => undefined }}
            collapsed
          />
          <SidebarNavigationItem
            item={{ ...RESOURCES, active: destination === RESOURCES.label }}
            collapsed
          />
          <SidebarNavigationItem
            item={{ ...SETTINGS, active: destination === SETTINGS.label }}
            collapsed
          />
          <IconButton label="Expand sidebar" className="self-center">
            <Icon name="chevrons-right" className="size-4" strokeWidth={1.75} />
          </IconButton>
        </div>
      </nav>
    </aside>
  );
}

const PREVIEW_MODELS = [{ value: "claude-opus-5-5", label: "Claude Opus 5.5" }] as const;
const PREVIEW_EFFORTS = [{ value: "medium", label: "Medium" }] as const;
const PREVIEW_COMPOSER_MODES = [
  {
    value: "message",
    label: "Send message",
    description: "Start or continue the conversation",
    disabled: false,
  },
] as const;

/** The agent drawer beside the app, as SideDrawer lays it out. */
function AgentDrawer({ drawer, shaded }: { drawer: AppPreviewDrawer; shaded: boolean }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  // Keeps the newest message in view as the conversation grows, as the app's thread does. Previews
  // render only when what they show changes, so following every render is following the thread.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport) {
      viewport.scrollTop = viewport.scrollHeight;
    }
  });
  return (
    <aside
      aria-label="Agent conversation"
      // Marked as SideDrawer marks itself, so the thread and composer take their drawer styles.
      data-side-drawer
      className={`group/drawer relative flex shrink-0 flex-col overflow-hidden bg-[var(--bo-panel)] transition-[width] duration-300 ease-out [--bo-bg:var(--bo-panel)] ${drawer.open ? "w-[400px] border-l border-[color:var(--bo-border)]" : "w-0"}`}
    >
      {/* Laid out at the open width, so opening reveals the content instead of reflowing it.
          Nothing in it is sticky: the screen is scaled, and Safari places a sticky element by the
          scaled size, lifting it off the drawer's bottom. */}
      <div className="absolute inset-y-0 right-0 flex w-[400px] flex-col [&_.sticky]:static">
        {/* As the app's AgentDrawerHeader draws it beside the page: its own controls, ruled off
            like the top bar's cells. */}
        <SideDrawerHeader>
          <div className="flex-1" />
          <div className="-mr-space-100 flex shrink-0 items-stretch self-stretch">
            <BarButton
              side="end"
              icon="maximize-2"
              label="Full screen"
              text={null}
              pressed={null}
              onClick={() => undefined}
            />
            <BarButton
              side="end"
              icon="x"
              label="Close agent drawer"
              text={null}
              pressed={null}
              onClick={() => undefined}
            />
          </div>
        </SideDrawerHeader>
        {drawer.conversation === null ? (
          <AssistantStart draft={drawer.draft} />
        ) : (
          <ChatThread>
            <ChatViewport ref={viewportRef}>
              <ChatColumn>{drawer.conversation}</ChatColumn>
            </ChatViewport>
            {/* After the viewport rather than in it, so a wrapping draft or a growing thread never
              pushes the composer off the drawer's bottom. Pulled up over the viewport's end, so
              its fade still runs over the last message, and inset like the viewport. */}
            <div className="relative z-10 -mt-space-300 shrink-0 px-space-200">
              <ChatViewportFooter alert={null}>
                {drawer.composer ?? (
                  <ChatComposer
                    disabled={false}
                    onSubmit={(event) => {
                      event.preventDefault();
                    }}
                  >
                    <ComposerDraft draft={drawer.draft} />
                    {/* The toolbar the app's drawer shows an idle Assistant with: SessionThread's. */}
                    <ChatComposerToolbar
                      start={
                        <>
                          <ChatComposerAttachButton disabled={false} onFiles={() => undefined} />
                          <ChatComposerModelMenu
                            disabled={false}
                            model="claude-opus-5-5"
                            models={PREVIEW_MODELS}
                            onModelChange={() => undefined}
                            effort="medium"
                            efforts={PREVIEW_EFFORTS}
                            onEffortChange={() => undefined}
                          />
                          <ContextUsageMeter tokens={18_400} contextWindow={200_000} />
                        </>
                      }
                      end={
                        <>
                          <ChatComposerDictationButton
                            state="idle"
                            aria-label="Dictate"
                            title="Dictate"
                          />
                          <ChatComposerSplit>
                            <ChatComposerButton tone="accent" joined type="submit">
                              Send
                            </ChatComposerButton>
                            <ChatComposerActionMenu
                              label="Choose composer action"
                              mode="message"
                              modes={PREVIEW_COMPOSER_MODES}
                              onModeChange={() => undefined}
                              commands={[]}
                            />
                          </ChatComposerSplit>
                        </>
                      }
                    />
                  </ChatComposer>
                )}
              </ChatViewportFooter>
            </div>
          </ChatThread>
        )}
      </div>
      <Shade shown={shaded} />
    </aside>
  );
}

// The assistant's introduction before its first turn, as Backoffice's agent-start-intro.tsx and
// agent-definitions.ts give it.
const ASSISTANT_DESCRIPTION = "General-purpose agent for everything you can use in Leyway.";
const ASSISTANT_SUGGESTIONS = [
  "What can you do for me in Leyway?",
  "Automate a task I do every week",
  "Walk me through setting up my first workflow",
];

/** The drawer before the assistant's first turn, as the app's AgentStartComposer draws it. */
function AssistantStart({ draft }: { draft: string }) {
  return (
    <ChatStartPanel
      mark={<AssistantFace tint={DEFAULT_ASSISTANT_TINT} size="peel" motion="lively" />}
      title="Assistant"
      description={ASSISTANT_DESCRIPTION}
      suggestions={
        <ChatStartSuggestions
          suggestions={ASSISTANT_SUGGESTIONS}
          disabled={false}
          onPick={() => undefined}
        />
      }
      note={null}
      alert={null}
      composer={
        <ChatComposer
          disabled={false}
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <ComposerDraft draft={draft} />
          <ChatComposerToolbar
            start={
              <>
                <ChatComposerAttachButton disabled={false} onFiles={() => undefined} />
                <ChatComposerModelMenu
                  disabled={false}
                  model="claude-opus-5-5"
                  models={PREVIEW_MODELS}
                  onModelChange={() => undefined}
                  effort="medium"
                  efforts={PREVIEW_EFFORTS}
                  onEffortChange={() => undefined}
                />
              </>
            }
            end={
              <ChatComposerButton tone="accent" joined={false} type="submit">
                Send
              </ChatComposerButton>
            }
          />
        </ChatComposer>
      }
    />
  );
}

/** What the composer holds, with the caret after it, or its placeholder while it holds nothing. */
function ComposerDraft({ draft }: { draft: string }) {
  return (
    <p className={`${chatComposerInputClassName} ${draft ? "" : "text-[var(--bo-muted-2)]"}`}>
      {draft || "Message Assistant"}
      {draft ? (
        <span className="ml-px inline-block h-[1.1em] w-px translate-y-[0.2em] animate-pulse bg-[var(--bo-fg)]" />
      ) : null}
    </p>
  );
}

/** Dims the area it covers, so the focus is elsewhere; it fades rather than snaps. */
function Shade({ shown }: { shown: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 z-40 bg-[var(--bo-ink)]/[0.07] transition-opacity duration-500 ease-out ${shown ? "opacity-100" : "opacity-0"}`}
    />
  );
}
