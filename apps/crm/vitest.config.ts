import { realpathSync } from "node:fs";
import { createRequire } from "node:module";

import { defineConfig, mergeConfig } from "vitest/config";

import { baseConfig } from "@fragno-private/vitest-config";

export default mergeConfig(
  baseConfig,
  defineConfig({
    resolve: {
      // The CRM's Durable Objects run on in-memory SQLite outside workerd; see `scenario/`. The real
      // path, so pages and the scenario harness share one module and its `env`.
      alias: {
        "cloudflare:workers": realpathSync(
          createRequire(import.meta.url).resolve(
            "@fragno-private/fake-cloudflare/cloudflare-workers",
          ),
        ),
      },
    },
    test: {
      include: ["app/**/*.test.ts", "workers/**/*.test.ts"],
      coverage: { enabled: false },
    },
  }),
);
