// Gives the `rejot-backoffice` Worker, which runs the Pi agents, the `leyway-bedrock` access key
// from the prod stack's outputs, both secrets in one request so no version of the Worker has half
// of a key pair. Run after `pnpm apply` created or replaced the key:
//
//   pnpm --filter @fragno-apps/infra bedrock:worker-secrets
//
// Wrangler deletes a secret given null, so both outputs must be strings before anything is sent.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const pulumi = spawnSync(
  process.execPath,
  [
    fileURLToPath(new URL("pulumi.ts", import.meta.url)),
    "stack",
    "output",
    "--json",
    "--show-secrets",
    "--stack",
    "prod",
  ],
  { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
);
if (pulumi.status !== 0) {
  throw new Error("Reading the prod stack's outputs failed.");
}
const outputs = JSON.parse(pulumi.stdout) as Record<string, unknown>;
const secrets = {
  BEDROCK_AWS_ACCESS_KEY_ID: outputs["bedrockAccessKeyId"],
  BEDROCK_AWS_SECRET_ACCESS_KEY: outputs["bedrockSecretAccessKey"],
};
for (const [name, value] of Object.entries(secrets)) {
  if (typeof value !== "string" || value === "") {
    throw new Error(`The prod stack has no output for ${name}; run \`pnpm apply\` first.`);
  }
}

const wrangler = spawnSync(
  "pnpm",
  ["--filter", "@fragno-apps/backoffice-rr", "exec", "wrangler", "secret", "bulk"],
  {
    input: JSON.stringify(secrets),
    stdio: ["pipe", "inherit", "inherit"],
    // The Worker's Wrangler config names no account, and a token may reach several.
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: "cda934461b3c3f24b4899fc8a100ffe6" },
  },
);
if (wrangler.status !== 0) {
  throw new Error("Wrangler did not set the Worker's Bedrock secrets.");
}
