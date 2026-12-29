import { WarningBanner } from "./warning-banner";

/**
 * Says whose personal workspace this is and why the person may work in it, on every page of it:
 * everything done here is done as that member, which nothing else on the page makes plain.
 */
export function MemberWorkspaceBanner({
  memberName,
  role,
  organization,
  throughOrganizationName,
}: {
  memberName: string;
  /** The person's role in the member's organization, which lets them work here. */
  role: "owner" | "admin";
  /** The organization the member belongs to, and where its dashboard is. */
  organization: { name: string; dashboardTo: string };
  /** The organization that manages the member's, when the person's access comes through it. */
  throughOrganizationName: string | null;
}) {
  return (
    <WarningBanner
      action={{
        kind: "link",
        label: `Back to ${organization.name}`,
        icon: null,
        to: organization.dashboardTo,
      }}
    >
      <span className="font-semibold">
        You are working in {memberName}&rsquo;s personal workspace
      </span>{" "}
      as {role === "owner" ? "an owner" : "an admin"} of {organization.name}
      {throughOrganizationName === null ? "" : ` through ${throughOrganizationName}`}. What you do
      here, you do as {memberName}.
    </WarningBanner>
  );
}
