import {
  backofficeAppInstallationClaimErrorSchema,
  backofficeAppInstallationClaimResultSchema,
  backofficeExecutionTokenInstallationSchema,
  type BackofficeAppInstallationClaimError,
  type BackofficeAppInstallationClaimResult,
} from "@fragno-dev/backoffice-api/v0/apps";
import {
  createBackofficeApiClient,
  type BackofficeApiClient,
} from "@fragno-dev/backoffice-api/v0/client";
import {
  backofficeContextScopeSchema,
  backofficeScopePathSegment,
  backofficeScopeRootOwner,
} from "@fragno-dev/backoffice-api/v0/shared/scope";
import { z } from "zod";

import { CRM_TENANT, INSTALLED_PATH, type Installation } from "./connection";

type BackofficeEnv = Pick<
  CloudflareEnv,
  "BACKOFFICE_BASE_URL" | "BACKOFFICE_OAUTH_CLIENT_ID" | "BACKOFFICE_OAUTH_CLIENT_SECRET"
>;

/** Leyway could not be reached or failed, so what was asked of it may not have happened. */
export class BackofficeUnavailableError extends Error {
  override readonly name = "BackofficeUnavailableError";

  constructor(cause?: unknown) {
    super("Leyway could not be reached. Try again shortly.", { cause });
  }
}

function backofficeOrigin(env: BackofficeEnv): string {
  return new URL(env.BACKOFFICE_BASE_URL).origin;
}

async function post(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, method: "POST" });
  } catch (error) {
    throw new BackofficeUnavailableError(error);
  }
  // Leyway rate-limits issuing credentials; one refused for that is issued again later.
  if (response.status >= 500 || response.status === 429) {
    throw new BackofficeUnavailableError(`HTTP ${response.status}`);
  }
  return response;
}

/** Leyway's install page, where an owner approves the CRM and Leyway returns them with a code. */
export function installUrl(
  env: BackofficeEnv & Pick<CloudflareEnv, "CRM_BASE_URL">,
  state: string,
) {
  const url = new URL("/backoffice/apps/install", backofficeOrigin(env));
  url.search = new URLSearchParams({
    client_id: env.BACKOFFICE_OAUTH_CLIENT_ID,
    redirect_uri: new URL(INSTALLED_PATH, env.CRM_BASE_URL).toString(),
    state,
  }).toString();
  return url.toString();
}

/**
 * The CRM's own tokens while they last, one per isolate: Leyway rate-limits issuing them. Tokens,
 * not requests for them, since a request belongs to the request that made it and Workers do not
 * let another await it.
 */
const appTokens = new Map<string, { token: string; renewAt: number }>();

/** How long before a token expires the CRM asks for another, so none expires on the way. */
const APP_TOKEN_RENEWAL_MS = 60_000;

function appTokenKey(env: BackofficeEnv): string {
  return JSON.stringify([
    backofficeOrigin(env),
    env.BACKOFFICE_OAUTH_CLIENT_ID,
    env.BACKOFFICE_OAUTH_CLIENT_SECRET,
  ]);
}

/**
 * The CRM's own token, which never acts for a person, issued anew only when the last one is about
 * to expire. A rejected client is misconfiguration.
 */
async function requestAppToken(env: BackofficeEnv): Promise<string> {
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
      `The CRM could not authenticate to Leyway (HTTP ${response.status}). Check that its OAuth client allows client credentials.`,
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

export type ClaimOutcome =
  | { status: "claimed"; installation: BackofficeAppInstallationClaimResult }
  | { status: "refused"; error: BackofficeAppInstallationClaimError["error"] };

/**
 * Links the installation an owner approved, which `code` proves, to the CRM. The CRM's
 * client-credentials token proves the claim comes from the CRM's own server.
 */
export async function claimInstallation(env: BackofficeEnv, code: string): Promise<ClaimOutcome> {
  const response = await post(`${backofficeOrigin(env)}/api/backoffice/app-installations/claim`, {
    headers: {
      authorization: `Bearer ${await requestAppToken(env)}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ code, externalAccount: CRM_TENANT }),
  });
  if (response.ok) {
    return {
      status: "claimed",
      installation: backofficeAppInstallationClaimResultSchema.parse(await response.json()),
    };
  }
  const refusal = backofficeAppInstallationClaimErrorSchema.parse(await response.json());
  if (refusal.error === "authentication_failed" || refusal.error === "invalid_request") {
    throw new Error(`Leyway refused the CRM's claim: ${refusal.message}`);
  }
  return { status: "refused", error: refusal.error };
}

/**
 * What Leyway answers when asked for a credential in the organization the CRM claimed: `refused`
 * when the CRM is not installed there as it claimed, or the person no longer acts there, and
 * `unauthorized` when the OAuth token itself is no longer valid.
 */
export type ScopeCredential =
  | { status: "issued"; client: BackofficeApiClient }
  | { status: "refused" }
  | { status: "unauthorized" };

const executionTokenSchema = z.object({
  accessToken: z.string().min(1),
  scope: backofficeContextScopeSchema,
  installation: backofficeExecutionTokenInstallationSchema,
});

/**
 * A credential in the claimed installation's owner. Leyway issues one for whatever installation is
 * active there now: after an uninstall and a reinstall nobody claimed for the CRM, that is a new
 * activation linked to no account, which the CRM refuses until an admin connects again.
 */
export async function exchangeForScope(
  env: BackofficeEnv,
  input: { oauthAccessToken: string; installation: Installation },
): Promise<ScopeCredential> {
  const { installation } = input;
  const response = await post(`${backofficeOrigin(env)}/api/backoffice/execution-token`, {
    headers: {
      authorization: `Bearer ${input.oauthAccessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ scope: installation.owner }),
  });
  if (response.status === 401) {
    return { status: "unauthorized" };
  }
  if (response.status === 403) {
    return { status: "refused" };
  }
  if (!response.ok) {
    throw new Error(`Leyway's credential exchange failed with HTTP ${response.status}.`);
  }
  const issued = executionTokenSchema.parse(await response.json());
  const owner = backofficeScopeRootOwner(issued.scope);
  if (
    owner === null ||
    backofficeScopePathSegment(owner) !== backofficeScopePathSegment(installation.owner) ||
    issued.installation.activation !== installation.activation ||
    issued.installation.externalAccount?.id !== CRM_TENANT.id
  ) {
    return { status: "refused" };
  }
  const { accessToken } = issued;
  return {
    status: "issued",
    client: createBackofficeApiClient({ origin: backofficeOrigin(env), accessToken, fetch }),
  };
}

/**
 * Leyway's API as the CRM's installation, in its owner's scope; null when Leyway no longer issues
 * credentials for the installation the CRM claimed. Throws `BackofficeUnavailableError` when Leyway
 * cannot be reached.
 */
export async function connectAsInstallation(
  env: BackofficeEnv,
  installation: Installation,
): Promise<BackofficeApiClient | null> {
  const credential = await exchangeForScope(env, {
    oauthAccessToken: await requestAppToken(env),
    installation,
  });
  if (credential.status !== "unauthorized") {
    return credential.status === "issued" ? credential.client : null;
  }
  // Leyway no longer accepts the token it issued, as when it was revoked: ask for another.
  appTokens.delete(appTokenKey(env));
  const retried = await exchangeForScope(env, {
    oauthAccessToken: await requestAppToken(env),
    installation,
  });
  if (retried.status === "unauthorized") {
    throw new Error("Leyway refused the CRM's own token. Check its OAuth client.");
  }
  return retried.status === "issued" ? retried.client : null;
}
