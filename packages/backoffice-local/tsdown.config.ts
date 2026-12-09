import { defineConfig } from "tsdown";
export default defineConfig({
  fixedExtension: false,
  entry: ["./src/backoffice-local.ts", "./src/backoffice-error-message.ts"],
  dts: true,
});
