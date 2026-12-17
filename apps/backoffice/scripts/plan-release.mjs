import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

// Decides which releases a run of HEAD deploys, by comparing HEAD with what is live rather than
// with the previous commit: a run that failed, was superseded, or was never approved leaves its
// changes undeployed, and the next release picks them up. Every release tags its Workers' versions
// with the commit it deployed, so a release deploys when its Workers don't all run one known commit
// or Turbo finds its package affected since.
//
// Writes `bridge`, `backoffice`, and `site` (true or false) to $GITHUB_OUTPUT.

const accountId = requireEnv("CLOUDFLARE_ACCOUNT_ID");
const apiToken = requireEnv("CLOUDFLARE_API_TOKEN");
const outputPath = requireEnv("GITHUB_OUTPUT");
const headCommit = run("git", ["rev-parse", "HEAD"]).trim();

const releases = [
  {
    output: "bridge",
    workerNames: ["cf-sandbox-bridge"],
    packageName: "@fragno-apps/cf-sandbox-bridge",
  },
  // A release that activated one Backoffice Worker and failed on the other leaves them on different
  // commits, which must deploy again rather than read as live.
  {
    output: "backoffice",
    workerNames: ["rejot-backoffice", "rejot-backoffice-web"],
    packageName: "@fragno-apps/backoffice-rr",
  },
  { output: "site", workerNames: ["leyway-site"], packageName: "@fragno-apps/leyway-site" },
];

for (const { output, workerNames, packageName } of releases) {
  const liveCommits = await Promise.all(workerNames.map(fetchLiveCommit));
  const { deploy, reason } = planRelease(liveCommits, packageName);
  console.log(`${output}: ${deploy ? "deploy" : "skip"}, ${reason}`);
  appendFileSync(outputPath, `${output}=${deploy}\n`);
}

function planRelease(liveCommits, packageName) {
  // A run approved after a later one deployed would otherwise roll production back. HEAD itself
  // doesn't count, so retrying a run that activated only some Workers deploys again.
  const laterCommit = liveCommits.find(
    (commit) => commit !== null && commit !== headCommit && isAncestor(headCommit, commit),
  );
  if (laterCommit !== undefined) {
    return { deploy: false, reason: `a later commit is live: ${laterCommit}` };
  }
  if (liveCommits.includes(null)) {
    return { deploy: true, reason: "a live version carries no commit tag" };
  }
  if (new Set(liveCommits).size > 1) {
    return { deploy: true, reason: `its Workers run different commits: ${liveCommits.join(", ")}` };
  }
  const liveCommit = liveCommits[0];
  if (liveCommit === headCommit) {
    return { deploy: false, reason: "HEAD is live" };
  }
  if (!isAncestor(liveCommit, headCommit)) {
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
      headCommit,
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
// versions, the version predates commit tags, or the Worker was never deployed.
async function fetchLiveCommit(workerName) {
  const scripts = await fetchCloudflare("workers/scripts");
  if (!scripts.some((script) => script.id === workerName)) {
    return null;
  }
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
