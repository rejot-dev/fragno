// System administration: organizations, sign-ups, app registrations, OAuth clients, Marketplace features, any scope's usage and durable hooks. Read in System scope.
type AdminCodemodeProvider = {
  /**
   * Create an organization and assign its owner.
   * Requires `admin.organizations.manage`.
   * @remarks Writes without overwriting or deleting.
   */
  orgCreate(input: AdminOrgCreateInput): Promise<AdminOrgCreateOutput>;
  /**
   * Add a user to an organization with explicit roles.
   * Requires `admin.organizations.manage`.
   * @remarks Writes without overwriting or deleting; idempotent.
   */
  orgMembersAdd(input: AdminOrgMembersAddInput): Promise<AdminOrgMembersAddOutput>;
  /**
   * Remove a user from an organization.
   * Requires `admin.organizations.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  orgMembersRemove(input: AdminOrgMembersRemoveInput): Promise<AdminOrgMembersRemoveOutput>;
  /**
   * Add someone to an organization without their signing up: an address without an account gets one, its personal workspace kept in the organization's jurisdiction, with no password or linked GitHub; an existing account is added directly. A created account gets no verification email: they sign in once admin.usersVerifyEmail verifies the address, with GitHub or a password set through password reset.
   * Requires `admin.organizations.manage`.
   * @remarks Writes without overwriting or deleting.
   */
  orgMembersProvision(
    input: AdminOrgMembersProvisionInput,
  ): Promise<AdminOrgMembersProvisionOutput>;
  /**
   * Let the members of a managing organization, such as an agency, act in an organization: in its workspace, its projects, and, as its owners and admins, its members' personal workspaces. They act with their role in the managing organization, owners as admins, without becoming members. It replaces any previous managing organization and does not chain.
   * Requires `admin.organizations.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  orgManagerSet(input: AdminOrgManagerSetInput): Promise<AdminOrgManagerSetOutput>;
  /**
   * End an organization's management: only its own members act in it again, effective for new credentials and deferred work at once.
   * Requires `admin.organizations.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  orgManagerClear(input: AdminOrgManagerClearInput): Promise<AdminOrgManagerClearOutput>;
  /**
   * Ask each of an organization's active projects to tell the organization how it is wired, which its Map draws the project from. Projects tell their organization whenever their wiring changes; this tells it for projects that have not changed since. Safe to repeat.
   * Requires `admin.organizations.manage`.
   * @remarks Writes without overwriting or deleting; idempotent.
   */
  orgProjectsPublishWiring(
    input: AdminOrgProjectsPublishWiringInput,
  ): Promise<AdminOrgProjectsPublishWiringOutput>;
  /**
   * List every organization, using cursor pagination.
   * Requires `admin.organizations.manage`.
   * @remarks Read-only.
   */
  orgList(input: AdminOrgListInput): Promise<AdminOrgListOutput>;
  /**
   * Read one organization by slug, with the organization managing it, if any.
   * Requires `admin.organizations.manage`.
   * @remarks Read-only.
   */
  orgGet(input: AdminOrgGetInput): Promise<AdminOrgGetOutput>;
  /**
   * List members of any organization with their roles, using cursor pagination.
   * Requires `admin.organizations.manage`.
   * @remarks Read-only.
   */
  orgMembersList(input: AdminOrgMembersListInput): Promise<AdminOrgMembersListOutput>;
  /**
   * Mark a user's email address as verified without sending a verification email, for example on a deployment without email delivery.
   * Requires `admin.users.manage`.
   * @remarks Writes without overwriting or deleting; idempotent.
   */
  usersVerifyEmail(input: AdminUsersVerifyEmailInput): Promise<AdminUsersVerifyEmailOutput>;
  /**
   * Create an access code that lets people create their own Backoffice accounts, with GitHub or a password, and return its sign-up link. The code is random, or made from the label with codeSource 'label'.
   * Requires `admin.access-codes.manage`.
   * @remarks Writes without overwriting or deleting.
   */
  accessCodesCreate(input: AdminAccessCodesCreateInput): Promise<AdminAccessCodesCreateOutput>;
  /**
   * List access codes for signing up, newest first, with their codes and sign-up links, using cursor pagination.
   * Requires `admin.access-codes.manage`.
   * @remarks Read-only.
   */
  accessCodesList(input: AdminAccessCodesListInput): Promise<AdminAccessCodesListOutput>;
  /**
   * List the accounts an access code admitted, by email, newest first, using cursor pagination.
   * Requires `admin.access-codes.manage`.
   * @remarks Read-only.
   */
  accessCodesRedemptions(
    input: AdminAccessCodesRedemptionsInput,
  ): Promise<AdminAccessCodesRedemptionsOutput>;
  /**
   * Revoke an access code so it creates no more accounts. Accounts it already created stay.
   * Requires `admin.access-codes.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  accessCodesRevoke(input: AdminAccessCodesRevokeInput): Promise<AdminAccessCodesRevokeOutput>;
  /**
   * Register a Backoffice app for an existing Better Auth OAuth client. Does not provision OAuth credentials or install the app.
   * Requires `admin.apps.manage`.
   * @remarks Writes without overwriting or deleting.
   */
  appsCreate(input: AdminAppsCreateInput): Promise<AdminAppsCreateOutput>;
  /**
   * List global Backoffice app registrations using cursor pagination. Does not expose OAuth credentials or organization installations.
   * Requires `admin.apps.read`.
   * @remarks Read-only.
   */
  appsList(input: AdminAppsListInput): Promise<AdminAppsListOutput>;
  /**
   * Replace a registered app's action declaration. A changed declaration gets a new revision; installations approve it before new or changed actions run, unless its changeApproval is automatic.
   * Requires `admin.apps.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  appsUpdateActions(input: AdminAppsUpdateActionsInput): Promise<AdminAppsUpdateActionsOutput>;
  /**
   * Replace the permissions a registered app requests, and whether it asks organizations for their members' personal workspaces. A first-party app's installations follow the new request within a minute. A third-party app's installations keep the access their owner approved: an added permission or member reach applies once an owner grants it (apps.installations.update or the install page), and a removed one stays granted until an owner changes the installation's access.
   * Requires `admin.apps.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  appsUpdatePermissions(
    input: AdminAppsUpdatePermissionsInput,
  ): Promise<AdminAppsUpdatePermissionsOutput>;
  /**
   * Set whether Backoffice operates a registered app. A first-party app is authorized without a consent screen and cannot be revoked by users, is linked to organizations without a permission review, lets anyone sign up through it, has Backoffice's sign-in speak in its name (its branding), and may call the provisioning operations it is granted.
   * Requires `admin.apps.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  appsUpdateTrust(input: AdminAppsUpdateTrustInput): Promise<AdminAppsUpdateTrustOutput>;
  /**
   * Set which CI jobs may publish a registered app without an administrator, through the publishing API: replace its actions at the endpoint you set, and publish its Marketplace packages. Installations approve each changed declaration, unless you made it automatic (changeApproval automatic): then a publisher's changes apply to every installation at once. A publisher never adds or moves the endpoint, nor makes a declaration automatic. A GitHub Actions publisher is the jobs of one repository that run in one of its environments; protect that environment, as any workflow in the repository may name it. Requested permissions and trust stay with administrators.
   * Requires `admin.apps.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  appsUpdatePublishers(
    input: AdminAppsUpdatePublishersInput,
  ): Promise<AdminAppsUpdatePublishersOutput>;
  /**
   * Create an Auth-owned authorization-code OAuth web or native client for the current System administrator. Confidential clients return an initial secret and may use client credentials; public clients use PKCE without a secret. Does not register or install a Backoffice app.
   * Requires `admin.oauth-clients.manage`.
   * @remarks Writes without overwriting or deleting.
   */
  oauthClientsCreate(input: AdminOauthClientsCreateInput): Promise<AdminOauthClientsCreateOutput>;
  /**
   * List the global Auth-owned OAuth client catalog, including other owners and the internal Codemode client, using cursor pagination. Never exposes credentials or credential hashes.
   * Requires `admin.oauth-clients.read`.
   * @remarks Read-only.
   */
  oauthClientsList(input: AdminOauthClientsListInput): Promise<AdminOauthClientsListOutput>;
  /**
   * Replace the redirect URIs, OAuth scopes, and client-credentials access of an OAuth client owned by the current System administrator. Widened scopes apply to new authorizations only; existing users authorize again.
   * Requires `admin.oauth-clients.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  oauthClientsUpdate(input: AdminOauthClientsUpdateInput): Promise<AdminOauthClientsUpdateOutput>;
  /**
   * Replace the secret of a confidential OAuth client owned by the current System administrator. The previous secret stops working immediately; the new one is returned once.
   * Requires `admin.oauth-clients.manage`.
   * @remarks Can overwrite, delete, or stop things.
   */
  oauthClientsRotateSecret(
    input: AdminOauthClientsRotateSecretInput,
  ): Promise<AdminOauthClientsRotateSecretOutput>;
  /**
   * Read an organization's or a user's effective usage limits, current usage, and default or custom settings for the current UTC month.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Read-only.
   */
  usageLimitsGet(input: AdminUsageLimitsGetInput): Promise<AdminUsageLimitsGetOutput>;
  /**
   * Set an organization's or a user's monthly limit on a metered resource: ai.cost.total, the cost of models and Workers AI in USD, or email.sent, the emails a person sends from their own address. Once the owner's usage this UTC month reaches it, new agent prompts and model calls, or new emails, are refused; work already running finishes. `default` restores the deployment's limit.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  usageLimitsSet(input: AdminUsageLimitsSetInput): Promise<AdminUsageLimitsSetOutput>;
  /**
   * Read what any scope used in a UTC month, from its owner's ledger: each meter's usage for work in the scope itself, not in its projects or apps, and what AI cost its costliest workflow files. Costs are in nano-USD.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Read-only.
   */
  usageScope(input: AdminUsageScopeInput): Promise<AdminUsageScopeOutput>;
  /**
   * Get one feature flag's value in a scope, its default, and the overrides that decide it.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Read-only.
   */
  featureFlagsGet(input: AdminFeatureFlagsGetInput): Promise<AdminFeatureFlagsGetOutput>;
  /**
   * Override a feature flag on a scope. The most specific override on a scope's chain decides: project, then app, then organization or user, then system.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  featureFlagsSet(input: AdminFeatureFlagsSetInput): Promise<AdminFeatureFlagsSetOutput>;
  /**
   * Clear a scope's feature flag override, so the scopes that own it decide again.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  featureFlagsClear(input: AdminFeatureFlagsClearInput): Promise<AdminFeatureFlagsClearOutput>;
  /**
   * List the feature flags and their values in a scope.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Read-only.
   */
  featureFlagsList(input: AdminFeatureFlagsListInput): Promise<AdminFeatureFlagsListOutput>;
  /**
   * Get one entitlement's value in a scope, its default, and the overrides that decide it.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Read-only.
   */
  entitlementsGet(input: AdminEntitlementsGetInput): Promise<AdminEntitlementsGetOutput>;
  /**
   * Override a entitlement on a scope. The most specific override on a scope's chain decides: project, then app, then organization or user, then system.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  entitlementsSet(input: AdminEntitlementsSetInput): Promise<AdminEntitlementsSetOutput>;
  /**
   * Clear a scope's entitlement override, so the scopes that own it decide again.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  entitlementsClear(input: AdminEntitlementsClearInput): Promise<AdminEntitlementsClearOutput>;
  /**
   * List the entitlements and their values in a scope.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Read-only.
   */
  entitlementsList(input: AdminEntitlementsListInput): Promise<AdminEntitlementsListOutput>;
  /**
   * Give a person an email address at the name you choose, such as wilco for wilco@ley.run, or three random words without a name. A person without an address gets one, ready to receive; a person with one moves to the new address, such as after spam, and the old one stops receiving at once. People keep one address for good and cannot choose or replace it themselves. An address is issued once: a replaced one never comes back, to anyone.
   * Requires `admin.users.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  emailAssignAddress(input: AdminEmailAssignAddressInput): Promise<AdminEmailAssignAddressOutput>;
  /**
   * Stop a person sending from their email address, such as after spam complaints. It still receives. A recipient marking their email as spam does this on its own.
   * Requires `admin.users.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  emailSuspendSending(
    input: AdminEmailSuspendSendingInput,
  ): Promise<AdminEmailSuspendSendingOutput>;
  /**
   * Let a person send from their email address again, after support suspended it or a recipient marked their email as spam.
   * Requires `admin.users.manage`.
   * @remarks Writes without overwriting or deleting; idempotent.
   */
  emailResumeSending(input: AdminEmailResumeSendingInput): Promise<AdminEmailResumeSendingOutput>;
  /**
   * List one object's durable hooks in any scope, without their payloads: all of them newest first, or those of one status most recently attempted first. Fails with `<Object> has no durable hooks in <scope>` for an object the scope does not have or has not set up.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Read-only.
   */
  hooksList(input: AdminHooksListInput): Promise<AdminHooksListOutput>;
  /**
   * Read one durable hook, with its error and payload. An Automations ingest hook's payload is the event envelope, so the event's own payload is at payload.payload.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Read-only.
   */
  hooksGet(input: AdminHooksGetInput): Promise<AdminHooksGetOutput>;
  /**
   * Mark a pending or processing durable hook failed, so it never runs again, such as a hook that takes its object down whenever it runs. Its own failure handling does not run, and an attempt still running loses its outcome. Reports `failed`, `not_active` for a hook that already settled, or `not_found`.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  hooksFail(input: AdminHooksFailInput): Promise<AdminHooksFailOutput>;
  /**
   * Fire an object's alarm now, which runs its due hooks and schedules its next alarm: recovers an object whose alarm was lost. Firing it early is harmless.
   * Requires `admin.organizations.manage` and `admin.users.manage`.
   * @remarks Writes without overwriting or deleting; idempotent.
   */
  hooksWake(input: AdminHooksWakeInput): Promise<AdminHooksWakeOutput>;
  /**
   * Feature a published Marketplace listing, optionally scheduled with startsAt and ending at until, ordered by priority (higher first) with an optional curator note. Featuring an already featured listing replaces its settings. Expired and unpublished entries are removed to make room. System scope curates the public Marketplace (System administrators); organization scope curates that organization's Marketplace (owners and admins).
   * Requires `marketplace.read`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  marketplaceFeature(input: AdminMarketplaceFeatureInput): Promise<AdminMarketplaceFeatureOutput>;
  /**
   * Remove a Marketplace listing's feature entry. Removing an entry that does not exist succeeds with removed false. System scope curates the public Marketplace (System administrators); organization scope curates that organization's Marketplace (owners and admins).
   * Requires `marketplace.read`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  marketplaceUnfeature(
    input: AdminMarketplaceUnfeatureInput,
  ): Promise<AdminMarketplaceUnfeatureOutput>;
  /**
   * Publish the bundled static marketplace entries from System context.
   * Requires `internal.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  marketplacePushStatic(
    input: AdminMarketplacePushStaticInput,
  ): Promise<AdminMarketplacePushStaticOutput>;
  /**
   * Archive a listing System owns, system#<slug>, from System context: it leaves the public Marketplace, and its feature entry turns hidden. Installed copies keep working. Archiving an archived listing succeeds with archived false. Static publication fails while the bundle holds an archived listing's entry.
   * Requires `internal.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  marketplaceArchive(input: AdminMarketplaceArchiveInput): Promise<AdminMarketplaceArchiveOutput>;
  /**
   * Publish a release into a registered app's Marketplace, which only the app's installations install from (packages.install with app visibility). The app owns the listing, app:<slug>#<package slug>. Versions are immutable: publishing a published version again with the same files changes nothing, and with other files fails. Publishing is durable; installs of a requested release fail until it is published.
   * Requires `admin.apps.manage`.
   * @remarks Writes without overwriting or deleting; idempotent.
   */
  marketplacePublishAppPackage(
    input: AdminMarketplacePublishAppPackageInput,
  ): Promise<AdminMarketplacePublishAppPackageOutput>;
};
declare const admin: AdminCodemodeProvider;

type DirectoryPageInput = {
  pageSize?: number;
  cursor?: string | null;
};
type OrganizationPage = {
  organizations: OrganizationRecord[];
  nextCursor: string | null;
  hasNextPage: boolean;
};
type OrganizationRecord = {
  organizationId: string;
  name: string;
  slug: string;
  jurisdiction: "eu" | "us" | null;
  /** ISO 8601 datetime string. */
  createdAt: string;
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
type BackofficePermissionRequirement =
  | {
      namespace: "account";
      permission: "read" | "manage";
    }
  | {
      namespace: "admin";
      permission:
        | "apps.manage"
        | "apps.read"
        | "oauth-clients.manage"
        | "oauth-clients.read"
        | "access-codes.manage"
        | "organizations.manage"
        | "users.manage";
    }
  | {
      namespace: "apps";
      permission: "read" | "manage";
    }
  | {
      namespace: "billing";
      permission: "read" | "readAllocations" | "readUsage";
    }
  | {
      namespace: "cloudflare";
      permission: "browserRun";
    }
  | {
      namespace: "connections";
      permission: "manage" | "read";
    }
  | {
      namespace: "email";
      permission: "send";
    }
  | {
      namespace: "events";
      permission: "emit" | "manage" | "read" | "route";
    }
  | {
      namespace: "identity";
      permission: "link" | "bind" | "read" | "resolve" | "revoke";
    }
  | {
      namespace: "integrations";
      permission: "read" | "manage" | "execute";
    }
  | {
      namespace: "internal";
      permission: "manage";
    }
  | {
      namespace: "org";
      permission: "read" | "manage";
    }
  | {
      namespace: "models";
      permission: "classify" | "generateImage" | "extract" | "run";
    }
  | {
      namespace: "marketplace";
      permission: "read" | "publish" | "feature";
    }
  | {
      namespace: "packages";
      permission: "read" | "install";
    }
  | {
      namespace: "otp";
      permission: "create";
    }
  | {
      namespace: "pi";
      permission: "manage" | "modify" | "read";
    }
  | {
      namespace: "projects";
      permission: "create" | "read";
    }
  | {
      namespace: "reson8";
      permission: "transcribe";
    }
  | {
      namespace: "router";
      permission: "modify" | "read";
    }
  | {
      namespace: "sandbox";
      permission: "modify" | "read";
    }
  | {
      namespace: "store";
      permission: "modify" | "read";
    }
  | {
      namespace: "upload";
      permission: "modify" | "read";
    }
  | {
      namespace: "web";
      permission: "download" | "search";
    }
  | {
      namespace: "workflow";
      permission: "executeCode" | "modify" | "read";
    };
type AppMemberReach = {
  kind: "none" | "consenting";
};
type AppActionsDeclaration =
  | {
      kind: "none";
    }
  | {
      kind: "endpoint";
      /** Receives each signed action request as a POST; the request token's audience is this URL. */
      endpointUrl: string;
      /** installation: each installation approves a changed declaration before new or changed actions run. automatic: changes apply immediately; only administrators register apps, so reserve it for apps they operate. */
      changeApproval: "installation" | "automatic";
      actions: AppAction[];
    };
type AppTrust =
  | {
      kind: "third-party";
    }
  | {
      kind: "first-party";
      provisioningPermissions: (
        | "organizations.provision"
        | "organizations.provisionForInvitee"
        | "organizations.provisionManaged"
        | "organizations.listManaged"
        | "projects.provision"
        | "invitations.create"
        | "invitations.send"
        | "invitations.accept"
      )[];
      branding: AppBranding;
    };
type AppAction = {
  id: string;
  label: string;
  description: string;
  /** JSON Schema (2020-12 or draft-07) for the action's object input. */
  inputSchema: {
    [key: string]: unknown;
  };
  /** JSON Schema (2020-12 or draft-07) for the action's result. */
  outputSchema: {
    [key: string]: unknown;
  };
};
type AppBranding = {
  displayName: string;
  /** A square image shown above the app's sign-in form. */
  logoUrl: string;
  /** Colors the sign-in page's primary button and links. */
  accentColor: string;
  /** Where people return to when they leave the app's sign-in. */
  homeUrl: string;
  /** Where people ask for help signing in. */
  supportUrl: string;
};
type AppPublisher = {
  kind: "github-actions";
  /** The repository as owner/name, in any case. Renaming or transferring it stops its publishing until an administrator updates this. */
  repository: string;
  /** GitHub's numeric ID of the repository (`gh api repos/<owner>/<name> --jq .id`). A repository deleted and created again under the same name gets another. */
  repositoryId: string;
  /** The GitHub environment the job runs in, exactly as the workflow names it. */
  environment: string;
};
type BackofficeOAuthClientCreateInput = {
  name: string;
  redirectUris: string[];
  scopes: ("openid" | "profile" | "email" | "offline_access" | "backoffice")[];
  clientType?: "confidential" | "public";
  applicationType?: "web" | "native";
  clientCredentials?: boolean;
};
type BackofficeOAuthClientCreateResult =
  | {
      clientType: "confidential";
      clientId: string;
      clientSecret: string;
    }
  | {
      clientType: "public";
      clientId: string;
      clientSecret: null;
    };
type BackofficeOAuthClientListInput = {
  pageSize?: number;
  cursor?: string | null;
};
type BackofficeOAuthClientPage = {
  clients: BackofficeOAuthClientSummary[];
  nextCursor: string | null;
  hasNextPage: boolean;
};
type BackofficeOAuthClientSummary = {
  clientId: string;
  name: string | null;
  redirectUris: string[] | null;
  scopes: string[] | null;
  tokenEndpointAuthMethod: string | null;
  userId: string | null;
  referenceId: string | null;
  disabled: boolean | null;
};
type BackofficeOAuthClientUpdateInput = {
  clientId: string;
  redirectUris: string[];
  scopes: ("openid" | "profile" | "email" | "offline_access" | "backoffice")[];
  clientCredentials: boolean;
};
type BackofficeOAuthClientUpdateResult = {
  clientId: string;
  redirectUris: string[];
  scopes: string[];
  clientCredentials: boolean;
};
type BackofficeOAuthClientRotateSecretInput = {
  clientId: string;
};
type BackofficeOAuthClientRotateSecretResult = {
  clientId: string;
  clientSecret: string;
};
type AppPackagePublishResult = {
  listingId: string;
  version: string;
  state: "requested" | "published";
  workflowInstanceId: string;
};
type AdminOrgCreateInput = {
  name: string;
  slug: string;
  ownerEmail: string;
};
type AdminOrgCreateOutput = {
  organizationId: string;
  name: string;
  slug: string;
  ownerUserId: string;
};
type AdminOrgMembersAddInput = {
  organizationSlug: string;
  userEmail: string;
  roles: ("owner" | "admin" | "member")[];
};
type AdminOrgMembersAddOutput = {
  organizationId: string;
  userId: string;
  roles: string[];
};
type AdminOrgMembersRemoveInput = {
  organizationSlug: string;
  userEmail: string;
};
type AdminOrgMembersRemoveOutput = {
  organizationId: string;
  userId: string;
  roles: string[];
};
type AdminOrgMembersProvisionInput = {
  organizationSlug: string;
  email: string;
  name: string;
  roles: ("owner" | "admin" | "member")[];
};
type AdminOrgMembersProvisionOutput = {
  organizationId: string;
  userId: string;
  roles: string[];
  created: boolean;
};
type AdminOrgManagerSetInput = {
  organizationSlug: string;
  managingOrganizationSlug: string;
};
type AdminOrgManagerSetOutput = {
  organizationId: string;
  managingOrganizationId: string | null;
};
type AdminOrgManagerClearInput = {
  organizationSlug: string;
};
type AdminOrgManagerClearOutput = {
  organizationId: string;
  managingOrganizationId: string | null;
};
type AdminOrgProjectsPublishWiringInput = {
  organizationSlug: string;
};
type AdminOrgProjectsPublishWiringOutput = {
  asked: number;
};
type AdminOrgListInput = DirectoryPageInput;
type AdminOrgListOutput = OrganizationPage;
type AdminOrgGetInput = {
  organizationSlug: string;
};
type AdminOrgGetOutput = {
  organizationId: string;
  name: string;
  slug: string;
  jurisdiction: "eu" | "us" | null;
  /** ISO 8601 datetime string. */
  createdAt: string;
  managingOrganization: {
    organizationId: string;
    name: string;
    slug: string;
  } | null;
};
type AdminOrgMembersListInput = {
  pageSize?: number;
  cursor?: string | null;
  organizationSlug: string;
};
type AdminOrgMembersListOutput = OrganizationMemberPage;
type AdminUsersVerifyEmailInput = {
  email: string;
};
type AdminUsersVerifyEmailOutput = {
  userId: string;
  email: string;
  status: "verified" | "already_verified";
};
type AdminAccessCodesCreateInput = {
  label: string;
  codeSource?: "random" | "label";
  expiresInDays?: number | null;
};
type AdminAccessCodesCreateOutput = {
  id: string;
  code: string;
  label: string;
  status: "active" | "expired" | "revoked";
  expiresAt: string | null;
  redemptionCount: number;
  revokedAt: string | null;
  /** ISO 8601 datetime string. */
  createdAt: string;
  url: string;
};
type AdminAccessCodesListInput = {
  pageSize?: number;
  cursor?: string | null;
};
type AdminAccessCodesListOutput = {
  accessCodes: {
    id: string;
    code: string;
    label: string;
    status: "active" | "expired" | "revoked";
    expiresAt: string | null;
    redemptionCount: number;
    revokedAt: string | null;
    /** ISO 8601 datetime string. */
    createdAt: string;
    url: string;
  }[];
  cursor: string | null;
  hasNextPage: boolean;
};
type AdminAccessCodesRedemptionsInput = {
  code: string;
  pageSize?: number;
  cursor?: string | null;
};
type AdminAccessCodesRedemptionsOutput = {
  accessCode: {
    id: string;
    code: string;
    label: string;
    status: "active" | "expired" | "revoked";
    expiresAt: string | null;
    redemptionCount: number;
    revokedAt: string | null;
    /** ISO 8601 datetime string. */
    createdAt: string;
    url: string;
  };
  redemptions: {
    email: string;
    /** ISO 8601 datetime string. */
    redeemedAt: string;
  }[];
  cursor: string | null;
  hasNextPage: boolean;
};
type AdminAccessCodesRevokeInput = {
  accessCodeId: string;
};
type AdminAccessCodesRevokeOutput = {
  id: string;
  code: string;
  label: string;
  status: "active" | "expired" | "revoked";
  expiresAt: string | null;
  redemptionCount: number;
  revokedAt: string | null;
  /** ISO 8601 datetime string. */
  createdAt: string;
};
type AdminAppsCreateInput = {
  /** Unique, permanent name for the app; its integration connection is app#<slug>, e.g. app#bookkeeping. */
  slug: string;
  oauthClientId: string;
  requestedPermissions: BackofficePermissionRequirement[];
  requestedMemberReach?: AppMemberReach;
  actions?: AppActionsDeclaration;
  trust?: AppTrust;
};
type AdminAppsCreateOutput = {
  appId: string;
  created: boolean;
};
type AdminAppsListInput = {
  pageSize?: number;
  cursor?: string | null;
};
type AdminAppsListOutput = {
  apps: {
    id: string;
    /** Unique, permanent name for the app; its integration connection is app#<slug>, e.g. app#bookkeeping. */
    slug: string;
    oauthClientId: string;
    requestedPermissions: BackofficePermissionRequirement[];
    requestedMemberReach: AppMemberReach;
    actions: AppActionsDeclaration;
    /** Increments whenever the app's action declaration changes. */
    actionsRevision: number;
    trust: AppTrust;
    /** ISO 8601 datetime string. */
    createdAt: string;
    publishers: AppPublisher[];
  }[];
  nextCursor: string | null;
  hasNextPage: boolean;
};
type AdminAppsUpdateActionsInput = {
  appId: string;
  actions: AppActionsDeclaration;
};
type AdminAppsUpdateActionsOutput = {
  actionsRevision: number;
  changed: boolean;
};
type AdminAppsUpdatePermissionsInput = {
  appId: string;
  requestedPermissions: BackofficePermissionRequirement[];
  requestedMemberReach: AppMemberReach;
};
type AdminAppsUpdatePermissionsOutput = {
  changed: boolean;
};
type AdminAppsUpdateTrustInput = {
  appId: string;
  trust: AppTrust;
};
type AdminAppsUpdateTrustOutput = {
  changed: boolean;
};
type AdminAppsUpdatePublishersInput = {
  appId: string;
  publishers: AppPublisher[];
};
type AdminAppsUpdatePublishersOutput = {
  changed: boolean;
};
type AdminOauthClientsCreateInput = BackofficeOAuthClientCreateInput;
type AdminOauthClientsCreateOutput = BackofficeOAuthClientCreateResult;
type AdminOauthClientsListInput = BackofficeOAuthClientListInput;
type AdminOauthClientsListOutput = BackofficeOAuthClientPage;
type AdminOauthClientsUpdateInput = BackofficeOAuthClientUpdateInput;
type AdminOauthClientsUpdateOutput = BackofficeOAuthClientUpdateResult;
type AdminOauthClientsRotateSecretInput = BackofficeOAuthClientRotateSecretInput;
type AdminOauthClientsRotateSecretOutput = BackofficeOAuthClientRotateSecretResult;
type AdminUsageLimitsGetInput = {
  organizationSlug?: string;
  userId?: string;
};
type AdminUsageLimitsGetOutput = {
  period: string;
  limits: {
    meter: "ai.cost.total" | "email.sent";
    unit: string;
    setting: "default" | "custom";
    limit:
      | {
          kind: "limited";
          quantity: string;
        }
      | {
          kind: "unlimited";
        };
    used: string;
  }[];
};
type AdminUsageLimitsSetInput = {
  organizationSlug?: string;
  userId?: string;
  meter: "ai.cost.total" | "email.sent";
  limit: string;
};
type AdminUsageLimitsSetOutput = {
  period: string;
  limits: {
    meter: "ai.cost.total" | "email.sent";
    unit: string;
    setting: "default" | "custom";
    limit:
      | {
          kind: "limited";
          quantity: string;
        }
      | {
          kind: "unlimited";
        };
    used: string;
  }[];
};
type AdminUsageScopeInput = {
  /** org:<slug>, user:<userId>, app:<org:<slug> | user:<userId>>:<appId>, or project:<org:<slug> | app:…>:<projectId>, such as project:app:user:<userId>:<appId>:<projectId> */
  scope: string;
  /** The UTC month, YYYY-MM. */
  period: string;
};
type AdminUsageScopeOutput = {
  period: string;
  /** Usage recorded for work in this scope itself, not in its projects or apps. */
  meters: {
    /** Such as ai.cost.total, codemode.executions, or email.sent. */
    meter: string;
    /** Such as nano-usd for costs, ms, second, or email. */
    unit: string;
    /** An integer in the unit, which can outgrow JavaScript numbers. */
    quantity: string;
    /** How many usage events recorded it. */
    eventCount: string;
    firstOccurredAt: string;
    lastOccurredAt: string;
  }[];
  /** What AI cost each workflow file in the scope, as recorded since Backoffice labelled workflow usage. */
  workflows: {
    /** The costliest workflow files, costliest first. */
    files: {
      path: string;
      cost: {
        total: string;
        /** Agents' turns, such as a Pi agent answering a prompt. */
        agents: string;
        /** Model calls: classification, extraction, image generation. */
        models: string;
        workersAi: string;
        webSearch: string;
        /** Charged before Backoffice recorded kinds. */
        uncategorized: string;
        /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
        transcription: {
          audioMs: string;
          nanoEur: string;
        };
      };
    }[];
    /** The other workflow files that cost anything: how many, and their cost. */
    otherFiles: {
      count: number;
      cost: {
        total: string;
        /** Agents' turns, such as a Pi agent answering a prompt. */
        agents: string;
        /** Model calls: classification, extraction, image generation. */
        models: string;
        workersAi: string;
        webSearch: string;
        /** Charged before Backoffice recorded kinds. */
        uncategorized: string;
        /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
        transcription: {
          audioMs: string;
          nanoEur: string;
        };
      };
    };
  };
};
type AdminFeatureFlagsGetInput = {
  /** system, org:<slug>, user:<userId>, app:org:<slug>:<appId>, or project:org:<slug>:<projectId> */
  scope: string;
  key: "event-expiry" | "run-expiry" | "organization-access-summary" | "scope-probe";
};
type AdminFeatureFlagsGetOutput = {
  key: "event-expiry" | "run-expiry" | "organization-access-summary" | "scope-probe";
  description: string;
  default: boolean;
  value: boolean;
  /** Overrides on the scope and the scopes that own it, most specific first; the first decides. */
  overrides: {
    scope: string;
    value: boolean;
  }[];
};
type AdminFeatureFlagsSetInput = {
  /** system, org:<slug>, user:<userId>, app:org:<slug>:<appId>, or project:org:<slug>:<projectId> */
  scope: string;
  key: "event-expiry" | "run-expiry" | "organization-access-summary" | "scope-probe";
  /** on or off */
  value: "on" | "off";
};
type AdminFeatureFlagsSetOutput = {
  key: "event-expiry" | "run-expiry" | "organization-access-summary" | "scope-probe";
  description: string;
  default: boolean;
  value: boolean;
  /** Overrides on the scope and the scopes that own it, most specific first; the first decides. */
  overrides: {
    scope: string;
    value: boolean;
  }[];
};
type AdminFeatureFlagsClearInput = {
  /** system, org:<slug>, user:<userId>, app:org:<slug>:<appId>, or project:org:<slug>:<projectId> */
  scope: string;
  key: "event-expiry" | "run-expiry" | "organization-access-summary" | "scope-probe";
};
type AdminFeatureFlagsClearOutput = {
  key: "event-expiry" | "run-expiry" | "organization-access-summary" | "scope-probe";
  description: string;
  default: boolean;
  value: boolean;
  /** Overrides on the scope and the scopes that own it, most specific first; the first decides. */
  overrides: {
    scope: string;
    value: boolean;
  }[];
};
type AdminFeatureFlagsListInput = {
  /** system, org:<slug>, user:<userId>, app:org:<slug>:<appId>, or project:org:<slug>:<projectId> */
  scope: string;
};
type AdminFeatureFlagsListOutput = {
  key: "event-expiry" | "run-expiry" | "organization-access-summary" | "scope-probe";
  description: string;
  default: boolean;
  value: boolean;
  /** Overrides on the scope and the scopes that own it, most specific first; the first decides. */
  overrides: {
    scope: string;
    value: boolean;
  }[];
}[];
type AdminEntitlementsGetInput = {
  /** system, org:<slug>, user:<userId>, app:org:<slug>:<appId>, or project:org:<slug>:<projectId> */
  scope: string;
  key: "email.recipients" | "members.provision" | "agent-traces.content";
};
type AdminEntitlementsGetOutput = {
  key: "email.recipients" | "members.provision" | "agent-traces.content";
  description: string;
  default:
    | "own-and-verified-senders"
    | "anyone"
    | "invite-only"
    | "create-accounts"
    | "metadata"
    | "full";
  value:
    | "own-and-verified-senders"
    | "anyone"
    | "invite-only"
    | "create-accounts"
    | "metadata"
    | "full";
  /** Overrides on the scope and the scopes that own it, most specific first; the first decides. */
  overrides: {
    scope: string;
    value:
      | "own-and-verified-senders"
      | "anyone"
      | "invite-only"
      | "create-accounts"
      | "metadata"
      | "full";
  }[];
};
type AdminEntitlementsSetInput = {
  /** system, org:<slug>, user:<userId>, app:org:<slug>:<appId>, or project:org:<slug>:<projectId> */
  scope: string;
  key: "email.recipients" | "members.provision" | "agent-traces.content";
  /** A value the entitlement accepts, as list describes it */
  value: string;
};
type AdminEntitlementsSetOutput = {
  key: "email.recipients" | "members.provision" | "agent-traces.content";
  description: string;
  default:
    | "own-and-verified-senders"
    | "anyone"
    | "invite-only"
    | "create-accounts"
    | "metadata"
    | "full";
  value:
    | "own-and-verified-senders"
    | "anyone"
    | "invite-only"
    | "create-accounts"
    | "metadata"
    | "full";
  /** Overrides on the scope and the scopes that own it, most specific first; the first decides. */
  overrides: {
    scope: string;
    value:
      | "own-and-verified-senders"
      | "anyone"
      | "invite-only"
      | "create-accounts"
      | "metadata"
      | "full";
  }[];
};
type AdminEntitlementsClearInput = {
  /** system, org:<slug>, user:<userId>, app:org:<slug>:<appId>, or project:org:<slug>:<projectId> */
  scope: string;
  key: "email.recipients" | "members.provision" | "agent-traces.content";
};
type AdminEntitlementsClearOutput = {
  key: "email.recipients" | "members.provision" | "agent-traces.content";
  description: string;
  default:
    | "own-and-verified-senders"
    | "anyone"
    | "invite-only"
    | "create-accounts"
    | "metadata"
    | "full";
  value:
    | "own-and-verified-senders"
    | "anyone"
    | "invite-only"
    | "create-accounts"
    | "metadata"
    | "full";
  /** Overrides on the scope and the scopes that own it, most specific first; the first decides. */
  overrides: {
    scope: string;
    value:
      | "own-and-verified-senders"
      | "anyone"
      | "invite-only"
      | "create-accounts"
      | "metadata"
      | "full";
  }[];
};
type AdminEntitlementsListInput = {
  /** system, org:<slug>, user:<userId>, app:org:<slug>:<appId>, or project:org:<slug>:<projectId> */
  scope: string;
};
type AdminEntitlementsListOutput = {
  key: "email.recipients" | "members.provision" | "agent-traces.content";
  description: string;
  default:
    | "own-and-verified-senders"
    | "anyone"
    | "invite-only"
    | "create-accounts"
    | "metadata"
    | "full";
  value:
    | "own-and-verified-senders"
    | "anyone"
    | "invite-only"
    | "create-accounts"
    | "metadata"
    | "full";
  /** Overrides on the scope and the scopes that own it, most specific first; the first decides. */
  overrides: {
    scope: string;
    value:
      | "own-and-verified-senders"
      | "anyone"
      | "invite-only"
      | "create-accounts"
      | "metadata"
      | "full";
  }[];
}[];
type AdminEmailAssignAddressInput = {
  userId: string;
  /** The part before @: letters, digits, '.', '_' and '-'. Null for three random words. */
  name?: string | null;
};
type AdminEmailAssignAddressOutput = {
  userId: string;
  address: string;
};
type AdminEmailSuspendSendingInput = {
  userId: string;
};
type AdminEmailSuspendSendingOutput = {
  userId: string;
  sendingSuspended: boolean;
};
type AdminEmailResumeSendingInput = {
  userId: string;
};
type AdminEmailResumeSendingOutput = {
  userId: string;
  sendingSuspended: boolean;
};
type AdminHooksListInput = {
  /** system, org:<slug>, user:<userId>, app:<org:<slug> | user:<userId>>:<appId>, or project:<org:<slug> | app:…>:<projectId> */
  scope: string;
  /** The object whose hooks to read: api, auth, automations, telegram, otp, resend, mcp, upload, github, workflows, codemode, blobs. automations and workflows are two separate queues of the Automations object: its event hooks, and its workflows' hooks; check both. */
  object:
    | "api"
    | "auth"
    | "automations"
    | "telegram"
    | "otp"
    | "resend"
    | "mcp"
    | "upload"
    | "github"
    | "workflows"
    | "codemode"
    | "blobs";
  status?: "pending" | "processing" | "failed" | "completed" | null;
  cursor?: string | null;
  pageSize?: number;
};
type AdminHooksListOutput = {
  items: {
    id: string;
    hookName: string;
    status: "pending" | "processing" | "failed" | "completed";
    attempts: number;
    maxAttempts: number;
    lastAttemptAt: string | null;
    nextRetryAt: string | null;
    createdAt: string | null;
    error: string | null;
  }[];
  nextCursor: string | null;
  hasNextPage: boolean;
};
type AdminHooksGetInput = {
  /** system, org:<slug>, user:<userId>, app:<org:<slug> | user:<userId>>:<appId>, or project:<org:<slug> | app:…>:<projectId> */
  scope: string;
  /** The object whose hooks to read: api, auth, automations, telegram, otp, resend, mcp, upload, github, workflows, codemode, blobs. automations and workflows are two separate queues of the Automations object: its event hooks, and its workflows' hooks; check both. */
  object:
    | "api"
    | "auth"
    | "automations"
    | "telegram"
    | "otp"
    | "resend"
    | "mcp"
    | "upload"
    | "github"
    | "workflows"
    | "codemode"
    | "blobs";
  hookId: string;
};
type AdminHooksGetOutput = {
  id: string;
  hookName: string;
  status: "pending" | "processing" | "failed" | "completed";
  attempts: number;
  maxAttempts: number;
  lastAttemptAt: string | null;
  nextRetryAt: string | null;
  createdAt: string | null;
  error: string | null;
  payload: unknown;
} | null;
type AdminHooksFailInput = {
  /** system, org:<slug>, user:<userId>, app:<org:<slug> | user:<userId>>:<appId>, or project:<org:<slug> | app:…>:<projectId> */
  scope: string;
  /** The object whose hooks to read: api, auth, automations, telegram, otp, resend, mcp, upload, github, workflows, codemode, blobs. automations and workflows are two separate queues of the Automations object: its event hooks, and its workflows' hooks; check both. */
  object:
    | "api"
    | "auth"
    | "automations"
    | "telegram"
    | "otp"
    | "resend"
    | "mcp"
    | "upload"
    | "github"
    | "workflows"
    | "codemode"
    | "blobs";
  hookId: string;
};
type AdminHooksFailOutput = {
  result: "failed" | "not_active" | "not_found";
};
type AdminHooksWakeInput = {
  /** system, org:<slug>, user:<userId>, app:<org:<slug> | user:<userId>>:<appId>, or project:<org:<slug> | app:…>:<projectId> */
  scope: string;
  /** The object whose hooks to read: api, auth, automations, telegram, otp, resend, mcp, upload, github, workflows, codemode, blobs. automations and workflows are two separate queues of the Automations object: its event hooks, and its workflows' hooks; check both. */
  object:
    | "api"
    | "auth"
    | "automations"
    | "telegram"
    | "otp"
    | "resend"
    | "mcp"
    | "upload"
    | "github"
    | "workflows"
    | "codemode"
    | "blobs";
};
type AdminHooksWakeOutput = {
  woke: true;
};
type AdminMarketplaceFeatureInput = {
  listingId: string;
  startsAt?: string | null;
  until?: string | null;
  priority?: number;
  note?: string | null;
};
type AdminMarketplaceFeatureOutput = {
  listingId: string;
  name: string;
  state: "active" | "scheduled" | "expired" | "hidden";
  priority: number;
  note: string | null;
  startsAt: string;
  until: string | null;
  featuredBy: string;
  createdAt: string;
  updatedAt: string;
};
type AdminMarketplaceUnfeatureInput = {
  listingId: string;
};
type AdminMarketplaceUnfeatureOutput = {
  listingId: string;
  removed: boolean;
};
type AdminMarketplacePushStaticInput = {
  force?: boolean;
};
type AdminMarketplacePushStaticOutput = {
  publications: (
    | {
        listingId: string;
        slug: string;
        version: string;
        state: "published";
      }
    | {
        listingId: string;
        slug: string;
        version: string;
        workflowInstanceId: string;
        state: "requested";
        workflowStatus: "active";
      }
    | {
        listingId: string;
        slug: string;
        version: string;
        workflowInstanceId: string;
        state: "pending";
        workflowStatus: "active" | "waiting" | "paused";
      }
    | {
        listingId: string;
        slug: string;
        version: string;
        workflowInstanceId: string;
        state: "failed";
        workflowStatus: "errored" | "terminated" | "complete";
        error: {
          name: string;
          message: string;
        };
      }
  )[];
};
type AdminMarketplaceArchiveInput = {
  listingId: string;
};
type AdminMarketplaceArchiveOutput = {
  listingId: string;
  slug: string;
  archived: boolean;
};
type AdminMarketplacePublishAppPackageInput = {
  /** The package; its listing ID is app:<app slug>#<slug>. */
  slug: string;
  version: string;
  metadata: {
    name: string;
    summary: string;
    description: string;
    tags?: string[];
    category: "communication" | "developer-tools" | "operations" | "productivity" | "reporting";
  };
  /** File contents by package-relative path, such as `.marketplace/installation.json`. */
  files: {
    [key: string]: string;
  };
  appId: string;
};
type AdminMarketplacePublishAppPackageOutput = AppPackagePublishResult;
