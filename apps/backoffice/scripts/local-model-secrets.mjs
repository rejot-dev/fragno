import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

/**
 * Pi's model-provider credentials that a deployment may leave unset (`optional-secrets.d.ts`).
 * Only the object Worker reads them, where Pi runs.
 */
export const localModelSecrets = [
  "GEMINI_API_KEY",
  "BEDROCK_AWS_ACCESS_KEY_ID",
  "BEDROCK_AWS_SECRET_ACCESS_KEY",
];

/**
 * The object Worker's `secrets.required`, with the model-provider secrets the `.dev.vars` at
 * `devVarsPath` sets. A Worker that lists required secrets gets only those from `.dev.vars` in
 * Cloudflare dev and preview, so the ones set are listed too; the ones unset stay out, or Wrangler
 * warns. Every model-provider secret is dropped first, so patching an already patched config lists
 * none twice, which Wrangler rejects, and one removed from `.dev.vars` is no longer required.
 *
 * @param {readonly string[]} required
 * @param {string} devVarsPath
 * @returns {string[]}
 */
export function withLocalModelSecrets(required, devVarsPath) {
  const devVars = existsSync(devVarsPath) ? parseEnv(readFileSync(devVarsPath, "utf8")) : {};
  return [
    ...required.filter((name) => !localModelSecrets.includes(name)),
    ...localModelSecrets.filter((name) => devVars[name]),
  ];
}
