import { SANDBOX_BACKOFFICE_ORIGIN } from "@fragno-apps/cf-sandbox-bridge/sandbox/sandbox-container-contract";
import type {
  FrontendCompiler,
  WorkerTypeChecker,
} from "@fragno-dev/codemode/compiler/compile-worker";
import {
  createFrontendCompilerServiceClient,
  createWorkerTypeCheckerServiceClient,
} from "@fragno-dev/codemode/compiler/compiler-service-client";
import type { CodemodeExecutor } from "@fragno-dev/codemode/execution/codemode-activation-contract";
import {
  codemodeExecutionService,
  createCodemodeServiceExecutor,
} from "@fragno-dev/codemode/remote/codemode-service-executor";
import type { FragmentDurableObjectHostOperations } from "@fragno-dev/db/dispatchers/cloudflare-do/fragment-durable-object";

import type { FragnoRuntime } from "@fragno-dev/core";

import {
  cloudflareSiteEventLimiter,
  type SiteEventLimiter,
} from "@/artifacts/sites/site-event-limiter";
import { normalizedSitesDomain } from "@/artifacts/sites/site-host-names";
import { createAppInstallationAuthorityResolver } from "@/fragno/app-installations/authority";
import type { LeywayMcpServer } from "@/fragno/auth/mcp-oauth";
import { createAutomationRouteAuthorityResolver } from "@/fragno/automation/authority";
import { createCodemodeCapabilityAuthorityResolver } from "@/fragno/automation/engine/codemode-capability-authority";
import { blobsR2BucketsFromEnv, type BlobsR2Access } from "@/fragno/blobs-r2-buckets";
import { createPiAgentAuthorityResolver } from "@/fragno/pi/agent/pi-agent-authority";
import { createReson8Server, type Reson8Fragment } from "@/fragno/reson8";
import type { Reson8RealtimeConnector } from "@/fragno/reson8-realtime";
import { createCloudflareReson8Realtime } from "@/fragno/reson8-realtime-cloudflare";

import {
  createBackofficeAuthorityResolver,
  type BackofficeAuthorityResolver,
} from "./authority-resolver";
import { cloudflareDatabaseAdapters } from "./cloudflare-database-adapters";
import { createCloudflareBackofficeObjectRegistry } from "./cloudflare-durable-object-factory";
import { createControlPlaneAuthorityResolver } from "./control-plane-authority-resolver";
import {
  createDurableObjectDatabaseAdapterScope,
  type BackofficeDatabaseAdapterFactory,
  type BackofficeDatabaseAdapterScope,
} from "./database-adapters";
import { resolveBackofficeInternalRequestSecret } from "./internal-object-request";
import { noopBackofficeKernelObserver, type BackofficeKernelObserver } from "./kernel";
import type { BackofficeObjectRegistry } from "./object-registry";

export type AuthEmailVerificationRuntimeConfig =
  | { enabled: false }
  | {
      enabled: true;
      publicBaseUrl: string;
    };

export type BackofficeRuntimeConfig = {
  docsPublicBaseUrl?: string;
  /**
   * The origins Backoffice serves its app on, such as https://leyway.com and https://app.leyway.com,
   * the public base URL's first. A provider's return goes back to the one its flow started on, and
   * to no other origin.
   */
  appOrigins: readonly string[];
  /**
   * Where people open the app, such as https://app.leyway.com/: the links Backoffice sends them,
   * in emails, invitations, and sign-ins, start here. Null when neither it nor the public base URL
   * is configured. Addresses providers have registered stay on the public base URL.
   */
  appBaseUrl: string | null;
  /**
   * Leyway's MCP server at an address of its own, such as https://mcp.leyway.com/mcp. Its host
   * serves nothing else, and the app's origin signs people in and issues its tokens. Null serves
   * MCP only at /api/v0/mcp on each of the app's hosts, which keep serving it either way.
   */
  mcpServer: LeywayMcpServer | null;
  /** Where sandbox commands reach Backoffice file links, or null when they cannot. */
  sandboxBackofficeBaseUrl: string | null;
  /** Whether the sandbox host runs containers; local servers started without them do not. */
  sandboxContainers: boolean;
  authEmailVerification: AuthEmailVerificationRuntimeConfig;
  /** Whether people need an access code to create their own accounts. */
  signUpAccessCodesRequired: boolean;
  /** Print outgoing email to the terminal, and skip delivery while Resend is unconfigured. */
  localEmailLog: boolean;
  /** Whether Backoffice builds and serves sites. */
  sites: boolean;
  /**
   * The domain each scope's sites are served under, at `<words>.<domain>`, such as `ley.run` or
   * `localhost:5467`; null serves them nowhere, as Backoffice's own origin would run their scripts
   * with the viewer's session.
   */
  sitesDomain: string | null;
  /** Whether PiManager runs Workers AI models, through the `AI` binding. */
  workersAi: boolean;
  /** The domain people's email addresses are on, such as ley.run; null when they have none. */
  mailboxDomain: string | null;
  bindings: {
    api: boolean;
    auth: boolean;
    automations: boolean;
    piManager: boolean;
    billing: boolean;
    overrides: boolean;
    marketplace: boolean;
    telegram: boolean;
    otp: boolean;
    resend: boolean;
    mcp: boolean;
    projectConnector: boolean;
    upload: boolean;
    blobs: boolean;
    github: boolean;
    githubWebhookRouter: boolean;
    cloudflare: boolean;
    sandbox: boolean;
  };
};

export type BackofficeFragmentHostOperations = FragmentDurableObjectHostOperations<unknown>;

export type BackofficeRuntimeServices = {
  objects: BackofficeObjectRegistry;
  adapters: BackofficeDatabaseAdapterFactory;
  config: BackofficeRuntimeConfig;
  authorityResolver: BackofficeAuthorityResolver;
  kernelObserver: BackofficeKernelObserver;
  codemodeExecutor: CodemodeExecutor | null;
  workerTypeChecker: WorkerTypeChecker | null;
  /** Loads site Workers, or null where the runtime has no Worker Loader, as in Node. */
  workerLoader: WorkerLoader | null;
  /** Where site builds keep their snapshots: the blobs buckets, or null to keep them in the workspace. */
  siteStorage: BlobsR2Access | null;
  /** Builds sites' browser scripts and stylesheets, or null where the runtime cannot. */
  frontendCompiler: FrontendCompiler | null;
  /** Counts the events each viewer of a site fires, which its Worker fires through this runtime. */
  siteEventLimiter: SiteEventLimiter;
  /**
   * What site hosts sign and check their tickets, sessions, and links with. Read when used, as only
   * a deployment that serves sites needs it.
   */
  siteSecret(): string;
  /** The cache site files are kept in once read, or null where the runtime has none, as in Node. */
  siteFilesCache: Cache | null;
  /** Speech-to-text under the platform key; null when the deployment has none. */
  reson8: Reson8Fragment | null;
  /**
   * Opens Reson8's realtime socket under the platform key for Backoffice to relay; null without a
   * key, or where the runtime cannot relay WebSockets, as in Node.
   */
  reson8Realtime: Reson8RealtimeConnector | null;
  /**
   * Reaches the public internet for `web.download`, or null where connections cannot be kept to
   * public addresses. Scenarios serve fake sites through it.
   */
  webFetch: typeof fetch | null;
  fragnoRuntime?: FragnoRuntime;
};

type CreateCloudflareBackofficeRuntimeServicesOptions = {
  databaseScope?: BackofficeDatabaseAdapterScope;
  kernelObserver?: BackofficeKernelObserver;
};

export const parseBooleanEnv = (name: string, value: string | undefined): boolean => {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || normalized === "false" || normalized === "0") {
    return false;
  }
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  throw new Error(`${name} must be one of: true, false, 1, 0.`);
};

const parsePublicHttpUrl = (name: string, value: string | undefined): string => {
  const configuredValue = value?.trim();
  if (!configuredValue) {
    throw new Error(`${name} must be configured as an absolute http or https URL.`);
  }

  let url: URL;
  try {
    url = new URL(configuredValue);
  } catch (cause) {
    throw new Error(`${name} must be configured as an absolute http or https URL.`, { cause });
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${name} must be configured as an absolute http or https URL.`);
  }

  return url.toString();
};

/**
 * The public base URL's and the app's base URL's origins, when they are valid ones, then those
 * BACKOFFICE_APP_ORIGINS lists, comma-separated. Each listed one is an origin alone, such as https://app.leyway.com.
 */
/** BACKOFFICE_APP_URL, or else the public base URL, as links to the app start at it. */
function parseAppBaseUrl(input: {
  appUrl: string | undefined;
  publicBaseUrl: string | undefined;
}): string | null {
  return input.appUrl?.trim()
    ? parsePublicHttpUrl("BACKOFFICE_APP_URL", input.appUrl)
    : input.publicBaseUrl?.trim() || null;
}

function parseAppOrigins(input: {
  appOrigins: string | undefined;
  publicBaseUrl: string | undefined;
  appBaseUrl: string | null;
}): readonly string[] {
  const listed = (input.appOrigins ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => {
      const url = new URL(parsePublicHttpUrl("BACKOFFICE_APP_ORIGINS", value));
      if (url.origin !== value) {
        throw new Error(
          `BACKOFFICE_APP_ORIGINS lists origins alone, such as https://app.leyway.com. Received: ${value}`,
        );
      }
      return url.origin;
    });
  // The features that need the public base URL each refuse an invalid one, so it only leaves the
  // list here.
  const baseOrigins = [input.publicBaseUrl?.trim() ?? "", input.appBaseUrl ?? ""].flatMap(
    (value) => {
      const url = URL.parse(value);
      return url !== null && (url.protocol === "https:" || url.protocol === "http:")
        ? [url.origin]
        : [];
    },
  );
  return [...new Set([...baseOrigins, ...listed])];
}

/**
 * LEYWAY_MCP_URL, served on a host of its own: a host the app is also served on would answer only
 * MCP. The app's origin is its authorization server, so it needs the app's base URL.
 */
function parseMcpServer(input: {
  mcpUrl: string | undefined;
  appBaseUrl: string | null;
  appOrigins: readonly string[];
}): LeywayMcpServer | null {
  if (!input.mcpUrl?.trim()) {
    return null;
  }
  const url = new URL(parsePublicHttpUrl("LEYWAY_MCP_URL", input.mcpUrl));
  if (url.search !== "" || url.hash !== "") {
    throw new Error(`LEYWAY_MCP_URL must have no query or fragment. Received: ${input.mcpUrl}`);
  }
  if (input.appOrigins.includes(url.origin)) {
    throw new Error(
      `LEYWAY_MCP_URL needs a host of its own, as that host serves only MCP; the app is served on ${url.origin}.`,
    );
  }
  if (input.appBaseUrl === null) {
    throw new Error(
      "LEYWAY_MCP_URL needs BACKOFFICE_APP_URL or DOCS_PUBLIC_BASE_URL, whose origin signs MCP clients in.",
    );
  }
  return { url: url.href, authorizationServer: new URL(input.appBaseUrl).origin };
}

/** Empty means the deployment gives no one email addresses. */
export const parseMailboxDomain = (value: string | undefined): string | null =>
  value?.trim().toLowerCase() || null;

/** A host name, with a port where one is given, under which each scope gets a subdomain. */
export const parseSitesDomain = (value: string | undefined): string | null => {
  const domain = value?.trim().toLowerCase();
  if (!domain) {
    return null;
  }
  if (
    !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/u.test(domain)
  ) {
    throw new Error(
      `SITES_DOMAIN must be a host name, such as ley.run or localhost:5467; ${value} is not.`,
    );
  }
  return normalizedSitesDomain(domain);
};

/** Deployments admit new accounts only with an access code unless they opt out. */
export const parseSignUpAccessCodesRequired = (value: string | undefined): boolean =>
  value === undefined ? true : parseBooleanEnv("SIGN_UP_ACCESS_CODES_REQUIRED", value);

export const parseAuthEmailVerificationRuntimeConfig = (input: {
  enabled: string | undefined;
  publicBaseUrl: string | undefined;
}): AuthEmailVerificationRuntimeConfig => {
  if (!parseBooleanEnv("AUTH_EMAIL_VERIFICATION_ENABLED", input.enabled)) {
    return { enabled: false };
  }

  return {
    enabled: true,
    publicBaseUrl: parsePublicHttpUrl("DOCS_PUBLIC_BASE_URL", input.publicBaseUrl),
  };
};

/**
 * The app's base URL, the origins it is served on, and the MCP server's own address, from a
 * runtime's environment.
 */
export function appUrls(env: {
  DOCS_PUBLIC_BASE_URL?: string;
  BACKOFFICE_APP_URL?: string;
  BACKOFFICE_APP_ORIGINS?: string;
  LEYWAY_MCP_URL?: string;
}): Pick<BackofficeRuntimeConfig, "appBaseUrl" | "appOrigins" | "mcpServer"> {
  const appBaseUrl = parseAppBaseUrl({
    appUrl: env.BACKOFFICE_APP_URL,
    publicBaseUrl: env.DOCS_PUBLIC_BASE_URL,
  });
  const appOrigins = parseAppOrigins({
    appOrigins: env.BACKOFFICE_APP_ORIGINS,
    publicBaseUrl: env.DOCS_PUBLIC_BASE_URL,
    appBaseUrl,
  });
  return {
    appBaseUrl,
    appOrigins,
    mcpServer: parseMcpServer({ mcpUrl: env.LEYWAY_MCP_URL, appBaseUrl, appOrigins }),
  };
}

const createCloudflareBackofficeRuntimeConfig = (env: CloudflareEnv): BackofficeRuntimeConfig => ({
  ...(env.DOCS_PUBLIC_BASE_URL?.trim()
    ? { docsPublicBaseUrl: env.DOCS_PUBLIC_BASE_URL.trim() }
    : {}),
  ...appUrls(env),
  // SANDBOX binds the bridge's Sandbox, whose containers intercept this origin into this deployment.
  sandboxBackofficeBaseUrl: `${SANDBOX_BACKOFFICE_ORIGIN}/`,
  sandboxContainers: parseBooleanEnv("SANDBOX_CONTAINERS", env.SANDBOX_CONTAINERS),
  authEmailVerification: parseAuthEmailVerificationRuntimeConfig({
    enabled: env.AUTH_EMAIL_VERIFICATION_ENABLED,
    publicBaseUrl: env.BACKOFFICE_APP_URL?.trim() || env.DOCS_PUBLIC_BASE_URL,
  }),
  signUpAccessCodesRequired: parseSignUpAccessCodesRequired(env.SIGN_UP_ACCESS_CODES_REQUIRED),
  localEmailLog: parseBooleanEnv("LOCAL_EMAIL_LOG", env.LOCAL_EMAIL_LOG),
  sites: parseBooleanEnv("SITES_ENABLED", env.SITES_ENABLED),
  sitesDomain: parseSitesDomain(env.SITES_DOMAIN),
  workersAi: Boolean(env.AI),
  mailboxDomain: parseMailboxDomain(env.INBOUND_EMAIL_DOMAIN),
  bindings: {
    api: Boolean(env.API),
    auth: Boolean(env.AUTH),
    automations: Boolean(env.AUTOMATIONS),
    piManager: Boolean(env.PI_MANAGER),
    billing: Boolean(env.BILLING),
    overrides: Boolean(env.OVERRIDES),
    marketplace: Boolean(env.MARKETPLACE),
    telegram: Boolean(env.TELEGRAM),
    otp: Boolean(env.OTP),
    resend: Boolean(env.RESEND),
    mcp: Boolean(env.MCP),
    projectConnector: Boolean(env.PROJECT_CONNECTOR),
    upload: Boolean(env.UPLOAD),
    blobs: Boolean(env.BLOBS),
    github: Boolean(env.GITHUB),
    githubWebhookRouter: Boolean(env.GITHUB_WEBHOOK_ROUTER),
    cloudflare: Boolean(env.CLOUDFLARE),
    sandbox: Boolean(env.SANDBOX),
  },
});

// Node tests build these services too, without the Cache API. DOM's CacheStorage, which this
// project's types include, has no `default`.
function cloudflareSiteFilesCache(): Cache | null {
  return "caches" in globalThis ? (caches as unknown as { default: Cache }).default : null;
}

function cloudflareSiteStorage(env: CloudflareEnv): BlobsR2Access | null {
  const buckets = blobsR2BucketsFromEnv(
    env,
    env.DURABLE_OBJECT_JURISDICTIONS === "local" ? "local" : "enforced",
  );
  return buckets ? { buckets, fetch } : null;
}

export const createCloudflareBackofficeRuntimeServices = (
  env: CloudflareEnv,
  options: CreateCloudflareBackofficeRuntimeServicesOptions = {},
): BackofficeRuntimeServices => {
  const adapters = cloudflareDatabaseAdapters();
  const objects = createCloudflareBackofficeObjectRegistry(env);

  return {
    objects,
    adapters: options.databaseScope ? adapters.forScope(options.databaseScope) : adapters,
    config: createCloudflareBackofficeRuntimeConfig(env),
    authorityResolver: createControlPlaneAuthorityResolver({
      resolver: createPiAgentAuthorityResolver({
        resolver: createCodemodeCapabilityAuthorityResolver({
          resolver: createAppInstallationAuthorityResolver({
            resolver: createAutomationRouteAuthorityResolver({
              fallbackResolver: createBackofficeAuthorityResolver({
                getUserAuthorityFacts: async (input) =>
                  await objects.auth.singleton().commands.getUserAuthorityFacts(input),
                findAdministeredMember: async (input) =>
                  await objects.auth.singleton().commands.findAdministeredMember(input),
              }),
              lookupRoute: async ({ scope, routeId }) =>
                await objects.automations.for(scope).commands.getRouteForAuthority({ id: routeId }),
            }),
            installations: {
              getInstallation: async ({ owner, appId }) =>
                await objects.appInstallations.for(owner).commands.getInstallation({ appId }),
              getMemberReachConsent: async ({ owner, ...lookup }) =>
                await objects.appInstallations.for(owner).commands.getMemberReachConsent(lookup),
            },
            organizations: {
              hasAccess: async ({ orgId, userId }) =>
                (await objects.auth
                  .singleton()
                  .commands.getOrganizationMembership({ organizationId: orgId, userId })) !== null,
            },
          }),
          lookupCapabilityGrants: async ({ ownerScope, ...input }) =>
            await objects.automations.for(ownerScope).commands.getWorkflowCapabilityGrants(input),
        }),
        lookupAgentPermissions: async ({ scope, agentName }) =>
          await objects.piManager.for(scope).commands.getAgentPermissions({ agentName }),
      }),
      auth: {
        getUserOrganizationAuthorityFacts: async (input) =>
          await objects.auth.singleton().commands.getUserOrganizationAuthorityFacts(input),
      },
    }),
    kernelObserver: options.kernelObserver ?? noopBackofficeKernelObserver,
    codemodeExecutor: env.CODEMODE_EXECUTOR
      ? createCodemodeServiceExecutor(codemodeExecutionService(env.CODEMODE_EXECUTOR))
      : null,
    workerTypeChecker: env.CODEMODE_COMPILER
      ? createWorkerTypeCheckerServiceClient(env.CODEMODE_COMPILER)
      : null,
    frontendCompiler: env.CODEMODE_COMPILER
      ? createFrontendCompilerServiceClient(env.CODEMODE_COMPILER)
      : null,
    workerLoader: env.LOADER ?? null,
    siteStorage: cloudflareSiteStorage(env),
    siteEventLimiter: cloudflareSiteEventLimiter(env.SITE_EVENTS),
    siteSecret: () => resolveBackofficeInternalRequestSecret(env),
    siteFilesCache: cloudflareSiteFilesCache(),
    reson8: env.RESON8_API_KEY ? createReson8Server(env.RESON8_API_KEY) : null,
    reson8Realtime: env.RESON8_API_KEY ? createCloudflareReson8Realtime(env.RESON8_API_KEY) : null,
    // Deployed Workers cannot connect to private addresses, so their fetch stays public.
    webFetch: async (input, init) => await fetch(input, init),
  };
};

export const createCloudflareDurableObjectRuntimeServices = (
  env: CloudflareEnv,
  state: DurableObjectState,
): BackofficeRuntimeServices =>
  createCloudflareBackofficeRuntimeServices(env, {
    databaseScope: createDurableObjectDatabaseAdapterScope(state),
  });
