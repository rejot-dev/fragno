import { spawn } from "node:child_process";
import { unwatchFile, watchFile } from "node:fs";
import { copyFile, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { withLocalModelSecrets } from "./local-model-secrets.mjs";

const enableContainersFlag = "--containers";
const enableSourceMapsFlag = "--sourcemap";
const enableWorkersAiFlag = "--ai";
const enableContainers = process.argv.includes(enableContainersFlag);
const enableSourceMaps = process.argv.includes(enableSourceMapsFlag);
const enableWorkersAi = process.argv.includes(enableWorkersAiFlag);
const wrapperFlags = [enableContainersFlag, enableSourceMapsFlag, enableWorkersAiFlag];
const previewArgs = process.argv.slice(2).filter((argument) => !wrapperFlags.includes(argument));
const previewCommand = ["vite", "preview", ...previewArgs];
// The bridge Worker hosts the Sandbox containers that the object Worker binds to.
const containerWorkerConfigUrl = new URL(
  "../dist/cf_sandbox_bridge/wrangler.json",
  import.meta.url,
);
// Backoffice fails sandbox starts at once when told the bridge has no containers. Workers AI always
// runs on Cloudflare, which needs wrangler signed in to an account with a workers.dev subdomain, so
// its binding stays out unless `--ai` asks for it; Backoffice then reports Workers AI unavailable.
const objectWorkerConfigUrl = new URL("../dist/rejot_backoffice/wrangler.json", import.meta.url);
const backofficeWorkerConfigUrls = [
  new URL("../build/server/wrangler.json", import.meta.url),
  objectWorkerConfigUrl,
];

let activeChild = null;
let stopSignal = null;
// Ends the wait between two attempts early, when a build finishes or the preview is stopped.
let wakeUp = null;

function waitBeforeRetry(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      wakeUp = null;
      resolve();
    }
    wakeUp = done;
  });
}

// Ctrl-C signals the whole process group. Without handlers Node exits at once and skips the
// configuration restore below, so the wrapper stays up until Vite has shut down.
function stopViteCommand(signal) {
  stopSignal = signal;
  activeChild?.kill(signal);
  wakeUp?.();
}
process.on("SIGINT", stopViteCommand);
process.on("SIGTERM", stopViteCommand);

function runViteCommand(args) {
  if (stopSignal) {
    return Promise.resolve({ code: 0, signal: stopSignal });
  }
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["exec", ...args], {
      stdio: "inherit",
    });
    activeChild = child;
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      activeChild = null;
      if (signal && signal !== "SIGINT" && signal !== "SIGTERM") {
        reject(new Error(`Backoffice Vite command terminated by ${signal}`));
        return;
      }
      resolve({ code: code ?? (signal ? 0 : 1), signal });
    });
  });
}

if (enableSourceMaps) {
  // Preview serves existing output, so source maps must be generated before it starts.
  const buildResult = await runViteCommand([
    "react-router",
    "build",
    "--sourcemapClient",
    "--sourcemapServer",
  ]);
  if (buildResult.code !== 0 || buildResult.signal) {
    process.exit(buildResult.code);
  }
}

// Every run sets both sides, so output left patched by a killed run cannot leak into the next one.
const configPatches = [
  {
    url: containerWorkerConfigUrl,
    patch: (config) => ({ ...config, dev: { ...config.dev, enable_containers: enableContainers } }),
  },
  ...backofficeWorkerConfigUrls.map((url) => ({
    url,
    patch: (config) => ({
      ...config,
      vars: {
        ...config.vars,
        SANDBOX_CONTAINERS: String(enableContainers),
        // The preview serves the app and MCP alone, at DOCS_PUBLIC_BASE_URL, so its links point
        // here rather than at the deployed hosts; .dev.vars can still set them.
        BACKOFFICE_APP_URL: "",
        BACKOFFICE_APP_ORIGINS: "",
        LEYWAY_MCP_URL: "",
      },
      ai: enableWorkersAi ? config.ai : undefined,
      // Pi, on the object Worker, reads the model-provider secrets `.dev.vars` sets.
      ...(url === objectWorkerConfigUrl
        ? {
            secrets: {
              ...config.secrets,
              required: withLocalModelSecrets(
                config.secrets?.required ?? [],
                fileURLToPath(new URL("../.dev.vars", import.meta.url)),
              ),
            },
          }
        : {}),
    }),
  })),
];

// Preview reads each Worker's secrets from a .dev.vars beside its output config. Builds carry none,
// since Turbo shares them between machines, so the local files are copied in for each run. Every
// Backoffice Worker gets the whole file so local overrides apply uniformly.
const devVarsCopies = [
  ["../.dev.vars", "../build/server/.dev.vars"],
  ["../.dev.vars", "../dist/rejot_backoffice/.dev.vars"],
  ["../../cf-sandbox-bridge/.dev.vars", "../dist/cf_sandbox_bridge/.dev.vars"],
].map(([source, target]) => ({
  source: new URL(source, import.meta.url),
  target: new URL(target, import.meta.url),
}));

async function copyDevVars() {
  for (const { source, target } of devVarsCopies) {
    try {
      await copyFile(source, target);
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
    }
  }
}

async function removeDevVars() {
  for (const { target } of devVarsCopies) {
    await rm(target, { force: true });
  }
}

// A build replaces the output the preview serves, but the running Workers keep requesting the old
// asset chunks. vite.config.ts writes this marker once a build has finished, and the preview
// restarts on the new output.
const buildCompleteMarkerPath = fileURLToPath(new URL("../build/.build-complete", import.meta.url));
let restartRequested = false;
watchFile(buildCompleteMarkerPath, { interval: 500 }, (current, previous) => {
  // A starting build deletes the marker; the preview keeps running until the build has finished.
  if (current.mtimeMs === 0 || current.mtimeMs === previous.mtimeMs) {
    return;
  }
  restartRequested = true;
  activeChild?.kill("SIGTERM");
  wakeUp?.();
});

// A build that started meanwhile may have removed the output, but any other failure to read it
// must not skip restoring the configs.
async function readConfigIfPresent(url) {
  try {
    return await readFile(url, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

async function readOriginalConfigs() {
  try {
    return await Promise.all(configPatches.map(({ url }) => readFile(url, "utf8")));
  } catch (cause) {
    throw new Error(
      "Backoffice preview output is missing. A build may be replacing it; otherwise run `pnpm --filter @fragno-apps/backoffice-rr build`.",
      { cause },
    );
  }
}

async function runPreview() {
  const originalConfigs = await readOriginalConfigs();
  const patchedConfigs = configPatches.map(({ patch }, index) =>
    JSON.stringify(patch(JSON.parse(originalConfigs[index]))),
  );
  try {
    for (const [index, { url }] of configPatches.entries()) {
      await writeFile(url, patchedConfigs[index]);
    }
    await copyDevVars();
    return (await runViteCommand(previewCommand)).code;
  } finally {
    // A build that ran meanwhile wrote its own configs, which must not be replaced by older ones.
    for (const [index, { url }] of configPatches.entries()) {
      if ((await readConfigIfPresent(url)) === patchedConfigs[index]) {
        await writeFile(url, originalConfigs[index]);
      }
    }
    await removeDevVars();
  }
}

// A preview that fails, most often because it started on output a build was still replacing, is
// tried again after a pause that doubles up to half a minute, or as soon as a build finishes. A
// preview that ran a while before failing starts over from the shortest pause. Only stopping it, or
// Vite exiting cleanly on its own (its `q` shortcut), ends the loop.
const firstRetryDelayMs = 1000;
const maxRetryDelayMs = 30_000;
let retryDelayMs = firstRetryDelayMs;

try {
  while (!stopSignal) {
    if (restartRequested) {
      console.log("\nBackoffice build finished, restarting preview on the new output.\n");
      restartRequested = false;
    }
    const startedAt = Date.now();
    let failure;
    try {
      const code = await runPreview();
      if (stopSignal) {
        process.exitCode = code;
        break;
      }
      if (code === 0 && !restartRequested) {
        break;
      }
      failure = `exited with code ${code}`;
    } catch (error) {
      failure = `failed: ${error.message}`;
    }
    if (stopSignal) {
      break;
    }
    if (restartRequested) {
      retryDelayMs = firstRetryDelayMs;
      continue;
    }
    if (Date.now() - startedAt > maxRetryDelayMs) {
      retryDelayMs = firstRetryDelayMs;
    }
    console.error(
      `\nBackoffice preview ${failure}. Retrying in ${retryDelayMs / 1000}s, or as soon as a build finishes.\n`,
    );
    await waitBeforeRetry(retryDelayMs);
    retryDelayMs = Math.min(retryDelayMs * 2, maxRetryDelayMs);
  }
} finally {
  unwatchFile(buildCompleteMarkerPath);
}
