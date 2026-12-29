import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { parseEnv } from "node:util";

import { docsMdxPlugin } from "@fragno-private/leyway-docs/vite";
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";
import type { EnvironmentOptions, Plugin, PreviewServer, ViteDevServer } from "vite";
import devtoolsJson from "vite-plugin-devtools-json";

import { cloudflare } from "@cloudflare/vite-plugin";
import {
  backofficeDevServerPort,
  backofficeInspectorPort,
  leywaySiteDevServerPort,
} from "@fragno-private/dev-server-port";
import tailwindcss from "@tailwindcss/vite";

import { withLocalModelSecrets } from "./scripts/local-model-secrets.mjs";
import { emitWaSqliteWasmAssetPlugin } from "./scripts/node-server/vite-wa-sqlite-wasm-asset";

// Warm the public Worker entry during dev-server boot instead of on the first SSR request.
const workerWarmupFiles = ["./workers/app.ts"];
// A boxd VM serves its dev servers through HTTPS proxies (`<name>.<vm>.boxd.sh` -> port), which
// connect over the VM's network interface rather than loopback. Elsewhere, stay on loopback.
const boxdVmHost = process.env.BOXD_VM_HOST;
const viteHost = boxdVmHost ? "0.0.0.0" : "127.0.0.1";
const boxdAllowedHosts = boxdVmHost ? [`.${boxdVmHost}`] : [];
const localDevVarsPath = path.resolve(__dirname, ".dev.vars");
const buildCompleteMarkerPath = path.resolve(__dirname, "build/.build-complete");

/** DOCS_PUBLIC_BASE_URL from .dev.vars: the boxd proxy or tunnel serving the local server. */
function localPublicBaseUrl(): string | null {
  if (!existsSync(localDevVarsPath)) {
    return null;
  }
  return parseEnv(readFileSync(localDevVarsPath, "utf8")).DOCS_PUBLIC_BASE_URL || null;
}

// The Cloudflare plugin copies local secrets from .dev.vars beside each Worker's output config for
// `vite preview`. Turbo caches the build output and shares it between machines, so the output must
// carry no secrets; scripts/run-vite-preview.mjs puts them in place while a preview runs.
function dropLocalDevVarsPlugin(): Plugin {
  return {
    name: "drop-local-dev-vars",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      delete bundle[".dev.vars"];
    },
  };
}

// `react-dom/server.edge` also loads the legacy renderer behind `renderToString`, about 200 KB the
// Workers never call but would evaluate at startup. Their production builds take the streaming
// renderer alone, so `renderToString` and `renderToStaticMarkup` are missing there.
function reactDomStreamingRendererOnlyPlugin(): Plugin {
  const reactDomDirectory = path.dirname(
    createRequire(path.join(__dirname, "package.json")).resolve("react-dom/package.json"),
  );
  const streamingRenderer = path.join(reactDomDirectory, "cjs/react-dom-server.edge.production.js");

  return {
    name: "react-dom-streaming-renderer-only",
    apply: "build",
    enforce: "pre",
    resolveId(source) {
      if (this.environment.config.consumer !== "server") {
        return null;
      }
      return source === "react-dom/server" || source === "react-dom/server.edge"
        ? streamingRenderer
        : null;
    },
  };
}

// AWS SDK clients pick their runtime by package.json's `browser` field: Node's config sends over
// `node:http2`, which workerd cannot open, and the browser's over `fetch`. The Cloudflare plugin
// resolves the `browser` export condition but not that field, so Workers got Node's config.
function awsSdkFetchRuntimeConfigPlugin(): Plugin {
  return {
    name: "aws-sdk-fetch-runtime-config",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (
        source !== "./runtimeConfig" ||
        !importer ||
        !/[\\/]@aws-sdk[\\/]client-[^\\/]+[\\/]dist-es[\\/]/.test(importer)
      ) {
        return null;
      }
      return await this.resolve("./runtimeConfig.browser", importer, {
        ...options,
        skipSelf: true,
      });
    },
  };
}

// Vite emits every Web Worker the client build bundled into each environment built after it, so the
// server Workers also received the browser's replica workers and the wa-sqlite.wasm they load.
// Wrangler uploads every JavaScript and WebAssembly file of a Worker's output as a module, so these
// counted against the Worker's size although nothing on the server loads them.
function dropUnloadedServerModulesPlugin(): Plugin {
  return {
    name: "drop-unloaded-server-modules",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      if (this.environment.config.consumer !== "server") {
        return;
      }
      const chunks = Object.values(bundle).flatMap((output) =>
        output.type === "chunk" ? [output.code] : [],
      );
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== "asset" || !/\.(?:m?js|wasm)$/.test(fileName)) {
          continue;
        }
        const name = path.posix.basename(fileName);
        if (!chunks.some((code) => code.includes(name))) {
          delete bundle[fileName];
        }
      }
    },
  };
}

// The server build React Router generates imports every route module, so a cold Worker compiled
// all of them, about 47 ms per MB, whichever route it served. Production builds import each
// route module but root's on first use instead; `workers/lazy-request-handler.ts` loads those a
// request matches.
function lazyServerRouteModulesPlugin(): Plugin {
  return {
    name: "lazy-server-route-modules",
    apply: "build",
    transform(code, id) {
      if (
        this.environment.config.consumer !== "server" ||
        !id.includes("virtual:react-router/server-build")
      ) {
        return null;
      }
      const rootModule = /"root": \{[^}]*module: (route\d+)/.exec(code)?.[1];
      if (!rootModule) {
        throw new Error("The React Router server build has no root route.");
      }
      return code.replace(
        /import \* as (route\d+) from ("[^"]+");/g,
        (statement, name: string, source: string) =>
          name === rootModule
            ? statement
            : `const ${name} = { __backofficeLoadRouteModule: () => import(${source}) };`,
      );
    },
  };
}

/**
 * Lists DOCS_PUBLIC_BASE_URL (the boxd proxy or tunnel) as the server's Network URL. Vite would list
 * the machine's interface addresses, which the proxy or tunnel in front of it makes irrelevant.
 */
function printPublicBaseUrlPlugin(): Plugin {
  function listPublicBaseUrl(server: ViteDevServer | PreviewServer) {
    const publicBaseUrl = localPublicBaseUrl();
    if (!publicBaseUrl || /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(publicBaseUrl)) {
      return;
    }

    const printUrls = server.printUrls;
    server.printUrls = () => {
      if (server.resolvedUrls) {
        server.resolvedUrls.network = [publicBaseUrl];
      }
      printUrls();
    };
  }

  return {
    name: "print-public-base-url",
    configureServer: listPublicBaseUrl,
    configurePreviewServer: listPublicBaseUrl,
  };
}

/**
 * Lets pages served at DOCS_PUBLIC_BASE_URL move blobs through the local R2 bucket, which Miniflare
 * serves under /cdn-cgi/local/r2/. Miniflare refuses /cdn-cgi/ requests whose Origin is neither
 * localhost nor one of the Worker's routes, and the Cloudflare plugin passes it no routes, so
 * browsers behind the boxd proxy or a tunnel could not upload large files. The public origin is
 * dropped from those requests before Miniflare sees them; other origins are still refused.
 */
function localR2PublicOriginPlugin(): Plugin {
  function acceptPublicOrigin(server: ViteDevServer | PreviewServer) {
    const publicBaseUrl = localPublicBaseUrl();
    if (!publicBaseUrl) {
      return;
    }
    const publicOrigin = new URL(publicBaseUrl).origin;
    server.middlewares.use("/cdn-cgi/local/r2/", (req, _res, next) => {
      if (req.headers.origin === publicOrigin) {
        delete req.headers.origin;
        // The Cloudflare plugin builds Miniflare's request from the raw name/value pairs.
        const at = req.rawHeaders.findIndex(
          (name, index) => index % 2 === 0 && name.toLowerCase() === "origin",
        );
        req.rawHeaders.splice(at, 2);
      }
      next();
    });
  }

  return {
    name: "local-r2-public-origin",
    // Runs before the Cloudflare plugin's middleware hands the request to Miniflare.
    enforce: "pre",
    configureServer: acceptPublicOrigin,
    configurePreviewServer: acceptPublicOrigin,
  };
}

// scripts/run-vite-preview.mjs restarts a running preview when this marker changes. A build replaces
// the output the preview serves, and the preview's Workers keep requesting the old asset chunks.
function writeBuildCompleteMarkerPlugin(): Plugin {
  return {
    name: "write-build-complete-marker",
    // Runs after React Router and the Cloudflare plugin have built every environment and written
    // the Worker configs, as long as it stays after the Cloudflare plugin in the plugin list.
    buildApp: {
      order: "post",
      async handler() {
        await writeFile(buildCompleteMarkerPath, new Date().toISOString());
      },
    },
  };
}

// Vite's dev server has a `u` shortcut, but its preview server does not. Shortcuts bound here merge
// with the ones Vite's CLI binds after startup.
function previewServerUrlShortcutPlugin(): Plugin {
  return {
    name: "preview-server-url-shortcut",
    configurePreviewServer(server) {
      server.bindCLIShortcuts({
        customShortcuts: [
          {
            key: "u",
            description: "show server url",
            action(previewServer) {
              previewServer.config.logger.info("");
              previewServer.printUrls();
            },
          },
        ],
      });
    },
  };
}

// The AWS CLI profile signed in to Leyway's AWS account, where Bedrock runs Claude.
const LEYWAY_AWS_PROFILE = "rejot";
// Only the dev server's own Worker is told this path, so nothing else reads the credentials.
const awsCliCredentialsPath = `/__aws-cli-credentials/${randomUUID()}`;

function hasLeywayAwsProfile(): boolean {
  try {
    return execFileSync("aws", ["configure", "list-profiles"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\n")
      .includes(LEYWAY_AWS_PROFILE);
  } catch {
    return false;
  }
}

/**
 * Serves the Leyway profile's current credentials to the dev server's Worker, which cannot run the
 * AWS CLI itself. A profile signed in with `aws login` has credentials that last minutes and that
 * the CLI renews as it exports them, so the Worker asks before each Bedrock call. A signed-out
 * profile answers 503, and Claude is unavailable until `aws login --profile rejot`.
 */
function awsCliCredentialsPlugin(): Plugin {
  return {
    name: "aws-cli-credentials",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(awsCliCredentialsPath, (_request, response) => {
        execFile(
          "aws",
          [
            "configure",
            "export-credentials",
            "--profile",
            LEYWAY_AWS_PROFILE,
            "--format",
            "process",
          ],
          (error, credentials) => {
            response.statusCode = error ? 503 : 200;
            response.setHeader("Content-Type", "application/json");
            response.end(error ? "{}" : credentials);
          },
        );
      });
    },
  };
}

export default defineConfig(({ command }) => {
  const isDevServer = command === "serve";
  // Only serving needs a port; builds must not depend on running inside a git checkout.
  const port = isDevServer ? backofficeDevServerPort(__dirname) : undefined;
  // Builds are deployed, so they keep the configured values; .dev.vars still overrides these.
  const configureWorkerOnDevServer = (workerConfig: { vars: Record<string, unknown> }) => {
    if (!isDevServer) {
      return;
    }
    // The dev server never runs containers.
    workerConfig.vars.SANDBOX_CONTAINERS = "false";
    // Sites live at subdomains of this server's own port, such as quiet-amber-falcon.localhost,
    // which browsers resolve to this machine, rather than at the deployed domain.
    workerConfig.vars.SITES_DOMAIN = `localhost:${port}`;
    // The app and MCP are served on this server alone, at DOCS_PUBLIC_BASE_URL, so their links
    // point here rather than at the deployed hosts.
    workerConfig.vars.BACKOFFICE_APP_URL = "";
    workerConfig.vars.BACKOFFICE_APP_ORIGINS = "";
    workerConfig.vars.LEYWAY_MCP_URL = "";
  };
  // Workers AI has no local runtime: its binding always reaches Cloudflare, which needs wrangler
  // signed in to an account with a workers.dev subdomain. The dev server leaves the binding out
  // unless BACKOFFICE_WORKERS_AI is "true" (`pnpm dev:ai`), so Backoffice reports Workers AI
  // unavailable instead of failing to start.
  const workersAiOnDevServer = process.env.BACKOFFICE_WORKERS_AI === "true";
  const configureObjectWorkerOnDevServer = (workerConfig: {
    vars: Record<string, unknown>;
    secrets?: { required?: string[] };
    ai?: unknown;
  }) => {
    configureWorkerOnDevServer(workerConfig);
    if (isDevServer && !workersAiOnDevServer) {
      delete workerConfig.ai;
    }
    // Pi reads the model-provider secrets `.dev.vars` sets, as scripts/run-vite-preview.mjs
    // gives them to preview.
    if (isDevServer) {
      const required = withLocalModelSecrets(
        workerConfig.secrets?.required ?? [],
        localDevVarsPath,
      );
      workerConfig.secrets = { ...workerConfig.secrets, required };
      // Claude runs on Bedrock with the AWS CLI's credentials unless `.dev.vars` sets a key.
      if (!required.includes("BEDROCK_AWS_ACCESS_KEY_ID") && hasLeywayAwsProfile()) {
        workerConfig.vars.BEDROCK_AWS_CREDENTIALS_URL = `http://127.0.0.1:${port}${awsCliCredentialsPath}`;
      }
    }
  };
  // The dev server pre-bundles dependencies without the plugins below, so the AWS SDK's clients
  // would get Node's config there, beside the browser build of the packages it calls.
  const awsSdkFetchRuntimeConfig = {
    optimizeDeps: { rolldownOptions: { plugins: [awsSdkFetchRuntimeConfigPlugin()] } },
  };
  const environments: Record<string, EnvironmentOptions> = isDevServer
    ? {
        ssr: { dev: { preTransformRequests: true }, ...awsSdkFetchRuntimeConfig },
        rejot_backoffice: awsSdkFetchRuntimeConfig,
      }
    : {
        // Worker builds emit source maps, which the Cloudflare plugin uploads with each Worker so
        // its logs and exceptions show source stacks. The client build keeps none: its maps would
        // be served as public assets.
        ssr: { build: { sourcemap: true } },
        rejot_backoffice: { build: { sourcemap: true } },
      };

  return {
    // Turbo shares builds between machines and hashes VITE_* settings from the process environment
    // (turbo.json `env`), so builds must not read them from a machine's .env file.
    envDir: isDevServer ? undefined : false,
    define: {
      "import.meta.env.BACKOFFICE_TARGET": JSON.stringify("cloudflare"),
      "import.meta.env.BACKOFFICE_BUILT_AT": JSON.stringify(Date.now()),
      // Links to Leyway's site, which builds reach on Backoffice's own domain.
      ...(isDevServer
        ? {
            "import.meta.env.LEYWAY_SITE_DEV_ORIGIN": JSON.stringify(
              `http://127.0.0.1:${leywaySiteDevServerPort(__dirname)}`,
            ),
          }
        : {}),
    },
    resolve: {
      tsconfigPaths: true,
      dedupe: ["react", "react-dom", "react-router"],
      alias: {
        "@/components": path.resolve(__dirname, "./app/components"),
        "@/lib": path.resolve(__dirname, "./app/lib"),
        ajv: path.resolve(__dirname, "./shims/ajv.ts"),
        "ajv-formats": path.resolve(__dirname, "./shims/ajv-formats.ts"),
        undici: path.resolve(__dirname, "./shims/undici.ts"),
      },
    },
    plugins: [
      // Before the Cloudflare plugin, which hands every other request to the Worker.
      awsCliCredentialsPlugin(),
      localR2PublicOriginPlugin(),
      cloudflare({
        configPath: "./wrangler.web.jsonc",
        config: configureWorkerOnDevServer,
        auxiliaryWorkers: [
          { configPath: "./wrangler.jsonc", config: configureObjectWorkerOnDevServer },
          {
            configPath: "../cf-sandbox-bridge/wrangler.jsonc",
            // The bridge hosts Sandbox containers; `preview:containers` turns them on, and
            // scripts/run-vite-preview.mjs tells Backoffice when they are off.
            config(workerConfig) {
              workerConfig.dev.enable_containers = false;
            },
          },
        ],
        viteEnvironment: {
          name: "ssr",
        },
        // Left unset, the plugin takes 9229, the Node debuggers' port, whenever it is free.
        inspectorPort: isDevServer ? backofficeInspectorPort(__dirname) : false,
      }),
      tailwindcss(),
      docsMdxPlugin(),
      reactRouter(),
      devtoolsJson(),
      emitWaSqliteWasmAssetPlugin(),
      reactDomStreamingRendererOnlyPlugin(),
      lazyServerRouteModulesPlugin(),
      dropUnloadedServerModulesPlugin(),
      awsSdkFetchRuntimeConfigPlugin(),
      dropLocalDevVarsPlugin(),
      previewServerUrlShortcutPlugin(),
      printPublicBaseUrlPlugin(),
      writeBuildCompleteMarkerPlugin(),
    ],
    ssr: {
      noExternal: ["@earendil-works/pi-ai"],
    },
    environments,
    preview: {
      host: viteHost,
      port,
      strictPort: true,
      allowedHosts: [".trycloudflare.com", "local-wilco.recivo.email", ...boxdAllowedHosts],
    },
    server: {
      host: viteHost,
      port,
      strictPort: true,
      hmr: false,
      allowedHosts: [".trycloudflare.com", "local-wilco.recivo.email", ...boxdAllowedHosts],
      // Tunnel/proxy layers were caching /@fs workspace modules and preserving stale
      // Vite dep hashes across restarts, which can split React between old/new chunks.
      headers: isDevServer
        ? {
            "Cache-Control": "no-store",
          }
        : undefined,
      warmup: isDevServer
        ? {
            ssrFiles: workerWarmupFiles,
          }
        : undefined,
    },
  };
});
