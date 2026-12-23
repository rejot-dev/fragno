import { defineConfig } from "tsdown";

export default defineConfig({
  fixedExtension: false,
  entry: [
    "./src/topology.ts",
    "./src/cli.ts",
    "./src/recognizers/cloudflare.ts",
    "./src/recognizers/fragno.ts",
    "./src/recognizers/react-router.ts",
    "./src/traces/cloudflare.ts",
  ],
  dts: true,
  unbundle: true,
});
