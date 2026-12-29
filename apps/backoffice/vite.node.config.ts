import path from "node:path";

import { docsMdxPlugin } from "@fragno-private/leyway-docs/vite";
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

import tailwindcss from "@tailwindcss/vite";

import { emitWaSqliteWasmAssetPlugin } from "./scripts/node-server/vite-wa-sqlite-wasm-asset";

// Separate from the Cloudflare Vite plugin: the server bundle runs under Node.
export default defineConfig(({ command }) => ({
  define: {
    "import.meta.env.BACKOFFICE_TARGET": JSON.stringify("node"),
    "import.meta.env.BACKOFFICE_BUILT_AT": JSON.stringify(Date.now()),
  },
  resolve: {
    tsconfigPaths: true,
    dedupe: ["react", "react-dom", "react-router"],
    alias: {
      "cloudflare:workers": path.resolve(__dirname, "shims/node-cloudflare-workers.ts"),
      "@/posthog.client": path.resolve(__dirname, "shims/node-posthog.client.ts"),
      "@/components": path.resolve(__dirname, "app/components"),
      "@/lib": path.resolve(__dirname, "app/lib"),
      ajv: path.resolve(__dirname, "shims/ajv.ts"),
      "ajv-formats": path.resolve(__dirname, "shims/ajv-formats.ts"),
      undici: path.resolve(__dirname, "shims/undici.ts"),
    },
  },
  plugins: [tailwindcss(), docsMdxPlugin(), reactRouter(), emitWaSqliteWasmAssetPlugin()],
  ssr: {
    external: ["better-sqlite3"],
    // The scenario server loads dependencies from node_modules while it serves, as Vitest does.
    noExternal: command === "build" ? true : undefined,
  },
}));
