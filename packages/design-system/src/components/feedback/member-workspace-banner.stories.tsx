import { MemberWorkspaceBanner } from "./member-workspace-banner";

export default { title: "Feedback/Member workspace banner" };

export function Admin() {
  return (
    <MemberWorkspaceBanner
      memberName="Grace Hopper"
      role="admin"
      organization={{ name: "Acme", dashboardTo: "/dashboard" }}
      throughOrganizationName={null}
    />
  );
}

/** An owner whose access comes through the organization that manages the member's. */
export function OwnerThroughManagingOrganization() {
  return (
    <MemberWorkspaceBanner
      memberName="Grace Hopper"
      role="owner"
      organization={{ name: "Acme", dashboardTo: "/dashboard" }}
      throughOrganizationName="Rejot"
    />
  );
}
