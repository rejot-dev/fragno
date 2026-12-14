import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { pathBelowRoot, STATIC_PATHS } from "@leyway/api/v0/shared/file-system";
import { format, type FormatOptions } from "oxfmt";
import { createServer } from "vite";

type GeneratedBackofficeStaticFile = {
  path: string;
  content: string;
};

const SCRIPT_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const BACKOFFICE_DIRECTORY = resolve(SCRIPT_DIRECTORY, "..");
const REPOSITORY_DIRECTORY = resolve(BACKOFFICE_DIRECTORY, "../..");
const OXFMT_CONFIG_PATH = resolve(REPOSITORY_DIRECTORY, ".oxfmtrc.json");
const STATIC_CONTENT_DIRECTORY = resolve(BACKOFFICE_DIRECTORY, "content/static");

function backofficeStaticOutputPath(path: string) {
  const relativePath = pathBelowRoot("static", path);
  if (!relativePath) {
    throw new Error(`Backoffice static generation received an invalid path: ${path}`);
  }
  return resolve(STATIC_CONTENT_DIRECTORY, relativePath);
}

async function createExpectedBackofficeStaticFiles() {
  const vite = await createServer({
    root: BACKOFFICE_DIRECTORY,
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true },
    // Generation loads modules for SSR only, so it needs no dependency pre-bundling. A cache of its
    // own keeps it from replacing the dev server's pre-bundled dependencies, which share the root.
    cacheDir: resolve(BACKOFFICE_DIRECTORY, "node_modules/.vite/static-generate"),
    optimizeDeps: { noDiscovery: true },
    resolve: {
      alias: {
        "@": resolve(BACKOFFICE_DIRECTORY, "app"),
      },
    },
  });

  try {
    const generationModule = (await vite.ssrLoadModule(
      "/app/fragno/codemode/static-content-generation.ts",
    )) as {
      generateBackofficeStaticFiles(): GeneratedBackofficeStaticFile[];
    };
    const formatOptions = JSON.parse(await readFile(OXFMT_CONFIG_PATH, "utf8")) as FormatOptions;
    const expectedFiles = await Promise.all(
      generationModule.generateBackofficeStaticFiles().map(async (file) => {
        const outputPath = backofficeStaticOutputPath(file.path);
        const result = await format(outputPath, file.content, formatOptions);
        if (result.errors.length > 0) {
          throw new Error(
            `Unable to format generated Backoffice static file '${file.path}': ${result.errors
              .map((error) => error.message)
              .join("; ")}`,
          );
        }
        return [outputPath, result.code] as const;
      }),
    );
    return new Map(expectedFiles);
  } finally {
    await vite.close();
  }
}

async function findManagedBackofficeStaticFiles() {
  const managedFiles = new Set<string>([
    backofficeStaticOutputPath(STATIC_PATHS.codemode.system),
    backofficeStaticOutputPath(STATIC_PATHS.codemode.uiCatalog),
    backofficeStaticOutputPath(STATIC_PATHS.codemode.pageSchema),
    backofficeStaticOutputPath(STATIC_PATHS.terminalSpec),
  ]);
  const providerDirectory = backofficeStaticOutputPath(STATIC_PATHS.codemode.providers);

  try {
    for (const entry of await readdir(providerDirectory, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".d.ts")) {
        managedFiles.add(resolve(providerDirectory, entry.name));
      }
    }
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
  }

  return managedFiles;
}

async function findStaleBackofficeStaticPaths(
  expectedFiles: ReadonlyMap<string, string>,
): Promise<string[]> {
  const actualFiles = await findManagedBackofficeStaticFiles();
  const stalePaths: string[] = [];

  for (const [path, expectedContent] of expectedFiles) {
    try {
      if ((await readFile(path, "utf8")) !== expectedContent) {
        stalePaths.push(path);
      }
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        stalePaths.push(path);
        continue;
      }
      throw error;
    }
    actualFiles.delete(path);
  }

  return [...stalePaths, ...actualFiles].sort();
}

function formatBackofficeStaticPaths(paths: readonly string[]) {
  return paths.map((path) => `  - ${relative(BACKOFFICE_DIRECTORY, path)}`).join("\n");
}

// Writes only what changed, so file watchers such as a running dev server see real changes only.
async function updateBackofficeStaticFiles(
  expectedFiles: ReadonlyMap<string, string>,
  stalePaths: readonly string[],
) {
  for (const path of stalePaths) {
    const content = expectedFiles.get(path);
    if (content === undefined) {
      await rm(path);
      continue;
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, "utf8");
  }
}

async function main() {
  const check = process.argv.includes("--check");
  const fix = process.argv.includes("--fix");
  if (check && fix) {
    throw new Error("Backoffice static generation accepts either --check or --fix, not both.");
  }

  const expectedFiles = await createExpectedBackofficeStaticFiles();
  const stalePaths = await findStaleBackofficeStaticPaths(expectedFiles);
  if (check) {
    if (stalePaths.length > 0) {
      throw new Error(
        `Backoffice static file check failed. Run 'pnpm static:generate' in apps/backoffice.\n${formatBackofficeStaticPaths(stalePaths)}`,
      );
    }
    return;
  }

  await updateBackofficeStaticFiles(expectedFiles, stalePaths);
  if (fix && stalePaths.length > 0) {
    console.error(
      `Updated stale Backoffice static files. Review and stage these changes:\n${formatBackofficeStaticPaths(stalePaths)}`,
    );
    process.exitCode = 1;
  }
}

await main();
