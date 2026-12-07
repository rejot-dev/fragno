/// <reference types="node" />

/**
 * Connects this CRM checkout to a Leyway server through the Leyway CLI: signs in, creates or
 * repairs the CRM's OAuth client, registers the app as third-party with its actions, publishes its
 * agent's package in its Marketplace, and writes the resulting credentials to apps/crm/.dev.vars.
 * Safe to rerun; every step converges.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { isLoopbackUrl } from "@fragno-dev/backoffice-api/v0/apps";
import { backofficeDevServerPort } from "@rejot-dev/backoffice-local/dev-server-port";
import { z } from "zod";

import { BACKOFFICE_ACTIONS_PATH, CRM_BACKOFFICE_ACTIONS } from "../workers/backoffice/actions";
import {
  AGENT_PACKAGE_LISTING_ID,
  agentPackageRelease,
  readAgentPackage,
} from "../workers/backoffice/agent-package-release";
import {
  CRM_APP_SLUG,
  INSTALLED_PATH,
  REQUESTED_PERMISSIONS,
} from "../workers/backoffice/connection";

// Failures are user-facing messages, not crashes.
process.on("uncaughtException", (error) => {
  console.error(`\nError: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

const crmDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(crmDir, "../..");
const devVarsPath = resolve(crmDir, ".dev.vars");
const cliEntry = resolve(repositoryRoot, "apps/leyway-cli/bin/run.js");
const marketplaceDir = resolve(crmDir, "marketplace");
// The package as the worker bundles it, read from disk: tsx has no import.meta.glob.
const AGENT_PACKAGE = readAgentPackage(
  Object.fromEntries(
    readdirSync(marketplaceDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [relative(marketplaceDir, path), readFileSync(path, "utf8")];
      }),
  ),
);

// Admins link their Leyway account, so the client signs people in; `backoffice` lets the CRM
// exchange tokens for credentials in the organization it is installed in.
const OAUTH_SCOPES = ["openid", "profile", "email", "offline_access", "backoffice"];

function readDevVars(): Map<string, string> {
  const values = new Map<string, string>();
  if (!existsSync(devVarsPath)) {
    return values;
  }
  for (const line of readFileSync(devVarsPath, "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) {
      values.set(match[1], match[2]);
    }
  }
  return values;
}

/** Replaces the given keys in place and appends missing ones, keeping every other line. */
function writeDevVars(updates: Record<string, string>) {
  const lines = existsSync(devVarsPath) ? readFileSync(devVarsPath, "utf8").split("\n") : [];
  const pending = new Map(Object.entries(updates));
  const next = lines.map((line) => {
    const key = /^([A-Z0-9_]+)=/.exec(line)?.[1];
    if (key && pending.has(key)) {
      const value = pending.get(key)!;
      pending.delete(key);
      return `${key}=${value}`;
    }
    return line;
  });
  while (next.length > 0 && next.at(-1) === "") {
    next.pop();
  }
  for (const [key, value] of pending) {
    next.push(`${key}=${value}`);
  }
  writeFileSync(devVarsPath, `${next.join("\n")}\n`, { mode: 0o600 });
}

function origin(value: string, flag: string) {
  try {
    return new URL(value).origin;
  } catch {
    throw new Error(`${flag} must be an absolute URL, got '${value}'.`);
  }
}

function runCli(args: string[], output: "inherit" | "capture") {
  const result = spawnSync(process.execPath, [cliEntry, ...args], {
    cwd: repositoryRoot,
    env: { ...process.env, LEYWAY_OPEN_BROWSER: "0" },
    encoding: "utf8",
    stdio: ["inherit", output === "inherit" ? "inherit" : "pipe", "inherit"],
  });
  if (result.status !== 0) {
    throw new Error(`leyway ${args[0]} failed (exit ${result.status ?? "signal"}).`);
  }
  return result.stdout;
}

/**
 * Runs codemode in System scope; the CLI exits non-zero when the code throws. It prints strings
 * verbatim, so the code must return JSON that is not a string.
 */
function execSystem<T>(baseUrl: string, code: string, result: z.ZodType<T>): T {
  const stdout = runCli(["exec", "system", code, "--base-url", baseUrl], "capture");
  return result.parse(JSON.parse(stdout));
}

const { values: flags } = parseArgs({
  options: {
    "backoffice-url": { type: "string" },
    "crm-url": { type: "string" },
    name: { type: "string", default: "CRM" },
    "rotate-secret": { type: "boolean", default: false },
    help: { type: "boolean", short: "h" },
  },
});

const localBackofficeUrl = `http://127.0.0.1:${backofficeDevServerPort(crmDir)}`;

if (flags.help) {
  console.log(`Usage: pnpm --dir apps/crm backoffice:connect [options]

Signs in to Leyway with the Leyway CLI (a global administrator is required), creates or repairs
the CRM's OAuth client, registers the app as third-party with its actions, publishes its agent's
package, and updates apps/crm/.dev.vars. Rerunning converges on the same client, app, and package.

Options:
  --backoffice-url URL  Leyway origin (default: this worktree's local Leyway, ${localBackofficeUrl})
  --crm-url URL         CRM origin (default: CRM_BASE_URL or http://127.0.0.1:4180)
  --name NAME           OAuth client name for a new client (default: CRM)
  --rotate-secret       Take over app#crm's OAuth client although .dev.vars lacks its credentials,
                        rotating its secret. This breaks every deployment still using the old one.`);
  process.exit(0);
}

const devVars = readDevVars();
// Not .dev.vars: a value written by an earlier run may point at another worktree's Leyway.
const backofficeUrl = origin(flags["backoffice-url"] ?? localBackofficeUrl, "--backoffice-url");
const crmUrl = origin(
  flags["crm-url"] ?? devVars.get("CRM_BASE_URL") ?? "http://127.0.0.1:4180",
  "--crm-url",
);
// Linking returns to Better Auth's callback; the install page returns to its own, which only
// needs to share an origin with a registered one.
const redirectUris = [`${crmUrl}/api/auth/callback/backoffice`, `${crmUrl}${INSTALLED_PATH}`];
const actions = {
  kind: "endpoint",
  endpointUrl: `${crmUrl}${BACKOFFICE_ACTIONS_PATH}`,
  // Owners approve each changed declaration: the CRM is not Leyway's to vouch for.
  changeApproval: "installation",
  actions: CRM_BACKOFFICE_ACTIONS,
};

console.log(`Leyway: ${backofficeUrl}\nCRM:    ${crmUrl}\n`);

console.log("1/5 Building the Leyway CLI");
const build = spawnSync(
  "pnpm",
  ["exec", "turbo", "run", "build", "--filter=@rejot-dev/leyway-cli", "--output-logs=errors-only"],
  { cwd: repositoryRoot, stdio: "inherit" },
);
if (build.status !== 0) {
  throw new Error("Building the Leyway CLI failed.");
}

console.log("\n2/5 Signing in to Leyway");
// The CLI prints the approval link and code; the user opens it themselves.
runCli(["login", "--base-url", backofficeUrl], "inherit");
const account = execSystem(
  backofficeUrl,
  "async () => account.me()",
  z.object({ userId: z.string().min(1), email: z.string() }),
);
console.log(`Signed in as ${account.email}`);

console.log("\n3/5 Creating or repairing the OAuth client");
// An app keeps the OAuth client it was registered with, so the client of the app holding the slug
// wins over the stored one. That client may serve a deployment this checkout knows nothing about:
// without its credentials here, setup stops before changing it, unless told to take it over.
const client = execSystem(
  backofficeUrl,
  `async () => {
    const want = ${JSON.stringify({
      storedClientId: devVars.get("BACKOFFICE_OAUTH_CLIENT_ID") ?? null,
      hasStoredSecret: Boolean(devVars.get("BACKOFFICE_OAUTH_CLIENT_SECRET")),
      rotateSecret: flags["rotate-secret"],
      slug: CRM_APP_SLUG,
      name: flags.name,
      redirectUris,
      scopes: OAUTH_SCOPES,
      applicationType: isLoopbackUrl(crmUrl) ? "native" : "web",
    })};
    const listClients = async () => {
      const clients = [];
      let cursor = null;
      do {
        const page = await admin.oauthClientsList({ pageSize: 100, cursor });
        clients.push(...page.clients);
        cursor = page.nextCursor;
      } while (cursor !== null);
      return clients;
    };
    const findAppBySlug = async () => {
      let cursor = null;
      do {
        const page = await admin.appsList({ pageSize: 100, cursor });
        const app = page.apps.find((app) => app.slug === want.slug);
        if (app) return app;
        cursor = page.nextCursor;
      } while (cursor !== null);
      return null;
    };
    const appWithSlug = await findAppBySlug();
    const wantedClientId = appWithSlug?.oauthClientId ?? want.storedClientId;
    const existing = wantedClientId
      ? (await listClients()).find((client) => client.clientId === wantedClientId)
      : undefined;
    if (appWithSlug && !existing) {
      throw new Error("app#" + want.slug + " is registered with OAuth client " + appWithSlug.oauthClientId + ", which no longer exists.");
    }
    if (existing && !want.rotateSecret && (existing.clientId !== want.storedClientId || !want.hasStoredSecret)) {
      throw new Error("app#" + want.slug + " uses OAuth client " + existing.clientId + ", whose credentials .dev.vars does not hold; it may serve another deployment. Copy that deployment's BACKOFFICE_OAUTH_CLIENT_ID and BACKOFFICE_OAUTH_CLIENT_SECRET into .dev.vars, or pass --rotate-secret to take the client over, which breaks the deployments using its current secret.");
    }
    let clientId;
    let clientSecret = null;
    let created = false;
    if (existing) {
      clientId = existing.clientId;
      // Reapplying is idempotent and restores client credentials, which listing cannot show. The
      // callbacks are added to the client's own, which other deployments of it may still use.
      await admin.oauthClientsUpdate({
        clientId,
        redirectUris: [...new Set([...(existing.redirectUris ?? []), ...want.redirectUris])],
        scopes: want.scopes,
        clientCredentials: true,
      });
      if (clientId !== want.storedClientId || !want.hasStoredSecret) {
        clientSecret = (await admin.oauthClientsRotateSecret({ clientId })).clientSecret;
      }
    } else {
      const result = await admin.oauthClientsCreate({
        name: want.name,
        redirectUris: want.redirectUris,
        scopes: want.scopes,
        clientType: "confidential",
        applicationType: want.applicationType,
        clientCredentials: true,
      });
      clientId = result.clientId;
      clientSecret = result.clientSecret;
      created = true;
    }
    const stored = (await listClients()).find((client) => client.clientId === clientId);
    const problems = [];
    if (!stored) problems.push("the client is missing after saving it");
    else {
      if (stored.disabled) problems.push("the client is disabled");
      for (const uri of want.redirectUris) {
        if (!(stored.redirectUris ?? []).includes(uri)) problems.push("callback " + uri + " is not registered");
      }
      for (const scope of want.scopes) {
        if (!(stored.scopes ?? []).includes(scope)) problems.push("scope " + scope + " is missing");
      }
      if (stored.tokenEndpointAuthMethod !== "client_secret_basic") problems.push("the client is not confidential");
    }
    return { clientId, clientSecret, created, problems };
  }`,
  z.object({
    clientId: z.string(),
    clientSecret: z.string().nullable(),
    created: z.boolean(),
    problems: z.array(z.string()),
  }),
);
if (client.problems.length > 0) {
  throw new Error(`OAuth client ${client.clientId} is not usable: ${client.problems.join("; ")}.`);
}
console.log(
  `${client.created ? "Created" : "Verified"} OAuth client ${client.clientId}${client.clientSecret && !client.created ? " (rotated its secret)" : ""}`,
);

console.log("\n4/5 Registering the app and its actions");
const app = execSystem(
  backofficeUrl,
  `async () => {
    const want = ${JSON.stringify({
      slug: CRM_APP_SLUG,
      oauthClientId: client.clientId,
      requestedPermissions: REQUESTED_PERMISSIONS,
      requestedMemberReach: { kind: "none" },
      actions,
      trust: { kind: "third-party" },
    })};
    const findApp = async () => {
      let cursor = null;
      do {
        const page = await admin.appsList({ pageSize: 100, cursor });
        const app = page.apps.find((app) => app.oauthClientId === want.oauthClientId);
        if (app) return app;
        cursor = page.nextCursor;
      } while (cursor !== null);
      return null;
    };
    let app = await findApp();
    let created = false;
    let actionsChanged = false;
    if (!app) {
      await admin.appsCreate(want);
      created = true;
    } else {
      actionsChanged = (await admin.appsUpdateActions({ appId: app.id, actions: want.actions })).changed;
      await admin.appsUpdatePermissions({ appId: app.id, requestedPermissions: want.requestedPermissions, requestedMemberReach: want.requestedMemberReach });
      await admin.appsUpdateTrust({ appId: app.id, trust: want.trust });
    }
    app = await findApp();
    const problems = [];
    if (!app) problems.push("the app is missing after registering it");
    else {
      if (app.slug !== want.slug) problems.push("it is registered as app#" + app.slug + " instead of app#" + want.slug);
      if (JSON.stringify(app.actions) !== JSON.stringify(want.actions)) problems.push("the stored actions differ from the CRM's");
      if (app.trust.kind !== "third-party") problems.push("it is not registered as a third-party app");
      const requested = app.requestedPermissions.map((p) => p.namespace + "." + p.permission).sort();
      const wanted = want.requestedPermissions.map((p) => p.namespace + "." + p.permission).sort();
      if (JSON.stringify(requested) !== JSON.stringify(wanted)) problems.push("it requests " + requested.join(", ") + " instead of " + wanted.join(", "));
    }
    return { appId: app?.id ?? "", slug: app?.slug ?? "", created, actionsRevision: app?.actionsRevision ?? 0, actionsChanged, problems };
  }`,
  z.object({
    appId: z.string(),
    slug: z.string(),
    created: z.boolean(),
    actionsRevision: z.number(),
    actionsChanged: z.boolean(),
    problems: z.array(z.string()),
  }),
);
if (app.problems.length > 0) {
  throw new Error(`App ${app.appId} is not usable: ${app.problems.join("; ")}.`);
}
console.log(
  `${app.created ? "Registered" : "Verified"} app#${app.slug} (app ID ${app.appId}, actions revision ${app.actionsRevision}${app.actionsChanged ? ", updated" : ""})`,
);

console.log("\n5/5 Publishing the agent's package");
// Published versions never change: a changed package needs a new version in its manifest, or
// publishing fails. The CRM installs the version it ships in the organization it is connected to.
const release = execSystem(
  backofficeUrl,
  `async () => admin.marketplacePublishAppPackage(${JSON.stringify(
    agentPackageRelease(AGENT_PACKAGE, app.appId),
  )})`,
  z.object({
    listingId: z.string(),
    version: z.string(),
    state: z.enum(["requested", "published"]),
  }),
);
if (release.listingId !== AGENT_PACKAGE_LISTING_ID) {
  throw new Error(
    `Leyway published the package as ${release.listingId}, not ${AGENT_PACKAGE_LISTING_ID}.`,
  );
}
console.log(
  `${release.state === "published" ? "Verified" : "Published"} ${release.listingId}@${release.version}`,
);

const betterAuthSecret = devVars.get("BETTER_AUTH_SECRET") ?? "";
writeDevVars({
  ...(betterAuthSecret.length >= 32 && !betterAuthSecret.startsWith("replace-")
    ? {}
    : { BETTER_AUTH_SECRET: randomBytes(32).toString("base64") }),
  CRM_BASE_URL: crmUrl,
  BACKOFFICE_BASE_URL: backofficeUrl,
  BACKOFFICE_OAUTH_CLIENT_ID: client.clientId,
  ...(client.clientSecret ? { BACKOFFICE_OAUTH_CLIENT_SECRET: client.clientSecret } : {}),
});

console.log(`\nUpdated ${devVarsPath}.

Next:
  1. Restart the CRM so it reads the new .dev.vars, and sign up at ${crmUrl}/signup. The first
     account administers the CRM.
  2. Under Leyway, connect the CRM to an organization you own or administer in Leyway, and link
     your Leyway account. Connecting again grants what the CRM newly requests, and installs the
     version of its agent's package this checkout ships.
  3. In that organization's Leyway terminal:
       integrations.verify --connection-id 'app#${app.slug}'${
         app.actionsChanged
           ? `\n  Existing installations approve the changed actions with:
       apps.installations.approve-actions --app-id ${app.appId} --actions-revision ${app.actionsRevision}`
           : ""
       }`);
