import { assert, expect, test } from "vitest";

import { allLocalObjects } from "@/backoffice-runtime/all-local-objects";
import { compileNodeFrontend } from "@/backoffice-runtime/dynamic-workers/compile-node-frontend";
import {
  defineBackofficeScenario,
  runBackofficeScenario,
  type BackofficeScenarioContext,
} from "@/fragno/automation/scenario";

import { serveSiteAssets, siteStoreForServing } from "./assets.server";
import {
  createSitePointerCache,
  inProcessSiteWorkerBindings,
  readSitePointer,
  serveSite,
} from "./serve.server";

const orgId = "org-1";
const scope = { kind: "org" as const, orgId, jurisdiction: null };
const SITE_PATH = "/workspace/booking.site";
const BROKEN_SITE_PATH = "/workspace/broken.site";

const DEPENDENCIES = {
  "@leyway/design-system": "0.0.0",
  react: "19.3.1",
  "react-dom": "19.3.1",
  "react-router": "8.5.4",
};

type SiteBuildResult =
  | { status: "built"; path: string; url: string | null; firesEvents: boolean }
  | { status: "failed"; path: string; message: string };

async function buildSite(ctx: BackofficeScenarioContext, path: string): Promise<SiteBuildResult> {
  const run = await ctx.runCodemode({
    scope,
    code: `async () => await artifacts.buildSite({ path: ${JSON.stringify(path)} })`,
    assertToolCalls: ["artifacts.buildSite"],
  });
  return run.result as SiteBuildResult;
}

/** Requests a file of the site, as a viewer's browser does. */
async function request(ctx: BackofficeScenarioContext, sitePath: string, path: string) {
  const runtime = ctx.runtime.services;
  const store = siteStoreForServing({ runtime, scope, sitePath, cache: null });
  return await serveSite({
    request: new Request(`https://quiet-amber-falcon.ley.run${path}`),
    store,
    read: await readSitePointer({
      store,
      pointers: createSitePointerCache(() => 0),
      scope,
      sitePath,
    }),
    bindings: {
      ...inProcessSiteWorkerBindings(runtime),
      siteAssets: (props) => ({
        fetch: async (assetRequest) =>
          await serveSiteAssets({ request: assetRequest, store, props }),
      }),
    },
    scope,
    sitePath,
    pathname: path,
    viewer: null,
  });
}

test("a site's frontend is built with the npm packages it lists and Tailwind CSS", async () => {
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: allLocalObjects,
      env: { SITES_ENABLED: "true", frontendCompiler: compileNodeFrontend },
      name: "a booking page built on the design system",
      setup: ({ given }) => [
        given.organization.exists({ id: orgId }),
        given.codemode.writeFile({
          orgId,
          path: `${SITE_PATH}/site.json`,
          content: JSON.stringify({
            frontend: { entries: ["src/main.jsx", "src/app.css"], dependencies: DEPENDENCIES },
          }),
        }),
        given.codemode.writeFile({
          orgId,
          path: `${SITE_PATH}/src/app.css`,
          content: [
            '@import "tailwindcss";',
            '@import "@leyway/design-system/theme.css";',
            '@import "@leyway/design-system/components.css";',
          ].join("\n"),
        }),
        given.codemode.writeFile({
          orgId,
          path: `${SITE_PATH}/src/main.jsx`,
          content: `import { createRoot } from "react-dom/client";
import { Button } from "@leyway/design-system/controls/button";
import { title } from "./copy.js";

createRoot(document.getElementById("root")).render(
  <main className="p-card">
    <Button>{title}</Button>
  </main>,
);
`,
        }),
        given.codemode.writeFile({
          orgId,
          path: `${SITE_PATH}/src/copy.js`,
          content: 'export const title = "Book a call";',
        }),
        given.codemode.writeFile({
          orgId,
          path: `${SITE_PATH}/public/index.html`,
          content:
            '<!doctype html><link rel="stylesheet" href="app.css"><body data-backoffice-root class="min-h-screen bg-[var(--bo-bg)]"><div id="root" class="px-page"></div></body><script type="module" src="main.js"></script>',
        }),
        given.codemode.writeFile({
          orgId,
          path: `${BROKEN_SITE_PATH}/site.json`,
          content: JSON.stringify({ frontend: { entries: ["src/main.js"] } }),
        }),
        given.codemode.writeFile({
          orgId,
          path: `${BROKEN_SITE_PATH}/src/main.js`,
          content: 'import { z } from "zod";\nconsole.log(z);',
        }),
      ],
      steps: ({ then }) => [
        then.assert("the site builds", async (ctx) => {
          const built = await buildSite(ctx, SITE_PATH);
          assert.equal(built.status === "failed" ? built.message : built.status, "built");
        }),
        then.assert(
          "the stylesheet holds the design system and the classes the site and the package use",
          async (ctx) => {
            const response = await request(ctx, SITE_PATH, "/app.css");
            assert.equal(response.status, 200);
            assert.equal(response.headers.get("content-type"), "text/css; charset=utf-8");
            const css = await response.text();
            // The design system's tokens and its theme's layout spacing.
            expect(css).toContain("--bo-accent");
            // Classes from the site's script and page, and from the package's own Button.
            expect(css).toMatch(/\.p-card\s*\{/u);
            expect(css).toMatch(/\.px-page\s*\{/u);
            expect(css).toMatch(/\.min-h-11\s*\{/u);
            expect(css).not.toContain("@apply");

            // The package's fonts are served by the site itself, every one of them.
            expect(css).not.toMatch(/url\(["']?\.\.?\//u);
            const font = /url\("?(assets\/[^")]+\.woff2)"?\)/u.exec(css)?.[1];
            assert(font, "the stylesheet refers to a font under assets/");
            const fontResponse = await request(ctx, SITE_PATH, `/${font}`);
            assert.equal(fontResponse.status, 200);
            assert.equal(fontResponse.headers.get("content-type"), "font/woff2");
            expect((await fontResponse.arrayBuffer()).byteLength).toBeGreaterThan(1000);
          },
        ),
        then.assert("the script is one browser module with its packages bundled", async (ctx) => {
          const response = await request(ctx, SITE_PATH, "/main.js");
          assert.equal(response.status, 200);
          expect(response.headers.get("content-type")).toMatch(/javascript/u);
          const script = await response.text();
          expect(script).toContain("Book a call");
          expect(script).not.toMatch(/from\s*["'](?:react|@leyway)/u);
        }),
        then.assert("public/ files are served beside the built ones", async (ctx) => {
          const response = await request(ctx, SITE_PATH, "/");
          assert.equal(response.status, 200);
          expect(await response.text()).toContain('<div id="root"');
        }),
        then.assert("a script importing a package the site does not list fails", async (ctx) => {
          const built = await buildSite(ctx, BROKEN_SITE_PATH);
          assert(built.status === "failed");
          expect(built.message).toContain("list 'zod' in the dependencies");
        }),
      ],
    }),
  );
});

test("the building-sites skill's starter builds into a page on the design system", async () => {
  const starterPath = "/workspace/orders.site";
  await runBackofficeScenario(
    defineBackofficeScenario({
      objects: allLocalObjects,
      env: { SITES_ENABLED: "true", frontendCompiler: compileNodeFrontend },
      name: "an agent copies the starter site, fills in its versions, and builds it",
      setup: ({ given }) => [given.organization.exists({ id: orgId })],
      steps: ({ then }) => [
        then.assert("the agent copies the starter from /static", async (ctx) => {
          await ctx.runCodemode({
            scope,
            code: `async () => {
              const from = "/static/skills/building-sites/examples/starter";
              const versions = ${JSON.stringify(DEPENDENCIES)};
              for (const file of ["site.json", "public/index.html", "src/app.css", "src/main.jsx"]) {
                let content = await state.readFile({ path: from + "/" + file });
                if (file === "site.json") {
                  const settings = JSON.parse(content);
                  for (const name of Object.keys(settings.frontend.dependencies)) {
                    settings.frontend.dependencies[name] = versions[name];
                  }
                  content = JSON.stringify(settings);
                }
                await state.writeFile({ path: ${JSON.stringify(starterPath)} + "/" + file, content });
              }
            }`,
            assertToolCalls: ["state.readFile", "state.writeFile"],
          });
        }),
        then.assert("the starter builds", async (ctx) => {
          const built = await buildSite(ctx, starterPath);
          assert.equal(built.status === "failed" ? built.message : built.status, "built");
        }),
        then.assert("its page loads the built script on the design system's root", async (ctx) => {
          const page = await (await request(ctx, starterPath, "/")).text();
          expect(page).toContain("data-backoffice-root");
          const script = await (await request(ctx, starterPath, "/main.js")).text();
          expect(script).toContain("Orders per day");
          const css = await (await request(ctx, starterPath, "/app.css")).text();
          expect(css).toMatch(/\.gap-cards\s*\{/u);
        }),
      ],
    }),
  );
});
