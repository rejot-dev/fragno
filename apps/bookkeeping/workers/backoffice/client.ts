import {
  createBackofficeApiClient,
  createBackofficeProvisioningClient,
  type BackofficeApiClient,
  type BackofficeProvisioningClient,
} from "@fragno-dev/backoffice-api/v0/client";
import type { BackofficeContextScope } from "@fragno-dev/backoffice-api/v0/shared/scope";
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

export async function exchangeForScope(
  env: BackofficeEnv,
  input: { oauthAccessToken: string; scope: BackofficeContextScope },
): Promise<ScopeCredential> {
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
  const { accessToken } = z.object({ accessToken: z.string().min(1) }).parse(await response.json());
  return {
    status: "issued",
    client: createBackofficeApiClient({ origin: backofficeOrigin(env), accessToken, fetch }),
  };
}

/**
 * Backoffice's API as Bookkeeping's installation, in one scope, so what it starts, such as an
 * agent's turn, acts as Bookkeeping and not as a person; null when Bookkeeping is not installed
 * there. Throws `BackofficeUnavailableError` when Backoffice cannot be reached.
 */
export async function connectAsInstallation(
  env: BackofficeEnv,
  scope: BackofficeContextScope,
): Promise<BackofficeApiClient | null> {
  const credential = await exchangeForScope(env, {
    oauthAccessToken: await requestAppToken(env),
    scope,
  });
  if (credential.status !== "unauthorized") {
    return credential.status === "issued" ? credential.client : null;
  }
  // Backoffice no longer accepts the token it issued, as when it was revoked: ask for another.
  forgetAppToken(env);
  const retried = await exchangeForScope(env, {
    oauthAccessToken: await requestAppToken(env),
    scope,
  });
  if (retried.status === "unauthorized") {
    throw new Error("Backoffice refused Bookkeeping's own token. Check its OAuth client.");
  }
  return retried.status === "issued" ? retried.client : null;
}
