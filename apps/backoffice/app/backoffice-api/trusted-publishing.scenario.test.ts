import { assert, expect, test, vi } from "vitest";

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { BackofficeApiErrorCode } from "@leyway/api/errors";
import type { AppActionsDeclaration } from "@leyway/api/v0/apps";
import { createBackofficePublishingClient } from "@leyway/api/v0/client";
import { automationEventListResultSchema } from "@leyway/api/v0/events";
import { type AppPackagePublishInput, GITHUB_ACTIONS_OIDC_ISSUER } from "@leyway/api/v0/publishing";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from "jose";

import { createBackofficeUserExecution } from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { createInteractiveBashHost } from "@/fragno/runtime-tools/automation-host";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";

import { AppsObject } from "../../workers/apps-object";
import { AuthObject } from "../../workers/auth-object";
import { AutomationsObject } from "../../workers/automations-object";
import { MarketplaceObject } from "../../workers/marketplace-object";
import { UploadObject } from "../../workers/upload-object";
import { backofficeApiRouter } from "./backoffice-api-router";

const scenarioObjects = {
  APPS: (input) => new AppsObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  MARKETPLACE: (input) => new MarketplaceObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

const origin = "https://backoffice.example";
const jwksUrl = `${GITHUB_ACTIONS_OIDC_ISSUER}/.well-known/jwks`;

/** The CRM's deploy job, as GitHub describes it in the identity tokens it issues the job. */
const deployJob = {
  repository: "acme/crm",
  repository_id: "4242",
  repository_owner: "acme",
  environment: "production",
  ref: "refs/heads/main",
  sha: "3f786850e387550fdab836ed7e6dc881de23001b",
  workflow_ref: "acme/crm/.github/workflows/deploy.yml@refs/heads/main",
  run_id: "9001",
  run_attempt: "1",
  actor: "ada",
};

const release = {
  slug: "follow-up-agent",
  version: "1.0.0",
  metadata: {
    name: "Follow-up agent",
    summary: "Drafts follow-ups for the CRM's contacts.",
    description: "Defines the agent the CRM asks to draft follow-ups.",
    category: "operations",
    tags: [],
  },
  files: { ".marketplace/installation.json": JSON.stringify({ agents: [] }) },
} satisfies AppPackagePublishInput;

function actions(ids: string[], changeApproval: "installation" | "automatic") {
  return {
    kind: "endpoint",
    endpointUrl: "https://crm.example/api/backoffice/actions",
    changeApproval,
    actions: ids.map((id) => ({
      id,
      label: id,
      description: `Runs ${id} in the CRM.`,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      outputSchema: { type: "object" },
    })),
  } satisfies AppActionsDeclaration;
}

type Signer = { privateKey: CryptoKey; jwk: JWK };

type Vars = {
  appId: string;
  github: Signer | null;
  stranger: Signer | null;
  unpublished: Signer | null;
};
type Ctx = BackofficeScenarioContext<Vars>;

async function createSigner(kid: string): Promise<Signer> {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  return { privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" } };
}

/** Plays GitHub Actions issuing the job an identity token; GitHub's keys answer `jwksUrl`. */
async function identityToken(
  signer: Signer | null,
  {
    claims = {},
    audience = origin,
    expiresAt = "5m",
  }: { claims?: Record<string, unknown>; audience?: string; expiresAt?: string | number } = {},
) {
  assert(signer);
  return await new SignJWT({ ...deployJob, ...claims })
    .setProtectedHeader({ alg: "RS256", kid: signer.jwk.kid })
    .setIssuer(GITHUB_ACTIONS_OIDC_ISSUER)
    .setSubject(`repo:${deployJob.repository}:environment:${deployJob.environment}`)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(signer.privateKey);
}

/** Plays the CI job's release script: the published client, served by the API router. */
function publisher(ctx: Ctx, token: string, appSlug = "crm") {
  return createBackofficePublishingClient({
    origin,
    appSlug,
    credential: async () => token,
    fetch: async (url, init) =>
      await backofficeApiRouter.fetch(new Request(url, init), {
        runtime: ctx.runtime.services,
        kernel: new BackofficeKernel(ctx.runtime.services),
      }),
  });
}

async function expectApiError(call: Promise<unknown>, code: BackofficeApiErrorCode) {
  await expect(call).rejects.toMatchObject({ name: "BackofficeApiRequestError", code });
}

/** Bash as Backoffice's global administrator in System context, as Backoffice's chat gives it. */
async function administratorShell(ctx: Ctx) {
  const context = createRouteBackedRuntimeContext({
    emitter: { kind: "caller" },
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    execution: createBackofficeUserExecution({
      scope: { kind: "system" },
      userId: "platform-admin",
    }),
  });
  assert(context.stateBackend);
  const { bash } = await createInteractiveBashHost({
    context: { ...context, stateBackend: context.stateBackend },
  });
  return bash;
}

async function execAsAdministrator(ctx: Ctx, command: string): Promise<string> {
  const result = await (await administratorShell(ctx)).exec(command);
  assert.equal(result.exitCode, 0, result.stderr);
  return result.stdout;
}

test("an app's CI publishes its actions and packages as a trusted publisher, without an administrator", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "backoffice-trusted-publishing-"));
  const realFetch = globalThis.fetch;
  let keyFetches = 0;
  try {
    await runBackofficeScenario(
      defineBackofficeScenario<Vars>({
        name: "trusted publishing",
        objects: scenarioObjects,
        options: { sqliteDataDirectory: directory },
        vars: () => ({ appId: "", github: null, stranger: null, unpublished: null }),
        setup: ({ given }) => [given.auth.user({ id: "platform-admin", role: "admin" })],
        steps: ({ then }) => [
          then.assert(
            "an administrator registers the CRM, and trusts its repository's production deployments to publish it",
            async (ctx) => {
              const github = await createSigner("github-1");
              ctx.vars.github = github;
              ctx.vars.stranger = await createSigner("github-1");
              ctx.vars.unpublished = await createSigner("github-2");
              vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
                if (String(input instanceof Request ? input.url : input) !== jwksUrl) {
                  return await realFetch(input, init);
                }
                keyFetches += 1;
                return Response.json({ keys: [github.jwk] });
              });

              const apps = ctx.runtime.objects.apps.singleton().commands;
              const registered = await apps.registerApp({
                slug: "crm",
                oauthClientId: "crm-client",
                requestedPermissions: [],
                requestedMemberReach: { kind: "none" },
                actions: actions(["contacts.list"], "installation"),
                trust: { kind: "third-party" },
              });
              assert(registered.ok);
              ctx.vars.appId = registered.value.appId;
              assert(
                (
                  await apps.registerApp({
                    slug: "bookkeeping",
                    oauthClientId: "bookkeeping-client",
                    requestedPermissions: [],
                    requestedMemberReach: { kind: "none" },
                    actions: { kind: "none" },
                    trust: { kind: "third-party" },
                  })
                ).ok,
              );

              const trusted = [
                {
                  kind: "github-actions",
                  repository: "Acme/CRM",
                  repositoryId: "4242",
                  environment: "production",
                },
              ];
              const command = `admin.apps.update-publishers --app-id ${ctx.vars.appId} --publishers-json '${JSON.stringify(trusted)}'`;
              assert((await execAsAdministrator(ctx, command)) === "Updated app publishers.\n");
              assert((await execAsAdministrator(ctx, command)) === "App publishers unchanged.\n");
              const listed = JSON.parse(
                await execAsAdministrator(ctx, "admin.apps.list --format json"),
              );
              expect(listed.apps).toEqual(
                expect.arrayContaining([
                  expect.objectContaining({
                    slug: "crm",
                    publishers: [{ ...trusted[0], repository: "acme/crm" }],
                  }),
                  expect.objectContaining({ slug: "bookkeeping", publishers: [] }),
                ]),
              );
            },
          ),
          then.assert(
            "the CRM's deploy publishes its package into the CRM's own Marketplace, and waits until it is published",
            async (ctx) => {
              const client = publisher(ctx, await identityToken(ctx.vars.github));
              const requested = await client.call("packages.publish", release);
              expect(requested).toMatchObject({
                listingId: "app:crm#follow-up-agent",
                version: "1.0.0",
                state: "requested",
              });
              const { workflowInstanceId } = requested;
              expect(await client.call("packages.status", { workflowInstanceId })).toEqual({
                listingId: "app:crm#follow-up-agent",
                version: "1.0.0",
                state: "publishing",
              });
              // A retry finds the same publication running.
              expect(await client.call("packages.publish", release)).toEqual(requested);
              await ctx.drain();
              expect(await client.call("packages.status", { workflowInstanceId })).toEqual({
                listingId: "app:crm#follow-up-agent",
                version: "1.0.0",
                state: "published",
              });
              // The next deploy ships the same release, which is published already.
              expect(await client.call("packages.publish", release)).toMatchObject({
                listingId: "app:crm#follow-up-agent",
                state: "published",
              });
              expect(
                await client.call("packages.status", { workflowInstanceId: "not-a-publication" }),
              ).toBeNull();
            },
          ),
          then.assert(
            "the deploy replaces the CRM's actions with a revision installations approve",
            async (ctx) => {
              const client = publisher(ctx, await identityToken(ctx.vars.github));
              const declaration = actions(["contacts.list", "follow-ups.draft"], "installation");
              expect(await client.call("app.updateActions", { actions: declaration })).toEqual({
                actionsRevision: 2,
                changed: true,
              });
              expect(await client.call("app.updateActions", { actions: declaration })).toEqual({
                actionsRevision: 2,
                changed: false,
              });
              expect(await client.call("app.get", {})).toMatchObject({
                id: ctx.vars.appId,
                slug: "crm",
                actions: declaration,
                actionsRevision: 2,
                requestedPermissions: [],
                trust: { kind: "third-party" },
              });
            },
          ),
          then.assert(
            "a publisher cannot move the actions' endpoint, let their changes apply without approval, nor change a published version",
            async (ctx) => {
              const client = publisher(ctx, await identityToken(ctx.vars.github));
              await expectApiError(
                client.call("app.updateActions", {
                  actions: {
                    ...actions(["contacts.list", "follow-ups.draft"], "installation"),
                    endpointUrl: "http://127.0.0.1:8080/internal",
                  },
                }),
                "forbidden",
              );
              await expectApiError(
                client.call("app.updateActions", {
                  actions: actions(["contacts.list", "follow-ups.draft"], "automatic"),
                }),
                "forbidden",
              );
              await expectApiError(
                client.call("packages.publish", {
                  ...release,
                  files: {
                    ".marketplace/installation.json": JSON.stringify({ agents: [], routes: [] }),
                  },
                }),
                "conflict",
              );
              await expectApiError(
                client.call("app.updateActions", {
                  actions: {
                    ...actions(["contacts.list"], "installation"),
                    actions: [
                      {
                        ...actions(["contacts.list"], "installation").actions[0],
                        inputSchema: { type: "string" },
                      },
                    ],
                  },
                }),
                "invalid_request",
              );
            },
          ),
          then.assert("jobs the CRM does not trust are refused", async (ctx) => {
            const refused: [string, Promise<string>, BackofficeApiErrorCode][] = [
              [
                "another repository",
                identityToken(ctx.vars.github, {
                  claims: { repository: "mallory/crm", repository_id: "666" },
                }),
                "forbidden",
              ],
              [
                "a repository of the same name, created again",
                identityToken(ctx.vars.github, { claims: { repository_id: "4343" } }),
                "forbidden",
              ],
              [
                "another environment",
                identityToken(ctx.vars.github, { claims: { environment: "preview" } }),
                "forbidden",
              ],
              [
                "no environment",
                identityToken(ctx.vars.github, { claims: { environment: undefined } }),
                "forbidden",
              ],
              [
                "a token for another service",
                identityToken(ctx.vars.github, { audience: "https://elsewhere.example" }),
                "authentication_failed",
              ],
              [
                "an expired token",
                identityToken(ctx.vars.github, {
                  expiresAt: Math.floor(Date.now() / 1000) - 60,
                }),
                "authentication_failed",
              ],
              [
                "a token GitHub did not sign",
                identityToken(ctx.vars.stranger),
                "authentication_failed",
              ],
              [
                "a token signed with a key GitHub does not publish",
                identityToken(ctx.vars.unpublished),
                "authentication_failed",
              ],
              [
                "another token signed with it, soon after",
                identityToken(ctx.vars.unpublished),
                "authentication_failed",
              ],
            ];
            for (const [label, token, code] of refused) {
              await expectApiError(
                publisher(ctx, await token).call("app.updateActions", {
                  actions: actions(["contacts.delete"], "installation"),
                }),
                code,
              ).catch((error: unknown) => {
                throw new Error(`${label} was not refused with ${code}.`, { cause: error });
              });
            }
            // GitHub's keys were fetched once, and once more for the first unknown key only.
            expect(keyFetches).toBe(2);
            // Trusting the CRM's deploys trusts them with no other app.
            const deploy = await identityToken(ctx.vars.github);
            await expectApiError(
              publisher(ctx, deploy, "bookkeeping").call("packages.publish", release),
              "forbidden",
            );
            await expectApiError(
              publisher(ctx, deploy, "unregistered").call("app.get", {}),
              "not_found",
            );
            await expectApiError(publisher(ctx, deploy, "CRM").call("app.get", {}), "not_found");

            const app = await ctx.runtime.objects.apps
              .singleton()
              .commands.getApp({ appId: ctx.vars.appId });
            expect(app).toMatchObject({
              actionsRevision: 2,
              actions: actions(["contacts.list", "follow-ups.draft"], "installation"),
            });
          }),
          then.assert(
            "administrators audit each release and the job that made it in the System events",
            async (ctx) => {
              const shell = await administratorShell(ctx);
              const listed = await shell.exec("events.list --format json");
              assert.equal(listed.exitCode, 0, listed.stderr);
              const published = automationEventListResultSchema
                .parse(JSON.parse(listed.stdout))
                .events.filter(({ source }) => source === "publishing");
              // Retried releases changed nothing, and reading a publication's status changes
              // nothing, so they left no trail.
              expect(published.map(({ eventType }) => eventType).sort()).toEqual([
                "app.actionsPublished",
                "app.packagePublishRequested",
              ]);
              expect(
                published.find(({ eventType }) => eventType === "app.packagePublishRequested"),
              ).toMatchObject({
                scope: { kind: "system" },
                actors: { initiator: { scope: "internal", type: "app", id: ctx.vars.appId } },
                payload: {
                  appId: ctx.vars.appId,
                  publisher: {
                    repository: "acme/crm",
                    repositoryId: "4242",
                    environment: "production",
                    sha: deployJob.sha,
                    runId: "9001",
                    actor: "ada",
                  },
                  result: {
                    listingId: "app:crm#follow-up-agent",
                    version: "1.0.0",
                    state: "requested",
                  },
                },
              });
            },
          ),
        ],
      }),
    );
  } finally {
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true });
  }
});
