import { backofficeScopeRootOwner } from "@leyway/api/v0/shared/scope";
import { MemberWorkspaceBanner } from "@leyway/design-system/feedback/member-workspace-banner";

import type { BackofficeResolvedScope } from "@/backoffice-runtime/resolved-scope";
import type { AdministeredMember, BackofficeMeData, Organization } from "@/fragno/auth/contracts";
import { dashboardPath } from "@/routes/backoffice/dashboard/path";

import { administeredMemberName } from "./administered-member-name";

/**
 * Says whose personal workspace this is when the user works in a member's, as an owner or admin
 * of the member's organization.
 */
export function AdministeredWorkspaceBanner({
  me,
  resolvedScope,
  administeredMember,
}: {
  me: BackofficeMeData | null;
  resolvedScope: BackofficeResolvedScope<Organization> | null;
  administeredMember: AdministeredMember | null;
}) {
  const owner = resolvedScope ? backofficeScopeRootOwner(resolvedScope) : null;
  if (
    !me ||
    !administeredMember ||
    owner?.kind !== "user" ||
    owner.userId !== administeredMember.userId ||
    owner.userId === me.user.id
  ) {
    return null;
  }

  const organization = administeredMember.organization;
  const access =
    me.organizations.find((entry) => entry.organization.id === organization.id) ?? null;
  return (
    <MemberWorkspaceBanner
      memberName={administeredMemberName(administeredMember)}
      role={access?.roles.includes("owner") ? "owner" : "admin"}
      organization={{
        name: organization.name,
        dashboardTo: dashboardPath({ kind: "org", orgSlug: organization.slug }),
      }}
      throughOrganizationName={
        access?.through.kind === "managing-organization" ? access.through.organization.name : null
      }
    />
  );
}
