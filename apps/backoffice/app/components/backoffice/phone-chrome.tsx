import { backofficeScopeProjectOwner } from "@leyway/api/v0/shared/scope";
import { Button } from "@leyway/design-system/controls/button";
import { Icon } from "@leyway/design-system/icon";
import { BottomNavigation } from "@leyway/design-system/navigation/navigation";
import {
  BottomNavigationButton,
  BottomNavigationItem,
  SidebarNavigationItem,
  type NavigationItem,
} from "@leyway/design-system/navigation/navigation-item";
import { Sheet, SheetSection } from "@leyway/design-system/overlays/sheet";
import { useState } from "react";
import { useLocation } from "react-router";

import {
  type BackofficeNamedProject,
  backofficeResolvedScopeId,
  backofficeRouteScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import type { AdministeredMember, BackofficeMeData, Organization } from "@/fragno/auth/contracts";
import { useBackofficeSignOut } from "@/fragno/auth/use-backoffice-sign-out";
import type { AutomationProjectList } from "@/fragno/automation/project-list";

import { AGENT_DRAWER_ID, type AgentDrawerAssistant } from "./agent-drawer";
import { BackofficeAppearanceMenu } from "./appearance-menu";
import { DrawerAssistantFace } from "./drawer-assistant-face";
import { BackofficeNavigationProgress } from "./navigation-progress";
import { StreamedBackofficeProjectMenu } from "./project-menu";
import {
  BackofficeScopeSheetSections,
  currentScopeLabel,
  warmScopeSheetOptions,
} from "./scope-menu";
import { type ScopeProbe, StreamedScopeProbe } from "./scope-probe";
import type { BackofficeSections } from "./sidebar-nav";

/**
 * Whether a sheet is open. It remembers the location it opened at, so following any link in it
 * closes it.
 */
function useSheetAtLocation(): [boolean, (open: boolean) => void] {
  const location = useLocation();
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  return [
    openedAt === location.key,
    (open) => {
      setOpenedAt(open ? location.key : null);
    },
  ];
}

/**
 * The top of the shell's chrome on phones, in place of the top bar: a slim header naming the
 * section and the workspace, which opens a sheet from the top to switch workspaces.
 */
export function BackofficePhoneHeader({
  sections,
  me,
  resolvedScope,
  administeredMember,
  projectList,
  scopeProbe,
  isLoading,
}: {
  sections: BackofficeSections;
  me: BackofficeMeData | null;
  resolvedScope: BackofficeResolvedScope<Organization, BackofficeNamedProject> | null;
  administeredMember: AdministeredMember | null;
  projectList: Promise<AutomationProjectList> | null;
  scopeProbe: Promise<ScopeProbe> | null;
  isLoading: boolean;
}) {
  const [workspaceOpen, setWorkspaceOpen] = useSheetAtLocation();
  const projectOwner = resolvedScope && backofficeScopeProjectOwner(resolvedScope);
  const currentSection = sections.phone.all.find((item) => item.active) ?? null;
  const workspaceLabel =
    me?.user && resolvedScope
      ? resolvedScope.kind === "project"
        ? `${currentScopeLabel(resolvedScope, me, administeredMember)} / ${resolvedScope.project.name}`
        : currentScopeLabel(resolvedScope, me, administeredMember)
      : null;

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[color:var(--bo-border)] bg-[color:var(--bo-top-bar-bg)] pt-[env(safe-area-inset-top)] desktop:hidden">
        <div className="flex h-14 items-center gap-space-100 pr-space-100 pl-space-150">
          <p className="min-w-0 flex-1 truncate text-base font-semibold">
            {currentSection?.label ?? "Leyway"}
          </p>
          <StreamedScopeProbe
            // A navigation keeps a boundary that shows content until its new data arrives, so
            // without the key, switching scopes would wait for the new scope's flags.
            key={resolvedScope && backofficeResolvedScopeId(resolvedScope)}
            scopeProbe={scopeProbe}
            presentation="phone"
          />
          {workspaceLabel === null ? (
            <BackofficeAppearanceMenu me={me} isLoading={isLoading} trigger="icon" />
          ) : (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={workspaceOpen}
              aria-label={`Switch workspace. Current context: ${workspaceLabel}`}
              onClick={() => {
                setWorkspaceOpen(true);
                if (me?.user && resolvedScope) {
                  warmScopeSheetOptions(me, resolvedScope, administeredMember);
                }
              }}
              className="flex min-h-10 max-w-[65%] min-w-0 cursor-pointer items-center gap-space-050 rounded-full bg-[var(--bo-selected-bg)] px-space-150 text-xs font-semibold text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)] transition-[scale] duration-150 ease-out outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 active:scale-[0.96]"
            >
              <span className="truncate">{workspaceLabel}</span>
              <Icon name="chevron-down" className="size-3.5 shrink-0 text-[var(--bo-muted-2)]" />
            </button>
          )}
        </div>
        <BackofficeNavigationProgress />
      </header>

      {me?.user && resolvedScope ? (
        <Sheet
          side="top"
          open={workspaceOpen}
          onOpenChange={setWorkspaceOpen}
          title="Switch workspace"
        >
          <BackofficeScopeSheetSections
            me={me}
            currentScope={resolvedScope}
            administeredMember={administeredMember}
          />
          {projectOwner ? (
            <StreamedBackofficeProjectMenu
              presentation="sheet"
              owner={backofficeRouteScopeFromResolvedScope(projectOwner)}
              currentProject={
                resolvedScope.kind === "project"
                  ? { slug: resolvedScope.project.slug, label: resolvedScope.project.name }
                  : null
              }
              projectList={projectList}
            />
          ) : null}
        </Sheet>
      ) : null}
    </>
  );
}

/**
 * The bottom of the shell's chrome on phones, in place of the sidebar: a tab bar, whose More opens
 * a sheet from the bottom with everything else, and which toggles the agent drawer from its right
 * edge. The shell places it last in the page's column. Phones wide enough to keep the agent beside
 * the page have room for more tabs.
 */
export function BackofficePhoneTabBar({
  sections,
  agentBeside,
  assistant,
  agentDrawerOpen,
  onAgentDrawerToggle,
  onAgentDrawerReach,
  me,
  isLoading,
}: {
  sections: BackofficeSections;
  /** Whether the phone is wide enough to keep the agent beside the page. */
  agentBeside: boolean;
  /** Whose assistant the drawer holds, for the toggle's face; null where the page has none. */
  assistant: AgentDrawerAssistant | null;
  agentDrawerOpen: boolean;
  onAgentDrawerToggle: () => void;
  /** Called as the user reaches for the drawer's toggle, which starts loading the conversation. */
  onAgentDrawerReach: () => void;
  me: BackofficeMeData | null;
  isLoading: boolean;
}) {
  const [menuOpen, setMenuOpen] = useSheetAtLocation();
  const tabs = agentBeside ? sections.phone.tabs.wide : sections.phone.tabs.narrow;
  const currentSectionInMenu =
    sections.phone.all.some((item) => item.active) && !tabs.some((tab) => tab.active);

  return (
    <>
      <div data-phone-tab-bar className="contents desktop:hidden">
        <BottomNavigation
          ariaLabel="Leyway"
          end={
            // Apart from the tabs, beside the drawer it opens, as the desktop top bar's toggle.
            <button
              type="button"
              aria-label={agentDrawerOpen ? "Close agent" : "Open agent"}
              aria-expanded={agentDrawerOpen}
              aria-controls={AGENT_DRAWER_ID}
              onClick={onAgentDrawerToggle}
              onPointerDown={onAgentDrawerReach}
              className={`flex w-16 shrink-0 cursor-pointer items-center justify-center border-l border-[color:var(--bo-border)] transition-[background-color] duration-150 ease-out outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:ring-inset ${agentDrawerOpen ? "bg-[color:var(--bo-sidebar-bg)]" : "hover:bg-[var(--bo-panel-2)]"}`}
            >
              <DrawerAssistantFace assistant={assistant} />
            </button>
          }
        >
          {tabs.map((item) => (
            <BottomNavigationItem key={item.label} item={item} />
          ))}
          <BottomNavigationButton
            label="More"
            icon="more-horizontal"
            active={currentSectionInMenu}
            expanded={menuOpen}
            onClick={() => {
              setMenuOpen(true);
            }}
          />
        </BottomNavigation>
      </div>

      <Sheet side="bottom" open={menuOpen} onOpenChange={setMenuOpen} title="Menu">
        <PhoneMenu sections={sections.phone.all} me={me} isLoading={isLoading} />
      </Sheet>
    </>
  );
}

function PhoneMenu({
  sections,
  me,
  isLoading,
}: {
  sections: NavigationItem[];
  me: BackofficeMeData | null;
  isLoading: boolean;
}) {
  const { signOut, signingOut, error: signOutError } = useBackofficeSignOut();

  return (
    <>
      <SheetSection label="Sections">
        <nav aria-label="All sections" className="grid grid-cols-2 gap-space-100">
          {sections.map((item) => (
            <SidebarNavigationItem key={item.label} item={item} collapsed={false} />
          ))}
        </nav>
      </SheetSection>

      <SheetSection label="Preferences">
        <div className="rounded-[6px] border border-[color:var(--bo-border)]">
          <BackofficeAppearanceMenu me={me} isLoading={isLoading} trigger="row" />
        </div>
        <Button variant="ghost" disabled={signingOut} onClick={signOut} className="justify-start">
          <Icon name="log-out" className="size-4 text-[var(--bo-muted)]" strokeWidth={1.75} />
          {signingOut ? "Signing out…" : "Sign out"}
        </Button>
        {signOutError ? (
          <p role="alert" className="text-xs text-[var(--bo-failed)]">
            {signOutError instanceof Error ? signOutError.message : "Unable to sign out."}
          </p>
        ) : null}
      </SheetSection>
    </>
  );
}
