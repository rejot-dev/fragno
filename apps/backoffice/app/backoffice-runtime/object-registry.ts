import type { WebSearchResult } from "@fragno-dev/cloudflare-fragment/workers-ai";
import type { CodemodeHost } from "@fragno-dev/codemode/execution/codemode-activation-contract";
import type {
  AccountInvitationRecord,
  AccountProfile,
  OAuthConsentPage,
} from "@leyway/api/v0/account";
import type {
  ArtifactSiteDataStatus,
  ArtifactSiteLogEntry,
  ArtifactSiteVisitedLogEntry,
  ArtifactSiteVisitEvent,
  ArtifactSiteRequestInput,
  ArtifactSiteResponse,
} from "@leyway/api/v0/artifacts";
import type {
  AutomationActors,
  AutomationForwardAccept,
  AutomationForwardAcceptCreateInput,
  AutomationForwardAcceptUpdateInput,
} from "@leyway/api/v0/automation";
import type { BillingScopeUsage } from "@leyway/api/v0/billing";
import type {
  AutomationEvent,
  AutomationEventDefinition,
  AutomationEventDefinitionUpdateInput,
  AutomationEventRecord,
} from "@leyway/api/v0/events";
import type {
  MarketplaceIngestionRequestInput,
  MarketplaceIngestionRestartResult,
} from "@leyway/api/v0/marketplace";
import type {
  MarketplaceScope,
  MarketplacePublishResult,
  PackageInstallation,
  PackageInstallStatus,
  PackagesImportLegacyInput,
} from "@leyway/api/v0/marketplace";
import type {
  MarketplaceFeatureEntry,
  MarketplaceFeaturedResult,
  MarketplaceListingDetail,
  MarketplaceListingPageInput,
  MarketplacePublishedListingInput,
} from "@leyway/api/v0/marketplace";
import type {
  OrganizationRole,
  OrganizationInvitationRecord,
  OrganizationMemberPage,
  OrganizationAccessRecord,
  OrganizationMembershipRecord,
  OrganizationRecord,
} from "@leyway/api/v0/organization";
import type { PiAgentWatchTicket } from "@leyway/api/v0/pi";
import type { AppPackagePublicationStatus } from "@leyway/api/v0/publishing";
import type { Reson8RealtimeTicket } from "@leyway/api/v0/reson8";
import type { BackofficeAllocation } from "@leyway/api/v0/shared/allocation";
import type { JsonValue } from "@leyway/api/v0/shared/json";
import type { DirectoryPageInput } from "@leyway/api/v0/shared/pagination";
import type { BackofficePermissionRequirement } from "@leyway/api/v0/shared/permissions";
import {
  type BackofficeContextScope,
  type BackofficeJurisdiction,
  type BackofficeRootOwner,
  type BackofficeRoutableScope,
  type BackofficeScopeIdNames,
  type BackofficeUserContextScope,
  backofficeScopePathSegment,
  parseBackofficeScopePathSegment,
} from "@leyway/api/v0/shared/scope";
import type { AcceptedShare, Share, SharedContents } from "@leyway/api/v0/shares";
import type { GitHubReturnState } from "workers/github-webhook-router-object";
import type { GitHubWebhookRouter } from "workers/github-webhook-router.do";
import type { GitHub } from "workers/github.do";
import type { SqlQuery, SqlQueryCheck } from "workers/lib/backoffice-object-implementation";
import type { IssueIdentityClaimInput, IssueIdentityClaimResult } from "workers/otp-object";
import type { Otp } from "workers/otp.do";
import type { Resend } from "workers/resend.do";
import type { TelegramAdminConfigResponse } from "workers/telegram-object";

import type { FragnoExecutionContext } from "@fragno-dev/core";
import type {
  ResendMailboxAttachmentInput,
  ResendMailboxEmail,
  ResendMailbox,
  ResendOpenMailboxResult,
  ResendPauseMailboxResult,
  ResendAssignMailboxAddressResult,
  ResendReplyFromMailboxResult,
  ResendResumeMailboxSendingResult,
  ResendSendEmailInput,
  ResendSendFromMailboxResult,
  ResendSuspendMailboxSendingResult,
} from "@fragno-dev/resend-fragment";

import type { ClassifierResult } from "@earendil-works/pi-ai";

import type { SiteBuildResult } from "@/artifacts/sites/build.server";
import type { SiteBuilderAuthority } from "@/artifacts/sites/site-builder-authority.server";
import type { SiteDataQuery, SiteDataResult } from "@/artifacts/sites/site-data";
import type { SiteEvent, SiteProbeEvent } from "@/artifacts/sites/site-events";
import type { SiteLinkVisit, SiteProbeReport } from "@/artifacts/sites/site-logs";
import type { BackofficeRootOwnerReference } from "@/backoffice-runtime/resolved-scope";
import type { TelegramAutomationFileMetadata } from "@/backoffice-runtime/telegram-file-response";
import type { AccessCodeCommands } from "@/fragno/access-codes/contracts";
import type {
  AppInstallationOwner,
  BackofficeAppInstallationsCommands,
} from "@/fragno/app-installations/contracts";
import type { BackofficeAppsCommands } from "@/fragno/apps/contracts";
import type {
  AppProvisioningResult,
  AuthAppProvisioningCommands,
} from "@/fragno/auth/app-provisioning";
import type {
  AdministeredMember,
  AnalyticsConsent,
  BackofficeFirstPartyOAuthClient,
  BackofficeFirstPartyOAuthConfig,
  BackofficeMeData,
  Organization,
  OrganizationHookPayload,
  UserAuthorityFacts,
  UserOrganizationAuthorityFacts,
  UserOrganizationAuthorityInput,
  VerifyUserEmailInput,
  VerifyUserEmailResult,
} from "@/fragno/auth/contracts";
import type {
  OrganizationInvitationPage,
  OrganizationMemberNumberedPage,
  OrganizationPage,
} from "@/fragno/auth/directory-records";
import type {
  BackofficeExecutionTokenExchangeInput,
  BackofficeExecutionTokenResult,
} from "@/fragno/auth/execution-token";
import type {
  LeywayMcpRequestAuthorization,
  LeywayMcpRequestCredentials,
} from "@/fragno/auth/mcp-oauth";
import type {
  BackofficeOAuthClientCreateRequest,
  BackofficeOAuthClientCreateResult,
  BackofficeOAuthClientFacts,
  BackofficeOAuthClientListInput,
  BackofficeOAuthClientPage,
  BackofficeOAuthClientRotateSecretInput,
  BackofficeOAuthClientRotateSecretResult,
  BackofficeOAuthClientUpdateInput,
  BackofficeOAuthClientUpdateResult,
} from "@/fragno/auth/oauth-client";
import type {
  AppActionTokenInput,
  PiAgentWatchTicketInput,
  Reson8RealtimeTicketInput,
} from "@/fragno/auth/token-lifecycle";
import type {
  AutomationIngestResult,
  AutomationProjectExecutionTarget,
  MarketplaceIngestionRequestResult,
  StarterAutomationRoutesSeedResult,
} from "@/fragno/automation";
import type { AutomationRouteAuthorityLookup } from "@/fragno/automation/authority";
import type { CodemodeCapabilityGrantsLookup } from "@/fragno/automation/engine/codemode-capability-authority";
import type {
  AutomationEventSource,
  AutomationEventSourceInput,
} from "@/fragno/automation/event-sources";
import type {
  BindExternalIdentityInput,
  BindExternalIdentityResult,
  ExternalIdentityBindingPage,
  GetExternalIdentityBindingInput,
  ListExternalIdentityBindingsInput,
  ResolveExternalIdentityResult,
  RevokeExternalIdentityInput,
  RevokeExternalIdentityResult,
} from "@/fragno/automation/external-identities";
import type {
  ForwardAcceptCreateOutcome,
  ForwardAcceptUpdateOutcome,
} from "@/fragno/automation/forward-accepts-storage-runtime";
import type { LegacyPackageImportOutcome } from "@/fragno/automation/legacy-package-installations";
import type {
  PackageAutomationsUninstallation,
  PackageInstallationInput,
  PackageInstallationOutcome,
} from "@/fragno/automation/package-installations";
import type { PackageInstallationRecord } from "@/fragno/automation/package-installations-storage-runtime";
import type { ProjectWiringTelling } from "@/fragno/automation/project-wiring";
import type { AcceptShareOutcome } from "@/fragno/automation/shares-storage-runtime";
import type {
  BillingAllocationBranch,
  BillingAllocationBranchInput,
  BillingAllocationNode,
  BillingAllocationNodeInput,
  BillingAllocationRoot,
  BillingEventInput,
  BillingRecordEventResult,
  BillingStatement,
  BillingStatementInput,
  BillingTrackerPage,
  BillingTrackerPageInput,
} from "@/fragno/billing";
import type {
  UsageLimitSetting,
  UsageLimitedMeter,
  UsageLimits,
} from "@/fragno/billing/usage-limits";
import type {
  CodemodeExecution,
  CodemodeRunActivation,
  CodemodeRunContext,
  CodemodeRunDetail,
  CodemodeRunPage,
  CodemodeRunPageInput,
} from "@/fragno/codemode/codemode-fragment";
import type { CodemodeRunLease } from "@/fragno/codemode/codemode-object-execute";
import type {
  DurableHookFailResult,
  DurableHookQueueEntry,
  DurableHookQueueOptions,
  DurableHookQueueResponse,
} from "@/fragno/durable-hooks";
import type { GitHubInstallationOwner } from "@/fragno/github";
import type {
  GitHubInstallationMoveParams,
  GitHubInstallationMoveState,
} from "@/fragno/github-installation-move-workflow";
import type {
  MarketplaceAddDraftVersionInput,
  MarketplaceArchiveListingInput,
  MarketplaceListingStorage,
  MarketplaceListingStorageInput,
  MarketplaceArchiveResult,
  MarketplaceCreateDraftListingInput,
  MarketplaceDraftResult,
  MarketplaceFeaturedListing,
  MarketplaceFeatureListingInput,
  MarketplaceInsertStaticEntriesInput,
  MarketplaceInsertStaticEntriesResult,
  MarketplaceLatestPublishedVersions,
  MarketplaceLatestPublishedVersionsInput,
  MarketplaceListingPage,
  MarketplaceListingUpdateResult,
  MarketplaceOwnedListingDetail,
  MarketplaceOwnedListingInput,
  MarketplaceOwnedListingPage,
  MarketplaceOwnedListingPageInput,
  MarketplaceOperationResult,
  MarketplaceStaticPublicationResult,
  MarketplacePublishVersionInput,
  MarketplacePublishVersionResult,
  MarketplaceUnfeatureInput,
  MarketplaceUnfeatureResult,
  MarketplaceUpdateListingInput,
} from "@/fragno/marketplace/contracts";
import type {
  MarketplacePublishPackageInput,
  MarketplacePublishReleaseInput,
  MarketplacePublishReleaseResult,
  MarketplacePackagePublishRequest,
} from "@/fragno/marketplace/package-publishing";
import type {
  AssistantGuideStage,
  OnboardingAnswer,
  UserOnboardingState,
} from "@/fragno/onboarding/contracts";
import type { OverridesCommands } from "@/fragno/overrides/definition";
import type { PiExtractionRequest } from "@/fragno/pi/agent/openai-extraction";
import type {
  PiAgentAddress,
  PiAgentSettledTurn,
  PiAgentViewerAuthorization,
} from "@/fragno/pi/agent/pi-agent-contract";
import type { RecordedPiAgentDefinition } from "@/fragno/pi/agent/pi-agent-records";
import type {
  PiClassificationRequest,
  PiImageGenerationRequest,
} from "@/fragno/pi/agent/pi-models";
import type { PackageAgentsInput } from "@/fragno/pi/manager/package-agents";
import type { IntegrationConnectionRecord } from "@/fragno/runtime-tools/families/integrations/integration-connections";
import type {
  SandboxInstanceRecord,
  SandboxInstanceRequestInput,
  SandboxProvider,
} from "@/fragno/sandbox-manager/contracts";
import type {
  PresenceActivity,
  PresenceActivityResult,
  PresenceMember,
} from "@/presence/contracts";
import type { SandboxCommandResult, SandboxInstanceStatus } from "@/sandbox/contracts";

import type { AutomationRouteProvenance } from "./backoffice-attribution";
import type { IntegrationSetUp } from "./backoffice-telemetry";
import type {
  BackofficeExecutionContext,
  BackofficeRequestExecution,
  BackofficeDeferredExecution,
} from "./context";

export type BackofficeRpcContext = Pick<FragnoExecutionContext, "propagationContext">;

export type BackofficeActionRpcContext = BackofficeRpcContext & {
  execution: BackofficeExecutionContext;
};

export type FetchCommandsOptions = {
  /**
   * Returns the object's response as is, so workerd moves its body without copying each chunk
   * through JavaScript, and cancels it when the client goes away. Otherwise the body is forwarded
   * through a stream that also cancels it when the request aborts, which a body that can idle
   * indefinitely needs. Only for bodies that keep writing or end on their own.
   */
  passThrough?: boolean;
};

export type FetchCommands = {
  fetch(request: Request, options?: FetchCommandsOptions): Promise<Response>;
};

export type BackofficeObjectHttp = FetchCommands & {
  fetchAuthorized(request: Request, context: BackofficeActionRpcContext): Promise<Response>;
};

/** Separates finite Durable Object RPC commands from native HTTP request/response transport. */
export type BackofficeObjectHandle<TCommands> = {
  commands: TCommands;
  http: BackofficeObjectHttp;
};

type AwaitedMethodReturn<TObject, TKey extends keyof TObject> = TObject[TKey] extends (
  ...args: infer _Args
) => Promise<infer TResult>
  ? TResult
  : never;

/** Exposes durable hook inspection and recovery as finite serializable Durable Object commands. */
export type DurableHookCommands = {
  getDurableHookQueue(options?: DurableHookQueueOptions): Promise<DurableHookQueueResponse>;
  getDurableHook(hookId: string): Promise<DurableHookQueueEntry | null>;
  /**
   * Stops a pending or processing hook for good, such as one that takes its object down whenever it
   * runs. Its own failure handling does not run.
   */
  failDurableHook(hookId: string): Promise<DurableHookFailResult>;
  /**
   * Fires the object's alarm now, which runs its due hooks and schedules the next alarm: recovers
   * an object whose alarm was lost.
   */
  wakeDurableHooks(): Promise<void>;
};

export type AutomationsDurableHookFragment = "automation" | "workflows";

type ScopedObjects<TObject> = {
  singleton(): TObject;
  "for"(scope: BackofficeContextScope): TObject;
  forName(name: string): TObject;
};

/** Live provider evidence that inbound deliveries reach this deployment's webhook URL. */
export type WebhookRegistrationCheck = { registered: boolean; message: string };

export type AdminConfigurableCommands<TConfig = unknown> = {
  getAdminConfig(): Promise<TConfig>;
  resetAdminConfig(): Promise<TConfig>;
  setAdminConfig(...args: unknown[]): Promise<TConfig>;
};

export type ScenarioAuthFixture = {
  users?: ReadonlyArray<{
    id: string;
    email: string;
    role: "user" | "admin";
    status: "active" | "banned";
  }>;
  organizations?: ReadonlyArray<{
    id: string;
    name: string;
    slug: string;
    ownerUserId: string;
    ownerRoles: readonly string[];
  }>;
  members?: ReadonlyArray<{
    organizationId: string;
    userId: string;
    roles: readonly string[];
  }>;
  removedMembers?: ReadonlyArray<{ organizationId: string; userId: string }>;
  /** Users who signed up, by email, who start onboarded, as scenarios rarely onboard them. */
  onboardedEmails?: readonly string[];
  /**
   * Users who signed up, by email, who start as onboarding leaves people: onboarded, with the
   * assistant still to guide them.
   */
  guidedEmails?: readonly string[];
};

export type GrantBackofficeAdminResult =
  | { status: "granted"; userId: string }
  | { status: "already_admin"; userId: string }
  | { status: "email_not_verified"; userId: string }
  | { status: "user_not_found" }
  | { status: "user_not_active" };

export type AdminOrganizationRecord = {
  organizationId: string;
  name: string;
  slug: string;
  ownerUserId: string;
};

/** Invitations addressed to a user's email, listed only once they verified they own it. */
export type AccountInvitationListing =
  | { status: "email-unverified" }
  | { status: "listed"; invitations: AccountInvitationRecord[] };

/** A user whose email address an administrator marked as verified. */
export type AdminUserEmailVerificationRecord = {
  userId: string;
  email: string;
  status: "verified" | "already_verified";
};

export type AdminOrganizationMemberRecord = {
  organizationId: string;
  userId: string;
  roles: string[];
};

/** A member an administrator provisioned, and whether their account was created for it. */
export type AdminProvisionedMemberRecord = AdminOrganizationMemberRecord & { created: boolean };

/** What provisioning a member did: made a new account a member, or invited an existing one. */
export type ProvisionedOrganizationMember =
  | { kind: "provisioned"; userId: string; roles: string[] }
  | { kind: "invited"; invitation: OrganizationInvitationRecord };

/** The organization whose members act in another, or null when only its own members do. */
export type OrganizationManagerRecord = {
  organizationId: string;
  managingOrganizationId: string | null;
};

export type OrganizationReference = { organizationId: string; name: string; slug: string };

/** An organization another one manages, as the managing organization lists its clients. */
export type ManagedOrganizationRecord = OrganizationReference & {
  createdAt: string;
  memberCount: number;
};

/** Who acts in an organization: its members, the organization managing it, and those it manages. */
export type OrganizationRelations = {
  memberCount: number;
  managingOrganization: OrganizationReference | null;
  managedOrganizations: ManagedOrganizationRecord[];
};

/**
 * An organization through which someone else may act in a user's personal workspace, as the user
 * is told while onboarding, and whether the user may leave it.
 */
export type PersonalWorkspaceAdministration = OrganizationReference & {
  /** The organization managing it, whose owners and admins act in it too; null when none does. */
  managingOrganizationName: string | null;
  leavable: boolean;
};

export type AuthCommands = DurableHookCommands &
  AuthAppProvisioningCommands & {
    enqueueEmailVerificationHook(
      input: { userId: string; email: string },
      propagationContext?: Readonly<Record<string, string>> | null,
    ): Promise<string>;
    enqueueOrganizationHook(
      hookName: "onOrganizationCreated" | "onOrganizationUpdated",
      payload: OrganizationHookPayload,
      propagationContext?: Readonly<Record<string, string>> | null,
    ): Promise<string>;
    verifyUserEmail(input: VerifyUserEmailInput): Promise<VerifyUserEmailResult>;
    getBackofficeMe(input: {
      userId: string;
      activeOrganizationId: string | null;
    }): Promise<BackofficeMeData | null>;
    /** Creates an OAuth client owned by the administrator principal, not an organization installation. */
    createAdminOAuthClient(
      input: BackofficeOAuthClientCreateRequest & { administratorUserId: string },
    ): Promise<BackofficeOAuthClientCreateResult>;
    /** Reads the global, credential-free OAuth catalog under live administrator authority. */
    listAdminOAuthClients(
      input: BackofficeOAuthClientListInput & { administratorUserId: string },
    ): Promise<BackofficeOAuthClientPage>;
    /** Changes an administrator-owned client's redirects, scopes, and client credentials. */
    updateAdminOAuthClient(
      input: BackofficeOAuthClientUpdateInput & { administratorUserId: string },
    ): Promise<BackofficeOAuthClientUpdateResult>;
    /** Replaces an administrator-owned confidential client's secret, returning it once. */
    rotateAdminOAuthClientSecret(
      input: BackofficeOAuthClientRotateSecretInput & { administratorUserId: string },
    ): Promise<BackofficeOAuthClientRotateSecretResult>;
    /** Reads Auth-owned OAuth client facts without exposing credentials. */
    getOAuthClientFacts(input: { clientId: string }): Promise<BackofficeOAuthClientFacts | null>;
    /** Signs a short-lived code that lets the app's server claim an approved installation. */
    issueAppInstallationCode(input: {
      appId: string;
      owner: AppInstallationOwner;
      activation: number;
    }): Promise<{ code: string }>;
    /** Signs one request to an app's action endpoint; the token is valid only for that body. */
    issueAppActionToken(input: AppActionTokenInput): Promise<{ token: string }>;
    /** Signs a short-lived ticket that opens one agent's view socket with the execution named. */
    issuePiAgentWatchTicket(input: PiAgentWatchTicketInput): Promise<PiAgentWatchTicket>;
    /** Signs a short-lived ticket that opens a Reson8 realtime stream with the execution named. */
    issueReson8RealtimeTicket(input: Reson8RealtimeTicketInput): Promise<Reson8RealtimeTicket>;
    getFirstPartyOAuthConfig(input: {
      requestUrl: string;
      client: BackofficeFirstPartyOAuthClient;
    }): Promise<BackofficeFirstPartyOAuthConfig>;
    /** Verifies an installed app's client-credentials token and returns its registered app. */
    authenticateInstalledAppClient(input: {
      requestUrl: string;
      oauthAccessToken: string;
    }): Promise<{ appId: string }>;
    /** Verifies an MCP request's OAuth credential and returns its workspace or rejection. */
    authorizeMcpRequest(input: LeywayMcpRequestCredentials): Promise<LeywayMcpRequestAuthorization>;
    /** Exchanges OAuth identity under a server-controlled execution policy, not app registration alone. */
    exchangeBackofficeExecutionToken(
      input: BackofficeExecutionTokenExchangeInput,
    ): Promise<BackofficeExecutionTokenResult>;
    getUserAuthorityFacts(input: {
      userId: string;
      organizationId?: string;
    }): Promise<UserAuthorityFacts>;
    /** Live: whether the administrator owns or administers an organization the member belongs to. */
    findAdministeredMember(input: {
      administratorId: string;
      memberId: string;
    }): Promise<AdministeredMember | null>;
    /** Where a root owner named by ID keeps its objects; null when it does not exist. */
    findRootOwnerScope(
      owner: BackofficeRootOwnerReference,
    ): Promise<BackofficeRootOwner<BackofficeScopeIdNames> | null>;
    /** Resolves live user status and roles for exactly one organization, without session metadata. */
    getUserOrganizationAuthorityFacts(
      input: UserOrganizationAuthorityInput,
    ): Promise<UserOrganizationAuthorityFacts>;
    /** Grants global administrator access; only the first administrator may be unverified. */
    grantBackofficeAdminByEmail(input: { email: string }): Promise<GrantBackofficeAdminResult>;
    createAdminOrganization(input: {
      name: string;
      slug: string;
      ownerEmail: string;
    }): Promise<AdminOrganizationRecord>;
    /**
     * Creates an organization owned by the user, with the first free slug its name suggests. The
     * same ID again returns the organization it created.
     */
    createUserOrganization(input: {
      id: string;
      userId: string;
      name: string;
    }): Promise<{ id: string; slug: string }>;
    /**
     * Creates a client organization that one the user owns or administers manages. The same ID
     * again returns the organization it created.
     */
    createManagedOrganization(input: {
      id: string;
      userId: string;
      managingOrganizationId: string;
      name: string;
    }): Promise<{ id: string; slug: string }>;
    /** Fixes the jurisdiction of a user's personal scope, which creates it; once fixed, it stays. */
    chooseUserJurisdiction(input: {
      userId: string;
      jurisdiction: BackofficeJurisdiction | null;
    }): Promise<void>;
    /** Ends a user's onboarding, which opens Backoffice to them; again, it changes nothing. */
    finishUserOnboarding(input: { userId: string }): Promise<void>;
    /** Records whether the user allows analytics in Backoffice; a later choice replaces it. */
    answerAnalyticsConsent(input: { userId: string; consent: AnalyticsConsent }): Promise<void>;
    /** Records how far the assistant has guided the user; finished stays finished. */
    advanceAssistantGuide(input: {
      userId: string;
      stage: Exclude<AssistantGuideStage, "welcome">;
    }): Promise<void>;
    /** The organizations through which someone else may act in the user's personal workspace. */
    listPersonalWorkspaceAdministrations(input: {
      userId: string;
    }): Promise<PersonalWorkspaceAdministration[]>;
    /**
     * Removes the user from the organization, which ends its owners' and admins' access to their
     * personal workspace. An organization's last owner may not leave unless another manages it.
     */
    leaveOrganization(input: {
      userId: string;
      organizationId: string;
    }): Promise<AppProvisioningResult<null>>;
    /** Marks an email address verified without the owner proving it, as an administrator. */
    verifyAdminUserEmail(input: { email: string }): Promise<AdminUserEmailVerificationRecord>;
    addAdminOrganizationMember(input: {
      organizationId: string;
      userEmail: string;
      roles: readonly OrganizationRole[];
    }): Promise<AdminOrganizationMemberRecord>;
    removeAdminOrganizationMember(input: {
      organizationId: string;
      userEmail: string;
    }): Promise<AdminOrganizationMemberRecord>;
    /**
     * Makes the address a member, creating its account, with its personal workspace, when it has none. An
     * administrator adds an existing account directly.
     */
    provisionAdminOrganizationMember(input: {
      organizationId: string;
      email: string;
      name: string;
      roles: readonly OrganizationRole[];
    }): Promise<AdminProvisionedMemberRecord>;
    // Directory commands do not authorize: callers pass the principal or organization that kernel
    // authorization already established for the execution.
    getAccountProfile(input: { userId: string }): Promise<AccountProfile>;
    updateAccountProfile(input: { userId: string; name: string }): Promise<AccountProfile>;
    listAccountOrganizations(input: { userId: string }): Promise<OrganizationMembershipRecord[]>;
    listAccountInvitations(input: { userId: string }): Promise<AccountInvitationListing>;
    /** Accepts as the user, so Better Auth enforces the recipient email, expiry, and status. */
    acceptAccountInvitation(input: {
      userId: string;
      invitationId: string;
    }): Promise<OrganizationMembershipRecord>;
    listAccountOAuthConsents(
      input: { userId: string } & DirectoryPageInput,
    ): Promise<OAuthConsentPage>;
    getOrganization(input: { organizationId: string }): Promise<OrganizationRecord | null>;
    getOrganizationMembership(input: {
      organizationId: string;
      userId: string;
    }): Promise<OrganizationMembershipRecord | null>;
    getOrganizationAccess(input: {
      organizationId: string;
      userId: string;
    }): Promise<OrganizationAccessRecord | null>;
    updateOrganization(input: {
      organizationId: string;
      name: string;
    }): Promise<OrganizationRecord>;
    /**
     * Lets the managing organization's members act in the organization, with their role there as
     * admin at most, or with null ends that. Their access is not membership and does not chain.
     */
    setOrganizationManager(input: {
      organizationId: string;
      managingOrganizationId: string | null;
    }): Promise<OrganizationManagerRecord>;
    /** The organization's member count, its manager, and the organizations it manages by name. */
    getOrganizationRelations(input: { organizationId: string }): Promise<OrganizationRelations>;
    listOrganizations(input: DirectoryPageInput): Promise<OrganizationPage>;
    listOrganizationMembers(
      input: { organizationId: string } & DirectoryPageInput,
    ): Promise<OrganizationMemberPage>;
    /** The members page's numbered pages, oldest member first. */
    listOrganizationMembersByPage(input: {
      organizationId: string;
      page: number;
      pageSize: number;
    }): Promise<OrganizationMemberNumberedPage>;
    listOrganizationInvitations(
      input: { organizationId: string } & DirectoryPageInput,
    ): Promise<OrganizationInvitationPage>;
    /** Invites as the inviter, so Better Auth enforces membership, duplicate, and owner-role rules. */
    createOrganizationInvitation(input: {
      organizationId: string;
      inviterUserId: string;
      email: string;
      roles: readonly OrganizationRole[];
    }): Promise<OrganizationInvitationRecord>;
    /**
     * Makes the address a member as one of the organization's owners or admins, or of the
     * organization managing it, creating its account, with its personal workspace, when it has none. An
     * existing account is invited instead: no one joins an organization they did not choose.
     */
    provisionOrganizationMember(input: {
      organizationId: string;
      actorUserId: string;
      email: string;
      name: string;
      roles: readonly OrganizationRole[];
    }): Promise<AppProvisioningResult<ProvisionedOrganizationMember>>;
    getAllOrganizations(): Promise<Organization[]>;
    getOrganizationBySlug(
      slug: string,
    ): Promise<Pick<Organization, "id" | "slug" | "jurisdiction"> | null>;
    hasOrganizationMember(input: { organizationId: string; userId: string }): Promise<boolean>;
    getDevOrganizations(): Promise<
      Array<
        Pick<Organization, "id" | "name" | "slug" | "createdBy"> & {
          createdAt: Date;
          updatedAt: Date;
        }
      >
    >;
    /**
     * Applies deterministic auth state for scenario setup without sessions or lifecycle hooks.
     * Production auth flows must use Better Auth's public endpoints instead.
     */
    applyScenarioFixture(fixture: ScenarioAuthFixture): Promise<void>;
    getScenarioMemberRoles(input: {
      organizationId: string;
      userId: string;
    }): Promise<string[] | null>;
  };

/**
 * Starts an object ahead of the pages that use it. Resolves once its constructor's
 * initialization has finished, so a page request after it finds the object ready.
 */
export type WarmableCommands = {
  warm(): Promise<void>;
};

export type ApiCommands = WarmableCommands & DurableHookCommands;

export type WorkersAiModelDescription =
  | {
      status: "available";
      inputSchema: Record<string, unknown>;
      outputSchema: Record<string, unknown>;
    }
  | { status: "unavailable"; reason: string };

export type PiManagerCommands = WarmableCommands & {
  /**
   * An agent reports each settled turn, so its queue can hand the agent its next item, with the
   * event recording how it ended, which the agent its prompt replies to receives.
   */
  reportSettledTurn(input: PiAgentSettledTurn): Promise<void>;
  /** What the scope's agent may do now, by its definition; nothing when no agent has the name. */
  getAgentPermissions(input: { agentName: string }): Promise<BackofficePermissionRequirement[]>;
  /**
   * Whether the execution may watch the agent's conversation, which needs `pi.read`, and if so what
   * waits in its queue; an agent asks when a viewer connects to its view socket.
   */
  authorizeViewer(input: {
    agentName: string;
    execution: BackofficeExecutionContext;
  }): Promise<PiAgentViewerAuthorization>;
  /**
   * Classifies and records the usage on the ledger of the scope's root owner, for `allocation`,
   * the allocation of the work that asked.
   */
  classify(input: {
    request: PiClassificationRequest;
    allocation: BackofficeAllocation;
  }): Promise<{ answers: ClassifierResult["answers"] }>;
  /** Generates one image, recorded like `classify`. */
  generateImage(input: {
    request: PiImageGenerationRequest;
    allocation: BackofficeAllocation;
  }): Promise<{ bytes: Uint8Array }>;
  /** Reads files into an answer that matches a JSON Schema, recorded like `classify`. */
  extract(input: {
    request: PiExtractionRequest;
    allocation: BackofficeAllocation;
  }): Promise<{ output: JsonValue }>;
  /** A Workers AI model's input and output JSON Schemas as Cloudflare publishes them. */
  describeWorkersAiModel(input: { model: string }): Promise<WorkersAiModelDescription>;
  /** Runs a Workers AI model and records the neurons it cost, like `classify`. */
  runWorkersAi(input: {
    model: string;
    input: Record<string, JsonValue>;
    allocation: BackofficeAllocation;
  }): Promise<{ output: JsonValue }>;
  /** Searches the web and records the search's price, like `classify`. */
  searchWeb(input: {
    query: string;
    allocation: BackofficeAllocation;
  }): Promise<{ results: WebSearchResult[] }>;
  /** Whether `applyPackageAgents` would accept a package's agents, checked before installing. */
  checkPackageAgents(
    input: Omit<PackageAgentsInput, "actors">,
  ): Promise<PackageInstallationOutcome>;
  /** Makes a package's agents in this scope match its declaration; installing calls it. */
  applyPackageAgents(input: PackageAgentsInput): Promise<PackageInstallationOutcome>;
  /** Deletes a package's agents in this scope and returns their names; uninstalling calls it. */
  removePackageAgents(input: { listingId: string; actors: AutomationActors }): Promise<string[]>;
};

export type BillingCommands = WarmableCommands & {
  recordEvent(
    input: BillingEventInput,
    context?: BackofficeRpcContext,
  ): Promise<BillingRecordEventResult>;
  getStatement(input: BillingStatementInput): Promise<BillingStatement>;
  getTrackers(input: BillingTrackerPageInput): Promise<BillingTrackerPage>;
  /** The owner's limits and usage in the current UTC month. */
  getUsageLimits(): Promise<UsageLimits>;
  setUsageLimit(input: {
    meter: UsageLimitedMeter;
    setting: UsageLimitSetting;
  }): Promise<UsageLimits>;
  getAllocationRoots(period: string): Promise<BillingAllocationRoot[]>;
  /** What AI cost at a node of an owner's tree on one axis, and at each of its children. */
  getAllocationBranch(input: BillingAllocationBranchInput): Promise<BillingAllocationBranch>;
  /** Deprecated for `getAllocationBranch`: the node's children in every period it is read in. */
  getAllocationNode(input: BillingAllocationNodeInput): Promise<BillingAllocationNode>;
  /** What a scope used in a period: its own meters and its costliest workflow files, in one read. */
  getScopeUsage(input: {
    scope: BackofficeContextScope;
    period: string;
  }): Promise<BillingScopeUsage>;
};

/**
 * Executes activations through the codemode bridge and records each one as a run, with the tool
 * calls its guest makes; a workflow activation is one runner tick. Failures of runs other than
 * ticks become `codemode` events in the same scope's Automations object.
 */
export type CodemodeCommands = WarmableCommands &
  DurableHookCommands & {
    execute<TActivation extends CodemodeRunActivation>(
      activation: TActivation,
      context: CodemodeRunContext,
      host: CodemodeHost,
      lease: CodemodeRunLease,
      // `provider.tool` names whose results the run's history keeps as `[redacted]`.
      redactedResults: readonly string[],
    ): Promise<CodemodeExecution<TActivation>>;
    getRun(runId: string): Promise<CodemodeRunDetail | null>;
    listRuns(input: CodemodeRunPageInput): Promise<CodemodeRunPage>;
    /**
     * Builds the site at `sitePath` as `context.execution`, one build of a site at a time. Its
     * compile shares the slot of `parentRun`, the run whose tool call asked, if any. `authority`
     * is what the caller, which holds the builder's grants, found they may let its Worker do.
     */
    buildSite(
      sitePath: string,
      context: BackofficeActionRpcContext,
      parentRun: string | null,
      authority: SiteBuilderAuthority,
    ): Promise<SiteBuildResult>;
  };

export type MarketplaceCommands = {
  publishRelease(
    input: MarketplacePublishReleaseInput,
    context: BackofficeActionRpcContext,
  ): Promise<MarketplacePublishReleaseResult>;
  publishPackage(
    input: MarketplacePublishPackageInput,
    context: BackofficeActionRpcContext,
  ): Promise<MarketplacePublishResult>;
  beginPackagePublish(
    request: MarketplacePackagePublishRequest,
    context: BackofficeActionRpcContext,
  ): Promise<"publishing" | "published">;
  completePackagePublish(
    request: MarketplacePackagePublishRequest,
    context: BackofficeActionRpcContext,
  ): Promise<void>;
  failPackagePublish(input: {
    listingId: string;
    version: string;
    workflowInstanceId: string;
  }): Promise<void>;
  listPublishedListings(input?: MarketplaceListingPageInput): Promise<MarketplaceListingPage>;
  getPublishedListing(
    input: MarketplacePublishedListingInput,
  ): Promise<MarketplaceListingDetail | null>;
  getListingStorage(
    input: MarketplaceListingStorageInput,
  ): Promise<MarketplaceListingStorage | null>;
  getLatestPublishedVersions(
    input: MarketplaceLatestPublishedVersionsInput,
  ): Promise<MarketplaceLatestPublishedVersions>;
  listFeaturedListings(): Promise<{ listings: MarketplaceFeaturedListing[] }>;
  listFeatureEntries(): Promise<MarketplaceFeaturedResult>;
  featureListing(
    input: MarketplaceFeatureListingInput,
  ): Promise<MarketplaceOperationResult<MarketplaceFeatureEntry>>;
  unfeatureListing(
    input: MarketplaceUnfeatureInput,
  ): Promise<MarketplaceOperationResult<MarketplaceUnfeatureResult>>;
  listOwnedListings(input: MarketplaceOwnedListingPageInput): Promise<MarketplaceOwnedListingPage>;
  getOwnedListing(
    input: MarketplaceOwnedListingInput,
  ): Promise<MarketplaceOwnedListingDetail | null>;
  insertStaticEntries(
    input: MarketplaceInsertStaticEntriesInput,
  ): Promise<MarketplaceOperationResult<MarketplaceInsertStaticEntriesResult>>;
  createDraftListing(
    input: MarketplaceCreateDraftListingInput,
  ): Promise<MarketplaceOperationResult<MarketplaceDraftResult>>;
  addDraftVersion(
    input: MarketplaceAddDraftVersionInput,
  ): Promise<MarketplaceOperationResult<MarketplaceDraftResult>>;
  updateListing(
    input: MarketplaceUpdateListingInput,
  ): Promise<MarketplaceOperationResult<MarketplaceListingUpdateResult>>;
  publishVersion(
    input: MarketplacePublishVersionInput,
  ): Promise<MarketplaceOperationResult<MarketplacePublishVersionResult>>;
  archiveListing(
    input: MarketplaceArchiveListingInput,
  ): Promise<MarketplaceOperationResult<MarketplaceArchiveResult>>;
};

export type AutomationsCommands = {
  /** Captured bytes become immutable workflow input; returns whether this call created the instance. */
  requestMarketplacePackagePublish(
    request: MarketplacePackagePublishRequest,
    context: BackofficeActionRpcContext,
  ): Promise<boolean>;
  triggerIngestEvent(
    event: AutomationEvent,
    context?: BackofficeRpcContext,
  ): Promise<AutomationIngestResult>;
  ingestEvent(
    event: AutomationEvent,
    context?: BackofficeRpcContext,
  ): Promise<AutomationIngestResult>;
  /** Trusted authority lookup; it must not require the permission it is being used to resolve. */
  getRouteForAuthority(input: { id: string }): ReturnType<AutomationRouteAuthorityLookup>;
  /** Reports a connection someone set up in this scope; see `IntegrationSetUp`. */
  reportIntegrationSetUp(input: IntegrationSetUp): Promise<void>;
  /** Who maintains a route and who created it, for attributing its work. */
  getRouteProvenance(input: { id: string }): Promise<AutomationRouteProvenance | null>;
  /** Trusted authority lookup: what a codemode run here was started allowing `actor` to do. */
  getWorkflowCapabilityGrants(
    input: Omit<Parameters<CodemodeCapabilityGrantsLookup>[0], "ownerScope">,
  ): ReturnType<CodemodeCapabilityGrantsLookup>;
  seedStarterAutomationRoutes(): Promise<StarterAutomationRoutesSeedResult>;
  /** Asks each of an owner's active projects to tell it how the project is wired. */
  askProjectsForWiring(): Promise<{ asked: number }>;
  /** Has a project tell its owner how it is wired now. */
  publishProjectWiring(): Promise<void>;
  /** Keeps how one of an owner's projects told it it is wired, unless it holds a later read. */
  recordProjectWiring(telling: ProjectWiringTelling): Promise<void>;
  /** Only System's Automations onboard people; starting again finds the onboarding started. */
  startUserOnboarding(input: { userId: string }): Promise<UserOnboardingState>;
  answerUserOnboarding(input: { userId: string; answer: OnboardingAnswer }): Promise<void>;
  /** Only System's Automations move GitHub installations; moving again finds the move started. */
  startGitHubInstallationMove(input: {
    signInState: string;
    move: GitHubInstallationMoveParams;
  }): Promise<{ instanceId: string }>;
  readGitHubInstallationMove(input: { instanceId: string }): Promise<GitHubInstallationMoveState>;
  /** Only singleton Automations may run bundled marketplace publication workflows. */
  requestStaticMarketplacePublications(input?: {
    force?: boolean;
  }): Promise<MarketplaceStaticPublicationResult>;
  requestMarketplaceIngestion(
    input: MarketplaceIngestionRequestInput,
    context: BackofficeActionRpcContext,
  ): Promise<MarketplaceIngestionRequestResult>;
  restartMarketplaceIngestion(
    input: MarketplaceIngestionRequestInput,
    context: BackofficeActionRpcContext,
  ): Promise<MarketplaceIngestionRestartResult>;
  /** Where an installation into `targetScope` this organization coordinates stands. */
  getMarketplaceIngestionStatus(input: {
    workflowInstanceId: string;
    targetScope: BackofficeRoutableScope;
  }): Promise<PackageInstallStatus | null>;
  /** Only System's Automations publish; where a publication into `marketplace` stands. */
  getMarketplacePublicationStatus(input: {
    workflowInstanceId: string;
    marketplace: MarketplaceScope;
  }): Promise<AppPackagePublicationStatus | null>;
  bindExternalIdentity(
    input: BindExternalIdentityInput,
    context: BackofficeActionRpcContext,
  ): Promise<BindExternalIdentityResult>;
  revokeExternalIdentity(
    input: RevokeExternalIdentityInput,
    context: BackofficeActionRpcContext,
  ): Promise<RevokeExternalIdentityResult>;
  resolveExternalIdentity(
    input: GetExternalIdentityBindingInput,
    context: BackofficeActionRpcContext,
  ): Promise<ResolveExternalIdentityResult>;
  listExternalIdentityBindings(
    input: ListExternalIdentityBindingsInput,
    context: BackofficeActionRpcContext,
  ): Promise<ExternalIdentityBindingPage>;
  /** One source's events of one type in this scope, newest first; a null cursor is the last page. */
  listEventsOfType(input: {
    source: string;
    eventType: string;
    cursor: string | null;
  }): Promise<{ events: (AutomationEventRecord & { createdAt: string })[]; cursor: string | null }>;
  /** Each agent's latest definition change in this scope's `pi` events. */
  listRecordedPiAgentDefinitions(): Promise<RecordedPiAgentDefinition[]>;
  /** Every connection as this scope's `integrations` events leave it, disconnected ones too. */
  listIntegrationConnections(): Promise<IntegrationConnectionRecord[]>;
  listEventSources(): Promise<AutomationEventSource[]>;
  getEventSource(input: { source: string }): Promise<AutomationEventSource | null>;
  ensureEventSource(input: AutomationEventSourceInput): Promise<AutomationEventSource>;
  listEventDefinitions(): Promise<AutomationEventDefinition[]>;
  getEventDefinition(input: {
    source: string;
    eventType: string;
  }): Promise<AutomationEventDefinition | null>;
  updateEventDefinition(
    input: AutomationEventDefinitionUpdateInput,
  ): Promise<AutomationEventDefinition | null>;
  resolveProjectForExecution(input: {
    projectId?: string;
    slug?: string;
  }): Promise<AutomationProjectExecutionTarget | null>;
  listPackageInstallations(): Promise<PackageInstallation[]>;
  getPackageInstallation(input: { listingId: string }): Promise<PackageInstallation | null>;
  /** The installation and the install run that last wrote it, which installing checks against. */
  getPackageInstallationRecord(input: {
    listingId: string;
  }): Promise<PackageInstallationRecord | null>;
  /** Folders and blobs this scope shares, by share ID; deleting one revokes it. */
  createShare(input: {
    shareId: string;
    of: SharedContents;
    target: BackofficeRoutableScope;
  }): Promise<Share>;
  getShare(input: { shareId: string }): Promise<Share | null>;
  listShares(): Promise<Share[]>;
  deleteShare(input: { shareId: string }): Promise<boolean>;
  /** Shares other scopes offered and this scope accepted, by share ID. */
  acceptShare(input: {
    shareId: string;
    name: string;
    source: BackofficeRoutableScope;
    of: SharedContents;
  }): Promise<AcceptShareOutcome>;
  /** The share this scope reads at /shared/<name>/. */
  getAcceptedShareByName(input: { name: string }): Promise<AcceptedShare | null>;
  listAcceptedShares(): Promise<AcceptedShare[]>;
  deleteAcceptedShare(input: { shareId: string }): Promise<boolean>;
  /** Which scopes of other owners may forward events into this one, and what it takes in from them. */
  listForwardAccepts(): Promise<AutomationForwardAccept[]>;
  createForwardAccept(
    input: AutomationForwardAcceptCreateInput,
  ): Promise<ForwardAcceptCreateOutcome>;
  updateForwardAccept(
    input: AutomationForwardAcceptUpdateInput,
  ): Promise<ForwardAcceptUpdateOutcome>;
  /** Returns whether the accept existed. */
  deleteForwardAccept(input: { id: string }): Promise<boolean>;
  /** Records a package installation and syncs the routes and event definitions it declares here. */
  applyPackageInstallation(input: PackageInstallationInput): Promise<PackageInstallationOutcome>;
  uninstallPackage(input: { listingId: string }): Promise<PackageAutomationsUninstallation | null>;
  /** Imports the workspace's legacy Marketplace lock into installation records. */
  importLegacyPackageInstallations(
    input: PackagesImportLegacyInput,
  ): Promise<LegacyPackageImportOutcome>;
  /** Idempotent on the app and its identifier for the project. */
  provisionAppProject(input: {
    appId: string;
    externalProjectId: string;
    name: string;
    createdByUserId: string;
  }): Promise<{ projectId: string; slug: string; created: boolean }>;
  getDurableHookQueue(
    fragment: AutomationsDurableHookFragment,
    options?: DurableHookQueueOptions,
  ): Promise<DurableHookQueueResponse>;
  getDurableHook(
    fragment: AutomationsDurableHookFragment,
    hookId: string,
  ): Promise<DurableHookQueueEntry | null>;
  failDurableHook(
    fragment: AutomationsDurableHookFragment,
    hookId: string,
  ): Promise<DurableHookFailResult>;
  /** Both fragments' hooks share the object's alarm, so one wake runs either's. */
  wakeDurableHooks: DurableHookCommands["wakeDurableHooks"];
  /** Runs each of a page's queries on an empty database of the relations pages read. */
  checkPageQueries(queries: SqlQuery[]): Promise<SqlQueryCheck[]>;
};

export type TelegramCommands = DurableHookCommands &
  AdminConfigurableCommands<TelegramAdminConfigResponse> & {
    getAutomationFile(input: { fileId: string }): Promise<TelegramAutomationFileMetadata>;
    /** Throws when Telegram is not configured. */
    checkWebhook(): Promise<WebhookRegistrationCheck>;
  };

export type OtpCommands = DurableHookCommands &
  AccessCodeCommands & {
    issueEmailVerification(
      input: Parameters<Otp["issueEmailVerification"]>[0],
    ): Promise<AwaitedMethodReturn<Otp, "issueEmailVerification">>;
    confirmEmailVerificationChallenge(
      input: Parameters<Otp["confirmEmailVerificationChallenge"]>[0],
    ): Promise<AwaitedMethodReturn<Otp, "confirmEmailVerificationChallenge">>;
    issueIdentityClaim(
      input: IssueIdentityClaimInput,
      execution: BackofficeDeferredExecution,
    ): Promise<IssueIdentityClaimResult>;
    getIdentityClaim(input: {
      externalId: string;
      code: string;
    }): Promise<AwaitedMethodReturn<Otp, "getIdentityClaim">>;
    confirmIdentityClaim(
      input: { externalId: string; code: string },
      execution: BackofficeRequestExecution,
    ): Promise<AwaitedMethodReturn<Otp, "confirmIdentityClaim">>;
  };

export type ResendCommands = DurableHookCommands &
  AdminConfigurableCommands<AwaitedMethodReturn<Resend, "getAdminConfig">> & {
    queueEmail(
      input: ResendSendEmailInput,
      options: { idempotencyKey: string; senderName: string | null },
    ): Promise<void>;
    /** Throws when Resend is not configured. */
    checkWebhook(): Promise<WebhookRegistrationCheck>;
  };
/** An attachment of a received email, with a Resend download URL that expires at expiresAt. */
export type MailboxEmailAttachment = {
  id: string;
  filename: string | null;
  contentType: string;
  size: number;
  downloadUrl: string;
  expiresAt: string;
};

/**
 * People's email addresses, which only the platform Resend account, in System's Resend object,
 * has. Each operation acts for the owner it names, so callers pass an authorized user scope.
 */
export type MailboxCommands = {
  getMailbox(owner: BackofficeUserContextScope): Promise<ResendMailbox | null>;
  /** Resumes the owner's mailbox; only an owner without one gets `address`. */
  openMailbox(owner: BackofficeUserContextScope, address: string): Promise<ResendOpenMailboxResult>;
  pauseMailbox(owner: BackofficeUserContextScope): Promise<ResendPauseMailboxResult>;
  /** Moves the owner's mailbox to `address`, or opens one there for an owner without it. */
  assignMailboxAddress(
    owner: BackofficeUserContextScope,
    address: string,
  ): Promise<ResendAssignMailboxAddressResult>;
  /** Null unless the email arrived at one of the owner's addresses. */
  getMailboxEmail(
    owner: BackofficeUserContextScope,
    emailMessageId: string,
  ): Promise<ResendMailboxEmail | null>;
  /** Null unless the email arrived at one of the owner's addresses and has the attachment. */
  getMailboxEmailAttachment(
    owner: BackofficeUserContextScope,
    emailMessageId: string,
    attachmentId: string,
  ): Promise<MailboxEmailAttachment | null>;
  /** Sends from the owner's address to `to`, which the caller has checked the owner may reach. */
  sendFromMailbox(
    owner: BackofficeUserContextScope,
    email: {
      to: string;
      subject: string;
      text: string;
      fromName: string | null;
      attachments: ResendMailboxAttachmentInput[];
    },
  ): Promise<ResendSendFromMailboxResult>;
  /** Replies to an email the owner received, only when its sender is verified. */
  replyFromMailbox(
    owner: BackofficeUserContextScope,
    reply: {
      emailMessageId: string;
      text: string;
      subject: string | null;
      fromName: string | null;
    },
  ): Promise<ResendReplyFromMailboxResult>;
  suspendMailboxSending(
    owner: BackofficeUserContextScope,
  ): Promise<ResendSuspendMailboxSendingResult>;
  resumeMailboxSending(
    owner: BackofficeUserContextScope,
  ): Promise<ResendResumeMailboxSendingResult>;
};
export type McpCommands = DurableHookCommands;
/** Connector has HTTP operations only; provider tokens stay upstream. */
export type ProjectConnectorCommands = Record<never, never>;
export type UploadCommands = WarmableCommands & DurableHookCommands;
export type BlobsCommands = WarmableCommands &
  DurableHookCommands & {
    /**
     * Stores bytes Backoffice itself produced as the blob at `key`, replacing any blob there;
     * `unconfigured` when the deployment has no R2 bucket for blobs.
     */
    storeBlob(input: {
      key: string;
      contentType: string;
      bytes: Uint8Array<ArrayBuffer>;
    }): Promise<"stored" | "unconfigured">;
  };
export type CloudflareCommands = Record<never, never>;
export type GitHubCommands = DurableHookCommands & {
  ensureAdminConfig(): Promise<AwaitedMethodReturn<GitHub, "ensureAdminConfig">>;
  redeliverFailedInstallationWebhooks(installationId: string): Promise<void>;
};

export type SandboxManagerCommands = WarmableCommands & {
  listSandboxInstances(input?: {
    provider?: SandboxProvider;
    limit?: number;
  }): Promise<SandboxInstanceRecord[]>;
  getSandboxInstance(input: { id: string }): Promise<SandboxInstanceRecord | null>;
  requestSandboxInstance(input: SandboxInstanceRequestInput): Promise<SandboxInstanceRecord>;
  requestSandboxInstanceStop(input: { id: string }): Promise<SandboxInstanceRecord | null>;
  executeSandboxCommand(input: {
    sandboxId: string;
    command: string;
    timeoutMs?: number;
  }): Promise<SandboxCommandResult>;
};

/**
 * Remembers who in an organization was recently active in Backoffice, and where. A user without
 * an active organization has a room of their own, which only decides warming.
 */
export type PresenceCommands = {
  recordActivity(activity: PresenceActivity): Promise<PresenceActivityResult>;
  listActiveMembers(): Promise<PresenceMember[]>;
};

export type SiteReplicaCommands = {
  /**
   * Runs one read over the scope's page relations, as a page's query reads them, from the copy as
   * it stands, and follows the scope's Automations outbox for a minute after.
   */
  query(scope: BackofficeContextScope, query: SiteDataQuery): Promise<SiteDataResult>;
  /** Starts the copy's first catch-up, unless it caught up before, without waiting for it. */
  warm(scope: BackofficeContextScope): Promise<void>;
  /** Reports the copy without opening it. */
  status(scope: BackofficeContextScope): Promise<ArtifactSiteDataStatus>;
};

/** Which of a site's logged requests to read: the latest `limit`, from `since` on. */
export type SiteRequestsQuery = {
  sitePath: string;
  since: number | null;
  /** Only the requests and kept events of this site link's visits. */
  link: string | null;
  errorsOnly: boolean;
  limit: number;
};

export type SiteRequestsCommands = {
  /**
   * Keeps requests a site's tail reported, which a link's `visit` made, if any, and drops what is
   * older than the logs keep; a `probe` is the record of a request an agent sent, which reaches the
   * agent whether or not it is kept.
   */
  append(
    scope: BackofficeContextScope,
    sitePath: string,
    entries: ArtifactSiteLogEntry[],
    probe: SiteProbeReport | null,
    visit: SiteLinkVisit | null,
  ): Promise<void>;
  /** Keeps an event the Worker of a link's visit fired, which is kept rather than fired. */
  keepVisitEvent(
    scope: BackofficeContextScope,
    sitePath: string,
    visit: SiteLinkVisit,
    event: SiteEvent,
  ): Promise<void>;
  /**
   * Keeps an event that the Worker of a request an agent sent fired, for the agent; false when the
   * event was not fired and the request already kept as many as a viewer may fire at once.
   */
  keepProbeEvent(
    scope: BackofficeContextScope,
    probe: string,
    event: SiteProbeEvent,
  ): Promise<boolean>;
  /**
   * Sends a request to a site's latest build, and answers with what its Worker logged and the
   * events it fired, which are kept rather than fired.
   */
  request(
    scope: BackofficeContextScope,
    input: ArtifactSiteRequestInput,
  ): Promise<ArtifactSiteResponse>;
  /** The latest requests a site logged, and the events a link's visits kept, oldest first. */
  read(
    scope: BackofficeContextScope,
    query: SiteRequestsQuery,
  ): Promise<{ entries: ArtifactSiteVisitedLogEntry[]; events: ArtifactSiteVisitEvent[] }>;
};

type SandboxCommands = {
  getRuntimeStatus(): Promise<{ status: SandboxInstanceStatus }>;
};

export type GitHubWebhookRouterCommands = {
  getAdminConfig(
    orgId: string,
    origin: string,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "getAdminConfig">>;
  isAppConfigured(): Promise<boolean>;
  createInstallStatefulUrl(
    userId: string,
    owner: GitHubInstallationOwner,
    startedOn: string | null,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "createInstallStatefulUrl">>;
  returnStartedOn(input: GitHubReturnState): Promise<string | null>;
  requestRepositoryInstall(
    userId: string,
    owner: GitHubInstallationOwner,
    repositoryFullName: string,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "requestRepositoryInstall">>;
  getPendingInstall(
    userId: string,
    owner: GitHubInstallationOwner,
    account: string,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "getPendingInstall">>;
  resolveInstallState(
    input: unknown,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "resolveInstallState">>;
  consumeInstallState(
    input: unknown,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "consumeInstallState">>;
  storeInstallationClaimState(
    input: unknown,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "storeInstallationClaimState">>;
  getPendingRepositorySignIn(
    userId: string,
    owner: GitHubInstallationOwner,
    account: string,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "getPendingRepositorySignIn">>;
  addRepositoryToPendingSignIn(
    userId: string,
    owner: GitHubInstallationOwner,
    repositoryFullName: string,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "addRepositoryToPendingSignIn">>;
  resolveInstallationClaimState(
    input: unknown,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "resolveInstallationClaimState">>;
  storeInstallationClaimCompletion(
    input: unknown,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "storeInstallationClaimCompletion">>;
  consumeInstallationClaimState(
    input: unknown,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "consumeInstallationClaimState">>;
  setInstallationOwner(
    installationId: string,
    owner: GitHubInstallationOwner,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "setInstallationOwner">>;
  moveInstallationOwner(
    installationId: string,
    from: GitHubInstallationOwner,
    to: GitHubInstallationOwner,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "moveInstallationOwner">>;
  getInstallationOwner(
    installationId: string,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "getInstallationOwner">>;
  clearInstallationRouting(
    installationId: string,
  ): Promise<AwaitedMethodReturn<GitHubWebhookRouter, "clearInstallationRouting">>;
  getWebhookRouterSnapshot(): Promise<
    AwaitedMethodReturn<GitHubWebhookRouter, "getWebhookRouterSnapshot">
  >;
};

export type BackofficeObjectBindingName =
  | "PRESENCE"
  | "SITE_REPLICA"
  | "SITE_REQUESTS"
  | "APPS"
  | "APP_INSTALLATIONS"
  | "OVERRIDES"
  | "API"
  | "AUTH"
  | "AUTOMATIONS"
  | "PI_MANAGER"
  | "BILLING"
  | "CODEMODE"
  | "MARKETPLACE"
  | "TELEGRAM"
  | "OTP"
  | "RESEND"
  | "MCP"
  | "PROJECT_CONNECTOR"
  | "UPLOAD"
  | "BLOBS"
  | "GITHUB"
  | "GITHUB_WEBHOOK_ROUTER"
  | "CLOUDFLARE"
  | "SANDBOX"
  | "SANDBOX_MANAGER";

export type BackofficeObjectBinding<_TCommands> = {
  name: BackofficeObjectBindingName;
};

/** A context scope's object, a deployment-wide singleton, or a standalone named object. */
export type BackofficeObjectScope =
  | BackofficeRoutableScope
  | { kind: "singleton" }
  | { kind: "named"; name: string };

export type BackofficeObjectAddress = {
  binding: BackofficeObjectBindingName;
  scope: BackofficeObjectScope;
};

export type BackofficeObjectScopeKind = BackofficeObjectScope["kind"];

export const backofficeObjectScopePolicy = {
  API: ["org", "user", "project"],
  AUTH: ["singleton"],
  APPS: ["singleton"],
  APP_INSTALLATIONS: ["org", "user"],
  // A root owner keeps the overrides of every scope it owns; the singleton keeps the system's.
  OVERRIDES: ["singleton", "org", "user"],

  // An installed app's workspace keeps its data: store, files, events, routes, and workflows.
  AUTOMATIONS: ["singleton", "org", "user", "app", "project"],
  PI_MANAGER: ["singleton", "org", "user", "project"],
  BILLING: ["org", "user"],
  CODEMODE: ["singleton", "org", "user", "app", "project"],
  // Each registered app's Marketplace is named by the app; see `marketplaceObject`.
  MARKETPLACE: ["singleton", "org", "named"],

  TELEGRAM: ["singleton", "org", "user", "project"],
  OTP: ["singleton", "org"],
  RESEND: ["singleton", "org"],
  MCP: ["org", "user", "project"],
  // Provider accounts are user-owned; an organization's Connector only reads the catalog.
  PROJECT_CONNECTOR: ["user", "org"],
  UPLOAD: ["singleton", "org", "named", "user", "app", "project"],
  BLOBS: ["singleton", "org", "user", "app", "project"],
  GITHUB: ["org", "user"],

  GITHUB_WEBHOOK_ROUTER: ["singleton"],
  CLOUDFLARE: ["singleton"],
  PRESENCE: ["org", "user"],
  // Sites are built in the scopes whose Codemode builds them.
  SITE_REPLICA: ["singleton", "org", "user", "app", "project"],
  SITE_REQUESTS: ["singleton", "org", "user", "app", "project"],

  SANDBOX: ["named"],
  SANDBOX_MANAGER: ["singleton", "org", "user", "project"],
} satisfies Record<BackofficeObjectBindingName, readonly BackofficeObjectScopeKind[]>;

export const isBackofficeObjectScopeAllowed = (
  binding: BackofficeObjectBindingName,
  scopeKind: BackofficeObjectScopeKind,
) => {
  const allowedScopes: readonly BackofficeObjectScopeKind[] = backofficeObjectScopePolicy[binding];
  return allowedScopes.includes(scopeKind);
};

export const backofficeObjectScopeKindFromContextScope = (
  scope: BackofficeContextScope,
): BackofficeObjectScopeKind => (scope.kind === "system" ? "singleton" : scope.kind);

export const isBackofficeObjectAvailableInContext = (
  binding: BackofficeObjectBindingName,
  scope: BackofficeContextScope,
) => isBackofficeObjectScopeAllowed(binding, backofficeObjectScopeKindFromContextScope(scope));

export const assertBackofficeObjectAddressAllowed = (address: BackofficeObjectAddress) => {
  if (!isBackofficeObjectScopeAllowed(address.binding, address.scope.kind)) {
    throw new Error(
      `Backoffice object ${address.binding} cannot be instantiated with ${address.scope.kind} scope. Allowed scopes: ${backofficeObjectScopePolicy[address.binding].join(", ")}.`,
    );
  }
};

export type BackofficeObjectFactory = {
  get<TCommands>(
    binding: BackofficeObjectBinding<TCommands>,
    address: BackofficeObjectAddress,
  ): BackofficeObjectHandle<TCommands>;
  /** An agent object, which only its view socket reaches over HTTP; see `PiAgent.fetch`. */
  piAgent(agent: PiAgentAddress): Pick<BackofficeObjectHttp, "fetchAuthorized">;
};

const binding = <TObject>(name: BackofficeObjectBindingName): BackofficeObjectBinding<TObject> => ({
  name,
});

const validateScopeValue = (label: string, value: string): string => {
  const normalized = value.trim();
  if (!normalized) {
    throw new Error(`Backoffice object address requires a non-empty ${label}.`);
  }

  return normalized;
};

const singleton = (): BackofficeObjectScope => ({
  kind: "singleton",
});

const named = (name: string): BackofficeObjectScope => ({
  kind: "named",
  name: validateScopeValue("name", name),
});

// Operator note: this v1 encoder is a full Durable Object identity reset. Existing
// state stored under legacy raw names is intentionally not discovered by this model.
// App and project names embed their owner's segment (`v1:project:org:<orgId>:<projectId>`), so
// project objects named before projects had owners are orphaned and no longer decode.
export const decodeBackofficeObjectScope = (encodedName: string): BackofficeObjectScope | null => {
  const [version, kind, ...encodedValues] = encodedName.split(":");
  if (version !== "v1") {
    return null;
  }

  try {
    if (kind === "singleton") {
      return encodedValues.length === 0 ? singleton() : null;
    }
    if (kind === "named") {
      return encodedValues.length === 1 ? named(decodeURIComponent(encodedValues[0])) : null;
    }
    const scope = parseBackofficeScopePathSegment(encodedName.slice(version.length + 1));
    return scope.kind === "system" ? null : scope;
  } catch {
    return null;
  }
};

export function backofficeContextScopeFromDurableObjectId(
  id: DurableObjectId,
  bindingName: BackofficeObjectBindingName,
): BackofficeContextScope | null {
  // TODO(Wilco): should just throw here
  if (!id.name) {
    return null;
  }

  const scope = decodeBackofficeObjectScope(id.name);
  if (!scope) {
    throw new Error(`Backoffice object ${bindingName} has an invalid named identity.`);
  }
  assertBackofficeObjectAddressAllowed({ binding: bindingName, scope });
  return objectScopeToContextScope(scope);
}

export function requireBackofficeContextScopeFromDurableObjectId(
  id: DurableObjectId,
  bindingName: BackofficeObjectBindingName,
): BackofficeContextScope {
  const scope = backofficeContextScopeFromDurableObjectId(id, bindingName);
  if (!scope) {
    throw new Error(`Backoffice object ${bindingName} requires a named Durable Object identity.`);
  }
  return scope;
}

export const encodeBackofficeObjectAddress = ({ scope }: BackofficeObjectAddress): string => {
  if (scope.kind === "singleton") {
    return "v1:singleton";
  }
  if (scope.kind === "named") {
    return `v1:named:${encodeURIComponent(scope.name)}`;
  }
  // A context scope's object is named by the scope's canonical path segment.
  return `v1:${backofficeScopePathSegment(scope)}`;
};

export function backofficeObjectScopeFromContextScope(
  scope: BackofficeContextScope,
): BackofficeObjectScope {
  return scope.kind === "system" ? singleton() : scope;
}

export function objectScopeToContextScope(scope: BackofficeObjectScope): BackofficeContextScope {
  if (scope.kind === "singleton") {
    return { kind: "system" };
  }
  if (scope.kind === "named") {
    throw new Error("Named Backoffice object scopes do not have a Backoffice context scope.");
  }
  return scope;
}

const objectAddress = (
  objectBinding: BackofficeObjectBinding<unknown>,
  scope: BackofficeObjectScope,
): BackofficeObjectAddress => ({
  binding: objectBinding.name,
  scope,
});

const scopedObject = <TCommands>(
  factory: BackofficeObjectFactory,
  objectBinding: BackofficeObjectBinding<TCommands>,
  address: BackofficeObjectAddress,
): BackofficeObjectHandle<TCommands> => factory.get(objectBinding, address);

const scoped = <TCommands>(
  factory: BackofficeObjectFactory,
  objectBinding: BackofficeObjectBinding<TCommands>,
): ScopedObjects<BackofficeObjectHandle<TCommands>> => ({
  singleton() {
    return scopedObject(factory, objectBinding, objectAddress(objectBinding, singleton()));
  },
  for(scope: BackofficeContextScope) {
    return scopedObject(
      factory,
      objectBinding,
      objectAddress(objectBinding, backofficeObjectScopeFromContextScope(scope)),
    );
  },
  forName(name: string) {
    return scopedObject(factory, objectBinding, objectAddress(objectBinding, named(name)));
  },
});

export const createBackofficeObjectRegistry = (factory: BackofficeObjectFactory) => ({
  api: scoped(factory, binding<ApiCommands>("API")),
  auth: scoped(factory, binding<AuthCommands>("AUTH")),
  apps: scoped(factory, binding<BackofficeAppsCommands>("APPS")),
  appInstallations: scoped(
    factory,
    binding<BackofficeAppInstallationsCommands>("APP_INSTALLATIONS"),
  ),

  overrides: scoped(factory, binding<OverridesCommands>("OVERRIDES")),
  automations: scoped(factory, binding<AutomationsCommands>("AUTOMATIONS")),
  piManager: scoped(factory, binding<PiManagerCommands>("PI_MANAGER")),
  piAgent: (agent: PiAgentAddress) => factory.piAgent(agent),
  billing: scoped(factory, binding<BillingCommands>("BILLING")),
  codemode: scoped(factory, binding<CodemodeCommands>("CODEMODE")),
  marketplace: scoped(factory, binding<MarketplaceCommands>("MARKETPLACE")),
  telegram: scoped(factory, binding<TelegramCommands>("TELEGRAM")),
  otp: scoped(factory, binding<OtpCommands>("OTP")),
  resend: scoped(factory, binding<ResendCommands>("RESEND")),
  mailboxes: {
    system: () => scoped(factory, binding<MailboxCommands>("RESEND")).singleton(),
  },
  mcp: scoped(factory, binding<McpCommands>("MCP")),
  projectConnector: scoped(factory, binding<ProjectConnectorCommands>("PROJECT_CONNECTOR")),
  upload: scoped(factory, binding<UploadCommands>("UPLOAD")),
  blobs: scoped(factory, binding<BlobsCommands>("BLOBS")),
  github: scoped(factory, binding<GitHubCommands>("GITHUB")),

  githubWebhookRouter: scoped(
    factory,
    binding<GitHubWebhookRouterCommands>("GITHUB_WEBHOOK_ROUTER"),
  ),
  cloudflare: scoped(factory, binding<CloudflareCommands>("CLOUDFLARE")),
  presence: scoped(factory, binding<PresenceCommands>("PRESENCE")),
  siteReplica: scoped(factory, binding<SiteReplicaCommands>("SITE_REPLICA")),
  siteRequests: scoped(factory, binding<SiteRequestsCommands>("SITE_REQUESTS")),

  sandbox: scoped(factory, binding<SandboxCommands>("SANDBOX")),
  sandboxManager: scoped(factory, binding<SandboxManagerCommands>("SANDBOX_MANAGER")),
});

export type BackofficeObjectRegistry = ReturnType<typeof createBackofficeObjectRegistry>;
