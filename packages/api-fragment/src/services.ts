import { z } from "zod";

import {
  authConfigSchema,
  type ApiAuthStatus,
  type ApiFragmentConfig,
  type ApiRequestInput,
  type ApiRequestOutput,
  type AuthConfig,
} from "./api-types";
import { bytesToBase64, utf8Bytes } from "./crypto";
import {
  createAuthorizationUrl,
  createCodeChallenge,
  exchangeAuthorizationCode,
  randomBase64Url,
  refreshOAuthToken,
  requestClientCredentialsToken,
  tokenExpiry,
  oauthTokensSchema,
} from "./oauth";

export type SecretRecord = {
  id: { toString(): string } | string;
  kind: string;
  payload: string;
  expiresAt?: Date | string | null;
};

export const storedAuthPayloadSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("bearer"), token: z.string().min(1) }),
  z.object({
    type: z.literal("basic"),
    username: z.string().min(1),
    password: z.string().min(1),
  }),
  authConfigSchema.options[3].extend({ tokens: oauthTokensSchema.optional() }),
  authConfigSchema.options[4].extend({
    tokens: oauthTokensSchema.optional(),
    redirectUri: z.url().optional(),
  }),
  authConfigSchema.options[5],
]);

type StoredAuthPayload = z.infer<typeof storedAuthPayloadSchema>;

const TOKEN_EXPIRY_SKEW_MS = 30_000;

export interface AuthPersistenceChanges {
  authPayload?: string;
  authExpiresAt?: Date | null;
}

export function assertAllowedBaseUrl(baseUrl: string, config: ApiFragmentConfig) {
  const url = new URL(baseUrl);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("API base URL must be an HTTP(S) URL");
  }
  if (config.allowedBaseUrls && !config.allowedBaseUrls(url)) {
    throw new Error("API base URL is not allowed");
  }
  return url;
}

function secretByKind<TSecret extends { kind: string }>(secrets: TSecret[], kind: string) {
  return secrets.find((secret) => secret.kind === kind);
}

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
export function projectApiAuthStatus(args: {
  authMode: string;
  authSecret: Pick<SecretRecord, "payload" | "expiresAt"> | undefined;
  hasPendingOAuth: boolean;
}): ApiAuthStatus {
  // Routes write authMode only from authConfigSchema discriminators.
  const mode = args.authMode as AuthConfig["type"];
  if (mode === "none") {
    return { mode };
  }
  if (mode === "apiKey") {
    if (!args.authSecret) {
      return { mode, credentials: "missing" };
    }
    const auth = storedAuthPayloadSchema.parse(JSON.parse(args.authSecret.payload));
    if (auth.type !== "apiKey") {
      throw new Error("Stored API key auth does not match the connection's auth mode.");
    }
    return { mode, credentials: "present", location: auth.location, parameter: auth.parameter };
  }
  if (mode !== "oauth") {
    return { mode, credentials: args.authSecret ? "present" : "missing" };
  }
  if (!args.authSecret) {
    return { mode, state: "client-missing" };
  }
  const auth = storedAuthPayloadSchema.parse(JSON.parse(args.authSecret.payload));
  const tokens = auth.type === "oauth" ? auth.tokens : undefined;
  // Matches request-time resolution: a refresh token renews an expired access token.
  if (tokens?.accessToken && (tokens.refreshToken || secretIsUnexpired(args.authSecret))) {
    return { mode, state: "authorized" };
  }
  // Expired tokens without a refresh token are unusable, so a pending link is the actionable state.
  if (args.hasPendingOAuth) {
    return { mode, state: "consent-pending" };
  }
  return { mode, state: tokens?.accessToken ? "expired" : "consent-required" };
}

/** Whether stored auth can authorize requests without new consent or credentials. */
export function isApiAuthReady(
  authMode: string,
  authSecret: Pick<SecretRecord, "payload" | "expiresAt"> | undefined,
): boolean {
  // Pending consent only distinguishes states that are not ready.
  const status = projectApiAuthStatus({ authMode, authSecret, hasPendingOAuth: false });
  switch (status.mode) {
    case "none":
      return true;
    case "oauth":
      return status.state === "authorized";
    case "bearer":
    case "basic":
    case "client_credentials":
    case "apiKey":
      return status.credentials === "present";
    default:
      throw new Error("Unknown API auth mode.", { cause: status satisfies never });
  }
}

/**
 * When stored auth stops authorizing requests because its access token expires without renewal,
 * whether or not that moment has passed. Null when a refresh token renews it or nothing expires.
 */
export function apiAuthReadyUntil(
  authMode: string,
  authSecret: Pick<SecretRecord, "payload" | "expiresAt">,
): Date | null {
  if (authMode !== "oauth" || !authSecret.expiresAt) {
    return null;
  }
  const auth = storedAuthPayloadSchema.parse(JSON.parse(authSecret.payload));
  if (auth.type !== "oauth" || !auth.tokens?.accessToken || auth.tokens.refreshToken) {
    return null;
  }
  return new Date(new Date(authSecret.expiresAt).getTime() - TOKEN_EXPIRY_SKEW_MS);
}

/**
 * Projects the newest unexpired, unconsumed state; any such state completes the same connection.
 * States started before links were retained have no URL and cannot be resumed.
 */
export function pendingOAuthLink(
  state: { authorizationUrl: string | null; expiresAt: Date } | null,
): { authorizationUrl: string; expiresAt: Date } | null {
  return state?.authorizationUrl
    ? { authorizationUrl: state.authorizationUrl, expiresAt: state.expiresAt }
    : null;
}

export async function createOAuthStartSnapshot(args: {
  connection: { id: { toString(): string } | string };
  auth: Extract<AuthConfig, { type: "oauth" }>;
  stateId: string;
  redirectUri: string;
  scopes?: string[];
  extraAuthorizationParams?: Record<string, string>;
}) {
  const codeVerifier = randomBase64Url(32);
  const codeChallenge = await createCodeChallenge(codeVerifier);
  const scopes = args.scopes ?? args.auth.scopes;
  const authorizationUrl = createAuthorizationUrl({
    authorizationEndpoint: args.auth.authorizationEndpoint,
    clientId: args.auth.clientId,
    redirectUri: args.redirectUri,
    state: args.stateId,
    scopes,
    codeChallenge,
    extraParams: {
      ...args.auth.extraAuthorizationParams,
      ...args.extraAuthorizationParams,
    },
  });
  return {
    authorizationUrl,
    oauthState: {
      id: args.stateId,
      connectionId: args.connection.id.toString(),
      // The link carries only the PKCE challenge, never the verifier.
      authorizationUrl: authorizationUrl.toString(),
      codeVerifier,
      redirectUri: args.redirectUri,
      scope: scopes?.join(" ") ?? null,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
  };
}

export async function createOAuthCallbackSnapshot(args: {
  config: ApiFragmentConfig;
  stateId: string;
  code: string;
  state: {
    codeVerifier: string;
    redirectUri: string;
    scope?: string | null;
    expiresAt: Date | string;
    consumedAt?: Date | string | null;
  };
  auth: Extract<AuthConfig, { type: "oauth" }>;
}) {
  const tokens = await exchangeAuthorizationCode({
    auth: args.auth,
    code: args.code,
    redirectUri: args.state.redirectUri,
    codeVerifier: args.state.codeVerifier,
    fetchImplementation: args.config.fetch,
  });
  return {
    authPayload: JSON.stringify({
      ...args.auth,
      redirectUri: args.state.redirectUri,
      tokens,
    }),
    authExpiresAt: tokenExpiry(tokens),
  } satisfies AuthPersistenceChanges;
}

async function resolveOAuthAuth(args: {
  config: ApiFragmentConfig;
  authSecret: SecretRecord;
  authPayload: Extract<StoredAuthPayload, { type: "oauth" }>;
}) {
  if (!args.authPayload.tokens?.accessToken) {
    return {};
  }
  if (secretIsUnexpired(args.authSecret)) {
    return { credential: authorizationHeader(`Bearer ${args.authPayload.tokens.accessToken}`) };
  }
  if (!args.authPayload.tokens.refreshToken) {
    throw new Error("OAuth access token expired and no refresh token is available");
  }
  const tokens = await refreshOAuthToken({
    auth: args.authPayload,
    refreshToken: args.authPayload.tokens.refreshToken,
    fetchImplementation: args.config.fetch,
  });
  if (!tokens.accessToken) {
    throw new Error("OAuth refresh did not return an access token");
  }
  return {
    credential: authorizationHeader(`Bearer ${tokens.accessToken}`),
    authChanges: {
      authPayload: JSON.stringify({ ...args.authPayload, tokens }),
      authExpiresAt: tokenExpiry(tokens),
    },
  };
}

async function resolveClientCredentialsAuth(args: {
  config: ApiFragmentConfig;
  authSecret: SecretRecord;
  authPayload: Extract<StoredAuthPayload, { type: "client_credentials" }>;
}) {
  if (args.authPayload.tokens?.accessToken && secretExpiresInFuture(args.authSecret)) {
    return { credential: authorizationHeader(`Bearer ${args.authPayload.tokens.accessToken}`) };
  }
  const tokens = await requestClientCredentialsToken({
    auth: args.authPayload,
    fetchImplementation: args.config.fetch,
  });
  if (!tokens.accessToken) {
    throw new Error("Client credentials flow did not return an access token");
  }
  return {
    credential: authorizationHeader(`Bearer ${tokens.accessToken}`),
    authChanges: {
      authPayload: JSON.stringify({ ...args.authPayload, tokens }),
      authExpiresAt: tokenExpiry(tokens),
    },
  };
}

/** A value every request to the connection carries, wherever the provider expects it. */
export type ApiRequestCredential = {
  location: "header" | "query" | "body";
  name: string;
  value: string;
};

function authorizationHeader(value: string): ApiRequestCredential {
  return { location: "header", name: "authorization", value };
}

export async function resolveApiOperationAuth(args: {
  config: ApiFragmentConfig;
  secrets: SecretRecord[];
}): Promise<{ credential?: ApiRequestCredential; authChanges?: AuthPersistenceChanges }> {
  const authSecret = secretByKind(args.secrets, "auth");
  const authPayload = authSecret
    ? storedAuthPayloadSchema.parse(JSON.parse(authSecret.payload))
    : undefined;
  if (!authPayload) {
    return {};
  }
  if (authPayload.type === "bearer") {
    return { credential: authorizationHeader(`Bearer ${authPayload.token}`) };
  }
  if (authPayload.type === "basic") {
    const credentials = bytesToBase64(utf8Bytes(`${authPayload.username}:${authPayload.password}`));
    return { credential: authorizationHeader(`Basic ${credentials}`) };
  }
  if (authPayload.type === "apiKey") {
    return {
      credential: {
        location: authPayload.location,
        name: authPayload.parameter,
        value: authPayload.key,
      },
    };
  }
  if (authPayload.type === "oauth") {
    return resolveOAuthAuth({ config: args.config, authSecret: authSecret!, authPayload });
  }
  return resolveClientCredentialsAuth({
    config: args.config,
    authSecret: authSecret!,
    authPayload,
  });
}

function resolveRequestUrl(baseUrl: string, path: string, query?: Record<string, string>) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("//")) {
    throw new Error("API request path must be relative");
  }
  const url = new URL(
    path.startsWith("/") ? path.slice(1) : path,
    baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`,
  );
  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, value);
  }
  return url;
}

/** Like a header key, the stored key replaces any value the caller sends under its field. */
function jsonBodyWithKey(request: ApiRequestInput, credential: ApiRequestCredential) {
  if (request.method === "GET") {
    throw new Error(
      `This connection sends its key in the JSON body field ${credential.name}, which a GET request cannot carry`,
    );
  }
  const value = request.body.type === "json" ? request.body.value : undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(
      `This connection sends its key in the JSON body field ${credential.name}, so requests need a JSON object body`,
    );
  }
  return { ...value, [credential.name]: credential.value };
}

/**
 * Providers echo requests back, such as a validation error quoting the body it rejected, so the
 * stored credential is hidden wherever it appears in what a request returns: as sent, escaped in
 * JSON, or encoded in a URL.
 */
function hideCredential(text: string, credential: ApiRequestCredential | undefined): string {
  if (!credential) {
    return text;
  }
  const forms = new Set([
    credential.value,
    JSON.stringify(credential.value).slice(1, -1),
    encodeURIComponent(credential.value),
  ]);
  let hidden = text;
  for (const form of forms) {
    hidden = hidden.replaceAll(form, "[redacted]");
  }
  return hidden;
}

function boundedErrorMessage(message: string) {
  const normalized = message.trim();
  return normalized.length > 500 ? `${normalized.slice(0, 500)}…` : normalized;
}

export async function performApiRequest(args: {
  config: ApiFragmentConfig;
  baseUrl: string;
  credential?: ApiRequestCredential;
  request: ApiRequestInput;
}): Promise<ApiRequestOutput> {
  const controller = args.request.timeoutMs ? new AbortController() : undefined;
  const timeout = controller
    ? setTimeout(() => {
        controller.abort();
      }, args.request.timeoutMs)
    : undefined;

  try {
    const url = resolveRequestUrl(args.baseUrl, args.request.path, args.request.query);
    const headers = new Headers(args.request.headers ?? {});
    // Callers never supply credentials: the stored one replaces any they send under its name.
    headers.delete("authorization");
    if (args.credential?.location === "header") {
      headers.set(args.credential.name, args.credential.value);
    } else if (args.credential?.location === "query") {
      url.searchParams.set(args.credential.name, args.credential.value);
    }
    let body: BodyInit | undefined;
    if (args.credential?.location === "body") {
      body = JSON.stringify(jsonBodyWithKey(args.request, args.credential));
      headers.set("content-type", headers.get("content-type") ?? "application/json");
    } else if (args.request.body.type === "json") {
      headers.set("content-type", headers.get("content-type") ?? "application/json");
      body = JSON.stringify(args.request.body.value);
    } else if (args.request.body.type === "text") {
      body = args.request.body.value;
    }

    const response = await (args.config.fetch ?? fetch)(url, {
      method: args.request.method,
      headers,
      body,
      signal: controller?.signal,
      // A 307 or 308 replays headers and body at the new location, which may be another origin, so
      // a request carrying the stored credential reports the redirect instead of following it.
      redirect: args.credential ? "manual" : "follow",
    });
    const responseHeaders = Object.fromEntries(
      [...response.headers.entries()].map(([name, value]) => [
        name,
        hideCredential(value, args.credential),
      ]),
    );
    const responseText = hideCredential(await response.text(), args.credential);
    const contentType = response.headers.get("content-type") ?? "";
    let responseBody:
      | { type: "json"; value: unknown }
      | { type: "text"; value: string }
      | { type: "empty"; value: null };
    let responseDecodingFailed = false;
    if (!responseText) {
      responseBody = { type: "empty", value: null };
    } else if (contentType.includes("application/json")) {
      try {
        responseBody = { type: "json", value: JSON.parse(responseText) as unknown };
      } catch {
        responseBody = { type: "text", value: responseText };
        responseDecodingFailed = true;
      }
    } else {
      responseBody = { type: "text", value: responseText };
    }
    const apiResponse = {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
      body: responseBody,
    };
    if (responseDecodingFailed) {
      return {
        ok: false,
        response: apiResponse,
        error: {
          code: "RESPONSE_DECODING_ERROR",
          message: "Upstream response declared JSON but could not be decoded",
        },
      };
    }
    if (response.ok) {
      return { ok: true, response: apiResponse, error: null };
    }

    const responseMessage =
      responseBody.type === "json" &&
      responseBody.value &&
      typeof responseBody.value === "object" &&
      "message" in responseBody.value
        ? boundedErrorMessage(String(responseBody.value.message))
        : boundedErrorMessage(responseText) || response.statusText || `HTTP ${response.status}`;
    return {
      ok: false,
      response: apiResponse,
      error: { code: "HTTP_ERROR", message: responseMessage },
    };
  } catch (error) {
    const message =
      error instanceof Error && error.name === "AbortError"
        ? `API request timed out after ${args.request.timeoutMs}ms`
        : error instanceof Error
          ? error.message
          : String(error);
    return {
      ok: false,
      response: null,
      error: { code: "REQUEST_ERROR", message: hideCredential(message, args.credential) },
    };
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}
