import type { BackofficeOrganizationContextScope } from "@leyway/api/v0/shared/scope";
import {
  type BackofficeContextScope,
  type BackofficePublicScope,
  type BackofficeRootOwner,
  type BackofficeScopeIdNames,
  type BackofficeUserContextScope,
  backofficePublicScopeCodec,
  backofficeScopePathSegment,
  backofficeScopeRootOwner,
  formatBackofficeScopeSegment,
} from "@leyway/api/v0/shared/scope";

import type {
  AuthCommands,
  AutomationsCommands,
  BillingCommands,
  DurableHookCommands,
  OtpCommands,
} from "@/backoffice-runtime/object-registry";
import {
  backofficeOrganizationContextScope,
  resolveBackofficePublicScope,
} from "@/backoffice-runtime/resolved-scope";
import { buildAccessCodeSignUpUrl } from "@/fragno/access-codes/access-code";
import type { AccessCodeRecord } from "@/fragno/access-codes/contracts";
import { assertAppActionContractsEnforceable } from "@/fragno/apps/action-contracts";
import type { BackofficeAppsCommands } from "@/fragno/apps/contracts";
import { requireBackofficeAppOperationValue } from "@/fragno/apps/errors";
import {
  durableHookObject,
  isDurableHookObjectInScope,
  type DurableHookObjectId,
} from "@/fragno/durable-hook-objects";
import type { OverrideAddress, OverrideKind } from "@/fragno/overrides/definition";
import { overrideScopeChain, type OverrideStatus } from "@/fragno/overrides/resolve";

import type { AdminAccessCode, AdminRuntime } from "./admin";
import type { AdminDurableHooksAddress } from "./admin-hooks";
import type { AdminOverride } from "./admin-overrides";
import type { AdminUsageLimitOwner } from "./admin-usage-limits";

type AdminAuthCommands = Pick<
  AuthCommands,
  | "getOAuthClientFacts"
  | "createAdminOAuthClient"
  | "listAdminOAuthClients"
  | "updateAdminOAuthClient"
  | "rotateAdminOAuthClientSecret"
  | "createAdminOrganization"
  | "verifyAdminUserEmail"
  | "getOrganizationBySlug"
  | "getOrganization"
  | "getOrganizationRelations"
  | "listOrganizations"
  | "listOrganizationMembers"
  | "addAdminOrganizationMember"
  | "removeAdminOrganizationMember"
  | "provisionAdminOrganizationMember"
  | "setOrganizationManager"
  | "findRootOwnerScope"
>;

type AdminOtpCommands = Pick<
  OtpCommands,
  "createAccessCode" | "listAccessCodes" | "listAccessCodeRedemptions" | "revokeAccessCode"
>;

type AdminRuntimeDependencies = {
  auth: AdminAuthCommands;
  apps: BackofficeAppsCommands | null;
  otp: AdminOtpCommands | null;
  automationsFor: (
    organization: BackofficeOrganizationContextScope,
  ) => Pick<AutomationsCommands, "deleteEventsOfType" | "askProjectsForWiring">;
  overrides: {
    list(kind: OverrideKind, scope: BackofficeContextScope): Promise<OverrideStatus[]>;
    get(address: OverrideAddress): Promise<OverrideStatus>;
    set(input: OverrideAddress & { value: unknown }): Promise<void>;
    clear(address: OverrideAddress): Promise<void>;
  };
  /** An owner's usage ledger; null without the Billing binding. */
  billingFor:
    | ((
        owner: BackofficeRootOwner<BackofficeScopeIdNames>,
      ) => Pick<BillingCommands, "getUsageLimits" | "setUsageLimit" | "getScopeUsage">)
    | null;
  /**
   * Gives a person an email address at `name`, or three random words when it is null; null
   * without the email domain.
   */
  assignEmailAddress:
    | ((owner: BackofficeUserContextScope, name: string | null) => Promise<{ address: string }>)
    | null;
  /** Stops or resumes a person's sending; null without the email domain. */
  setEmailSending:
    | ((owner: BackofficeUserContextScope, suspended: boolean) => Promise<void>)
    | null;
  publicBaseUrl: string | null;
  /** The hook commands of an object in a scope it exists in. */
  durableHooksIn: (
    object: DurableHookObjectId,
    scope: BackofficeContextScope,
  ) => DurableHookCommands;
};

function noDurableHooksError({ scope, object }: AdminDurableHooksAddress) {
  return new Error(
    `${durableHookObject(object).label} has no durable hooks in ${formatBackofficeScopeSegment(scope, backofficePublicScopeCodec)}.`,
  );
}

async function requireAdminOrganization(auth: AdminAuthCommands, organizationSlug: string) {
  const organization = await auth.getOrganizationBySlug(organizationSlug);
  if (!organization) {
    throw new Error(
      `Admin organization command could not find organization slug '${organizationSlug}'.`,
    );
  }
  return organization;
}

async function requireAdminUserScope(auth: AdminAuthCommands, userId: string) {
  const scope = await auth.findRootOwnerScope({ kind: "user", userId });
  if (!scope) {
    throw new Error(`Admin user command could not find user '${userId}'.`);
  }
  return scope;
}

function withSignUpUrl(publicBaseUrl: string, accessCode: AccessCodeRecord): AdminAccessCode {
  return { ...accessCode, url: buildAccessCodeSignUpUrl(publicBaseUrl, accessCode.code) };
}

async function requireAdminOrganizationId(auth: AdminAuthCommands, organizationSlug: string) {
  return (await requireAdminOrganization(auth, organizationSlug)).id;
}

/** Creates the system administration runtime backed by singleton Backoffice objects. */
export function createAdminRuntime({
  auth,
  apps,
  otp,
  automationsFor,
  billingFor,
  overrides,
  assignEmailAddress,
  setEmailSending,
  publicBaseUrl,
  durableHooksIn,
}: AdminRuntimeDependencies): AdminRuntime {
  async function requireAdminScope(scope: BackofficePublicScope): Promise<BackofficeContextScope> {
    if (scope.kind === "system") {
      return scope;
    }
    const resolved = await resolveBackofficePublicScope(auth, scope);
    if (!resolved) {
      throw new Error(
        `Admin scope command could not find '${formatBackofficeScopeSegment(scope, backofficePublicScopeCodec)}'.`,
      );
    }
    return resolved;
  }

  /** Names a status's overrides as the administrator named the scope they asked about. */
  function adminOverride(
    scope: BackofficePublicScope,
    runtimeScope: BackofficeContextScope,
    status: OverrideStatus,
  ): AdminOverride {
    // Both chains name the same scopes in the same order.
    const publicChain = overrideScopeChain(scope);
    const publicNames = new Map(
      overrideScopeChain(runtimeScope).map((chainScope, index) => [
        backofficeScopePathSegment(chainScope),
        formatBackofficeScopeSegment(publicChain[index], backofficePublicScopeCodec),
      ]),
    );
    return {
      ...status,
      overrides: status.overrides.map((override) => ({
        scope: publicNames.get(backofficeScopePathSegment(override.scope))!,
        value: override.value,
      })),
    };
  }

  /** Makes a change to one override, then reports where it stands. */
  async function changeOverride(
    { kind, scope, key }: { kind: OverrideKind; scope: BackofficePublicScope; key: string },
    change: (address: OverrideAddress) => Promise<void>,
  ): Promise<AdminOverride> {
    const address = { kind, key, scope: await requireAdminScope(scope) };
    await change(address);
    return adminOverride(scope, address.scope, await overrides.get(address));
  }

  /** Access codes are shared as sign-up links, which need the public origin. */
  function requireAccessCodeLinks(operation: string) {
    if (!otp) {
      throw new Error(`Admin access code ${operation} requires the OTP binding.`);
    }
    if (!publicBaseUrl) {
      throw new Error(
        `Admin access code ${operation} requires DOCS_PUBLIC_BASE_URL to be configured.`,
      );
    }
    return { otp, publicBaseUrl };
  }

  function requireBilling() {
    if (!billingFor) {
      throw new Error("Admin usage commands require the BILLING binding.");
    }
    return billingFor;
  }

  /** The ledger of the organization or person that owns `scope`, which pays for its work. */
  async function requireLedgerOf(scope: BackofficePublicScope) {
    const billing = requireBilling();
    const runtimeScope = await requireAdminScope(scope);
    const owner = backofficeScopeRootOwner(runtimeScope);
    if (owner === null) {
      throw new Error("System work is paid by no one, so it has no usage ledger.");
    }
    return { ledger: billing(owner), scope: runtimeScope };
  }

  async function requireDurableHooks(address: AdminDurableHooksAddress) {
    const runtimeScope = await requireAdminScope(address.scope);
    if (!isDurableHookObjectInScope(address.object, runtimeScope)) {
      throw noDurableHooksError(address);
    }
    return durableHooksIn(address.object, runtimeScope);
  }

  async function requireBillingFor(owner: AdminUsageLimitOwner) {
    const billingFor = requireBilling();
    const ownerScope =
      owner.kind === "org"
        ? backofficeOrganizationContextScope(
            await requireAdminOrganization(auth, owner.organizationSlug),
          )
        : await requireAdminUserScope(auth, owner.userId);
    return billingFor(ownerScope);
  }

  return {
    createOAuthClient: async (input, administratorUserId) =>
      await auth.createAdminOAuthClient({ ...input, administratorUserId }),
    listOAuthClients: async (input, administratorUserId) =>
      await auth.listAdminOAuthClients({ ...input, administratorUserId }),
    updateOAuthClient: async (input, administratorUserId) =>
      await auth.updateAdminOAuthClient({ ...input, administratorUserId }),
    rotateOAuthClientSecret: async (input, administratorUserId) =>
      await auth.rotateAdminOAuthClientSecret({ ...input, administratorUserId }),
    createApp: async (input) => {
      if (!apps) {
        throw new Error("Admin app creation requires the APPS binding.");
      }
      const client = await auth.getOAuthClientFacts({ clientId: input.oauthClientId });
      if (!client) {
        throw new Error(
          `OAuth client '${input.oauthClientId}' was not found. List clients with admin.oauth-clients.list.`,
        );
      }
      // The Codemode client always receives first-party authority, so an app registration for it
      // could be installed but never used.
      if (client.managedByBackoffice) {
        throw new Error(
          `OAuth client '${input.oauthClientId}' is the deployment's Codemode client and cannot be registered as an app. Create a dedicated client with admin.oauth-clients.create.`,
        );
      }
      // Without this scope the app could be installed but never exchange for execution access.
      if (!client.scopes.includes("backoffice")) {
        throw new Error(
          `OAuth client '${input.oauthClientId}' must allow the backoffice scope before it can be registered as an app. Update it with admin.oauth-clients.update.`,
        );
      }
      assertAppActionContractsEnforceable(input.actions);
      return requireBackofficeAppOperationValue(await apps.registerApp(input));
    },
    updateAppActions: async (input) => {
      if (!apps) {
        throw new Error("Admin app action updates require the APPS binding.");
      }
      assertAppActionContractsEnforceable(input.actions);
      return requireBackofficeAppOperationValue(await apps.updateAppActions(input));
    },
    updateAppPermissions: async (input) => {
      if (!apps) {
        throw new Error("Admin app permission updates require the APPS binding.");
      }
      return requireBackofficeAppOperationValue(await apps.updateAppPermissions(input));
    },
    updateAppTrust: async (input) => {
      if (!apps) {
        throw new Error("Admin app trust updates require the APPS binding.");
      }
      return requireBackofficeAppOperationValue(await apps.updateAppTrust(input));
    },
    updateAppPublishers: async (input) => {
      if (!apps) {
        throw new Error("Admin app publisher updates require the APPS binding.");
      }
      return requireBackofficeAppOperationValue(await apps.updateAppPublishers(input));
    },
    listApps: async (input) => {
      if (!apps) {
        throw new Error("Admin app listing requires the APPS binding.");
      }
      return requireBackofficeAppOperationValue(await apps.listApps(input));
    },
    createAccessCode: async (input) => {
      const { otp, publicBaseUrl } = requireAccessCodeLinks("creation");
      const created = await otp.createAccessCode(input);
      if (!created.ok) {
        throw new Error(
          `An access code ${created.code} already exists; give this one another label.`,
        );
      }
      return withSignUpUrl(publicBaseUrl, created.accessCode);
    },
    listAccessCodes: async ({ pageSize, cursor }) => {
      const { otp, publicBaseUrl } = requireAccessCodeLinks("listing");
      const listing = await otp.listAccessCodes(
        cursor === null ? { page: "first", pageSize } : { page: "next", cursor },
      );
      if (!listing.ok) {
        throw new Error("The access code cursor is not from a previous page of access codes.");
      }
      return {
        ...listing.page,
        accessCodes: listing.page.accessCodes.map((accessCode) =>
          withSignUpUrl(publicBaseUrl, accessCode),
        ),
      };
    },
    listAccessCodeRedemptions: async ({ code, pageSize, cursor }) => {
      const { otp, publicBaseUrl } = requireAccessCodeLinks("redemption listing");
      const listing = await otp.listAccessCodeRedemptions({
        code,
        pagination: cursor === null ? { page: "first", pageSize } : { page: "next", cursor },
      });
      if (!listing.ok) {
        throw new Error(
          listing.reason === "not_found"
            ? `Access code '${code}' was not found.`
            : "The redemption cursor is not from a previous page of this code's redemptions.",
        );
      }
      return {
        ...listing.page,
        accessCode: withSignUpUrl(publicBaseUrl, listing.accessCode),
      };
    },
    revokeAccessCode: async (input) => {
      if (!otp) {
        throw new Error("Admin access code revocation requires the OTP binding.");
      }
      const accessCode = await otp.revokeAccessCode(input);
      if (!accessCode) {
        throw new Error(`Access code '${input.accessCodeId}' was not found.`);
      }
      return accessCode;
    },
    verifyUserEmail: async (input) => await auth.verifyAdminUserEmail(input),
    createOrganization: async (input) => await auth.createAdminOrganization(input),
    listOrganizations: async (input) => await auth.listOrganizations(input),
    askOrganizationProjectsForWiring: async ({ organizationSlug }) => {
      const organization = await requireAdminOrganization(auth, organizationSlug);
      return await automationsFor(
        backofficeOrganizationContextScope(organization),
      ).askProjectsForWiring();
    },
    deleteOrganizationEventsOfType: async ({ organizationSlug, ...pass }) => {
      const organization = await requireAdminOrganization(auth, organizationSlug);
      return await automationsFor(
        backofficeOrganizationContextScope(organization),
      ).deleteEventsOfType(pass);
    },
    getOrganization: async ({ organizationSlug }) => {
      const organizationId = await requireAdminOrganizationId(auth, organizationSlug);
      const [organization, relations] = await Promise.all([
        auth.getOrganization({ organizationId }),
        auth.getOrganizationRelations({ organizationId }),
      ]);
      if (!organization) {
        throw new Error(`Admin organization command could not find slug '${organizationSlug}'.`);
      }
      return { ...organization, managingOrganization: relations.managingOrganization };
    },
    listOrganizationMembers: async ({ organizationSlug, ...page }) =>
      await auth.listOrganizationMembers({
        ...page,
        organizationId: await requireAdminOrganizationId(auth, organizationSlug),
      }),
    addOrganizationMember: async ({ organizationSlug, ...input }) =>
      await auth.addAdminOrganizationMember({
        ...input,
        organizationId: await requireAdminOrganizationId(auth, organizationSlug),
      }),
    provisionOrganizationMember: async ({ organizationSlug, ...input }) =>
      await auth.provisionAdminOrganizationMember({
        ...input,
        organizationId: await requireAdminOrganizationId(auth, organizationSlug),
      }),
    removeOrganizationMember: async ({ organizationSlug, ...input }) =>
      await auth.removeAdminOrganizationMember({
        ...input,
        organizationId: await requireAdminOrganizationId(auth, organizationSlug),
      }),
    getUsageLimits: async ({ owner }) => await (await requireBillingFor(owner)).getUsageLimits(),
    getScopeUsage: async ({ scope, period }) => {
      const ledger = await requireLedgerOf(scope);
      return await ledger.ledger.getScopeUsage({ scope: ledger.scope, period });
    },
    listOverrides: async ({ kind, scope }) => {
      const runtimeScope = await requireAdminScope(scope);
      return (await overrides.list(kind, runtimeScope)).map((status) =>
        adminOverride(scope, runtimeScope, status),
      );
    },
    getOverride: async (input) => await changeOverride(input, async () => {}),
    setOverride: async ({ value, ...input }) =>
      await changeOverride(input, async (address) => {
        await overrides.set({ ...address, value });
      }),
    clearOverride: async (input) =>
      await changeOverride(input, async (address) => {
        await overrides.clear(address);
      }),
    setUsageLimit: async ({ owner, ...limit }) =>
      await (await requireBillingFor(owner)).setUsageLimit(limit),
    assignEmailAddress: async ({ userId, name }) => {
      if (!assignEmailAddress) {
        throw new Error(
          "Admin email addresses require INBOUND_EMAIL_DOMAIN and the RESEND binding.",
        );
      }
      const owner = await requireAdminUserScope(auth, userId);
      if (owner.kind !== "user") {
        throw new Error(`Admin user command resolved user '${userId}' to an organization.`);
      }
      return { userId, ...(await assignEmailAddress(owner, name)) };
    },
    setEmailSending: async ({ userId, suspended }) => {
      if (!setEmailSending) {
        throw new Error(
          "Admin inbound email sending requires INBOUND_EMAIL_DOMAIN and the RESEND binding.",
        );
      }
      const owner = await requireAdminUserScope(auth, userId);
      if (owner.kind !== "user") {
        throw new Error(`Admin user command resolved user '${userId}' to an organization.`);
      }
      await setEmailSending(owner, suspended);
      return { userId, sendingSuspended: suspended };
    },
    setOrganizationManager: async ({ organizationSlug, managingOrganizationSlug }) =>
      await auth.setOrganizationManager({
        organizationId: await requireAdminOrganizationId(auth, organizationSlug),
        managingOrganizationId:
          managingOrganizationSlug === null
            ? null
            : await requireAdminOrganizationId(auth, managingOrganizationSlug),
      }),
    listDurableHooks: async ({ status, cursor, pageSize, ...address }) => {
      const queue = await (
        await requireDurableHooks(address)
      ).getDurableHookQueue({
        pageSize,
        ...(cursor === null ? {} : { cursor }),
        ...(status === null ? {} : { status }),
      });
      // An object the scope has but has not set up, such as Telegram without a bot, has no hooks
      // there either: both read the same, so checking a scope's objects needs no second case.
      if (!queue.configured || !queue.hooksEnabled) {
        throw noDurableHooksError(address);
      }
      return {
        items: queue.items,
        nextCursor: queue.hasNextPage ? (queue.cursor ?? null) : null,
        hasNextPage: queue.hasNextPage,
      };
    },
    getDurableHook: async ({ hookId, ...address }) =>
      await (await requireDurableHooks(address)).getDurableHook(hookId),
    failDurableHook: async ({ hookId, ...address }) =>
      await (await requireDurableHooks(address)).failDurableHook(hookId),
    wakeDurableHooks: async (address) => {
      await (await requireDurableHooks(address)).wakeDurableHooks();
    },
  };
}
