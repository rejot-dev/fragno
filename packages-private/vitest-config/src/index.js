import { coverageConfigDefaults } from "vitest/config";

import { globModuleCache } from "./glob-module-cache.js";
import { slowTestReporter } from "./slow-test-reporter.js";

const baseConfig = {
  plugins: [globModuleCache()],
  test: {
    globals: true,
    silent: true,
    reporters: ["default", slowTestReporter()],
    coverage: {
      provider: "istanbul",
      exclude: ["templates/**", ...coverageConfigDefaults.exclude],
      reporter: [["json", { file: `../coverage.json` }]],
      enabled: true,
    },
  },
};

export { baseConfig, globModuleCache };
