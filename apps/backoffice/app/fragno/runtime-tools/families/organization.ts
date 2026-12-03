import type {
  OrganizationInvitationLink,
  OrganizationInvitationLinkPage,
  OrganizationMemberPage,
  OrganizationMemberProvision,
  OrganizationAccessRecord,
  OrganizationRecord,
  OrganizationRole,
} from "@fragno-dev/backoffice-api/v0/organization";
import type { DirectoryPageInput } from "@fragno-dev/backoffice-api/v0/shared/pagination";

import type { OrganizationPage } from "@/fragno/auth/directory-records";
import { defineCliArgsParser, defineNoInputArgsParser } from "@/fragno/runtime-tools/bash-cli";

import {
  backofficeApiOperationToolFields,
  defineBackofficeRuntimeTool,
  defineBackofficeRuntimeToolFamily,
  type BackofficeToolContext,
} from "../runtime-tools";

/** Acts on the scoped organization as the current user principal; neither is caller input. */
export type OrganizationRuntime = {
  get(): Promise<OrganizationAccessRecord>;
  update(input: { name: string }): Promise<OrganizationRecord>;
  listMembers(input: DirectoryPageInput): Promise<OrganizationMemberPage>;
  listInvitations(input: DirectoryPageInput): Promise<OrganizationInvitationLinkPage>;
  createInvitation(input: {
    email: string;
    roles: OrganizationRole[];
  }): Promise<OrganizationInvitationLink>;
  provisionMember(input: {
    email: string;
    name: string;
    roles: OrganizationRole[];
  }): Promise<OrganizationMemberProvision>;
};

type OrganizationToolContext = BackofficeToolContext<{ org?: OrganizationRuntime }>;

function getOrganizationRuntime(runtime: OrganizationRuntime | undefined): OrganizationRuntime {
  if (!runtime) {
    throw new Error("Organization commands require organization context and a user principal.");
  }
  return runtime;
}

const pageOptions = [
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
];

const pageFields = {
  pageSize: { kind: "positiveInteger" },
  cursor: { kind: "string" },
} as const;

function formatPageFooter(page: { hasNextPage: boolean; nextCursor: string | null }): string[] {
  return [
    `More results: ${page.hasNextPage ? "yes" : "no"}`,
    `Next cursor: ${page.nextCursor ?? "none"}`,
  ];
}

export function formatOrganizationText(organization: OrganizationRecord): string {
  return [
    `Organization: ${organization.name}`,
    `  Slug: ${organization.slug}`,
    `  ID: ${organization.organizationId}`,
    `  Created at: ${organization.createdAt}`,
  ].join("\n");
}

export function formatOrganizationPageText(page: OrganizationPage): string {
  return [
    page.organizations.length
      ? `Organizations (${page.organizations.length}):`
      : "No organizations found.",
    ...page.organizations.map(formatOrganizationText),
    ...formatPageFooter(page),
    "",
  ].join("\n");
}

export function formatOrganizationMemberPageText(page: OrganizationMemberPage): string {
  return [
    page.members.length ? `Members (${page.members.length}):` : "No members found.",
    ...page.members.map((member) =>
      [
        `${member.email} (${member.roles.join(", ")})`,
        `  Name: ${member.name}`,
        `  User ID: ${member.userId}`,
        `  Joined at: ${member.joinedAt}`,
      ].join("\n"),
    ),
    ...formatPageFooter(page),
    "",
  ].join("\n");
}

function formatInvitationText(invitation: OrganizationInvitationLink): string {
  return [
    `${invitation.email} (${invitation.roles.join(", ")})`,
    `  Invitation ID: ${invitation.invitationId}`,
    `  Link: ${invitation.url}`,
    `  Expires at: ${invitation.expiresAt}`,
  ].join("\n");
}

const getOrganizationTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("org.get"),
  namespace: "org",
  name: "get",
  activity: { label: "Read organization", target: () => null },
  execute: async (_input, context: OrganizationToolContext) =>
    await getOrganizationRuntime(context.runtimes.org).get(),
  adapters: {
    bash: {
      command: "org.get",
      help: {
        summary: "org.get prints the current organization and your roles in it.",
        options: [],
        examples: ["org.get", "org.get --format json", "org.get --print organization.slug"],
      },
      parse: defineNoInputArgsParser("org.get"),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : {
              data: result,
              stdout: `${formatOrganizationText(result.organization)}\n  Your roles: ${result.roles.join(", ")}\n${
                result.managingOrganization
                  ? `  Managed by: ${result.managingOrganization.name} (${result.managingOrganization.slug})\n`
                  : ""
              }${result.through === "managing-organization" ? "  You act here through the managing organization.\n" : ""}`,
            },
    },
  },
});

const updateOrganizationTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("org.update"),
  namespace: "org",
  name: "update",
  activity: { label: "Rename organization", target: (input) => input.name },
  execute: async (input, context: OrganizationToolContext) =>
    await getOrganizationRuntime(context.runtimes.org).update(input),
  adapters: {
    bash: {
      command: "org.update",
      help: {
        summary: "org.update renames the current organization (owners and admins).",
        options: [
          {
            name: "name",
            valueRequired: true,
            valueName: "name",
            description: "New organization name",
          },
        ],
        examples: ['org.update --name "Acme Inc."'],
      },
      parse: defineCliArgsParser("org.update", { name: { kind: "string", required: true } }),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : { data: result, stdout: `${formatOrganizationText(result)}\n` },
    },
  },
});

const listMembersTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("org.members.list"),
  namespace: "org",
  name: "membersList",
  activity: { label: "List organization members", target: () => null },
  execute: async (input, context: OrganizationToolContext) =>
    await getOrganizationRuntime(context.runtimes.org).listMembers(input),
  adapters: {
    bash: {
      command: "org.members.list",
      help: {
        summary: "org.members.list lists members of the current organization.",
        options: pageOptions,
        examples: [
          "org.members.list",
          "org.members.list --format json",
          "org.members.list --page-size 10 --cursor CURSOR",
        ],
      },
      parse: defineCliArgsParser("org.members.list", pageFields),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : { data: result, stdout: formatOrganizationMemberPageText(result) },
    },
  },
});

const listInvitationsTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("org.invitations.list"),
  namespace: "org",
  name: "invitationsList",
  activity: { label: "List organization invitations", target: () => null },
  execute: async (input, context: OrganizationToolContext) =>
    await getOrganizationRuntime(context.runtimes.org).listInvitations(input),
  adapters: {
    bash: {
      command: "org.invitations.list",
      help: {
        summary: "org.invitations.list lists pending invitations to the current organization.",
        options: pageOptions,
        examples: [
          "org.invitations.list",
          "org.invitations.list --format json",
          "org.invitations.list --page-size 10 --cursor CURSOR",
        ],
      },
      parse: defineCliArgsParser("org.invitations.list", pageFields),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : {
              data: result,
              stdout: [
                result.invitations.length
                  ? `Pending invitations (${result.invitations.length}):`
                  : "No pending invitations.",
                ...result.invitations.map(formatInvitationText),
                ...formatPageFooter(result),
                "",
              ].join("\n"),
            },
    },
  },
});

const createInvitationTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("org.invitations.create"),
  namespace: "org",
  name: "invitationsCreate",
  activity: { label: "Invite to organization", target: (input) => input.email },
  execute: async (input, context: OrganizationToolContext) =>
    await getOrganizationRuntime(context.runtimes.org).createInvitation(input),
  adapters: {
    bash: {
      command: "org.invitations.create",
      help: {
        summary:
          "org.invitations.create invites an email to the current organization and prints the invitation link. Invitations are not emailed.",
        options: [
          {
            name: "email",
            valueRequired: true,
            valueName: "email",
            description: "Email address to invite",
          },
          {
            name: "role",
            valueRequired: true,
            valueName: "role",
            description: "owner, admin, or member; repeat for multiple roles",
          },
        ],
        examples: [
          "org.invitations.create --email person@example.com --role member",
          "org.invitations.create --email person@example.com --role admin --format json",
        ],
      },
      parse: defineCliArgsParser("org.invitations.create", {
        email: { kind: "string", required: true },
        roles: { kind: "stringArray", required: true, option: "role" },
      }),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : { data: result, stdout: `${result.url}\n` },
    },
  },
});

const provisionMemberTool = defineBackofficeRuntimeTool({
  ...backofficeApiOperationToolFields("org.members.provision"),
  namespace: "org",
  name: "membersProvision",
  activity: { label: "Add organization member", target: (input) => input.email },
  execute: async (input, context: OrganizationToolContext) =>
    await getOrganizationRuntime(context.runtimes.org).provisionMember(input),
  adapters: {
    bash: {
      command: "org.members.provision",
      help: {
        summary:
          "org.members.provision adds someone to the current organization, creating their account if they have none; someone with an account is invited instead.",
        options: [
          {
            name: "email",
            valueRequired: true,
            valueName: "email",
            description: "Email address to add",
          },
          {
            name: "name",
            valueRequired: true,
            valueName: "name",
            description: "The person's name, for an account created for them",
          },
          {
            name: "role",
            valueRequired: true,
            valueName: "role",
            description: "owner, admin, or member; repeat for multiple roles",
          },
        ],
        examples: [
          'org.members.provision --email person@example.com --name "Pat Doe" --role member',
          'org.members.provision --email person@example.com --name "Pat Doe" --role admin --format json',
        ],
      },
      parse: defineCliArgsParser("org.members.provision", {
        email: { kind: "string", required: true },
        name: { kind: "string", required: true },
        roles: { kind: "stringArray", required: true, option: "role" },
      }),
      format: (result, options) =>
        options.format === "json" || options.print
          ? { data: result }
          : {
              data: result,
              stdout:
                result.kind === "provisioned"
                  ? `Created an account and added it (${result.roles.join(", ")}).\n`
                  : `The address already has an account, so it was invited instead:\n${result.invitation.url}\n`,
            },
    },
  },
});

export const organizationRuntimeTools = [
  getOrganizationTool,
  updateOrganizationTool,
  listMembersTool,
  provisionMemberTool,
  listInvitationsTool,
  createInvitationTool,
] as const;

export const organizationToolFamily = defineBackofficeRuntimeToolFamily({
  namespace: "org",
  tools: organizationRuntimeTools,
  isAvailable: (context: OrganizationToolContext) => !!context.runtimes.org,
});
