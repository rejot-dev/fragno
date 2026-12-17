import { backofficeScopeRootOwner } from "@leyway/api/v0/shared/scope";
import type { IconName } from "@leyway/design-system/icon";
import { SidebarNavigation } from "@leyway/design-system/navigation/navigation";
import type { NavigationItem } from "@leyway/design-system/navigation/navigation-item";
import { useState } from "react";
import { useLocation } from "react-router";

import {
  backofficeRouteScopeFromResolvedScope,
  backofficeRuntimeScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import type { BackofficeMeData, Organization } from "@/fragno/auth/contracts";

import { scopeSwitchPath } from "./scope-switch-path";
import { useSectionTabs } from "./section-tabs";
import { SendFeedbackDialog } from "./send-feedback-dialog";

type PrimaryNavigationItem = {
  label: string;
  to: string;
  icon: IconName;
  isActive: (pathname: string) => boolean;
  /** Which phones give it a tab of its own; the others list it in the phone menu. */
  phoneTab: PhoneTab;
  /** Whether its link returns to where the section was left, rather than to its start. */
  resumes: boolean;
};

/** Phones wide enough to keep the agent beside the page have room for more tabs. */
type PhoneTab = "every-phone" | "wide-phones" | "none";

const PRIMARY_NAVIGATION: PrimaryNavigationItem[] = [
  {
    label: "Dashboard",
    to: "/backoffice/dashboard",
    icon: "grid",
    isActive: (pathname) => pathname.startsWith("/backoffice/dashboard"),
    phoneTab: "every-phone",
    resumes: true,
  },
  {
    label: "Integrations",
    to: "/backoffice/integrations",
    icon: "link",
    isActive: (pathname) => pathname.startsWith("/backoffice/integrations"),
    phoneTab: "wide-phones",
    resumes: true,
  },
  {
    label: "Agents",
    to: "/backoffice/agents",
    icon: "message-square",
    isActive: (pathname) => pathname.startsWith("/backoffice/agents"),
    phoneTab: "none",
    // An agent's page is a look at one agent, not a place to come back to: Agents opens the
    // overview of them all.
    resumes: false,
  },
  {
    label: "Artifacts",
    to: "/backoffice/artifacts",
    icon: "layers",
    isActive: (pathname) => pathname.startsWith("/backoffice/artifacts"),
    phoneTab: "wide-phones",
    resumes: true,
  },
  {
    label: "Files",
    to: "/backoffice/files",
    icon: "folder",
    isActive: (pathname) => pathname.startsWith("/backoffice/files"),
    phoneTab: "every-phone",
    resumes: true,
  },
  {
    label: "Computers",
    to: "/backoffice/computers",
    icon: "monitor",
    isActive: (pathname) => pathname.startsWith("/backoffice/computers"),
    phoneTab: "none",
    resumes: true,
  },
  {
    label: "Marketplace",
    to: "/backoffice/marketplace",
    icon: "shopping-bag",
    isActive: (pathname) => pathname.startsWith("/backoffice/marketplace"),
    phoneTab: "none",
    resumes: true,
  },
];

type SidebarScope = BackofficeResolvedScope<Organization>;

type PrimarySection = { link: NavigationItem; phoneTab: PhoneTab; resumes: boolean };

// Section links carry the current scope so switching sections keeps the
// selected organization/project instead of falling back to the default scope.
function resolvePrimarySections(scope: SidebarScope | null, pathname: string): PrimarySection[] {
  const routeScope = scope ? backofficeRouteScopeFromResolvedScope(scope) : null;
  return PRIMARY_NAVIGATION.map((item) => {
    const start = routeScope ? scopeSwitchPath(item.to, routeScope) : item.to;
    return {
      link: { label: item.label, to: start, icon: item.icon, active: item.isActive(pathname) },
      phoneTab: item.phoneTab,
      resumes: item.resumes,
    };
  });
}

const SETTINGS_SECTIONS = [
  "/backoffice/settings",
  "/backoffice/organizations",
  "/backoffice/usage",
];

/**
 * Internals for system administrators, in whichever scope they are in, then Settings. Both stay
 * open across scope switches like every section. Settings appear in every scope that has them:
 * an organization's settings in its scopes, and in the user's own scopes theirs, which
 * list their organizations. System and another person's workspace have none; that workspace's
 * banner leads back to the organization.
 */
function resolveContextNavigationItems(
  scope: SidebarScope | null,
  me: BackofficeMeData | null,
  pathname: string,
): NavigationItem[] {
  if (!scope || !me) {
    return [];
  }
  const owner = backofficeScopeRootOwner(scope);
  const settingsPath =
    owner?.kind === "org"
      ? `/backoffice/organizations/${encodeURIComponent(owner.organization.slug)}`
      : owner?.kind === "user" && owner.userId === me.user.id
        ? "/backoffice/settings"
        : null;
  return [
    ...(me.user.role === "admin"
      ? [
          {
            label: "Internals",
            to: scopeSwitchPath(
              "/backoffice/internals",
              backofficeRouteScopeFromResolvedScope(scope),
            ),
            icon: "shield" as const,
            active: pathname.startsWith("/backoffice/internals"),
          },
        ]
      : []),
    ...(settingsPath
      ? [
          {
            label: "Settings",
            to: settingsPath,
            icon: "settings" as const,
            active: SETTINGS_SECTIONS.some(
              (section) => pathname === section || pathname.startsWith(`${section}/`),
            ),
          },
        ]
      : []),
  ];
}

/** `feedbackScope` is where feedback sent from the sidebar is reported; null offers none. */
export function BackofficeSidebarNav({
  sections,
  feedbackScope,
  collapsed,
  onCollapsedChange,
}: {
  sections: BackofficeSections;
  feedbackScope: SidebarScope | null;
  collapsed: boolean;
  onCollapsedChange: ((collapsed: boolean) => void) | null;
}) {
  const sectionTabs = useSectionTabs();
  // Each opening mounts a fresh dialog, so it starts on an empty message.
  const [feedback, setFeedback] = useState({ open: false, opened: 0 });
  return (
    <>
      <SidebarNavigation
        sections={[{ label: null, items: sections.primary }]}
        footerActions={
          feedbackScope === null
            ? []
            : [
                {
                  label: "Feedback",
                  icon: "message-circle",
                  onClick: () => {
                    setFeedback(({ opened }) => ({ open: true, opened: opened + 1 }));
                  },
                },
              ]
        }
        secondaryItems={sections.context}
        // A section with one tab has nowhere within it to go.
        currentSubItems={sectionTabs.length > 1 ? sectionTabs : []}
        ariaLabel="Leyway"
        collapsed={collapsed}
        onCollapsedChange={onCollapsedChange}
      />
      {feedbackScope === null ? null : (
        <SendFeedbackDialog
          key={feedback.opened}
          scope={backofficeRuntimeScopeFromResolvedScope(feedbackScope)}
          open={feedback.open}
          onOpenChange={(open) => {
            setFeedback(({ opened }) => ({ open, opened }));
          }}
        />
      )}
    </>
  );
}

export type BackofficeSections = {
  primary: NavigationItem[];
  /** Internals and Settings, after the primary sections. */
  context: NavigationItem[];
  /** Phones' sections. */
  phone: {
    /** The primary sections each width of phone gives a tab of its own; see `PhoneTab`. */
    tabs: { narrow: NavigationItem[]; wide: NavigationItem[] };
    all: NavigationItem[];
  };
};

/**
 * Every section in the sidebar's order. Like a native app's tabs, a section's link returns to where
 * it was left, and the current section's link returns to its start. The shell calls this once and
 * passes the sections to every navigation, so they share where each section was left.
 */
export function useBackofficeSections(
  currentScope: SidebarScope | null,
  me: BackofficeMeData | null,
): BackofficeSections {
  const location = useLocation();
  const primary = resolvePrimarySections(currentScope, location.pathname);
  const context = resolveContextNavigationItems(currentScope, me, location.pathname);
  // Where each section was left, by its link. Links carry the scope, so each scope remembers its
  // own. The memory lasts until a reload.
  const [lastVisited, setLastVisited] = useState<ReadonlyMap<string, string>>(new Map());
  const currentSection = [...primary.map(({ link }) => link), ...context].find(
    (item) => item.active,
  );
  const here = `${location.pathname}${location.search}`;
  if (currentSection !== undefined && lastVisited.get(currentSection.to) !== here) {
    setLastVisited(new Map(lastVisited).set(currentSection.to, here));
  }
  const resume = (item: NavigationItem, start: string): NavigationItem => ({
    ...item,
    to: item.active ? start : (lastVisited.get(item.to) ?? start),
  });
  const resumedContext = context.map((item) => resume(item, item.to));
  const resumedPrimary = primary.map((section) => ({
    ...section,
    link: section.resumes ? resume(section.link, section.link.to) : section.link,
  }));
  const links = resumedPrimary.map(({ link }) => link);
  return {
    primary: links,
    context: resumedContext,
    phone: {
      tabs: {
        narrow: resumedPrimary
          .filter(({ phoneTab }) => phoneTab === "every-phone")
          .map(({ link }) => link),
        wide: resumedPrimary
          .filter(({ phoneTab }) => phoneTab === "every-phone" || phoneTab === "wide-phones")
          .map(({ link }) => link),
      },
      all: [...links, ...resumedContext],
    },
  };
}
