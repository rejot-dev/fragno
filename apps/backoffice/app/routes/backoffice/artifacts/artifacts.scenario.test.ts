import { assert, test } from "vitest";

import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import { runtimeSiteHosts } from "@/artifacts/sites/site-hosts.server";
import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import { readAutomationReplica } from "@/fragno/automation/lofi/testing";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { blobsR2BucketsFromEnv } from "@/fragno/blobs-r2-buckets";
import { createFakeR2 } from "@/fragno/blobs-r2.test-utils";
import { readScenarioReplicaView } from "@/fragno/lofi/scenario-replica-database";
import { readyUploadFilesView } from "@/fragno/upload/lofi/replica";
import {
  behindBackofficeLayout,
  sessionUserId,
  withBackofficeAccessToken,
} from "@/layouts/backoffice-layout.test-support";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { projectWorkflowList, savedWorkflowScripts } from "../workflows/workflow-health";
import { action } from "./site-servings";
import { workspaceArtifacts } from "./workspace-artifacts";

const backoffice = "https://backoffice.example";

const buckets = blobsR2BucketsFromEnv(
  {
    BLOBS_R2_ENDPOINT: "https://account-1.r2.cloudflarestorage.com",
    BLOBS_R2_BUCKET: "backoffice-blobs",
    BLOBS_R2_ACCESS_KEY_ID: "access-key",
    BLOBS_R2_SECRET_ACCESS_KEY: "secret-key",
    DOCS_PUBLIC_BASE_URL: `${backoffice}/`,
  },
  "enforced",
);
assert(buckets);
const r2 = createFakeR2(buckets);

type Vars = { session: string };
type Ctx = BackofficeScenarioContext<Vars>;

/** The person's own scope, which their sign-up opened. */
async function ownScope(ctx: Ctx): Promise<BackofficeContextScope & { kind: "user" }> {
  return { kind: "user", userId: await sessionUserId(ctx, ctx.vars.session), jurisdiction: null };
}

/** What the page lists: the artifacts among the files the browser's replica holds. */
async function listArtifacts(ctx: Ctx) {
  const upload = ctx.lofi.upload.forScope(await ownScope(ctx));
  await upload.drain();
  return workspaceArtifacts(await readScenarioReplicaView(readyUploadFilesView(upload.replica)));
}

/** What Workflows lists: the workflows that ran or a route starts, and those saved as files. */
async function listWorkflows(ctx: Ctx) {
  const scope = await ownScope(ctx);
  const automations = ctx.lofi.automations.forScope(scope);
  const upload = ctx.lofi.upload.forScope(scope);
  await Promise.all([automations.drain(), upload.drain()]);
  const [list, files] = await Promise.all([
    readAutomationReplica(automations.replica, "workflowList", undefined),
    readScenarioReplicaView(readyUploadFilesView(upload.replica)),
  ]);
  return projectWorkflowList(list, savedWorkflowScripts(files)).map(
    ({ name, starts, runCount }) => `${name} (${starts}): ${runCount} runs`,
  );
}

/** Asks what the sites serve, as the page does once it listed them. */
async function siteServings(ctx: Ctx, sitePaths: readonly string[]) {
  const scope = await ownScope(ctx);
  const cookie = await withBackofficeAccessToken(ctx, ctx.vars.session, null);
  const url = new URL(`/backoffice/artifacts/user/${scope.userId}/sites`, backoffice);
  const request = new Request(url, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(sitePaths),
  });
  const context = createBackofficeRouterContextProvider(request, {
    runtime: ctx.runtime.services,
    kernel: new BackofficeKernel(ctx.runtime.services),
    env: ctx.runtime.env as unknown as CloudflareEnv,
    ctx: {} as ExecutionContext,
  });
  return await behindBackofficeLayout(action)({
    request,
    context,
    url,
    params: { scopeKind: "user", scopeId: scope.userId },
    pattern: "/backoffice/artifacts/:scopeKind/:scopeId/sites",
  });
}

async function runInOwnScope(ctx: Ctx, code: string, assertToolCalls: readonly string[] = []) {
  return await ctx.runCodemode({ scope: await ownScope(ctx), code, assertToolCalls });
}

function writeFiles(files: Record<string, string>): string {
  return `async () => {
  for (const [path, content] of Object.entries(${JSON.stringify(files)})) {
    await state.writeFile({ path, content });
  }
}`;
}

test("Artifacts lists the workspace's pages and sites as they are served", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario<Vars>({
      objects: allLocalObjects,
      name: "listing pages and sites",
      env: {
        AUTH_EMAIL_VERIFICATION_ENABLED: "false",
        SIGN_UP_ACCESS_CODES_REQUIRED: "false",
        SITES_ENABLED: "true",
        SITES_DOMAIN: "ley.run",
        DOCS_PUBLIC_BASE_URL: `${backoffice}/`,
        siteStorage: { buckets, fetch: r2.fetch },
      },
      vars: () => ({ session: "" }),
      steps: ({ when, then }) => [
        when.auth.signUp({ email: "ada@example.test", captureSessionCookieAs: "session" }),
        then.assert("the workspace gets artifacts, and two of its sites are built", async (ctx) => {
          await runInOwnScope(
            ctx,
            writeFiles({
              "/workspace/reports/operations.page.js": "export default {};",
              "/workspace/automations/file-invoices.workflow.js": "export default {};",
              "/workspace/notes.site/public/index.html": "<title>Notes</title>",
              "/workspace/tools/form.site/public/index.html": "<title>Form</title>",
              "/workspace/tools/form.site/site.json": '{ "public": true }',
              "/workspace/drafts/idea.site/public/index.html": "<title>Idea</title>",
              // Named like a site, but a file, which no build reads as one.
              "/workspace/readme.site": "Not a site.",
            }),
          );
          for (const path of ["/workspace/notes.site", "/workspace/tools/form.site"]) {
            const built = await runInOwnScope(
              ctx,
              `async () => await artifacts.buildSite({ path: ${JSON.stringify(path)} })`,
              ["artifacts.buildSite"],
            );
            assert.equal((built.result as { status: string }).status, "built");
          }
        }),
        then.assert(
          "the saved workflow, no artifact, lists on Workflows before its first run",
          async (ctx) => {
            assert.deepEqual(await listWorkflows(ctx), ["file-invoices (request): 0 runs"]);
          },
        ),
        then.assert(
          "the browser's replica lists them, and the server says what sites serve",
          async (ctx) => {
            const { pages, sites } = await listArtifacts(ctx);
            const paths = (artifacts: readonly { path: string }[]) =>
              artifacts.map(({ path }) => path);
            assert.deepEqual(paths(pages), ["/workspace/reports/operations.page.js"]);
            assert.deepEqual(paths(sites), [
              "/workspace/drafts/idea.site",
              "/workspace/notes.site",
              "/workspace/tools/form.site",
            ]);
            for (const { editedAt } of [...pages, ...sites]) {
              assert.isAbove(editedAt, 0);
            }

            const siteHosts = runtimeSiteHosts(ctx.runtime.services);
            assert(siteHosts);
            const host = await siteHosts.hosts.hostFor(await ownScope(ctx));
            assert.deepEqual(await siteServings(ctx, paths(sites)), {
              "/workspace/drafts/idea.site": { kind: "unbuilt" },
              "/workspace/notes.site": {
                kind: "built",
                public: false,
                url: `https://${host}.ley.run/notes.site/`,
              },
              "/workspace/tools/form.site": {
                kind: "built",
                public: true,
                url: `https://${host}-public.ley.run/tools/form.site/`,
              },
            });
          },
        ),
      ],
    }),
  );
});
