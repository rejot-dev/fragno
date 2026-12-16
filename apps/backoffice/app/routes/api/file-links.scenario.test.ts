import { assert, expect, test } from "vitest";

import type { FileLink } from "@leyway/api/v0/state";
import { packTar, unpackTar, type TarEntry } from "modern-tar";
import { matchPath } from "react-router";

import { createBackofficeSystemExecution } from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { LocalBackofficeObjects } from "@/backoffice-runtime/local-object-factory";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";
import { createRuntimeStateBackend } from "@/fragno/codemode/runtime-state-backend";
import { createBackofficeRouterContextProvider } from "@/worker-runtime/router-context-provider.server";

import { ApiObject } from "../../../workers/api-object";
import { AuthObject } from "../../../workers/auth-object";
import { AutomationsObject } from "../../../workers/automations-object";
import { CodemodeObject } from "../../../workers/codemode-object";
import { OtpObject } from "../../../workers/otp-object";
import { TelegramObject } from "../../../workers/telegram-object";
import { UploadObject } from "../../../workers/upload-object";
import { action, loader } from "./file-links";

const scenarioObjects = {
  API: (input) => new ApiObject(input),
  AUTH: (input) => new AuthObject({ ...input, database: input.getAuthDatabase() }),
  AUTOMATIONS: (input) => new AutomationsObject(input),
  CODEMODE: (input) => new CodemodeObject(input),
  OTP: (input) => new OtpObject(input),
  TELEGRAM: (input) => new TelegramObject(input),
  UPLOAD: (input) => new UploadObject(input),
} satisfies LocalBackofficeObjects;

const ORG_SCOPE = { kind: "org", orgId: "org-1", jurisdiction: null } as const;

async function createLink(
  ctx: BackofficeScenarioContext,
  tool: "createDownloadLink" | "createUploadLink",
  path: string,
) {
  const run = await ctx.runCodemode({
    scope: ORG_SCOPE,
    code: `async () => await state.${tool}(${JSON.stringify({ path })})`,
    assertToolCalls: [`state.${tool}`],
  });
  return run.result as FileLink;
}

// Request bodies need ArrayBuffer-backed bytes, so the packed archive is copied once.
async function tar(entries: TarEntry[]) {
  return new Uint8Array(await packTar(entries));
}

/** Sends a request the way a browser or a sandbox's curl reaches the public file-link route. */
async function sendToLink(ctx: BackofficeScenarioContext, url: string, init?: RequestInit) {
  const request = new Request(url, init);
  const match = matchPath("/api/file-links/:scopeKind/:scopeId/*", new URL(url).pathname);
  assert(match, `${url} is not a file-link route`);
  const args = {
    request,
    url: new URL(url),
    pattern: match.pattern.path,
    params: match.params,
    context: createBackofficeRouterContextProvider(request, {
      runtime: ctx.runtime.services,
      kernel: new BackofficeKernel(ctx.runtime.services),
      env: ctx.runtime.env as unknown as CloudflareEnv,
      ctx: {} as ExecutionContext,
    }),
  };
  try {
    return request.method === "GET" ? await loader(args) : await action(args);
  } catch (thrown) {
    if (thrown instanceof Response) {
      return thrown;
    }
    throw thrown;
  }
}

test("a sandbox pulls a workspace folder and pushes its results back through file links", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "File links move workspace folders in and out of a sandbox",
      setup: ({ given }) => [given.organization.exists({ id: "org-1", name: "Ada Labs" })],
      steps: ({ then }) => [
        then.assert("folder links round-trip files through tar archives", async (ctx) => {
          const state = createRuntimeStateBackend({
            runtime: ctx.runtime.services,
            kernel: new BackofficeKernel(ctx.runtime.services),
            execution: createBackofficeSystemExecution(ORG_SCOPE),
          });
          await state.writeFile("/workspace/data/input.csv", "a,b\n1,2\n");
          await state.writeFileBytes("/workspace/data/raw/blob.bin", new Uint8Array([0, 255, 7]));
          await state.writeFile("/workspace/notes.md", "not in the folder");

          const download = await createLink(ctx, "createDownloadLink", "/workspace/data/");
          assert(download.format === "tar");
          expect(download).toMatchObject({ glob: "/workspace/data/**", root: "/workspace/data/" });
          const archive = await sendToLink(ctx, download.sandboxUrl);
          assert.equal(archive.status, 200, await archive.clone().text());
          const pulled = await unpackTar(new Uint8Array(await archive.arrayBuffer()));
          expect(pulled.map(({ header, data }) => [header.name, data])).toEqual([
            ["input.csv", new TextEncoder().encode("a,b\n1,2\n")],
            ["raw/blob.bin", new Uint8Array([0, 255, 7])],
          ]);

          const upload = await createLink(ctx, "createUploadLink", "/workspace/results/");
          assert(upload.format === "tar");
          const pushed = await sendToLink(ctx, upload.sandboxUrl, {
            method: "PUT",
            body: await tar([
              { header: { name: "./summary.md", size: 7 }, body: "# Done\n" },
              { header: { name: "./charts/", size: 0, type: "directory" } },
              { header: { name: "./charts/sales.json", size: 2 }, body: "[]" },
            ]),
          });
          assert.equal(pushed.status, 200, await pushed.clone().text());
          await expect(state.readFile("/workspace/results/summary.md")).resolves.toBe("# Done\n");
          await expect(state.readFile("/workspace/results/charts/sales.json")).resolves.toBe("[]");
          const listed = await ctx.runtime.objects.upload
            .for({ kind: "org", orgId: "org-1", jurisdiction: null })
            .http.fetch(
              new Request("https://upload.internal/api/upload/files/by-key?key=results/summary.md"),
            );
          expect(await listed.json()).toMatchObject({ contentType: "text/markdown" });

          const singleFile = await createLink(ctx, "createUploadLink", "/workspace/notes.md");
          assert(singleFile.format === "file");
          const replaced = await sendToLink(ctx, singleFile.sandboxUrl, {
            method: "PUT",
            headers: { "content-length": "7" },
            body: "updated",
          });
          assert.equal(replaced.status, 200, await replaced.clone().text());
          await expect(state.readFile("/workspace/notes.md")).resolves.toBe("updated");

          const readOnly = await sendToLink(ctx, download.sandboxUrl, {
            method: "PUT",
            body: await tar([{ header: { name: "input.csv", size: 1 }, body: "x" }]),
          });
          assert.equal(readOnly.status, 403);
          await expect(state.readFile("/workspace/data/input.csv")).resolves.toBe("a,b\n1,2\n");

          const otherOrg = await sendToLink(
            ctx,
            download.sandboxUrl.replace("/org/org-1/", "/org/org-2/"),
          );
          assert.equal(otherOrg.status, 403);

          const escaped = await sendToLink(
            ctx,
            download.sandboxUrl.replace(/\/[^/]+\/archive\.tar$/u, "/..%2F..%2Ffiles"),
          );
          assert.equal(escaped.status, 404);
          assert.equal(await escaped.text(), "File link not found.");
        }),
      ],
    }),
  );
});

test("an organization's sandbox reads personal workspace files through their file link", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "File links reach the workspace of the scope that created them",
      setup: ({ given }) => [given.organization.exists({ id: "org-1", name: "Ada Labs" })],
      steps: ({ then }) => [
        then.assert("a personal file links from an organization run", async (ctx) => {
          const personalScope = { kind: "user", userId: "user-1", jurisdiction: null } as const;
          const personalState = createRuntimeStateBackend({
            runtime: ctx.runtime.services,
            kernel: new BackofficeKernel(ctx.runtime.services),
            execution: createBackofficeSystemExecution(personalScope),
          });
          await personalState.writeFileBytes(
            "/workspace/voice.oga",
            new Uint8Array([79, 103, 103]),
          );

          const run = await ctx.runCodemode({
            scope: ORG_SCOPE,
            code: 'async () => await context.user("user-1").state.createDownloadLink({ path: "/workspace/voice.oga" })',
            assertToolCalls: ["state.createDownloadLink"],
          });
          const link = run.result as FileLink;
          assert(link.format === "file");
          expect(link.sandboxUrl).toContain("/api/file-links/user/user-1/");

          const pulled = await sendToLink(ctx, link.sandboxUrl);
          assert.equal(pulled.status, 200, await pulled.clone().text());
          expect(new Uint8Array(await pulled.arrayBuffer())).toEqual(
            new Uint8Array([79, 103, 103]),
          );
        }),
      ],
    }),
  );
});

test("a person downloads a workspace archive under its own name from the link's public URL", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "File links download in browsers",
      setup: ({ given }) => [given.organization.exists({ id: "org-1", name: "Ada Labs" })],
      steps: ({ then }) => [
        then.assert("the zip downloads as workspace-download.zip", async (ctx) => {
          const state = createRuntimeStateBackend({
            runtime: ctx.runtime.services,
            kernel: new BackofficeKernel(ctx.runtime.services),
            execution: createBackofficeSystemExecution(ORG_SCOPE),
          });
          const zip = new Uint8Array([80, 75, 5, 6, ...Array<number>(18).fill(0)]);
          await state.writeFileBytes("/workspace/workspace-download.zip", zip);

          const link = await createLink(
            ctx,
            "createDownloadLink",
            "/workspace/workspace-download.zip",
          );
          expect(link.url).toMatch(/^https:\/\/example\.com\/api\/file-links\/org\/org-1\//u);

          const downloaded = await sendToLink(ctx, link.url);
          assert.equal(downloaded.status, 200, await downloaded.clone().text());
          expect(Object.fromEntries(downloaded.headers)).toMatchObject({
            "content-type": "application/zip",
            "content-disposition": `attachment; filename="workspace-download.zip"; filename*=UTF-8''workspace-download.zip`,
          });
          expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(zip);
        }),
      ],
    }),
  );
});

test("System's workspace files link out like any workspace's", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: scenarioObjects,
      name: "File links reach the System workspace",
      steps: ({ then }) => [
        then.assert("a System file links, and the link pulls it", async (ctx) => {
          const systemScope = { kind: "system" } as const;
          await createRuntimeStateBackend({
            runtime: ctx.runtime.services,
            kernel: new BackofficeKernel(ctx.runtime.services),
            execution: createBackofficeSystemExecution(systemScope),
          }).writeFile("/workspace/audit.md", "# Audit\n");

          const run = await ctx.runCodemode({
            scope: systemScope,
            code: 'async () => await state.createDownloadLink({ path: "/workspace/audit.md" })',
            assertToolCalls: ["state.createDownloadLink"],
          });
          const link = run.result as FileLink;
          assert(link.format === "file");
          expect(link.sandboxUrl).toContain("/api/file-links/system/system/");

          const pulled = await sendToLink(ctx, link.sandboxUrl);
          assert.equal(pulled.status, 200, await pulled.clone().text());
          assert.equal(await pulled.text(), "# Audit\n");
        }),
      ],
    }),
  );
});
