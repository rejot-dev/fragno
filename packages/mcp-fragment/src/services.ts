import {
  auth,
  type OAuthClientInformationMixed,
  type OAuthDiscoveryState,
  type OAuthTokens,
} from "@modelcontextprotocol/client";

import {
  parseSecretPayload,
  stringifySecretPayload,
  type McpClientAuth,
  type McpConnectionMetadata,
} from "./mcp-api";
import type { AuthConfig, McpAuthStatus, McpFragmentConfig } from "./mcp-types";
import {
  BufferedOAuthClientProvider,
  type OAuthProviderChanges,
  type OAuthProviderSnapshot,
  type StoredOAuthClient,
} from "./oauth-provider";

/** A buffered OAuth secret is kept, replaced, or removed because the server rejected it. */
type OAuthSecretChange =
  | { action: "keep" }
  | { action: "save"; payload: string }
  | { action: "remove" };

function oauthSecretChange(value: unknown, invalidated: boolean | undefined): OAuthSecretChange {
  if (value) {
    return { action: "save", payload: stringifySecretPayload(value) };
  }
  return invalidated ? { action: "remove" } : { action: "keep" };
}

export async function prepareOAuthChanges(changes: OAuthProviderChanges) {
  return {
    ...changes,
    clientChange: oauthSecretChange(changes.clientInformation, changes.clientInvalidated),
    discoveryChange: oauthSecretChange(changes.discoveryState, changes.discoveryInvalidated),
  };
}

/** Applies the client and discovery changes through a write site's own secret writers. */
export function writeOAuthSecretChanges(
  changes: Pick<AuthPersistenceChanges, "clientChange" | "discoveryChange">,
  writers: { upsert(kind: string, payload: string): void; remove(kind: string): void },
) {
  for (const [kind, change] of [
    ["oauth-client", changes.clientChange],
    ["oauth-discovery", changes.discoveryChange],
  ] as const) {
    switch (change.action) {
      case "keep":
        break;
      case "save":
        writers.upsert(kind, change.payload);
        break;
      case "remove":
        writers.remove(kind);
        break;
      default:
        throw new Error("Unknown OAuth secret change.", { cause: change satisfies never });
    }
  }
}

export function tokenExpiry(tokens: NonNullable<OAuthProviderChanges["tokens"]>): Date | null {
  return typeof tokens.expires_in === "number"
    ? new Date(Date.now() + tokens.expires_in * 1000)
    : null;
}

export type AuthPersistenceChanges = Awaited<ReturnType<typeof prepareOAuthChanges>> & {
  authPayload?: string;
  authExpiresAt?: Date | null;
};

export type McpOperationAuth = McpClientAuth<AuthPersistenceChanges>;

export type SecretRecord = {
  id: { toString(): string } | string;
  kind: string;
  payload: string;
  expiresAt?: Date | string | null;
};

// OAuth payloads hold the creation-time configuration until consent adds tokens and a redirect URI.
type StoredAuthPayload =
  | { type: "bearer"; token: string }
  | (Omit<Extract<AuthConfig, { type: "oauth" }>, "type"> & {
      type: "oauth";
      tokens?: OAuthTokens;
      redirectUri?: string;
      /** The issuer the configured client secret was first offered to; see `withClientIssuer`. */
      clientIssuer?: string;
    })
  | {
      type: "client_credentials";
      clientId: string;
      clientSecret: string;
      scopes?: string[];
      tokens?: NonNullable<OAuthProviderChanges["tokens"]>;
    };

function secretByKind<TSecret extends { kind: string }>(secrets: TSecret[], kind: string) {
  return secrets.find((secret) => secret.kind === kind);
}

const TOKEN_EXPIRY_SKEW_MS = 30_000;

function secretExpiresInFuture(secret: Pick<SecretRecord, "expiresAt"> | undefined) {
  if (!secret?.expiresAt) {
    return false;
  }
  return new Date(secret.expiresAt).getTime() > Date.now() + TOKEN_EXPIRY_SKEW_MS;
}

function secretIsUnexpired(secret: Pick<SecretRecord, "expiresAt"> | undefined) {
  return !secret?.expiresAt || secretExpiresInFuture(secret);
}

/** Projects stored auth without secrets; whether credentials work can only be learned by using them. */
export function projectMcpAuthStatus(args: {
  authMode: string;
  authSecret: Pick<SecretRecord, "payload" | "expiresAt"> | undefined;
  hasPendingOAuth: boolean;
}): McpAuthStatus {
  // Routes write authMode only from authConfigSchema discriminators.
  const mode = args.authMode as AuthConfig["type"];
  if (mode === "none") {
    return { mode };
  }
  if (mode !== "oauth") {
    return { mode, credentials: args.authSecret ? "present" : "missing" };
  }
  const auth = args.authSecret
    ? parseSecretPayload<StoredAuthPayload>(args.authSecret.payload)
    : undefined;
  const tokens = auth?.type === "oauth" ? auth.tokens : undefined;
  // Matches operation-time resolution: a refresh token renews an expired access token.
  if (tokens?.access_token && (tokens.refresh_token || secretIsUnexpired(args.authSecret))) {
    return { mode, state: "authorized" };
  }
  // Expired tokens without a refresh token are unusable, so a pending link is the actionable state.
  if (args.hasPendingOAuth) {
    return { mode, state: "consent-pending" };
  }
  return { mode, state: tokens?.access_token ? "expired" : "consent-required" };
}

/** Whether stored auth can authorize operations without new consent or credentials. */
export function isMcpAuthReady(
  authMode: string,
  authSecret: Pick<SecretRecord, "payload" | "expiresAt"> | undefined,
): boolean {
  // Pending consent only distinguishes states that are not ready.
  const status = projectMcpAuthStatus({ authMode, authSecret, hasPendingOAuth: false });
  switch (status.mode) {
    case "none":
      return true;
    case "oauth":
      return status.state === "authorized";
    case "bearer":
    case "client_credentials":
      return status.credentials === "present";
    default:
      throw new Error("Unknown MCP auth mode.", { cause: status satisfies never });
  }
}

/**
 * When stored auth stops authorizing operations because its access token expires without renewal,
 * whether or not that moment has passed. Null when a refresh token renews it or nothing expires.
 */
export function mcpAuthReadyUntil(
  authMode: string,
  authSecret: Pick<SecretRecord, "payload" | "expiresAt">,
): Date | null {
  if (authMode !== "oauth" || !authSecret.expiresAt) {
    return null;
  }
  const auth = parseSecretPayload<StoredAuthPayload>(authSecret.payload);
  if (auth.type !== "oauth" || !auth.tokens?.access_token || auth.tokens.refresh_token) {
    return null;
  }
  return new Date(new Date(authSecret.expiresAt).getTime() - TOKEN_EXPIRY_SKEW_MS);
}

/** A state's link, discovery, and client; null in states started before they were retained. */
type OAuthStateConsent = {
  authorizationUrl: string | null;
  discoveryPayload: string | null;
  clientPayload: string | null;
};

/** Whether a state can complete: states started before consent kept its own link, discovery, and client cannot. */
export function isCompletableOAuthState<T extends OAuthStateConsent>(
  state: T,
): state is T & { authorizationUrl: string; discoveryPayload: string; clientPayload: string } {
  return (
    state.authorizationUrl !== null &&
    state.discoveryPayload !== null &&
    state.clientPayload !== null
  );
}

/** Projects the newest unexpired, unconsumed state; any such state completes the same server. */
export function pendingOAuthLink(
  state: (OAuthStateConsent & { expiresAt: Date }) | null,
): { authorizationUrl: string; expiresAt: Date } | null {
  return state && isCompletableOAuthState(state)
    ? { authorizationUrl: state.authorizationUrl, expiresAt: state.expiresAt }
    : null;
}

/** Start requests may override the configured client; otherwise the stored configuration applies. */
export function resolveOAuthStartClient(
  secrets: Pick<SecretRecord, "kind" | "payload">[],
  input: { scope?: string; clientId?: string; clientSecret?: string },
) {
  const authSecret = secretByKind(secrets, "auth");
  const stored = authSecret ? parseSecretPayload<StoredAuthPayload>(authSecret.payload) : undefined;
  const configured = stored?.type === "oauth" ? stored : undefined;
  return {
    scope: input.scope ?? configured?.scopes?.join(" "),
    // A client ID and secret belong together; never pair an override with a stored secret.
    ...(input.clientId
      ? { clientId: input.clientId, clientSecret: input.clientSecret, clientIssuer: undefined }
      : {
          clientId: configured?.clientId,
          clientSecret: configured?.clientSecret,
          clientIssuer: configured?.clientIssuer,
        }),
  };
}

/**
 * Binds the configured client secret to the issuer its first consent offers it to, so a later
 * consent refuses another issuer even while the first is pending and the server has no discovery
 * of its own. Reconfiguring replaces the payload and with it the binding. Null when there is no
 * configured secret or it is bound already.
 */
export function withClientIssuer(payload: string, issuer: string): string | null {
  const auth = parseSecretPayload<StoredAuthPayload>(payload);
  return auth.type === "oauth" && auth.clientSecret !== undefined && auth.clientIssuer === undefined
    ? stringifySecretPayload({ ...auth, clientIssuer: issuer })
    : null;
}

/** Reads a stored client; clients stored before their source was kept were registered or configured. */
function parseStoredClient(payload: string): StoredOAuthClient {
  const stored = parseSecretPayload<StoredOAuthClient | OAuthClientInformationMixed>(payload);
  return "source" in stored ? stored : { source: "registration", information: stored };
}

function storedClientOf(secrets: Pick<SecretRecord, "kind" | "payload">[]) {
  const secret = secretByKind(secrets, "oauth-client");
  return secret ? parseStoredClient(secret.payload) : undefined;
}

/** Clearing OAuth consent keeps the configured client and scopes for the next start. */
export function withoutOAuthConsent(payload: string) {
  const {
    tokens: _tokens,
    redirectUri: _redirectUri,
    ...configuration
  } = parseSecretPayload<Extract<StoredAuthPayload, { type: "oauth" }>>(payload);
  return stringifySecretPayload(configuration);
}

async function parseSecretKind<T>(
  secrets: Pick<SecretRecord, "kind" | "payload">[],
  kind: string,
): Promise<T | undefined> {
  const secret = secretByKind(secrets, kind);
  return secret ? parseSecretPayload<T>(secret.payload) : undefined;
}

/** The issuer a discovery found, comparable across trailing-slash spellings. */
function discoveredIssuer(state: OAuthDiscoveryState | undefined): string | undefined {
  const issuer = state?.authorizationServerMetadata?.issuer ?? state?.authorizationServerUrl;
  return issuer === undefined ? undefined : new URL(issuer).href;
}

/**
 * Starts consent against freshly discovered metadata and returns what its pending state keeps:
 * the link, the PKCE verifier, and the discovery and client the link was made with. Nothing
 * server-wide changes until the callback completes, so an abandoned consent leaves the working
 * client and tokens alone and concurrent consents each complete with their own client.
 */
export async function createOAuthStartSnapshot(args: {
  config: McpFragmentConfig;
  server: { id: { toString(): string } | string; endpointUrl: string };
  secrets: Pick<SecretRecord, "kind" | "payload">[];
  stateId: string;
  redirectUri: string;
  scope?: string;
  clientId?: string;
  clientSecret?: string;
  clientIssuer: string | undefined;
}): Promise<{
  authorizationUrl: URL;
  oauthState: NonNullable<OAuthProviderChanges["oauthState"]>;
  issuer: string;
  discoveryPayload: string;
  clientPayload: string;
}> {
  const savedDiscovery = await parseSecretKind<OAuthDiscoveryState>(
    args.secrets,
    "oauth-discovery",
  );
  const snapshot: OAuthProviderSnapshot = {
    serverId: args.server.id.toString(),
    endpointUrl: args.server.endpointUrl,
    redirectUrl: args.redirectUri,
    scope: args.scope,
    stateId: args.stateId,
    clientId: args.clientId,
    clientSecret: args.clientSecret,
    startingConsent: {
      clientMetadataUrl:
        args.config.oauthClientMetadataUrl(new URL(args.redirectUri))?.toString() ?? null,
    },
    clientInformation: storedClientOf(args.secrets),
    // Consent discovers the server again: since the last discovery it may have changed how it
    // identifies clients, and the client chosen now is used until the next consent.
    discoveryState: undefined,
  };
  const provider = new BufferedOAuthClientProvider(snapshot);
  await auth(provider, {
    serverUrl: snapshot.endpointUrl,
    scope: args.scope,
    fetchFn: args.config.fetch,
  });
  const authorizationUrl = provider.changes.authorizationUrl;
  const oauthState = provider.changes.oauthState;
  const discoveryState = provider.discoveryState();
  const client = provider.storedClient();
  if (!authorizationUrl) {
    throw new Error("OAuth authorization did not produce a redirect URL");
  }
  const issuer = discoveredIssuer(discoveryState);
  if (!oauthState || issuer === undefined || !client) {
    throw new Error("OAuth authorization did not settle its verifier, discovery, and client");
  }
  // A configured secret was issued by the server it was configured for. Starting consent has sent
  // it nowhere yet; completing it would send it to the new server's token endpoint. Servers
  // configured before secrets were bound fall back to the issuer their last consent used.
  const boundIssuer =
    args.clientSecret === undefined
      ? undefined
      : (args.clientIssuer ?? discoveredIssuer(savedDiscovery));
  if (boundIssuer !== undefined && issuer !== boundIssuer) {
    throw new Error(
      "The MCP server names a different authorization server than its configured OAuth client was issued by; reconfigure the client before consenting.",
    );
  }
  return {
    authorizationUrl,
    oauthState,
    issuer,
    discoveryPayload: stringifySecretPayload(discoveryState),
    clientPayload: stringifySecretPayload(client),
  };
}

export async function createOAuthCallbackSnapshot(args: {
  config: McpFragmentConfig;
  stateId: string;
  code: string;
  iss: string | undefined;
  state: {
    id: { toString(): string } | string;
    codeVerifier: string;
    redirectUri: string;
    scope?: string | null;
    expiresAt: Date | string;
    consumedAt?: Date | string | null;
    discoveryPayload: string;
    clientPayload: string;
  };
  server: { id: { toString(): string } | string; endpointUrl: string };
  secrets: Pick<SecretRecord, "kind" | "payload">[];
}): Promise<AuthPersistenceChanges> {
  const authPayload = await parseSecretKind<Extract<StoredAuthPayload, { type: "oauth" }>>(
    args.secrets,
    "auth",
  );
  const snapshot: OAuthProviderSnapshot = {
    serverId: args.server.id.toString(),
    endpointUrl: args.server.endpointUrl,
    redirectUrl: args.state.redirectUri,
    scope: args.state.scope ?? undefined,
    stateId: args.stateId,
    // The exchange binds to the issuer and client this consent's link was made with.
    clientInformation: parseStoredClient(args.state.clientPayload),
    tokens: authPayload?.tokens,
    discoveryState: parseSecretPayload(args.state.discoveryPayload),
    oauthState: {
      id: args.state.id.toString(),
      codeVerifier: args.state.codeVerifier,
      redirectUri: args.state.redirectUri,
      scope: args.state.scope ?? undefined,
      expiresAt: new Date(args.state.expiresAt),
      consumedAt: args.state.consumedAt ? new Date(args.state.consumedAt) : null,
    },
  };
  const provider = new BufferedOAuthClientProvider(snapshot);
  await auth(provider, {
    serverUrl: snapshot.endpointUrl,
    authorizationCode: args.code,
    iss: args.iss,
    scope: snapshot.scope,
    fetchFn: args.config.fetch,
  });
  provider.consumeState();
  // The consent's discovery and client become the server's now that it completed.
  const changes = await prepareOAuthChanges({
    ...provider.changes,
    clientInformation: provider.storedClient(),
    discoveryState: provider.discoveryState(),
  });
  return {
    ...changes,
    ...(changes.tokens
      ? {
          // Keep the configured client and scopes so consent can be started again later.
          authPayload: stringifySecretPayload({
            ...authPayload,
            type: "oauth",
            redirectUri: args.state.redirectUri,
            tokens: changes.tokens,
          }),
          authExpiresAt: tokenExpiry(changes.tokens),
        }
      : {}),
  };
}

const providerHasChanges = (changes: OAuthProviderChanges) =>
  Boolean(
    changes.clientInformation ||
    changes.discoveryState ||
    changes.tokens ||
    changes.tokensInvalidated ||
    changes.clientInvalidated ||
    changes.discoveryInvalidated,
  );

function authChangesReader(
  provider: BufferedOAuthClientProvider,
  authPayload: Exclude<StoredAuthPayload, { type: "bearer" }>,
) {
  return async (): Promise<AuthPersistenceChanges | undefined> => {
    if (!providerHasChanges(provider.changes)) {
      return undefined;
    }
    const tokens = provider.tokens();
    return {
      ...(await prepareOAuthChanges(provider.changes)),
      ...(provider.changes.tokens || provider.changes.tokensInvalidated
        ? {
            authPayload: stringifySecretPayload({ ...authPayload, tokens }),
            authExpiresAt: tokens ? tokenExpiry(tokens) : null,
          }
        : {}),
    };
  };
}

export async function createMcpOperationAuth(args: {
  config: McpFragmentConfig;
  server: { id: { toString(): string } | string; endpointUrl: string };
  secrets: SecretRecord[];
}): Promise<McpOperationAuth | undefined> {
  const authSecret = secretByKind(args.secrets, "auth");
  const authPayload = authSecret
    ? parseSecretPayload<StoredAuthPayload>(authSecret.payload)
    : undefined;
  if (!authPayload) {
    return undefined;
  }
  if (authPayload.type === "bearer") {
    return { type: "bearer", token: authPayload.token };
  }
  if (authPayload.type === "oauth") {
    if (!authPayload.tokens?.access_token) {
      return undefined;
    }
    const discoverySecret = secretByKind(args.secrets, "oauth-discovery");
    const provider = new BufferedOAuthClientProvider({
      serverId: args.server.id.toString(),
      endpointUrl: args.server.endpointUrl,
      redirectUrl: authPayload.redirectUri,
      scope: authPayload.tokens.scope,
      clientInformation: storedClientOf(args.secrets),
      tokens: authPayload.tokens,
      discoveryState: discoverySecret ? parseSecretPayload(discoverySecret.payload) : undefined,
    });
    return {
      type: "provider",
      provider,
      readAuthChanges: authChangesReader(provider, authPayload),
    };
  }

  const discoverySecret = secretByKind(args.secrets, "oauth-discovery");
  const provider = new BufferedOAuthClientProvider({
    serverId: args.server.id.toString(),
    endpointUrl: args.server.endpointUrl,
    scope: authPayload.scopes?.join(" "),
    clientId: authPayload.clientId,
    clientSecret: authPayload.clientSecret,
    tokens: authPayload.tokens,
    discoveryState: discoverySecret ? parseSecretPayload(discoverySecret.payload) : undefined,
    flow: "client_credentials",
  });
  return {
    type: "provider",
    provider,
    readAuthChanges: authChangesReader(provider, authPayload),
  };
}

export async function resolveMcpOperationAuth(args: {
  config: McpFragmentConfig;
  server: { id: { toString(): string } | string; endpointUrl: string };
  secrets: SecretRecord[];
}): Promise<{
  token?: string;
  authChanges?: AuthPersistenceChanges;
}> {
  const authSecret = secretByKind(args.secrets, "auth");
  const authPayload = authSecret
    ? parseSecretPayload<StoredAuthPayload>(authSecret.payload)
    : undefined;
  if (!authPayload || authPayload.type === "bearer") {
    return { token: authPayload?.token };
  }
  if (authPayload.type === "oauth") {
    if (!authPayload.tokens?.access_token) {
      return {};
    }
    if (secretIsUnexpired(authSecret)) {
      return { token: authPayload.tokens.access_token };
    }
    if (!authPayload.tokens.refresh_token) {
      throw new Error("OAuth access token expired and no refresh token is available");
    }

    const discoverySecret = secretByKind(args.secrets, "oauth-discovery");
    const provider = new BufferedOAuthClientProvider({
      serverId: args.server.id.toString(),
      endpointUrl: args.server.endpointUrl,
      redirectUrl: authPayload.redirectUri,
      scope: authPayload.tokens.scope,
      clientInformation: storedClientOf(args.secrets),
      tokens: authPayload.tokens,
      discoveryState: discoverySecret ? parseSecretPayload(discoverySecret.payload) : undefined,
    });
    await auth(provider, {
      serverUrl: args.server.endpointUrl,
      scope: authPayload.tokens.scope,
      fetchFn: args.config.fetch,
    });
    const tokens = provider.changes.tokens ?? authPayload.tokens;
    if (!tokens.access_token) {
      throw new Error("OAuth refresh did not return an access token");
    }
    return {
      token: tokens.access_token,
      authChanges: {
        ...(await prepareOAuthChanges(provider.changes)),
        authPayload: stringifySecretPayload({ ...authPayload, tokens }),
        authExpiresAt: tokenExpiry(tokens),
      },
    };
  }

  if (authPayload.tokens?.access_token && secretExpiresInFuture(authSecret)) {
    return { token: authPayload.tokens.access_token };
  }

  const discoverySecret = secretByKind(args.secrets, "oauth-discovery");
  const provider = new BufferedOAuthClientProvider({
    serverId: args.server.id.toString(),
    endpointUrl: args.server.endpointUrl,
    scope: authPayload.scopes?.join(" "),
    clientId: authPayload.clientId,
    clientSecret: authPayload.clientSecret,
    tokens: authPayload.tokens,
    discoveryState: discoverySecret ? parseSecretPayload(discoverySecret.payload) : undefined,
    flow: "client_credentials",
  });
  await auth(provider, {
    serverUrl: args.server.endpointUrl,
    scope: authPayload.scopes?.join(" "),
    fetchFn: args.config.fetch,
  });
  const tokens = provider.changes.tokens ?? authPayload.tokens;
  if (!tokens?.access_token) {
    throw new Error("Client credentials flow did not return an access token");
  }
  return {
    token: tokens.access_token,
    authChanges: {
      ...(await prepareOAuthChanges(provider.changes)),
      authPayload: stringifySecretPayload({ ...authPayload, tokens }),
      authExpiresAt: tokenExpiry(tokens),
    },
  };
}

/** Whether the server describes itself otherwise than was cached or reported, so it needs a refresh. */
export function isServerMetadataStale(
  cache: { serverInfo: unknown; serverInfoReported: boolean; instructions: string | null } | null,
  metadata: McpConnectionMetadata,
): boolean {
  return (
    cache === null ||
    !cache.serverInfoReported ||
    JSON.stringify(cache.serverInfo) !== JSON.stringify(metadata.serverInfo ?? null) ||
    cache.instructions !== (metadata.instructions ?? null)
  );
}
