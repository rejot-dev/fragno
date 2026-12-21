import { type BackofficeApiClient, createBackofficeApiClient } from "@leyway/api/v0/client";
import {
  backofficeJurisdictionSchema,
  type BackofficeUserContextScope,
} from "@leyway/api/v0/shared/scope";
import {
  fetchBackofficeWithoutRedirect,
  resolveSameOriginBackofficeEndpoint,
  resolveSecureBackofficeBaseUrl,
} from "@leyway/client/server-url";
import * as SecureStore from "expo-secure-store";
import { z } from "zod";

/**
 * Signs in with the OAuth device flow of a first-party client. The OAuth token is then exchanged
 * for a short-lived Backoffice credential in the person's own scope, where their assistant lives.
 */

const storedSessionKey = "leyway.session";
const deviceCodeGrantType = "urn:ietf:params:oauth:grant-type:device_code";
const credentialRefreshLeewayMs = 30_000;

const oauthConfigSchema = z.object({
  clientId: z.string(),
  scope: z.string(),
  deviceAuthorizationEndpoint: z.string(),
  tokenEndpoint: z.string(),
});

const deviceCodeSchema = z.object({
  device_code: z.string(),
  user_code: z.string(),
  verification_uri_complete: z.string(),
  expires_in: z.number(),
  interval: z.number(),
});

const tokenSchema = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  refresh_token: z.string().min(1).nullish(),
});

const meSchema = z.object({
  user: z.object({ id: z.string(), jurisdiction: backofficeJurisdictionSchema.nullable() }),
});

const storedSessionSchema = z.object({
  baseUrl: z.string(),
  clientId: z.string(),
  tokenEndpoint: z.string(),
  refreshToken: z.string(),
  userId: z.string(),
  jurisdiction: backofficeJurisdictionSchema.nullable(),
});
type StoredSession = z.infer<typeof storedSessionSchema>;

type Credential = { accessToken: string; expiresAt: number };

export type Session = {
  baseUrl: string;
  scope: BackofficeUserContextScope;
  /** A v0 API client with a live credential in the person's own scope. */
  api(): Promise<BackofficeApiClient>;
  /** A live bearer credential in the person's own scope, for requests the API client cannot make. */
  accessToken(): Promise<string>;
  signOut(): Promise<void>;
};

/** The server no longer accepts the stored sign-in, e.g. it was revoked; sign in again. */
export class SignedOutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignedOutError";
  }
}

export type PendingSignIn = {
  userCode: string;
  verificationUrl: string;
  /** Resolves once the person approves in the browser; rejects when they deny or it expires. */
  approved: Promise<Session>;
};

export function normalizeServerUrl(value: string): string {
  return resolveSecureBackofficeBaseUrl(value.trim().replace(/\/+$/, ""));
}

export async function restoreSession(): Promise<Session | null> {
  const stored = await SecureStore.getItemAsync(storedSessionKey);
  return stored === null ? null : openSession(storedSessionSchema.parse(JSON.parse(stored)), null);
}

export async function startSignIn(serverUrl: string, signal: AbortSignal): Promise<PendingSignIn> {
  const baseUrl = normalizeServerUrl(serverUrl);
  const config = oauthConfigSchema.parse(
    // The CLI's client until servers serve `/api/backoffice/app-config`, whose Leyway App client
    // people approving would see by name.
    await readOk(await fetchBackofficeWithoutRedirect(`${baseUrl}/api/backoffice/cli-config`, {})),
  );
  const endpoint = (url: string, label: string) =>
    resolveSameOriginBackofficeEndpoint({ baseUrl, endpoint: url, label });
  const tokenEndpoint = endpoint(config.tokenEndpoint, "OAuth token endpoint");

  const deviceCode = deviceCodeSchema.parse(
    await readOk(
      await fetchBackofficeWithoutRedirect(
        endpoint(config.deviceAuthorizationEndpoint, "OAuth device authorization endpoint"),
        form({ client_id: config.clientId, scope: config.scope, resource: baseUrl }),
      ),
    ),
  );

  return {
    userCode: deviceCode.user_code,
    verificationUrl: endpoint(deviceCode.verification_uri_complete, "OAuth verification endpoint"),
    approved: (async () => {
      const token = await pollForToken({
        baseUrl,
        clientId: config.clientId,
        tokenEndpoint,
        deviceCode: deviceCode.device_code,
        intervalMs: Math.max(1, deviceCode.interval) * 1_000,
        expiresAt: Date.now() + deviceCode.expires_in * 1_000,
        signal,
      });
      const oauth = credentialFromToken(token);
      // Any scope tells us who signed in; the session then works in that person's own scope.
      const execution = await exchange(baseUrl, oauth.accessToken, null);
      const me = meSchema.parse(
        await readOk(
          await fetchBackofficeWithoutRedirect(`${baseUrl}/api/backoffice/me`, {
            headers: { authorization: `Bearer ${execution.accessToken}` },
          }),
        ),
      );
      const stored: StoredSession = {
        baseUrl,
        clientId: config.clientId,
        tokenEndpoint,
        refreshToken: requireRefreshToken(token, null),
        userId: me.user.id,
        jurisdiction: me.user.jurisdiction,
      };
      await SecureStore.setItemAsync(storedSessionKey, JSON.stringify(stored));
      return openSession(stored, oauth);
    })(),
  };
}

function openSession(initial: StoredSession, initialOAuth: Credential | null): Session {
  let stored = initial;
  let oauth = initialOAuth;
  let execution: Credential | null = null;
  // Refresh tokens rotate, so concurrent callers share one renewal instead of racing.
  let renewal: Promise<Credential> | null = null;
  // Once signed out, a refresh still under way must not store its rotated token again, which would
  // sign the person back in when the app next opens.
  let signedOut = false;
  const scope: BackofficeUserContextScope = {
    kind: "user",
    userId: stored.userId,
    jurisdiction: stored.jurisdiction,
  };

  async function refreshOAuth(): Promise<Credential> {
    const response = await fetchBackofficeWithoutRedirect(
      stored.tokenEndpoint,
      form({
        grant_type: "refresh_token",
        refresh_token: stored.refreshToken,
        client_id: stored.clientId,
        resource: stored.baseUrl,
      }),
    );
    if (response.status >= 400 && response.status < 500) {
      await SecureStore.deleteItemAsync(storedSessionKey);
      throw new SignedOutError("Your sign-in ended. Sign in again.");
    }
    const token = tokenSchema.parse(await readOk(response));
    if (signedOut) {
      throw new SignedOutError("You signed out.");
    }
    stored = { ...stored, refreshToken: requireRefreshToken(token, stored.refreshToken) };
    await SecureStore.setItemAsync(storedSessionKey, JSON.stringify(stored));
    oauth = credentialFromToken(token);
    return oauth;
  }

  async function renewExecution(): Promise<Credential> {
    const current = oauth !== null && isLive(oauth) ? oauth : await refreshOAuth();
    try {
      return await exchange(stored.baseUrl, current.accessToken, scope);
    } catch (error) {
      // The OAuth token can be revoked or rotated before it expires.
      if (!(error instanceof HttpError) || error.status !== 401) {
        throw error;
      }
      return await exchange(stored.baseUrl, (await refreshOAuth()).accessToken, scope);
    }
  }

  async function accessToken(): Promise<string> {
    if (execution === null || !isLive(execution)) {
      renewal ??= renewExecution().finally(() => {
        renewal = null;
      });
      execution = await renewal;
    }
    return execution.accessToken;
  }

  return {
    baseUrl: stored.baseUrl,
    scope,
    accessToken,
    async api() {
      return createBackofficeApiClient({
        origin: stored.baseUrl,
        accessToken: await accessToken(),
        fetch: globalThis.fetch,
      });
    },
    async signOut() {
      signedOut = true;
      // A renewal past that check stores its token first; the session is deleted after it.
      await renewal?.catch(() => {});
      await SecureStore.deleteItemAsync(storedSessionKey);
    },
  };
}

async function pollForToken({
  baseUrl,
  clientId,
  tokenEndpoint,
  deviceCode,
  intervalMs: initialIntervalMs,
  expiresAt,
  signal,
}: {
  baseUrl: string;
  clientId: string;
  tokenEndpoint: string;
  deviceCode: string;
  intervalMs: number;
  expiresAt: number;
  signal: AbortSignal;
}): Promise<z.infer<typeof tokenSchema>> {
  let intervalMs = initialIntervalMs;
  while (Date.now() < expiresAt) {
    await sleep(intervalMs, signal);
    const response = await fetchBackofficeWithoutRedirect(tokenEndpoint, {
      ...form({
        grant_type: deviceCodeGrantType,
        device_code: deviceCode,
        client_id: clientId,
        resource: baseUrl,
      }),
      signal,
    });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) {
      return tokenSchema.parse(body);
    }
    const oauthError = z.object({ error: z.string() }).safeParse(body);
    const code = oauthError.success ? oauthError.data.error : null;
    if (code === "authorization_pending") {
      continue;
    }
    if (code === "slow_down") {
      intervalMs += 5_000;
      continue;
    }
    if (code === "access_denied") {
      throw new Error("Sign-in was denied.");
    }
    if (code === "expired_token") {
      break;
    }
    throw new HttpError(response.status, `Sign-in failed (${response.status}).`);
  }
  throw new Error("Sign-in expired before it was approved. Try again.");
}

async function exchange(
  baseUrl: string,
  oauthAccessToken: string,
  scope: BackofficeUserContextScope | null,
): Promise<Credential> {
  const result = z.object({ accessToken: z.string(), expiresAt: z.string() }).parse(
    await readOk(
      await fetchBackofficeWithoutRedirect(`${baseUrl}/api/backoffice/execution-token`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${oauthAccessToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ scope }),
      }),
    ),
  );
  return { accessToken: result.accessToken, expiresAt: new Date(result.expiresAt).getTime() };
}

function credentialFromToken(token: z.infer<typeof tokenSchema>): Credential {
  return { accessToken: token.access_token, expiresAt: Date.now() + token.expires_in * 1_000 };
}

/** A refresh may omit the refresh token, which then stays the one it was made with. */
function requireRefreshToken(token: z.infer<typeof tokenSchema>, previous: string | null): string {
  const refreshToken = token.refresh_token ?? previous;
  if (refreshToken === null) {
    throw new Error("The server did not return a refresh token.");
  }
  return refreshToken;
}

function isLive(credential: Credential): boolean {
  return credential.expiresAt > Date.now() + credentialRefreshLeewayMs;
}

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

async function readOk(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw new HttpError(response.status, `Leyway answered ${response.status}.`);
  }
  return await response.json();
}

function form(fields: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const aborted = () => new Error("Sign-in was cancelled.");
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(aborted());
      },
      { once: true },
    );
  });
}
