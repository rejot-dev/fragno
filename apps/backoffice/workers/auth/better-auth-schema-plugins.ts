import { backofficeJurisdictionSchema } from "@leyway/api/v0/shared/scope";
import type { BetterAuthPlugin } from "better-auth";
import { admin } from "better-auth/plugins/admin";
import { jwt } from "better-auth/plugins/jwt";
import { organization, type OrganizationOptions } from "better-auth/plugins/organization";

import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";

import { createBackofficeOAuthPlugins } from "./better-auth-oauth";
import { createBackofficeOAuthConsentPlugin } from "./better-auth-oauth-consent";

type BetterAuthOrganizationHooks = NonNullable<OrganizationOptions["organizationHooks"]>;

/** Role whose membership must remain present for every Backoffice organization. */
export const BACKOFFICE_ORGANIZATION_OWNER_ROLE = "owner";

/** Creates every Better Auth plugin that contributes to the persisted auth schema. */
export function createBackofficeBetterAuthSchemaPlugins(input: {
  baseURL: string;
  organizationHooks: BetterAuthOrganizationHooks | null;
  isUserAdministrator: ((userId: string) => Promise<boolean>) | null;
  listFirstPartyOAuthClientIds: (() => Promise<string[]>) | null;
  fetchClientMetadataResource: ClientMetadataResourceFetch | null;
  /** The MCP server's own address when this origin is its authorization server, else null. */
  mcpServerUrl: string | null;
}): BetterAuthPlugin[] {
  const organizationOptions = {
    allowUserToCreateOrganization: true,
    creatorRole: BACKOFFICE_ORGANIZATION_OWNER_ROLE,
    // Nothing removes an organization's installations, automations, or projects, so deleting one
    // would orphan them.
    disableOrganizationDeletion: true,
    schema: {
      organization: {
        additionalFields: {
          createdBy: { type: "string", required: true, input: false },
          // The organization whose members act in this one, as its admins at most; null when
          // only its own members do. One hop: what this organization manages, they do not reach.
          managingOrganizationId: {
            type: "string",
            required: false,
            input: false,
            references: { model: "organization", field: "id", onDelete: "set null" },
            index: true,
          },
          // Where the organization's Durable Objects are kept; null leaves it to Cloudflare. Chosen
          // when it is created and never changed, because objects cannot move between them.
          jurisdiction: {
            type: "string",
            required: false,
            input: true,
            validator: { input: backofficeJurisdictionSchema },
          },
        },
      },
    },
  } satisfies OrganizationOptions;

  return [
    admin({ defaultRole: "user", adminRoles: ["admin"] }),
    organization(
      input.organizationHooks === null
        ? organizationOptions
        : { ...organizationOptions, organizationHooks: input.organizationHooks },
    ),
    {
      id: "backoffice-user-onboarding",
      schema: {
        user: {
          fields: {
            // Where the user's personal scope keeps its Durable Objects; null leaves it to
            // Cloudflare. Only Backoffice sets it, once, before the personal scope exists.
            jurisdiction: { type: "string", required: false, input: false },
            // When the user finished onboarding, which Backoffice opens only once it has; null
            // until then.
            onboardedAt: { type: "date", required: false, input: false },
            // When the jurisdiction was fixed, which creates the personal scope: onboarding fixes
            // it, or an organization that creates the account fixes it as its own.
            jurisdictionFixedAt: { type: "date", required: false, input: false },
            // Whether the user allows analytics in Backoffice, "granted" or "denied", and when they
            // chose; both null until they do, which keeps analytics off. Users from before it was
            // asked allow it without a time.
            analyticsConsent: { type: "string", required: false, input: false },
            analyticsConsentAt: { type: "date", required: false, input: false },
            // How far the assistant has guided the user since onboarding: "welcome", "connecting",
            // or "finished", and when it last moved on. New users start at the welcome, which has
            // no time.
            assistantGuide: {
              type: "string",
              required: true,
              input: false,
              defaultValue: "welcome",
            },
            assistantGuideAt: { type: "date", required: false, input: false },
          },
        },
      },
    },
    jwt({
      disableSettingJwtHeader: true,
      jwt: {
        issuer: input.baseURL,
        audience: input.baseURL,
        expirationTime: "15m",
      },
    }),
    ...createBackofficeOAuthPlugins({
      baseURL: input.baseURL,
      isUserAdministrator: input.isUserAdministrator,
      fetchClientMetadataResource: input.fetchClientMetadataResource,
      mcpServerUrl: input.mcpServerUrl,
    }),
    createBackofficeOAuthConsentPlugin({
      listFirstPartyOAuthClientIds: input.listFirstPartyOAuthClientIds,
    }),
  ];
}
