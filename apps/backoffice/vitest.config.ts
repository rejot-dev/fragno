import { fileURLToPath } from "node:url";

import { configDefaults, defineConfig, mergeConfig } from "vitest/config";

import { baseConfig } from "@fragno-private/vitest-config";

const resolveConfig = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      // `test:changed` and watch mode select tests through imports. Tests reach these files through
      // `?raw`, `import.meta.glob`, or `fs` instead, so a change to them runs every test.
      forceRerunTriggers: [
        ...configDefaults.forceRerunTriggers,
        resolveConfig("./vitest.*.ts"),
        // Vitest records the config files it bundles, but loads this package's natively.
        resolveConfig("../../packages-private/vitest-config/**"),
        resolveConfig("./tests/wrangler.vitest.jsonc"),
        resolveConfig("./content/**"),
        // Run as a subprocess by `scripts/run-worker-release.test.ts`.
        resolveConfig("./scripts/run-worker-release.mjs"),
        // Read by `dev-vars.test.ts`.
        resolveConfig("./.dev.vars.example"),
        resolveConfig("./optional-secrets.d.ts"),
        resolveConfig("./wrangler.jsonc"),
        resolveConfig("./wrangler.web.jsonc"),
      ],
      // `test:changed` selects tests by the modules each one loaded in its last run, which is
      // faster than walking the import graph. CI restores the records of main's full run.
      experimental: {
        recordDependencies: true,
      },
      coverage: {
        enabled: false,
        reportsDirectory: "./coverage",
        reporter: ["text", "html", "json"],
      },
      projects: [
        resolveConfig("./vitest.node.config.ts"),
        resolveConfig("./vitest.node-isolated.config.ts"),
        resolveConfig("./vitest.cloudflare.config.ts"),
      ],
    },
  }),
);
