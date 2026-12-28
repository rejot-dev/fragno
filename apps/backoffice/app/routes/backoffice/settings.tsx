import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";
import { useOutletContext } from "react-router";

import {
  type BackofficeUserAuthority,
  resolveBackofficeUserAuthorityRole,
} from "@/backoffice-runtime/authority-roles";
import { backofficeOrganizationContextScope } from "@/backoffice-runtime/resolved-scope";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import {
  createBackofficeExecutionForPrincipal,
  routerContextIdentities,
} from "@/fragno/auth/backoffice-principal.server";
import { requireBackofficePrincipal } from "@/fragno/auth/request-auth.server";
import type { BackofficeLayoutContext } from "@/layouts/backoffice-layout";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/settings";
import { SettingsTabs } from "./settings-tabs";

export function meta() {
  return [
    { title: "Leyway Settings" },
    { name: "description", content: "Inspect your effective Leyway permissions." },
  ];
}

type PermissionScopeDefinition = Readonly<{
  key: string;
  scope: BackofficeContextScope;
}>;

const permissionScopeDefinitions = ({
  personalScope,
  role,
  organization,
}: BackofficeUserAuthority): PermissionScopeDefinition[] => [
  ...(role === "admin" ? [{ key: "system", scope: { kind: "system" as const } }] : []),
  ...(personalScope ? [{ key: `user:${personalScope.userId}`, scope: personalScope }] : []),
  ...(organization ? [{ key: `org:${organization.orgId}`, scope: organization }] : []),
];

export async function loader({ request, context }: Route.LoaderArgs) {
  const auth = await requireBackofficePrincipal(request, context);
  const organization = auth.auth.organization;
  const authority: BackofficeUserAuthority = {
    userId: auth.user.id,
    personalScope: auth.user.personalScope,
    role: auth.user.role,
    organization: organization && backofficeOrganizationContextScope(organization),
    // These are the user's own scopes, which no organization administration reaches into.
    administeredMember: null,
  };
  const { runtime } = context.get(BackofficeWorkerContext);

  const scopes = await Promise.all(
    permissionScopeDefinitions(authority).map(async ({ key, scope }) => {
      const execution = await createBackofficeExecutionForPrincipal(
        auth,
        scope,
        routerContextIdentities(context),
      );
      const principal = execution.actors.principal;
      if (!principal) {
        throw new Error("User authority inspection requires a principal.");
      }

      const grants = await runtime.authorityResolver.resolvePrincipalPermissions({
        principal,
        execution,
      });

      return {
        key,
        scope,
        role: resolveBackofficeUserAuthorityRole(authority, scope),
        grants,
      };
    }),
  );

  return {
    authRole: auth.user.role,
    scopes,
  };
}

function scopePresentation(
  scope: BackofficeContextScope,
  me: BackofficeLayoutContext["me"],
): { label: string; detail: string } {
  switch (scope.kind) {
    case "system":
      return {
        label: "Global system",
        detail: "Operations that affect the entire Leyway installation.",
      };
    case "user":
      return {
        label: "Personal workspace",
        detail: me.user.email,
      };
    case "org": {
      const organization = me.organizations.find(
        (entry) => entry.organization.id === scope.orgId,
      )?.organization;
      return {
        label: organization?.name ?? scope.orgId,
        detail: `Organization · ${scope.orgId}`,
      };
    }
    case "app":
      return { label: scope.appId, detail: `App · ${scopePresentation(scope.owner, me).label}` };
    case "project":
      return {
        label: scope.projectId,
        detail: `Project · ${scopePresentation(scope.owner, me).label}`,
      };
    default:
      throw new Error("Unsupported permission scope.", { cause: scope satisfies never });
  }
}

function PermissionsSettings({
  me,
  authority,
}: {
  me: BackofficeLayoutContext["me"];
  authority: Route.ComponentProps["loaderData"];
}) {
  return (
    <>
      <header className="max-w-3xl">
        <h2 className="text-xl font-semibold text-balance text-[var(--bo-fg)]">My permissions</h2>
        <p className="mt-space-050 text-sm text-pretty text-[var(--bo-muted)]">
          What your role grants you in each place you work, as the server resolves it. An action can
          still be refused by delegation, resource, availability, or cross-scope policy.
        </p>
        <p className="mt-space-100 text-xs text-pretty text-[var(--bo-muted-2)]">
          Account role <span className="font-mono text-[var(--bo-fg)]">{authority.authRole}</span>
          {" · "}
          Projects inherit their organization&apos;s grants; project access is checked when an
          action runs.
        </p>
      </header>

      {authority.scopes.map((entry) => (
        <ScopePermissions
          key={entry.key}
          presentation={scopePresentation(entry.scope, me)}
          role={entry.role}
          grants={entry.grants}
        />
      ))}
    </>
  );
}

type ScopeEntry = Route.ComponentProps["loaderData"]["scopes"][number];

/** One scope's grants, a ruled row per namespace so dozens of namespaces stay scannable. */
function ScopePermissions({
  presentation,
  role,
  grants,
}: {
  presentation: { label: string; detail: string };
  role: ScopeEntry["role"];
  grants: ScopeEntry["grants"];
}) {
  const permissionsByNamespace = new Map<string, string[]>();
  for (const grant of grants) {
    const namespacePermissions = permissionsByNamespace.get(grant.namespace) ?? [];
    namespacePermissions.push(grant.permission);
    permissionsByNamespace.set(grant.namespace, namespacePermissions);
  }
  const namespaces = [...permissionsByNamespace.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  );

  return (
    <section aria-label={presentation.label} className="@container flex flex-col gap-space-200">
      <div className="flex flex-wrap items-end justify-between gap-x-space-300 gap-y-space-100">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-[var(--bo-fg)]">{presentation.label}</h3>
          <p className="mt-space-050 text-sm text-pretty text-[var(--bo-muted)]">
            {presentation.detail}
          </p>
        </div>
        <div className="flex items-center gap-space-150">
          <span className="text-xs text-[var(--bo-muted-2)]">
            {grants.length === 1 ? "1 permission" : `${grants.length} permissions`}
          </span>
          <BackofficeStatusLight tone={role ? "live" : "muted"}>
            {role ?? "no access"}
          </BackofficeStatusLight>
        </div>
      </div>

      {namespaces.length > 0 ? (
        // Each row's rule hangs 1px below it and the list clips the last one of each column, so
        // rules only separate rows, as in KeyValueList.
        <dl className="grid min-w-0 gap-x-space-400 overflow-hidden border-t border-[color:var(--bo-border)] @3xl:grid-cols-2">
          {namespaces.map(([namespace, permissions]) => (
            <div
              key={namespace}
              className="-mb-px grid min-w-0 grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-space-200 border-b border-[color:var(--bo-border)] py-space-100"
            >
              <dt className="text-xs leading-5 text-[var(--bo-muted)]">{namespace}</dt>
              <dd className="flex min-w-0 flex-wrap content-start gap-space-050">
                {permissions.map((permission) => (
                  <code
                    key={permission}
                    className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-050 font-mono text-xs leading-5 whitespace-nowrap text-[var(--bo-fg)]"
                  >
                    {permission}
                  </code>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="border-t border-[color:var(--bo-border)] pt-space-150 text-sm text-[var(--bo-muted)]">
          No permissions are granted here.
        </p>
      )}
    </section>
  );
}

export default function BackofficeSettings({ loaderData }: Route.ComponentProps) {
  const backofficeContext = useOutletContext<BackofficeLayoutContext>();

  return (
    <div className="flex flex-1 flex-col">
      <h1 className="sr-only">Leyway settings</h1>
      <SettingsTabs active="permissions" />
      <div className={`${backofficePageBodyClassName} flex flex-col gap-space-500`}>
        <PermissionsSettings me={backofficeContext.me} authority={loaderData} />
      </div>
    </div>
  );
}
