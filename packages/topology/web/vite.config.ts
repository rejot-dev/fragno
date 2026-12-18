import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";

// `topology serve` serves the build; `vite` serves the app while it is developed, with the API of a
// `topology serve` on its default port.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), tailwindcss()],
  build: {
    outDir: fileURLToPath(new URL("../dist/web", import.meta.url)),
    emptyOutDir: true,
    // Served from localhost, where ELK and Mermaid's size costs nothing worth splitting for.
    chunkSizeWarningLimit: 4096,
  },
  server: { proxy: { "/api": "http://127.0.0.1:5870" } },
});
