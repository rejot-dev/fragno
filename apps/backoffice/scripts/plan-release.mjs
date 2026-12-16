import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

// Decides which Workers a release of HEAD deploys, by comparing HEAD with what is live rather than
// with the previous commit: a run that failed, was superseded, or was never approved leaves its
// changes undeployed, and the next release picks them up. Every release tags its versions with the
// commit it deployed, so a Worker deploys when that commit is unknown or Turbo finds its package
// affected since.
//
// Writes `bridge` and `backoffice` (true or false) to $GITHUB_OUTPUT.

const accountId = requireEnv("CLOUDFLARE_ACCOUNT_ID");
const apiToken = requireEnv("CLOUDFLARE_API_TOKEN");
const outputPath = requireEnv("GITHUB_OUTPUT");

const releases = [
  {
    output: "bridge",
    workerName: "cf-sandbox-bridge",
    packageName: "@fragno-apps/cf-sandbox-bridge",
  },
  // Both Backoffice Workers release together under one tag, so the object Worker stands for both.
  {
    output: "backoffice",
    workerName: "rejot-backoffice",
    packageName: "@fragno-apps/backoffice-rr",
  },
];

for (const { output, workerName, packageName } of releases) {
  const liveCommit = await fetchLiveCommit(workerName);
  const { deploy, reason } = planWorker(liveCommit, packageName);
  console.log(`${workerName}: ${deploy ? "deploy" : "skip"}, ${reason}`);
  appendFileSync(outputPath, `${output}=${deploy}\n`);
}

function planWorker(liveCommit, packageName) {
  if (liveCommit === null) {
    return { deploy: true, reason: "live version carries no commit tag" };
  }
  // A run approved after a later one deployed would otherwise roll production back.
  if (isAncestor("HEAD", liveCommit)) {
    return { deploy: false, reason: `HEAD is already live in ${liveCommit}` };
  }
  if (!isAncestor(liveCommit, "HEAD")) {
    return { deploy: true, reason: `live commit ${liveCommit} is not in HEAD's history` };
  }
  const affected = JSON.parse(
    run("pnpm", [
      "exec",
      "turbo",
      "query",
      "affected",
      "--packages",
      packageName,
      "--base",
      liveCommit,
      "--head",
      "HEAD",
    ]),
  );
  return affected.data.affectedPackages.length > 0
    ? { deploy: true, reason: `changed since ${liveCommit}` }
    : { deploy: false, reason: `unchanged since ${liveCommit}` };
}

function isAncestor(ancestor, descendant) {
  return spawnSync("git", ["merge-base", "--is-ancestor", ancestor, descendant]).status === 0;
}

// The commit tag of the Worker's live version, or null while a deployment splits traffic between
// versions or the version predates commit tags.
async function fetchLiveCommit(workerName) {
  const { deployments } = await fetchCloudflare(`workers/scripts/${workerName}/deployments`);
  const versions = deployments[0]?.versions ?? [];
  if (versions.length !== 1) {
    return null;
  }
  const { annotations } = await fetchCloudflare(
    `workers/scripts/${workerName}/versions/${versions[0].version_id}`,
  );
  const tag = annotations["workers/tag"];
  return typeof tag === "string" && /^[0-9a-f]{40}$/.test(tag) ? tag : null;
}

async function fetchCloudflare(path) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/${path}`,
    {
      headers: { Authorization: `Bearer ${apiToken}` },
    },
  );
  const body = await response.json();
  if (!response.ok || !body.success) {
    throw new Error(`Cloudflare GET ${path} failed: ${JSON.stringify(body.errors)}`);
  }
  return body.result;
}

function run(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited with ${result.status}`);
  }
  return result.stdout;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set.`);
  }
  return value;
}
