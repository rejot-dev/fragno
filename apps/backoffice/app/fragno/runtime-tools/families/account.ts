import type {
  AccountInvitationRecord,
  AccountProfile,
  OAuthConsentPage,
} from "@fragno-dev/backoffice-api/v0/account";
import type {
  OrganizationMembershipRecord,
  OrganizationRecord,
} from "@fragno-dev/backoffice-api/v0/organization";
import type { DirectoryPageInput } from "@fragno-dev/backoffice-api/v0/shared/pagination";

import { defineCliArgsParser, defineNoInputArgsParser } from "@/fragno/runtime-tools/bash-cli";

import {
  backofficeApiOperationToolFields,
  defineBackofficeRuntimeTool,
  defineBackofficeRuntimeToolFamily,
  type BackofficeToolContext,
} from "../runtime-tools";

/** Acts on the execution's user principal only; no command can target another account. */
export type AccountRuntime = {
  getProfile(): Promise<AccountProfile>;
  updateProfile(input: { name: string }): Promise<AccountProfile>;
  listOrganizations(): Promise<OrganizationMembershipRecord[]>;
  listInvitations(): Promise<AccountInvitationRecord[]>;
  acceptInvitation(input: { invitationId: string }): Promise<OrganizationMembershipRecord>;
  leaveOrganization(input: { organizationSlug: string }): Promise<OrganizationRecord>;
  listApplications(input: DirectoryPageInput): Promise<OAuthConsentPage>;
};

type AccountToolContext = BackofficeToolContext<{ account?: AccountRuntime }>;

function getAccountRuntime(runtime: AccountRuntime | undefined): AccountRuntime {
  if (!runtime) {
    throw new Error("Account commands require a signed-in user principal.");
  }
  return runtime;
}

function formatProfileText(profile: AccountProfile): string {
  return [
    `Name: ${profile.name}`,
    `Email: ${profile.email}${profile.emailVerified ? "" : " (unverified)"}`,
    `User ID: ${profile.userId}`,
    `System role: ${profile.systemRole}`,
    "",
  ].join("\n");
}

function formatMembershipText({ organization, roles }: OrganizationMembershipRecord): string {
  return `${organization.name} (${organization.slug}): ${roles.join(", ")}`;
}

const getProfileTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("account.me"),
  namespace: "account",
  name: "me",
  activity: { label: "Read your account", target: () => null },
  execute: async (_input, context: AccountToolContext) =>
    await getAccountRuntime(context.runtimes.account).getProfile(),
  adapters: {
    bash: {
      command: "account.me",
      help: {
        summary: "account.me prints your own account profile.",
        options: [],
        examples: ["account.me", "account.me --format json", "account.me --print email"],
      },
      parse: defineNoInputArgsParser("account.me"),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : { data: result, stdout: formatProfileText(result) },
    },
  },
});

const updateProfileTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("account.profile.update"),
  namespace: "account",
  name: "profileUpdate",
  activity: { label: "Update your name", target: (input) => input.name },
  execute: async (input, context: AccountToolContext) =>
    await getAccountRuntime(context.runtimes.account).updateProfile(input),
  adapters: {
    bash: {
      command: "account.profile.update",
      help: {
        summary: "account.profile.update changes your display name.",
        options: [
          {
            name: "name",
            valueRequired: true,
            valueName: "name",
            description: "New display name",
          },
        ],
        examples: ['account.profile.update --name "Ada Lovelace"'],
      },
      parse: defineCliArgsParser("account.profile.update", {
        name: { kind: "string", required: true },
      }),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : { data: result, stdout: formatProfileText(result) },
    },
  },
});

const listOrganizationsTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("account.orgs.list"),
  namespace: "account",
  name: "orgsList",
  activity: { label: "List your organizations", target: () => null },
  execute: async (_input, context: AccountToolContext) => {
    const organizations = await getAccountRuntime(context.runtimes.account).listOrganizations();
    return { organizations };
  },
  adapters: {
    bash: {
      command: "account.orgs.list",
      help: {
        summary: "account.orgs.list lists your organizations and roles.",
        options: [],
        examples: ["account.orgs.list", "account.orgs.list --format json"],
      },
      parse: defineNoInputArgsParser("account.orgs.list"),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : {
              data: result,
              stdout: [
                result.organizations.length
                  ? `Organizations (${result.organizations.length}):`
                  : "You do not belong to any organization.",
                ...result.organizations.map(formatMembershipText),
                "",
              ].join("\n"),
            },
    },
  },
});

const listInvitationsTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("account.invitations.list"),
  namespace: "account",
  name: "invitationsList",
  activity: { label: "List your invitations", target: () => null },
  execute: async (_input, context: AccountToolContext) => {
    const invitations = await getAccountRuntime(context.runtimes.account).listInvitations();
    return { invitations };
  },
  adapters: {
    bash: {
      command: "account.invitations.list",
      help: {
        summary: "account.invitations.list lists pending invitations addressed to you.",
        options: [],
        examples: ["account.invitations.list", "account.invitations.list --format json"],
      },
      parse: defineNoInputArgsParser("account.invitations.list"),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : {
              data: result,
              stdout: [
                result.invitations.length
                  ? `Pending invitations (${result.invitations.length}):`
                  : "No pending invitations.",
                ...result.invitations.map((invitation) =>
                  [
                    `${invitation.organization.name} (${invitation.organization.slug}): ${invitation.roles.join(", ")}`,
                    `  Invitation ID: ${invitation.invitationId}`,
                    `  Expires at: ${invitation.expiresAt}`,
                  ].join("\n"),
                ),
                "",
              ].join("\n"),
            },
    },
  },
});

const acceptInvitationTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("account.invitations.accept"),
  namespace: "account",
  name: "invitationsAccept",
  activity: { label: "Accept invitation", target: (input) => input.invitationId },
  execute: async (input, context: AccountToolContext) =>
    await getAccountRuntime(context.runtimes.account).acceptInvitation(input),
  adapters: {
    bash: {
      command: "account.invitations.accept",
      help: {
        summary: "account.invitations.accept joins the organization that invited you.",
        options: [
          {
            name: "invitation",
            valueRequired: true,
            valueName: "invitation-id",
            description: "Invitation ID from account.invitations.list",
          },
        ],
        examples: ["account.invitations.accept --invitation INVITATION_ID"],
      },
      parse: defineCliArgsParser("account.invitations.accept", {
        invitationId: { kind: "string", required: true, option: "invitation" },
      }),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : { data: result, stdout: `Joined ${formatMembershipText(result)}\n` },
    },
  },
});

const leaveOrganizationTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("account.orgs.leave"),
  namespace: "account",
  name: "orgsLeave",
  activity: { label: "Leave organization", target: (input) => input.organizationSlug },
  execute: async (input, context: AccountToolContext) =>
    await getAccountRuntime(context.runtimes.account).leaveOrganization(input),
  adapters: {
    bash: {
      command: "account.orgs.leave",
      help: {
        summary:
          "account.orgs.leave leaves an organization, which ends its access to your personal workspace.",
        options: [
          {
            name: "org",
            valueRequired: true,
            valueName: "slug",
            description: "Organization slug from account.orgs.list",
          },
        ],
        examples: ["account.orgs.leave --org acme"],
      },
      parse: defineCliArgsParser("account.orgs.leave", {
        organizationSlug: { kind: "string", required: true, option: "org" },
      }),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : { data: result, stdout: `Left ${result.name} (${result.slug}).\n` },
    },
  },
});

const listApplicationsTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("account.applications.list"),
  namespace: "account",
  name: "applicationsList",
  activity: { label: "List authorized applications", target: () => null },
  execute: async (input, context: AccountToolContext) =>
    await getAccountRuntime(context.runtimes.account).listApplications(input),
  adapters: {
    bash: {
      command: "account.applications.list",
      help: {
        summary: "account.applications.list lists OAuth applications you have authorized.",
        options: [
          {
            name: "page-size",
            valueRequired: true,
            valueName: "count",
            description: "Page size, 1–100 (default 25)",
          },
          {
            name: "cursor",
            valueRequired: true,
            valueName: "cursor",
            description: "Cursor from the previous page; keep the same page size",
          },
        ],
        examples: ["account.applications.list", "account.applications.list --format json"],
      },
      parse: defineCliArgsParser("account.applications.list", {
        pageSize: { kind: "positiveInteger" },
        cursor: { kind: "string" },
      }),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : {
              data: result,
              stdout: [
                result.consents.length
                  ? `Authorized applications (${result.consents.length}):`
                  : "No authorized applications.",
                ...result.consents.map((consent) =>
                  [
                    consent.clientName,
                    `  Client ID: ${consent.clientId}`,
                    `  Scopes: ${consent.scopes.join(" ") || "none"}`,
                    `  Authorized at: ${consent.createdAt}`,
                  ].join("\n"),
                ),
                `More results: ${result.hasNextPage ? "yes" : "no"}`,
                `Next cursor: ${result.nextCursor ?? "none"}`,
                "",
              ].join("\n"),
            },
    },
  },
});

export const accountRuntimeTools = [
  getProfileTool,
  updateProfileTool,
  listOrganizationsTool,
  listInvitationsTool,
  acceptInvitationTool,
  leaveOrganizationTool,
  listApplicationsTool,
] as const;

export const accountToolFamily = defineBackofficeRuntimeToolFamily({
  namespace: "account",
  tools: accountRuntimeTools,
  isAvailable: (context: AccountToolContext) => !!context.runtimes.account,
});
