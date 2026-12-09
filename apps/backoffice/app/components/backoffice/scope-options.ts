import type { BackofficeResolvedScope } from "@/backoffice-runtime/resolved-scope";
import type { BackofficeMeData, Organization } from "@/fragno/auth/contracts";

/** A scope the signed-in user can switch to, with the label scope pickers show for it. */
export type BackofficeScopeOption = {
  label: string;
  scope: BackofficeResolvedScope<Organization>;
};

/** The user's own scope first, so it is always in the same place, then the system scope for
 * administrators and each of the user's organizations. */
export function backofficeScopeOptions(me: BackofficeMeData): BackofficeScopeOption[] {
  return [
    // A user who has not finished onboarding has no workspace of their own yet.
    ...(me.user.personalScope
      ? [{ label: me.user.email ?? me.user.id, scope: me.user.personalScope }]
      : []),
    ...(me.user.role === "admin" ? [{ label: "System", scope: { kind: "system" as const } }] : []),
    ...me.organizations.map(({ organization }) => ({
      label: organization.name,
      scope: { kind: "org" as const, organization },
    })),
  ];
}
