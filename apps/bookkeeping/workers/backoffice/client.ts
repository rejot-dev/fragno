import {
  BackofficeApiRequestError,
  createBackofficeApiClient,
  createBackofficeProvisioningClient,
  type BackofficeApiClient,
  type BackofficeProvisioningClient,
} from "@fragno-dev/backoffice-api/v0/client";
import type { BackofficeAllocationRequest } from "@fragno-dev/backoffice-api/v0/shared/allocation";
import {
  backofficeScopePathSegment,
  type BackofficeContextScope,
} from "@fragno-dev/backoffice-api/v0/shared/scope";
import { z } from "zod";

type BackofficeEnv = Pick<
  CloudflareEnv,
  "BACKOFFICE_BASE_URL" | "BACKOFFICE_OAUTH_CLIENT_ID" | "BACKOFFICE_OAUTH_CLIENT_SECRET"
>;

/** Backoffice could not be reached or failed, so what was asked of it may not have happened. */
export class BackofficeUnavailableError extends Error {
  override readonly name = "BackofficeUnavailableError";

  constructor(cause?: unknown) {
    super("Backoffice could not be reached. Try again shortly.", { cause });
  }
}

/** Whether an error, possibly one that crossed Durable Object RPC, is Backoffice being down. */
export function isBackofficeUnavailable(error: unknown): error is Error {
  return error instanceof Error && error.name === "BackofficeUnavailableError";
}

/** Backoffice issues Bookkeeping no credential where it is not installed, or no longer is. */
export class BookkeepingNotInstalledError extends Error {
  override readonly name = "BookkeepingNotInstalledError";

  constructor(readonly scope: BackofficeContextScope) {
    super(`Bookkeeping is not installed in ${backofficeScopePathSegment(scope)}.`);
  }
}

/** Whether an error, possibly one that crossed Durable Object RPC, is Bookkeeping not installed. */
export function isBookkeepingNotInstalled(error: unknown): error is Error {
  return error instanceof Error && error.name === "BookkeepingNotInstalledError";
}

export function backofficeOrigin(env: BackofficeEnv): string {
  return new URL(env.BACKOFFICE_BASE_URL).origin;
}

async function post(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, method: "POST" });
  } catch (error) {
    throw new BackofficeUnavailableError(error);
  }
  // Backoffice rate-limits issuing credentials; one refused for that is issued again later.
  if (response.status >= 500 || response.status === 429) {
    throw new BackofficeUnavailableError(`HTTP ${response.status}`);
  }
  return response;
}

/**
 * Bookkeeping's own tokens while they last, by the OAuth client they were issued to, one per isolate:
 * Backoffice rate-limits issuing them. Tokens, not requests for them, since a request belongs to
 * the request that made it and Workers do not let another await it.
 */
const appTokens = new Map<string, { token: string; renewAt: number }>();

/** How long before a token expires Bookkeeping asks for another, so none expires on the way. */
const APP_TOKEN_RENEWAL_MS = 60_000;

/** Forgets Bookkeeping's token, which Backoffice no longer accepts, as once it was revoked. */
function forgetAppToken(env: BackofficeEnv): void {
  appTokens.delete(appTokenKey(env));
}

function appTokenKey(env: BackofficeEnv): string {
  return JSON.stringify([
    backofficeOrigin(env),
    env.BACKOFFICE_OAUTH_CLIENT_ID,
    env.BACKOFFICE_OAUTH_CLIENT_SECRET,
  ]);
}

/**
 * Bookkeeping's own token, which never acts for a user, issued anew only when the last one is
 * about to expire. A rejected client is misconfiguration.
 */
export async function requestAppToken(env: BackofficeEnv): Promise<string> {
  const key = appTokenKey(env);
  const held = appTokens.get(key);
  if (held && held.renewAt > Date.now()) {
    return held.token;
  }
  const response = await post(`${backofficeOrigin(env)}/api/auth/oauth2/token`, {
    headers: {
      authorization: `Basic ${btoa(`${env.BACKOFFICE_OAUTH_CLIENT_ID}:${env.BACKOFFICE_OAUTH_CLIENT_SECRET}`)}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      scope: "backoffice",
      resource: backofficeOrigin(env),
    }),
  });
  if (!response.ok) {
    throw new Error(
      `Bookkeeping could not authenticate to Backoffice (HTTP ${response.status}). Check that its OAuth client allows client credentials.`,
    );
  }
  const issued = z
    .object({ access_token: z.string().min(1), expires_in: z.number().int().positive() })
    .parse(await response.json());
  appTokens.set(key, {
    token: issued.access_token,
    renewAt: Date.now() + issued.expires_in * 1_000 - APP_TOKEN_RENEWAL_MS,
  });
  return issued.access_token;
}

export async function createProvisioningClient(
  env: BackofficeEnv,
): Promise<BackofficeProvisioningClient> {
  return createBackofficeProvisioningClient({
    origin: backofficeOrigin(env),
    accessToken: await requestAppToken(env),
    // A token Backoffice no longer accepts is asked for again, once.
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      if (response.status !== 401) {
        return response;
      }
      forgetAppToken(env);
      const headers = new Headers(init?.headers);
      headers.set("authorization", `Bearer ${await requestAppToken(env)}`);
      return await fetch(input, { ...init, headers });
    },
  });
}

/**
 * What Backoffice answers when asked for a credential in one scope, such as an organization or one
 * of its projects: `refused` when Bookkeeping is not installed there or a user is no longer a
 * member, and `unauthorized` when the OAuth token itself is no longer valid.
 */
export type ScopeCredential =
  | { status: "issued"; client: BackofficeApiClient }
  | { status: "refused" }
  | { status: "unauthorized" };

/** A credential for one scope, and when Bookkeeping asks for another rather than send it. */
type HeldCredential = { accessToken: string; renewAt: number };

async function requestScopeCredential(
  env: BackofficeEnv,
  input: { oauthAccessToken: string; scope: BackofficeContextScope },
): Promise<
  | { status: "issued"; credential: HeldCredential }
  | { status: "refused" }
  | { status: "unauthorized" }
> {
  const response = await post(`${backofficeOrigin(env)}/api/backoffice/execution-token`, {
    headers: {
      authorization: `Bearer ${input.oauthAccessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ scope: input.scope }),
  });
  if (response.status === 401) {
    return { status: "unauthorized" };
  }
  if (response.status === 403) {
    return { status: "refused" };
  }
  if (!response.ok) {
    throw new Error(`Backoffice credential exchange failed with HTTP ${response.status}.`);
  }
  const { accessToken, expiresAt } = z
    .object({ accessToken: z.string().min(1), expiresAt: z.iso.datetime() })
    .parse(await response.json());
  return {
    status: "issued",
    credential: { accessToken, renewAt: Date.parse(expiresAt) - CREDENTIAL_RENEWAL_MS },
  };
}

export async function exchangeForScope(
  env: BackofficeEnv,
  input: { oauthAccessToken: string; scope: BackofficeContextScope },
): Promise<ScopeCredential> {
  const requested = await requestScopeCredential(env, input);
  return requested.status === "issued"
    ? {
        status: "issued",
        client: createBackofficeApiClient({
          origin: backofficeOrigin(env),
          accessToken: requested.credential.accessToken,
          fetch,
        }),
      }
    : requested;
}

/**
 * Bookkeeping's installation credentials while they last, by OAuth client and scope, one per
 * isolate, so a page reading Backoffice waits for one request rather than two. Backoffice checks
 * the installation on every call and rejects a credential from an earlier one before running
 * anything, so a credential held past an uninstall or reinstall is not trusted: Bookkeeping asks
 * for another and sends the call again, once.
 */
const installationCredentials = new Map<string, HeldCredential>();

/** How long before a credential expires Bookkeeping asks for another, so none expires on the way. */
const CREDENTIAL_RENEWAL_MS = 60_000;

function installationCredentialKey(env: BackofficeEnv, scope: BackofficeContextScope): string {
  return JSON.stringify([appTokenKey(env), backofficeScopePathSegment(scope)]);
}

/**
 * A new credential for Bookkeeping's installation in `scope`, held for what follows; null, and none
 * held, when Bookkeeping is not installed there.
 */
async function issueInstallationCredential(
  env: BackofficeEnv,
  scope: BackofficeContextScope,
): Promise<HeldCredential | null> {
  let requested = await requestScopeCredential(env, {
    oauthAccessToken: await requestAppToken(env),
    scope,
  });
  if (requested.status === "unauthorized") {
    // Backoffice no longer accepts the token it issued, as when it was revoked: ask for another.
    forgetAppToken(env);
    requested = await requestScopeCredential(env, {
      oauthAccessToken: await requestAppToken(env),
      scope,
    });
    if (requested.status === "unauthorized") {
      throw new Error("Backoffice refused Bookkeeping's own token. Check its OAuth client.");
    }
  }
  const key = installationCredentialKey(env, scope);
  if (requested.status === "refused") {
    installationCredentials.delete(key);
    return null;
  }
  // Scopes not visited again would otherwise stay held for the isolate's life.
  const now = Date.now();
  for (const [heldKey, held] of installationCredentials) {
    if (held.renewAt <= now) {
      installationCredentials.delete(heldKey);
    }
  }
  installationCredentials.set(key, requested.credential);
  return requested.credential;
}

/**
 * Backoffice's API as Bookkeeping's installation, in one scope, so what it starts, such as an
 * agent's turn, acts as Bookkeeping and not as a person. Throws `BookkeepingNotInstalledError`
 * when Bookkeeping is not installed there, and `BackofficeUnavailableError` when Backoffice cannot
 * be reached.
 *
 * A held credential is used without asking Backoffice whether Bookkeeping is still installed: a
 * call that finds it uninstalled since throws `BookkeepingNotInstalledError` too.
 */
export async function connectAsInstallation(
  env: BackofficeEnv,
  scope: BackofficeContextScope,
): Promise<BackofficeApiClient> {
  const held = installationCredentials.get(installationCredentialKey(env, scope));
  const connected =
    held && held.renewAt > Date.now() ? held : await issueInstallationCredential(env, scope);
  if (!connected) {
    throw new BookkeepingNotInstalledError(scope);
  }
  // Shared by the clients allocated from this one, so a renewal serves their later calls too.
  let credential = connected;
  const origin = backofficeOrigin(env);
  const client = (allocation: BackofficeAllocationRequest | null): BackofficeApiClient => {
    const sendWith = (accessToken: string) => {
      const sender = createBackofficeApiClient({ origin, accessToken, fetch });
      return allocation === null ? sender : sender.allocate(allocation);
    };
    return {
      allocate: (next) => client(next),
      call: async (callScope, operationId, ...input) => {
        const sent = credential;
        try {
          return await sendWith(sent.accessToken).call(callScope, operationId, ...input);
        } catch (error) {
          // Backoffice answers `authentication_failed` before running the operation, and only
          // then, so sending it again with another credential cannot run it twice. Renewing here,
          // outside the client's transport, lets its failures surface as they are. Only the held
          // credential is renewed: one renewed since and rejected too is passed on as it is.
          if (
            !(error instanceof BackofficeApiRequestError && error.code === "authentication_failed")
          ) {
            throw error;
          }
          const renewed =
            credential === sent ? await issueInstallationCredential(env, scope) : credential;
          if (!renewed) {
            throw new BookkeepingNotInstalledError(scope);
          }
          credential = renewed;
          return await sendWith(renewed.accessToken).call(callScope, operationId, ...input);
        }
      },
    };
  };
  return client(null);
}
