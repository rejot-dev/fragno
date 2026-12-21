import { defineConfig } from "tsdown";

export default defineConfig({
  fixedExtension: false,
  entry: [
    "./src/backoffice-client.ts",
    "./src/backoffice-error-message.ts",
    "./src/backoffice-server-url.ts",
  ],
  dts: true,
  // A private, source-only workspace package that npm does not have.
  deps: { alwaysBundle: ["@fragno-private/dev-server-port"] },
});
