import type { OrganizationInvitationRecord } from "@fragno-dev/backoffice-api/v0/organization";

import { BackofficeOperationError } from "@/backoffice-runtime/operation-error";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import { entitlementInScope } from "@/fragno/entitlements/entitlements.server";
import { backofficeInvitationPath } from "@/routes/backoffice/auth-navigation";

import type { OrganizationRuntime } from "./organization";

/** Binds organization commands to the execution's scoped organization and user principal. */
export function createOrganizationRuntime({
  runtime,
  organizationId,
  userId,
}: {
  runtime: Pick<BackofficeRuntimeServices, "config" | "objects">;
  organizationId: string;
  userId: string;
}): OrganizationRuntime {
  // Resolve Auth per command so building a tool context never instantiates the Auth object.
  const auth = () => runtime.objects.auth.singleton().commands;

  /** Checked before an invitation is made, so a link that cannot be built leaves none behind. */
  function requireInvitationLinks() {
    const publicBaseUrl = runtime.config.docsPublicBaseUrl;
    if (!publicBaseUrl) {
      throw new Error(
        "Organization invitation links require DOCS_PUBLIC_BASE_URL to be configured.",
      );
    }
    return (invitation: OrganizationInvitationRecord) => ({
      ...invitation,
      url: new URL(backofficeInvitationPath(invitation.invitationId), publicBaseUrl).toString(),
    });
  }

  async function requireAccess() {
    const access = await auth().getOrganizationAccess({ organizationId, userId });
    if (!access) {
      throw new BackofficeOperationError(
        "not_found",
        `User '${userId}' is not a member of organization '${organizationId}'.`,
      );
    }
    return access;
  }

  /** The organization the user's authority here comes from grants account creation. */
  async function requireAccountCreation() {
    const access = await requireAccess();
    const authorityId =
      access.through === "managing-organization" && access.managingOrganization
        ? access.managingOrganization.organizationId
        : organizationId;
    const authority = await auth().findRootOwnerScope({ kind: "org", orgId: authorityId });
    if (!authority) {
      throw new Error(`Member provisioning could not find organization '${authorityId}'.`);
    }
    if ((await entitlementInScope(runtime, authority, "members.provision")) !== "create-accounts") {
      throw new BackofficeOperationError(
        "forbidden",
        "Creating accounts for people requires the members.provision entitlement, which administrators grant to an organization. Invite them with org.invitations.create instead.",
      );
    }
  }

  return {
    get: requireAccess,
    update: async ({ name }) => await auth().updateOrganization({ organizationId, name }),
    listMembers: async (page) => await auth().listOrganizationMembers({ organizationId, ...page }),
    listInvitations: async (page) => {
      const withInvitationLink = requireInvitationLinks();
      const result = await auth().listOrganizationInvitations({ organizationId, ...page });
      return { ...result, invitations: result.invitations.map(withInvitationLink) };
    },
    createInvitation: async ({ email, roles }) => {
      const withInvitationLink = requireInvitationLinks();
      return withInvitationLink(
        await auth().createOrganizationInvitation({
          organizationId,
          inviterUserId: userId,
          email,
          roles,
        }),
      );
    },
    provisionMember: async (input) => {
      const withInvitationLink = requireInvitationLinks();
      await requireAccountCreation();
      const result = await auth().provisionOrganizationMember({
        ...input,
        organizationId,
        actorUserId: userId,
      });
      if (!result.ok) {
        throw new BackofficeOperationError(result.error.code, result.error.message);
      }
      return result.value.kind === "provisioned"
        ? result.value
        : { kind: "invited", invitation: withInvitationLink(result.value.invitation) };
    },
  };
}
