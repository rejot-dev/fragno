import { docsMdxPlugin } from "@fragno-private/leyway-docs/vite";
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

import { cloudflare } from "@cloudflare/vite-plugin";
import { backofficeDevServerPort, leywaySiteDevServerPort } from "@fragno-private/dev-server-port";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ command }) => {
  const isDevServer = command === "serve";
  // Only serving needs a port; builds must not depend on running inside a git checkout.
  const port = isDevServer ? leywaySiteDevServerPort(__dirname) : undefined;
  return {
    define: {
      // The dev server reads the public Marketplace from this worktree's Backoffice dev server;
      // builds read it through the BACKOFFICE service binding (app/backoffice.server.ts).
      "import.meta.env.BACKOFFICE_DEV_ORIGIN": JSON.stringify(
        isDevServer ? `http://127.0.0.1:${backofficeDevServerPort(__dirname)}` : null,
      ),
    },
    server: { host: "127.0.0.1", port, strictPort: true },
    preview: { host: "127.0.0.1", port, strictPort: true },
    // Backoffice serves its own build's files at /assets on the same domain.
    build: { assetsDir: "site-assets" },
    plugins: [
      cloudflare({
        viteEnvironment: { name: "ssr" },
        // No inspector: left unset, the plugin takes 9229, the Node debuggers' port.
        inspectorPort: false,
        // The dev server does not bind Backoffice; see BACKOFFICE_DEV_ORIGIN.
        config(workerConfig) {
          if (isDevServer) {
            workerConfig.services = [];
          }
        },
      }),
      tailwindcss(),
      docsMdxPlugin(),
      reactRouter(),
    ],
  };
});
