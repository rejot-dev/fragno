import { GITHUB_ACTIONS_OIDC_ISSUER } from "@leyway/api/v0/publishing";
import { createLocalJWKSet, errors, jwtVerify, type JSONWebKeySet } from "jose";
import { z } from "zod";

const GITHUB_ACTIONS_JWKS_URL = `${GITHUB_ACTIONS_OIDC_ISSUER}/.well-known/jwks`;

const githubActionsJwksSchema = z.object({
  keys: z.array(z.looseObject({ kid: z.string(), kty: z.string() })),
});

/** The claims publishing matches and records; GitHub sends more. */
const githubActionsClaimsSchema = z.object({
  repository: z.string().min(1),
  repository_id: z.string().min(1),
  // Only jobs that run in an environment carry one.
  environment: z.string().min(1).nullable().default(null),
  ref: z.string().min(1),
  sha: z.string().min(1),
  workflow_ref: z.string().min(1),
  run_id: z.string().min(1),
  run_attempt: z.string().min(1),
  actor: z.string().min(1),
});

/** The GitHub Actions job a verified identity token was issued to. */
export const githubActionsJobSchema = z.object({
  repository: z.string().min(1),
  repositoryId: z.string().min(1),
  environment: z.string().min(1).nullable(),
  ref: z.string().min(1),
  sha: z.string().min(1),
  workflowRef: z.string().min(1),
  runId: z.string().min(1),
  runAttempt: z.string().min(1),
  actor: z.string().min(1),
});
export type GitHubActionsJob = z.infer<typeof githubActionsJobSchema>;

const KEYS_MAX_AGE_MS = 10 * 60 * 1_000;
const UNKNOWN_KEY_REFRESH_COOLDOWN_MS = 30 * 1_000;

type GitHubActionsKeys = { resolver: ReturnType<typeof createLocalJWKSet>; fetchedAtMs: number };

// Only fetched keys are shared across requests: Workers refuse to settle a promise in a request
// other than the one that created it, so sharing a fetch in flight would fail the others.
let cachedKeys: GitHubActionsKeys | null = null;
let unknownKeyRefreshedAtMs: number | null = null;

async function fetchKeys(): Promise<GitHubActionsKeys> {
  const response = await fetch(GITHUB_ACTIONS_JWKS_URL);
  if (!response.ok) {
    throw new Error(`GitHub's OIDC keys could not be fetched (HTTP ${response.status}).`);
  }
  const keys: JSONWebKeySet = githubActionsJwksSchema.parse(await response.json());
  cachedKeys = { resolver: createLocalJWKSet(keys), fetchedAtMs: Date.now() };
  return cachedKeys;
}

async function currentKeys(): Promise<GitHubActionsKeys> {
  return cachedKeys !== null && Date.now() - cachedKeys.fetchedAtMs < KEYS_MAX_AGE_MS
    ? cachedKeys
    : await fetchKeys();
}

/**
 * Whether a token naming a key the cached set lacks may fetch the keys again, as after GitHub
 * rotates them. The key ID is the sender's choice, so this is throttled, and recorded before
 * fetching so failed fetches are throttled too.
 */
function mayRefreshForUnknownKey(): boolean {
  const now = Date.now();
  if (
    unknownKeyRefreshedAtMs !== null &&
    now - unknownKeyRefreshedAtMs < UNKNOWN_KEY_REFRESH_COOLDOWN_MS
  ) {
    return false;
  }
  unknownKeyRefreshedAtMs = now;
  return true;
}

async function verifyWith(
  keys: GitHubActionsKeys,
  token: string,
  audience: string,
): Promise<{ ok: true; payload: unknown } | { ok: false; error: errors.JOSEError }> {
  try {
    const { payload } = await jwtVerify(token, keys.resolver, {
      issuer: GITHUB_ACTIONS_OIDC_ISSUER,
      audience,
      algorithms: ["RS256"],
    });
    return { ok: true, payload };
  } catch (error) {
    if (error instanceof errors.JOSEError) {
      return { ok: false, error };
    }
    throw error;
  }
}

/**
 * Verifies an identity token GitHub Actions issued to a job for `audience`, against GitHub's
 * keys, kept for ten minutes. A token GitHub did not issue for `audience`, or that expired, is
 * refused with the reason; failing to reach GitHub throws.
 */
export async function verifyGitHubActionsIdToken(
  token: string,
  audience: string,
): Promise<{ ok: true; job: GitHubActionsJob } | { ok: false; reason: string }> {
  let verification = await verifyWith(await currentKeys(), token, audience);
  if (
    !verification.ok &&
    verification.error instanceof errors.JWKSNoMatchingKey &&
    mayRefreshForUnknownKey()
  ) {
    verification = await verifyWith(await fetchKeys(), token, audience);
  }
  if (!verification.ok) {
    return { ok: false, reason: verification.error.message };
  }
  const claims = githubActionsClaimsSchema.safeParse(verification.payload);
  if (!claims.success) {
    return { ok: false, reason: "The token is not a GitHub Actions job's identity token." };
  }
  return {
    ok: true,
    job: {
      repository: claims.data.repository,
      repositoryId: claims.data.repository_id,
      environment: claims.data.environment,
      ref: claims.data.ref,
      sha: claims.data.sha,
      workflowRef: claims.data.workflow_ref,
      runId: claims.data.run_id,
      runAttempt: claims.data.run_attempt,
      actor: claims.data.actor,
    },
  };
}
