// Runs the Pulumi CLI with two sets of AWS-style credentials kept apart:
//
// - The state bucket's S3 keys, derived from CLOUDFLARE_API_TOKEN, so that token is the only
//   Cloudflare credential anyone has to store. R2's S3 API takes the token's ID as the Access Key
//   ID and the SHA-256 of its value as the Secret Access Key. The backend URL names the
//   `leyway-pulumi-state` profile, whose `credential_process` (scripts/state-credentials.ts) reads
//   them from this process's environment.
// - The caller's AWS credentials, for the AWS provider, in AWS_ACCESS_KEY_ID and friends. The
//   provider validates whatever is there before it reads a profile, so nothing else may be.
//
// No secret is written to disk: the AWS config file made for the run holds only the command.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ACCOUNT_ID = "cda934461b3c3f24b4899fc8a100ffe6";

// Commands that read or write the state alone, which run without AWS credentials.
const STATE_COMMANDS = new Set(["stack", "config", "whoami", "about", "version", "help", "login"]);

async function verifyTokenId(token: string, path: string): Promise<string | undefined> {
  const response = await fetch(`https://api.cloudflare.com/client/v4/${path}/tokens/verify`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const envelope = (await response.json()) as { success: boolean; result: { id: string } };
  return envelope.success ? envelope.result.id : undefined;
}

const token = process.env["CLOUDFLARE_API_TOKEN"];
if (!token) {
  throw new Error("Set CLOUDFLARE_API_TOKEN, see apps/infra/README.md.");
}

// Account-owned and user-owned tokens are verified at different endpoints.
const tokenId =
  (await verifyTokenId(token, `accounts/${ACCOUNT_ID}`)) ?? (await verifyTokenId(token, "user"));
if (!tokenId) {
  throw new Error("CLOUDFLARE_API_TOKEN is not a valid token for the ReJot account.");
}

const args = process.argv.slice(2);
const command = args.find((arg) => !arg.startsWith("-"));
const awsCredentials =
  command === undefined || STATE_COMMANDS.has(command) ? {} : callerAwsCredentials();

const configDirectory = mkdtempSync(join(tmpdir(), "leyway-infra-"));
const configFile = join(configDirectory, "config");
// credential_process names a script rather than quoting its command: Pulumi's Go AWS SDK strips a
// value's outer quotes, so `"node" "script"` reached the shell as the single word `node" "script`.
const credentialProcess = join(configDirectory, "state-credentials");
const stateCredentials = fileURLToPath(new URL("state-credentials.ts", import.meta.url));
writeFileSync(
  credentialProcess,
  `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(stateCredentials)}\n`,
  { mode: 0o700 },
);
writeFileSync(
  configFile,
  `[profile leyway-pulumi-state]\ncredential_process = ${credentialProcess}\n`,
);

const env: NodeJS.ProcessEnv = { ...process.env };
// The provider reads these, and AWS_PROFILE before its own settings, so only the caller's
// credentials resolved below may be there.
for (const name of [
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_PROFILE",
]) {
  delete env[name];
}
Object.assign(env, awsCredentials, {
  LEYWAY_STATE_ACCESS_KEY_ID: tokenId,
  LEYWAY_STATE_SECRET_ACCESS_KEY: createHash("sha256").update(token).digest("hex"),
  AWS_CONFIG_FILE: configFile,
  // AWS SDK for Go v1, which the state backend may use, reads profiles from the config file only
  // with this set.
  AWS_SDK_LOAD_CONFIG: "1",
});

let status: number;
try {
  status = spawnSync("pulumi", args, { stdio: "inherit", env }).status ?? 1;
} finally {
  rmSync(configDirectory, { recursive: true, force: true });
}
process.exit(status);

/**
 * The caller's AWS credentials, for the AWS provider. Keys in the environment (CI) are taken as
 * they are; otherwise the AWS CLI resolves them as it would for any command: a profile, SSO, or
 * `aws login`. Throws when it cannot, rather than letting the provider fail later without them.
 */
function callerAwsCredentials(): Record<string, string> {
  let credentials = {
    AccessKeyId: process.env["AWS_ACCESS_KEY_ID"],
    SecretAccessKey: process.env["AWS_SECRET_ACCESS_KEY"],
    SessionToken: process.env["AWS_SESSION_TOKEN"],
  };
  if (!credentials.AccessKeyId || !credentials.SecretAccessKey) {
    const exported = spawnSync("aws", ["configure", "export-credentials", "--format", "process"], {
      encoding: "utf8",
    });
    if (exported.status !== 0) {
      throw new Error(
        `No AWS credentials for the AWS provider; sign in with \`aws login\` first: ${exported.stderr || exported.error}`,
      );
    }
    credentials = JSON.parse(exported.stdout) as typeof credentials;
  }
  if (!credentials.AccessKeyId || !credentials.SecretAccessKey) {
    throw new Error("The AWS CLI resolved no access key for the AWS provider.");
  }
  return {
    AWS_ACCESS_KEY_ID: credentials.AccessKeyId,
    AWS_SECRET_ACCESS_KEY: credentials.SecretAccessKey,
    ...(credentials.SessionToken ? { AWS_SESSION_TOKEN: credentials.SessionToken } : {}),
  };
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
