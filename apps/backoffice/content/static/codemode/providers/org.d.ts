// Current organization: name, members, invitations. Read to rename it, list members, add or invite someone.
type OrgCodemodeProvider = {
  /**
   * Read the current organization, your roles in it, and whether you act here as a member or through the organization managing it. List every organization you belong to with account.orgs.list.
   * Requires `org.read`.
   * @remarks Read-only.
   */
  get(): Promise<OrgGetOutput>;
  /**
   * Rename the current organization. Requires the owner or admin role.
   * Requires `org.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  update(input: OrgUpdateInput): Promise<OrgUpdateOutput>;
  /**
   * List members of the current organization with their roles, using cursor pagination.
   * Requires `org.read`.
   * @remarks Read-only.
   */
  membersList(input: OrgMembersListInput): Promise<OrgMembersListOutput>;
  /**
   * Add someone to the current organization without their signing up. An address without an account gets one and is a member at once, its personal workspace kept where the organization keeps its own, for you to set up; no verification email is sent, so they sign in once an administrator verifies the address, with GitHub or a password set through password reset, and onboarding then tells them who can act in their workspace, letting them leave. An address with an account is invited instead, and the invitation link returned. Requires the owner or admin role, and the members.provision entitlement; only owners may add owners, and the organization managing this one adds an owner only while it has none.
   * Requires `org.manage`.
   * @remarks Writes without overwriting or deleting.
   */
  membersProvision(input: OrgMembersProvisionInput): Promise<OrgMembersProvisionOutput>;
  /**
   * List pending, unexpired invitations to the current organization with their shareable links, using cursor pagination.
   * Requires `org.read`.
   * @remarks Read-only.
   */
  invitationsList(input: OrgInvitationsListInput): Promise<OrgInvitationsListOutput>;
  /**
   * Invite an email address to the current organization and return a shareable link. Invitations are not emailed. Requires the owner or admin role; only owners may invite owners.
   * Requires `org.manage`.
   * @remarks Writes without overwriting or deleting.
   */
  invitationsCreate(input: OrgInvitationsCreateInput): Promise<OrgInvitationsCreateOutput>;
};
declare const org: OrgCodemodeProvider;

type OrganizationAccessRecord = {
  organization: OrganizationRecord;
  roles: string[];
  /** The organization managing this one, or null when none does. */
  managingOrganization: {
    organizationId: string;
    name: string;
    slug: string;
  } | null;
  /** Whether you act here as a member, or as a member of the managing organization. A member of both acts as a member. */
  through: "membership" | "managing-organization";
};
type OrganizationRecord = {
  organizationId: string;
  name: string;
  slug: string;
  jurisdiction: "eu" | "us" | null;
  /** ISO 8601 datetime string. */
  createdAt: string;
};
type DirectoryPageInput = {
  pageSize?: number;
  cursor?: string | null;
};
type OrganizationMemberPage = {
  members: OrganizationMemberRecord[];
  nextCursor: string | null;
  hasNextPage: boolean;
};
type OrganizationMemberRecord = {
  userId: string;
  name: string;
  email: string;
  roles: string[];
  /** ISO 8601 datetime string. */
  joinedAt: string;
};
type OrganizationMemberProvision =
  | {
      kind: "provisioned";
      userId: string;
      roles: string[];
    }
  | {
      kind: "invited";
      invitation: OrganizationInvitationLink;
    };
type OrganizationInvitationLink = {
  invitationId: string;
  organizationId: string;
  email: string;
  roles: string[];
  /** ISO 8601 datetime string. */
  expiresAt: string;
  /** ISO 8601 datetime string. */
  createdAt: string;
  url: string;
};
type OrganizationInvitationLinkPage = {
  invitations: OrganizationInvitationLink[];
  nextCursor: string | null;
  hasNextPage: boolean;
};
type OrgGetOutput = OrganizationAccessRecord;
type OrgUpdateInput = {
  name: string;
};
type OrgUpdateOutput = OrganizationRecord;
type OrgMembersListInput = DirectoryPageInput;
type OrgMembersListOutput = OrganizationMemberPage;
type OrgMembersProvisionInput = {
  email: string;
  name: string;
  roles: ("owner" | "admin" | "member")[];
};
type OrgMembersProvisionOutput = OrganizationMemberProvision;
type OrgInvitationsListInput = DirectoryPageInput;
type OrgInvitationsListOutput = OrganizationInvitationLinkPage;
type OrgInvitationsCreateInput = {
  email: string;
  roles: ("owner" | "admin" | "member")[];
};
type OrgInvitationsCreateOutput = OrganizationInvitationLink;
