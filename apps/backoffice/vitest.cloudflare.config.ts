import { builtinModules } from "node:module";

import type { Plugin } from "vite";
import { defineProject } from "vitest/config";

import { cloudflareTest } from "@cloudflare/vitest-plugin";

import { docsVitestResolveConfig, marketplaceStylesheetsVitestCss } from "./vitest.shared";

/**
 * Tells `workers/vitest-console-setup.ts` whether Vitest discards console output. The resolved
 * `silent` option includes `--silent` from the command line, which a static `test.provide` entry
 * could not see.
 */
function silentConsole(): Plugin {
  return {
    name: "backoffice:silent-console",
    configureVitest({ project, vitest }) {
      const provide = project.provide as (key: string, value: boolean) => void;
      provide("backofficeConsoleSilent", vitest.config.silent === true);
    },
  };
}

export default defineProject({
  plugins: [
    cloudflareTest({
      // A separate config directory keeps Wrangler from loading Backoffice's
      // local .dev.vars or .env files into the cacheable Workers tests.
      remoteBindings: false,
      wrangler: { configPath: "./tests/wrangler.vitest.jsonc" },
    }),
    silentConsole(),
  ],
  resolve: docsVitestResolveConfig,
  test: {
    css: marketplaceStylesheetsVitestCss,
    name: "cloudflare",
    // Late Worker/DO logs can deadlock Vitest's console RPC after all tests finish.
    // Use native workerd output (without test attribution) until cloudflare/workers-sdk#15719 is fixed.
    // Native output ignores `silent`; `vitest-console-setup.ts` applies it inside workerd.
    disableConsoleIntercept: true,
    // Workers fail to read the transforms Vitest caches in `node_modules/.vitest-cache`.
    fsModuleCache: false,
    globals: true,
    setupFiles: [
      "./workers/vitest-console-setup.ts",
      "./workers/vitest-alarm-setup.ts",
      "./workers/vitest-codemode-executor-setup.ts",
      "./workers/vitest-codemode-setup.ts",
    ],
    testTimeout: 15_000,
    include: ["app/**/*.cloudflare.test.ts", "workers/**/*.cloudflare.test.ts"],
    // Each test file starts a fresh workerd that loads Backoffice's whole module graph through
    // Vitest's RPC, one module at a time. Prebundling large npm packages cuts that graph by about a
    // thousand modules per file. Include every entry point that Backoffice or its workspace packages
    // import: a missing subpath loads its package's internals a second time, beside the bundle,
    // which splits module state such as registries and contexts. workerd provides Node's built-ins.
    deps: {
      optimizer: {
        ssr: {
          enabled: true,
          rolldownOptions: { external: [/^node:/, ...builtinModules] },
          include: [
            "just-bash",
            "kysely",
            "zod",
            "zod/v4",
            "@modelcontextprotocol/client",
            "@opentelemetry/api",
            "yaml",
            "jose",
            "@fragno-dev/db > superjson",
            "nanostores",
            "typebox",
            "typebox/system",
            "modern-tar",
            "@cfworker/json-schema",
            "@json-render/core",
            "@json-render/react",
            "@json-render/react/schema",
            "better-auth",
            "better-auth/api",
            "better-auth/cookies",
            "better-auth/db/migration",
            "better-auth/plugins/admin",
            "better-auth/plugins/email-otp",
            "better-auth/plugins/jwt",
            "better-auth/plugins/organization",
            "@better-auth/core",
            "@better-auth/core/context",
            "@better-auth/core/oauth2",
            "@better-auth/cimd",
            "@better-auth/mcp",
            "@better-auth/oauth-provider",
            "@better-auth/oauth-provider/resource-client",
            "@earendil-works/chord/context",
            "@earendil-works/chord/delta",
            "@earendil-works/chord/json",
            "@earendil-works/chord/output",
            "@earendil-works/pi-ai",
            "@earendil-works/pi-ai/api/bedrock-converse-stream.lazy",
            "@earendil-works/pi-ai/api/lazy",
            "@earendil-works/pi-ai/lazy-bedrock-provider",
            "@earendil-works/pi-ai/models",
            "@earendil-works/pi-ai/providers/amazon-bedrock.models",
            "@earendil-works/pi-ai/providers/anthropic",
            "@earendil-works/pi-ai/providers/faux",
            "@earendil-works/pi-ai/providers/google",
            "@earendil-works/pi-ai/providers/openai",
            "@earendil-works/pi-ai/utils/estimate",
            "@earendil-works/pi-ai/utils/transcript",
            "@earendil-works/pi-durable",
            "@earendil-works/pi-durable/images/pi-images/cloudflare",
            "@earendil-works/pi-durable/storage/sqlite",
            "@earendil-works/pi-durable/storage/sqlite/cloudflare",
            "@earendil-works/pi-durable/tools",
            "@earendil-works/pi-schema",
            "@earendil-works/pi-telemetry",
          ],
        },
      },
    },
  },
});
