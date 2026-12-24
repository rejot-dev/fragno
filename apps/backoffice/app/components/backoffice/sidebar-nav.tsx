import { backofficeScopeRootOwner } from "@leyway/api/v0/shared/scope";
import { SidebarNavigation } from "@leyway/design-system/navigation/navigation";
import type {
  NavigationIconName,
  NavigationItem,
} from "@leyway/design-system/navigation/navigation-item";
import { useState } from "react";
import { useLocation } from "react-router";

import {
  backofficeRouteScopeFromResolvedScope,
  backofficeRuntimeScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import type { BackofficeMeData, Organization } from "@/fragno/auth/contracts";

import { scopeSwitchPath } from "./scope-switch-path";
import { SECTION_ICONS } from "./section-icons";
import { SendFeedbackDialog } from "./send-feedback-dialog";

type PrimaryNavigationItem = {
  label: string;
  to: string;
  icon: NavigationIconName;
  isActive: (pathname: string) => boolean;
  /** Which phones give it a tab of its own; the others list it in the phone menu. */
  phoneTab: PhoneTab;
  /**
   * Where its link returns, given where the section was left: there, somewhere above it, or, when
   * null, the section's start.
   */
  resumesAt: ((left: string) => string) | null;
};

/** Phones wide enough to keep the agent beside the page have room for more tabs. */
type PhoneTab = "every-phone" | "wide-phones" | "none";

function whereLeft(left: string): string {
  return left;
}

// Paths are /backoffice/marketplace/:scopeKind/:scopeId/:catalog/..., so the catalog ends at the
// sixth segment, counting the empty one before the first slash.
function marketplaceCatalogLeft(left: string): string {
  const pathname = new URL(left, "https://leyway.invalid").pathname;
  return pathname.split("/").slice(0, 6).join("/");
}

// A workflow, and a run, open as search parameters on the overview's own path, so the path alone
// is the overview of the scope it was left in.
function workflowsOverviewLeft(left: string): string {
  return new URL(left, "https://leyway.invalid").pathname;
}

const PRIMARY_NAVIGATION: PrimaryNavigationItem[] = [
  {
    label: "Dashboard",
    to: "/backoffice/dashboard",
    icon: SECTION_ICONS.dashboard,
    isActive: (pathname) => pathname.startsWith("/backoffice/dashboard"),
    phoneTab: "every-phone",
    resumesAt: whereLeft,
  },
  {
    label: "Integrations",
    to: "/backoffice/integrations",
    icon: SECTION_ICONS.integrations,
    isActive: (pathname) => pathname.startsWith("/backoffice/integrations"),
    phoneTab: "wide-phones",
    resumesAt: whereLeft,
  },
  {
    label: "Agents",
    to: "/backoffice/agents",
    icon: SECTION_ICONS.agents,
    isActive: (pathname) => pathname.startsWith("/backoffice/agents"),
    phoneTab: "none",
    // An agent's page is a look at one agent, not a place to come back to: Agents opens the
    // overview of them all.
    resumesAt: null,
  },
  {
    label: "Artifacts",
    to: "/backoffice/artifacts",
    icon: SECTION_ICONS.artifacts,
    isActive: (pathname) => pathname.startsWith("/backoffice/artifacts"),
    phoneTab: "wide-phones",
    resumesAt: whereLeft,
  },
  {
    label: "Workflows",
    to: "/backoffice/workflows",
    icon: SECTION_ICONS.workflows,
    isActive: (pathname) => pathname.startsWith("/backoffice/workflows"),
    phoneTab: "every-phone",
    // A workflow's page is a look at one, as an agent's is: Workflows returns to the overview.
    resumesAt: workflowsOverviewLeft,
  },
  {
    label: "Marketplace",
    to: "/backoffice/marketplace",
    icon: SECTION_ICONS.marketplace,
    isActive: (pathname) => pathname.startsWith("/backoffice/marketplace"),
    phoneTab: "none",
    // A package, or a listing being managed, is a look at one; Marketplace returns to the catalog
    // it was opened from, with the catalog's filter as it was.
    resumesAt: marketplaceCatalogLeft,
  },
];

type SidebarScope = BackofficeResolvedScope<Organization>;

type PrimarySection = {
  link: NavigationItem;
  phoneTab: PhoneTab;
  resumesAt: PrimaryNavigationItem["resumesAt"];
};

// Section links carry the current scope so switching sections keeps the
// selected organization/project instead of falling back to the default scope.
function resolvePrimarySections(scope: SidebarScope | null, pathname: string): PrimarySection[] {
  const routeScope = scope ? backofficeRouteScopeFromResolvedScope(scope) : null;
  return PRIMARY_NAVIGATION.map((item) => {
    const start = routeScope ? scopeSwitchPath(item.to, routeScope) : item.to;
    return {
      link: { label: item.label, to: start, icon: item.icon, active: item.isActive(pathname) },
      phoneTab: item.phoneTab,
      resumesAt: item.resumesAt,
    };
  });
}

const SETTINGS_SECTIONS = [
  "/backoffice/settings",
  "/backoffice/organizations",
  "/backoffice/usage",
];

/**
 * Resources, the scope's files and computers, then Internals for system administrators, in
 * whichever scope they are in, then Settings. They stay open across scope switches like every
 * section. Settings appear in every scope that has them:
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
  const routeScope = backofficeRouteScopeFromResolvedScope(scope);
  return [
    {
      label: "Resources",
      to: scopeSwitchPath("/backoffice/files", routeScope),
      icon: "server",
      active:
        pathname.startsWith("/backoffice/files") || pathname.startsWith("/backoffice/computers"),
    },
    ...(me.user.role === "admin"
      ? [
          {
            label: "Internals",
            to: scopeSwitchPath("/backoffice/internals", routeScope),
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
  /** Resources, Internals, and Settings, after the primary sections. */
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
 * it was left, or to the place above it that the section names, and the current section's link
 * returns to its start. The shell calls this once and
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
  const resume = (
    item: NavigationItem,
    start: string,
    resumesAt: (left: string) => string,
  ): NavigationItem => {
    const left = lastVisited.get(item.to);
    return { ...item, to: item.active || left === undefined ? start : resumesAt(left) };
  };
  const resumedContext = context.map((item) => resume(item, item.to, whereLeft));
  const resumedPrimary = primary.map((section) => ({
    ...section,
    link:
      section.resumesAt === null
        ? section.link
        : resume(section.link, section.link.to, section.resumesAt),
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
