import {
  SelectorMenu,
  SelectorMenuButton,
  SelectorMenuGroup,
  SelectorMenuLink,
  SelectorMenuNote,
  SelectorMenuOption,
  SelectorMenuPopup,
  SelectorMenuQuickSwitch,
  SelectorMenuTrigger,
  type SelectorMenuTile,
} from "@fragno-private/design-system/controls/selector-menu";
import type { IconName } from "@fragno-private/design-system/icon";
import { SheetOption, SheetSection } from "@fragno-private/design-system/overlays/sheet";
import { backofficeScopeOrganization } from "@leyway/api/v0/shared/scope";
import { useLocation } from "react-router";

import {
  backofficeResolvedScopeId,
  backofficeRouteScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import type { BackofficeRouteScope } from "@/backoffice-runtime/route-scope";
import {
  type AdministeredMember,
  administersMembers,
  type BackofficeMeData,
  type Organization,
} from "@/fragno/auth/contracts";
import { useBackofficeSignOut } from "@/fragno/auth/use-backoffice-sign-out";

import { administeredMemberName } from "./administered-member-name";
import { scopeSwitchPath } from "./scope-switch-path";
import { warmScope, warmScopesOnOpen } from "./scope-warmth";

type ScopeMenuOption = {
  id: string;
  label: string;
  description: string | null;
  scope: BackofficeResolvedScope<Organization>;
};

type ScopeMenuGroup = {
  key: string;
  label: string;
  options: ScopeMenuOption[];
  /** Pages to go to rather than scopes to switch to, such as where members' workspaces are listed. */
  shortcuts: {
    key: string;
    to: string;
    tile: SelectorMenuTile;
    label: string;
    description: string;
  }[];
  /** Where every option is listed, when the group shows only some of them. */
  more: { to: string; label: string } | null;
};

/** A managing organization's clients beyond this many are listed on its Clients page instead. */
const CLIENTS_SHOWN_PER_GROUP = 6;

// A project is chosen in the adjacent project menu, so this menu selects its owner.
const scopeOptionId = (scope: BackofficeResolvedScope): string => {
  switch (scope.kind) {
    case "system":
      return "system:system";
    case "project":
      return scopeOptionId(scope.owner);
    case "org":
      return `org:${scope.organization.id}`;
    case "user":
      return `user:${scope.userId}`;
    case "app":
      return backofficeResolvedScopeId(scope);
    default:
      throw new Error("Unsupported Backoffice scope kind.", { cause: scope satisfies never });
  }
};

// While in project scope this menu keeps showing the project's owner; the
// project itself is surfaced by the adjacent project menu.
const triggerKindLabel = (scope: BackofficeResolvedScope): string => {
  switch (scope.kind) {
    case "system":
      return "Scope";
    case "project":
      return triggerKindLabel(scope.owner);
    case "org":
      return "Organization";
    case "user":
      return "Personal";
    case "app":
      return "App";
    default:
      throw new Error("Unsupported Backoffice scope kind.", { cause: scope satisfies never });
  }
};

// Another person's workspace is labelled as theirs, so it is never mistaken for the user's own.
const triggerKindLabelFor = (
  scope: BackofficeResolvedScope,
  me: BackofficeMeData,
  administeredMember: AdministeredMember | null,
): string => {
  return scope.kind === "user" &&
    scope.userId !== me.user.id &&
    administeredMember?.userId === scope.userId
    ? "Member workspace"
    : triggerKindLabel(scope);
};

// While in project scope this menu shows the project's owner, so it shares its mark.
const scopeMark = (
  scope: BackofficeResolvedScope<Organization>,
): { kind: "letter"; letter: string } | { kind: "icon"; icon: IconName } => {
  switch (scope.kind) {
    case "system":
      return { kind: "icon", icon: "server" };
    case "project":
      return scopeMark(scope.owner);
    case "org":
      return { kind: "letter", letter: scope.organization.name.trim().charAt(0).toUpperCase() };
    case "user":
      return { kind: "icon", icon: "user" };
    case "app":
      return { kind: "icon", icon: "box" };
    default:
      throw new Error("Unsupported Backoffice scope kind.", { cause: scope satisfies never });
  }
};

// The first organization carries the app's primary colour; everything else gets its own hue.
const organizationColor = (
  organizationId: string | null,
  me: BackofficeMeData,
  seed: string,
): SelectorMenuTile["color"] =>
  organizationId !== null && organizationId === me.organizations[0]?.organization.id
    ? { kind: "primary" }
    : { kind: "seeded", seed };

const scopeColor = (
  scope: BackofficeResolvedScope<Organization>,
  me: BackofficeMeData,
  scopeId: string,
): SelectorMenuTile["color"] =>
  organizationColor(backofficeScopeOrganization(scope)?.organization.id ?? null, me, scopeId);

export const currentScopeLabel = (
  scope: BackofficeResolvedScope<Organization>,
  me: BackofficeMeData,
  administeredMember: AdministeredMember | null,
): string => {
  switch (scope.kind) {
    case "system":
      return "System";
    case "project":
      return currentScopeLabel(scope.owner, me, administeredMember);
    case "org":
      return scope.organization.name;
    case "user":
      return administeredMember?.userId === scope.userId
        ? administeredMemberName(administeredMember)
        : (me.user.email ?? scope.userId);
    case "app":
      return scope.appId;
    default:
      throw new Error("Unsupported Backoffice scope kind.", { cause: scope satisfies never });
  }
};

/**
 * What the scope menu's trigger shows for `scope`: the kind of scope over its name, and its tile.
 * The docs draw it too, in pictures of the menu.
 */
export function scopeMenuTrigger(
  scope: BackofficeResolvedScope<Organization>,
  me: BackofficeMeData,
  administeredMember: AdministeredMember | null,
): { label: string; value: string; tile: SelectorMenuTile } {
  return {
    label: triggerKindLabelFor(scope, me, administeredMember),
    value: currentScopeLabel(scope, me, administeredMember),
    tile: { mark: scopeMark(scope), color: scopeColor(scope, me, scopeOptionId(scope)) },
  };
}

export function BackofficeScopeMenu({
  me,
  currentScope,
  administeredMember,
  sidebarCollapsed,
}: {
  me: BackofficeMeData | null;
  currentScope: BackofficeResolvedScope<Organization> | null;
  administeredMember: AdministeredMember | null;
  sidebarCollapsed: boolean;
}) {
  const location = useLocation();
  const { signOut, signingOut, error: signOutError } = useBackofficeSignOut();
  if (!me?.user || !currentScope) {
    return null;
  }

  const selectedId = scopeOptionId(currentScope);
  const trigger = scopeMenuTrigger(currentScope, me, administeredMember);

  return (
    <SelectorMenu
      onOpenChange={(open) => {
        if (open) {
          warmScopesOnOpen(
            warmableScopes(scopeMenuGroups(me, administeredMember, selectedId), me, selectedId),
          );
        }
      }}
    >
      <SelectorMenuTrigger
        label={trigger.label}
        value={trigger.value}
        ariaLabel={`Switch scope. Current context: ${trigger.value}`}
        layout={{
          kind: "workspace",
          mark: trigger.tile.mark,
          color: trigger.tile.color,
          collapsed: sidebarCollapsed,
        }}
      />

      {/* The trigger starts at the screen's left edge, so the menu meets it flush there. On the
          right, the extra pixel lays the menu's border over the top bar's column divider. Rows
          start where the trigger's tile does, and option tiles end where it ends, so option labels
          start where the trigger's value does. */}
      <SelectorMenuPopup
        align="start"
        height="capped"
        width={sidebarCollapsed ? "content" : "trigger"}
        className="min-w-[calc(var(--anchor-width)+1px)] rounded-bl-none border-l-0 [--selector-menu-leading:28px]"
      >
        <BackofficeScopeMenuItems
          me={me}
          administeredMember={administeredMember}
          currentScope={currentScope}
          pathname={location.pathname}
          signOut={{ onClick: signOut, signingOut, error: signOutError }}
        />
      </SelectorMenuPopup>
    </SelectorMenu>
  );
}

/**
 * The scope menu's groups and its sign-out, as its popup lists them. The docs draw them too, from
 * made-up people, in pictures of the menu.
 */
export function BackofficeScopeMenuItems({
  me,
  administeredMember,
  currentScope,
  pathname,
  signOut,
}: {
  me: BackofficeMeData;
  administeredMember: AdministeredMember | null;
  currentScope: BackofficeResolvedScope<Organization>;
  pathname: string;
  signOut: { onClick: () => void; signingOut: boolean; error: unknown };
}) {
  const selectedId = scopeOptionId(currentScope);
  return (
    <>
      {scopeMenuGroups(me, administeredMember, selectedId).map((group) => (
        <SelectorMenuGroup key={group.key} label={group.label}>
          {group.options.map((option) => {
            const warmable = warmableScope(option, me, selectedId);
            const warm = () => {
              if (warmable) {
                warmScope(warmable);
              }
            };
            return (
              // Pointing at or moving to an option warms it, beyond the ones opening warmed.
              <span key={option.id} className="contents" onPointerEnter={warm} onFocus={warm}>
                <SelectorMenuOption
                  to={scopeSwitchPath(
                    pathname,
                    backofficeRouteScopeFromResolvedScope(option.scope),
                    me.user.id,
                  )}
                  tile={{
                    mark: scopeMark(option.scope),
                    color: scopeColor(option.scope, me, option.id),
                  }}
                  label={option.label}
                  description={option.description}
                  badge={null}
                  current={option.id === selectedId}
                />
              </span>
            );
          })}
          {group.shortcuts.map((shortcut) => (
            <SelectorMenuOption
              key={shortcut.key}
              to={shortcut.to}
              tile={shortcut.tile}
              label={shortcut.label}
              description={shortcut.description}
              badge={null}
              current={false}
            />
          ))}
          {group.more ? (
            <SelectorMenuLink to={group.more.to} icon="layers">
              {group.more.label}
            </SelectorMenuLink>
          ) : null}
        </SelectorMenuGroup>
      ))}
      {/* Signing out leaves every scope, so it closes the list of them. */}
      <SelectorMenuGroup label={null}>
        <SelectorMenuButton icon="log-out" disabled={signOut.signingOut} onClick={signOut.onClick}>
          {signOut.signingOut ? "Signing out…" : "Sign out"}
        </SelectorMenuButton>
        {signOut.error ? (
          <SelectorMenuNote tone="error">
            {signOut.error instanceof Error ? signOut.error.message : "Unable to sign out."}
          </SelectorMenuNote>
        ) : null}
      </SelectorMenuGroup>
    </>
  );
}

/** The user's own workspace one click from any other, beside the scope menu, which already shows it
 * while it is selected. Like the menu, switching keeps the current section. */
export function BackofficePersonalQuickSwitch({
  me,
  currentScope,
}: {
  me: BackofficeMeData | null;
  currentScope: BackofficeResolvedScope<Organization> | null;
}) {
  const location = useLocation();
  const personalScope = me?.user.personalScope ?? null;
  if (!me || !personalScope || !currentScope) {
    return null;
  }
  const personalId = scopeOptionId(personalScope);
  if (scopeOptionId(currentScope) === personalId) {
    return null;
  }
  const personalRouteScope = backofficeRouteScopeFromResolvedScope(personalScope);
  const warmPersonalScope = () => {
    warmScope(personalRouteScope);
  };
  return (
    // Pointing at or focusing the switch starts the workspace's objects before it is clicked.
    <span className="contents" onPointerEnter={warmPersonalScope} onFocus={warmPersonalScope}>
      <SelectorMenuQuickSwitch
        to={scopeSwitchPath(location.pathname, personalRouteScope, me.user.id)}
        tile={{ mark: scopeMark(personalScope), color: scopeColor(personalScope, me, personalId) }}
        label="Switch to your personal workspace"
        workspace={me.user.email ?? me.user.id}
      />
    </span>
  );
}

/** The scopes to switch to as sections of the phone's workspace sheet, which leaves signing out to
 * the menu. */
export function BackofficeScopeSheetSections({
  me,
  currentScope,
  administeredMember,
}: {
  me: BackofficeMeData;
  currentScope: BackofficeResolvedScope<Organization>;
  administeredMember: AdministeredMember | null;
}) {
  const location = useLocation();
  const selectedId = scopeOptionId(currentScope);

  return scopeMenuGroups(me, administeredMember, selectedId).map((group) => (
    <SheetSection key={group.key} label={group.label}>
      {group.options.map((option) => (
        <SheetOption
          key={option.id}
          to={scopeSwitchPath(
            location.pathname,
            backofficeRouteScopeFromResolvedScope(option.scope),
            me.user.id,
          )}
          label={option.label}
          description={option.description}
          current={option.id === selectedId}
        />
      ))}
      {group.shortcuts.map((shortcut) => (
        <SheetOption
          key={shortcut.key}
          to={shortcut.to}
          label={shortcut.label}
          description={shortcut.description}
          current={false}
        />
      ))}
      {group.more ? (
        <SheetOption
          to={group.more.to}
          label={group.more.label}
          description={null}
          current={false}
        />
      ) : null}
    </SheetSection>
  ));
}

/** Warms the scopes the workspace sheet offers, as it opens. */
export function warmScopeSheetOptions(
  me: BackofficeMeData,
  currentScope: BackofficeResolvedScope<Organization>,
  administeredMember: AdministeredMember | null,
): void {
  const selectedId = scopeOptionId(currentScope);
  warmScopesOnOpen(
    warmableScopes(scopeMenuGroups(me, administeredMember, selectedId), me, selectedId),
  );
}

/** The scopes worth warming while the menu is open, in the order it lists them. */
function warmableScopes(
  groups: ScopeMenuGroup[],
  me: BackofficeMeData,
  selectedId: string,
): BackofficeRouteScope[] {
  return groups
    .flatMap((group) => group.options)
    .flatMap((option) => warmableScope(option, me, selectedId) ?? []);
}

/** An option's scope, when it is worth warming: another one the user may enter themselves. */
function warmableScope(
  { id, scope }: ScopeMenuOption,
  me: BackofficeMeData,
  selectedId: string,
): BackofficeRouteScope | null {
  return id !== selectedId &&
    (scope.kind === "org" || (scope.kind === "user" && scope.userId === me.user.id))
    ? backofficeRouteScopeFromResolvedScope(scope)
    : null;
}

/**
 * The scopes to switch to, grouped by why the user may act in them: their own workspace, always
 * first so it is never hunted for, System for administrators, the organizations they belong to, and
 * the clients of each of those. Last come members' workspaces: the one the user is in, and each
 * organization whose members they administer, whose members page lists them, paginated.
 */
function scopeMenuGroups(
  me: BackofficeMeData,
  administeredMember: AdministeredMember | null,
  selectedId: string,
): ScopeMenuGroup[] {
  const organizationOption = (organization: Organization): ScopeMenuOption => {
    const scope = { kind: "org" as const, organization };
    return { id: scopeOptionId(scope), label: organization.name, description: null, scope };
  };
  const organizationsById = new Map(
    me.organizations.map(({ organization }) => [organization.id, organization]),
  );
  const clientsByManager = new Map<string, { manager: Organization; clients: Organization[] }>();
  for (const { organization, through } of me.organizations) {
    if (through.kind !== "managing-organization") {
      continue;
    }
    const manager = organizationsById.get(through.organization.id);
    if (!manager) {
      continue;
    }
    const group = clientsByManager.get(manager.id) ?? { manager, clients: [] };
    group.clients.push(organization);
    clientsByManager.set(manager.id, group);
  }

  const personalScope = me.user.personalScope;
  // A user who has not finished onboarding has no workspace of their own yet.
  const groups: ScopeMenuGroup[] = personalScope
    ? [
        {
          key: "personal",
          label: "Personal",
          options: [
            {
              id: scopeOptionId(personalScope),
              label: me.user.email ?? me.user.id,
              description: null,
              scope: personalScope,
            },
          ],
          shortcuts: [],
          more: null,
        },
      ]
    : [];
  if (me.user.role === "admin") {
    const scope = { kind: "system" as const };
    groups.push({
      key: "system",
      label: "System",
      options: [{ id: scopeOptionId(scope), label: "System", description: null, scope }],
      shortcuts: [],
      more: null,
    });
  }
  const memberships = me.organizations
    .filter(({ through }) => through.kind === "membership")
    .map(({ organization }) => organizationOption(organization));
  if (memberships.length > 0) {
    groups.push({
      key: "organizations",
      label: "Organizations",
      options: memberships,
      shortcuts: [],
      more: null,
    });
  }
  for (const { manager, clients } of clientsByManager.values()) {
    const options = clients.map(organizationOption);
    // The current client stays listed even when it falls beyond the ones shown.
    const shown = options.filter(
      (option, index) => index < CLIENTS_SHOWN_PER_GROUP || option.id === selectedId,
    );
    groups.push({
      key: `clients:${manager.id}`,
      label: `Managed by ${manager.name}`,
      options: shown,
      shortcuts: [],
      more:
        shown.length < options.length
          ? {
              to: `/backoffice/organizations/${encodeURIComponent(manager.slug)}/clients`,
              label: `All ${options.length} organizations ${manager.name} manages`,
            }
          : null,
    });
  }
  const memberScope = administeredMember
    ? {
        kind: "user" as const,
        userId: administeredMember.userId,
        jurisdiction: administeredMember.jurisdiction,
      }
    : null;
  const administeredOrganizations = me.organizations
    .filter(({ roles }) => administersMembers(roles))
    .map(({ organization }) => organization);
  if (administeredMember || administeredOrganizations.length > 0) {
    groups.push({
      key: "member-workspaces",
      label: "Member workspaces",
      options:
        administeredMember && memberScope
          ? [
              {
                id: scopeOptionId(memberScope),
                label: administeredMemberName(administeredMember),
                description: `${administeredMember.organization.name} member`,
                scope: memberScope,
              },
            ]
          : [],
      shortcuts: administeredOrganizations.map((organization) => ({
        key: organization.id,
        to: `/backoffice/organizations/${encodeURIComponent(organization.slug)}/members`,
        // The organization's own colour, so its members page reads as belonging to it.
        tile: {
          mark: { kind: "icon", icon: "users" },
          color: organizationColor(
            organization.id,
            me,
            scopeOptionId({ kind: "org", organization }),
          ),
        },
        label: `${organization.name} members`,
        description: "Open a member's personal workspace",
      })),
      more: null,
    });
  }
  return groups;
}
