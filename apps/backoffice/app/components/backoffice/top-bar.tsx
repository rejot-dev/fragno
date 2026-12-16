import { backofficeScopeProjectOwner } from "@leyway/api/v0/shared/scope";
import { AgentFace } from "@leyway/design-system/brand/agent-face";
import { BarButtonLink } from "@leyway/design-system/controls/bar-button";
import { useLocation } from "react-router";

import {
  type BackofficeNamedProject,
  backofficeResolvedScopeId,
  backofficeRouteScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import type { AdministeredMember, BackofficeMeData, Organization } from "@/fragno/auth/contracts";
import type { AutomationProjectList } from "@/fragno/automation/project-list";
import { integrationsConnectPath } from "@/routes/backoffice/integrations/connection-paths";

import { AGENT_DRAWER_ID } from "./agent-drawer";
import { BackofficeAppearanceMenu } from "./appearance-menu";
import { BackofficeNavigationProgress } from "./navigation-progress";
import { BackofficePresenceIndicator } from "./presence-indicator";
import { StreamedBackofficeProjectMenu } from "./project-menu";
import { BackofficePersonalQuickSwitch, BackofficeScopeMenu } from "./scope-menu";
import { type ScopeProbe, StreamedScopeProbe } from "./scope-probe";

type BackofficeTopBarProps = {
  me: BackofficeMeData | null;
  resolvedScope: BackofficeResolvedScope<Organization, BackofficeNamedProject> | null;
  administeredMember: AdministeredMember | null;
  projectList: Promise<AutomationProjectList> | null;
  scopeProbe: Promise<ScopeProbe> | null;
  isLoading?: boolean;
  sidebarCollapsed: boolean;
  /**
   * Whether the agent drawer covers the bar at its full width, which leaves only the part above the
   * sidebar in view; the rest is inert meanwhile.
   */
  coveredByAgent: boolean;
  /** The agent drawer's toggle; null where the bar has none. */
  agentDrawer: {
    open: boolean;
    onToggle: () => void;
    /** Called as the user reaches for the toggle, which starts loading the conversation. */
    onReach: () => void;
  } | null;
};

// The Connect wizard opens from every page of a scope, so connecting a source is always one click
// away. On the wizard it stays as the current place, and leads back to choosing a source.
function ConnectButton({
  scope,
}: {
  scope: BackofficeResolvedScope<Organization, BackofficeNamedProject>;
}) {
  const location = useLocation();
  const to = integrationsConnectPath(scope);
  const current = location.pathname === to;
  return (
    <BarButtonLink
      side="end"
      icon="plus"
      label="Connect"
      text={{ value: "Connect", shown: "wide" }}
      to={to}
      current={current}
    />
  );
}

export function BackofficeTopBar({
  me,
  resolvedScope,
  administeredMember,
  projectList,
  scopeProbe,
  isLoading,
  sidebarCollapsed,
  coveredByAgent,
  agentDrawer,
}: BackofficeTopBarProps) {
  const projectOwner = resolvedScope && backofficeScopeProjectOwner(resolvedScope);

  return (
    // Phones get BackofficePhoneHeader instead.
    <header className="sticky top-0 z-30 hidden border-b border-[color:var(--bo-border)] bg-[color:var(--bo-top-bar-bg)] pt-[env(safe-area-inset-top)] desktop:block">
      <div className="flex h-16 items-stretch">
        {/* Tracks the sidebar's width below it, including its collapse transition. */}
        <div
          className={`flex min-w-0 flex-none items-stretch border-r border-[color:var(--bo-border)] transition-[width] duration-150 ease-out ${sidebarCollapsed ? "w-16" : "w-72"}`}
        >
          <BackofficeScopeMenu
            me={me}
            currentScope={resolvedScope}
            administeredMember={administeredMember}
            sidebarCollapsed={sidebarCollapsed}
          />
          {sidebarCollapsed ? null : (
            <BackofficePersonalQuickSwitch me={me} currentScope={resolvedScope} />
          )}
        </div>

        <div inert={coveredByAgent} className="contents">
          {resolvedScope && projectOwner ? (
            // On the narrowest top bars it shrinks so the controls on the right keep their room.
            <div className="flex max-w-72 min-w-0 flex-1 items-stretch border-r border-[color:var(--bo-border)]">
              <StreamedBackofficeProjectMenu
                presentation="menu"
                owner={backofficeRouteScopeFromResolvedScope(projectOwner)}
                currentProject={
                  resolvedScope.kind === "project"
                    ? { slug: resolvedScope.project.slug, label: resolvedScope.project.name }
                    : null
                }
                projectList={projectList}
              />
            </div>
          ) : null}

          <div className="ml-auto flex shrink-0 items-stretch">
            <StreamedScopeProbe
              // A navigation keeps a boundary that shows content until its new data arrives, so
              // without the key, switching scopes would wait for the new scope's flags.
              key={resolvedScope && backofficeResolvedScopeId(resolvedScope)}
              scopeProbe={scopeProbe}
              presentation="bar"
            />
            {resolvedScope ? <ConnectButton scope={resolvedScope} /> : null}
            {me?.activeOrganizationId ? (
              // Keyed so switching organizations drops the previous organization's members.
              <BackofficePresenceIndicator key={me.activeOrganizationId} />
            ) : null}
            <div className="flex shrink-0 items-center border-l border-[color:var(--bo-border)]">
              <BackofficeAppearanceMenu me={me} isLoading={isLoading} trigger="icon" />
            </div>
          </div>

          {agentDrawer ? (
            <button
              type="button"
              aria-label={agentDrawer.open ? "Close agent" : "Open agent"}
              aria-expanded={agentDrawer.open}
              aria-controls={AGENT_DRAWER_ID}
              aria-keyshortcuts="Meta+I Control+I"
              title={`${agentDrawer.open ? "Close" : "Open"} agent (⌘I)`}
              onClick={agentDrawer.onToggle}
              onPointerEnter={agentDrawer.onReach}
              onFocus={agentDrawer.onReach}
              className={`flex w-16 shrink-0 cursor-pointer items-center justify-center border-l border-[color:var(--bo-border)] transition-[background-color,color] duration-150 ease-out outline-none ${agentDrawer.open ? "bg-[color:var(--bo-sidebar-bg)]" : "hover:bg-[var(--bo-panel-2)]"}`}
            >
              <AgentFace size="bar" motion="lively" />
            </button>
          ) : null}
        </div>
      </div>
      <BackofficeNavigationProgress />
    </header>
  );
}
