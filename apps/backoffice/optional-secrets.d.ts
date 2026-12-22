/**
 * Secrets a deployment may leave unset. Wrangler can only declare required secrets, so these are
 * absent from the generated `worker-configuration.d.ts`. Set them on deployed Workers with
 * `wrangler secret put`. Cloudflare dev and preview load none from `.dev.vars` except Pi's
 * model-provider secrets, for the object Worker (`scripts/local-model-secrets.mjs`).
 */
interface CloudflareEnv {
  POSTHOG_PROJECT_TOKEN?: string;
  GEMINI_API_KEY?: string;
  BEDROCK_AWS_ACCESS_KEY_ID?: string;
  BEDROCK_AWS_SECRET_ACCESS_KEY?: string;
  BEDROCK_AWS_CREDENTIALS_URL?: string;
}
