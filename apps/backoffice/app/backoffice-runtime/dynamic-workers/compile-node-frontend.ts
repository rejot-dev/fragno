import { readdirSync, readFileSync, statSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";

import {
  WorkerCompilationError,
  type CompiledFrontend,
  type FrontendCompiler,
} from "@fragno-dev/codemode/compiler/compile-worker";
import {
  compileFrontendStyles,
  frontendEntryKind,
  frontendOutputPath,
  validateFrontendInput,
  type FrontendFiles,
} from "@fragno-dev/codemode/compiler/frontend-build";
import { build, type Loader } from "esbuild";

/** Backoffice's directory, whose installed packages tests build with. */
const PACKAGES_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Extensions the production installer keeps, as it keeps no binary files. */
const TEXT_FILE = /\.(?:[cm]?[jt]sx?|json|css|html?|md|mdx|txt|svg|map|ya?ml|toml|xml)$/u;

const SCRIPT_EXTENSIONS = [
  "",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  "/index.js",
  "/index.jsx",
  "/index.ts",
];

/**
 * Builds a site's browser files for in-process scenario tests, never production. Packages come
 * from Backoffice's own `node_modules`, whatever version a site names, so tests need no network;
 * the bridge's compiler installs the versions named.
 */
export const compileNodeFrontend: FrontendCompiler = async (input) => {
  validateFrontendInput(input);
  for (const name of Object.keys(input.dependencies)) {
    if (!existsFile(posix.join(PACKAGES_ROOT, "node_modules", name, "package.json"))) {
      throw new WorkerCompilationError(
        "DEPENDENCY_INSTALL_FAILED",
        `'${name}' is not installed in Backoffice, which in-process tests build frontends with.`,
      );
    }
  }
  const files = nodeFrontendFiles(input.files);
  const output: CompiledFrontend["files"] = {};
  for (const entry of input.entries) {
    if (frontendEntryKind(entry) === "script") {
      output[frontendOutputPath(entry)] = await bundleScript(entry, input);
    } else {
      const styles = await compileFrontendStyles({
        entry,
        files,
        readBinary: async (path) => new Uint8Array(readFileSync(posix.join(PACKAGES_ROOT, path))),
      });
      output[frontendOutputPath(entry)] = styles.css;
      Object.assign(output, styles.assets);
    }
  }
  return { files: output, warnings: [] };
};

/** The site's files, and Backoffice's installed packages as if installed beside them. */
function nodeFrontendFiles(sources: Readonly<Record<string, string>>): FrontendFiles {
  return {
    read(path) {
      if (Object.hasOwn(sources, path)) {
        return sources[path] ?? null;
      }
      const file = posix.join(PACKAGES_ROOT, path);
      return path.startsWith("node_modules/") && TEXT_FILE.test(path) && existsFile(file)
        ? readFileSync(file, "utf8")
        : null;
    },
    list(prefix) {
      if (!prefix.startsWith("node_modules/")) {
        return Object.keys(sources).filter((path) => path.startsWith(prefix));
      }
      return listDirectory(posix.join(PACKAGES_ROOT, prefix)).map((path) => `${prefix}${path}`);
    },
  };
}

async function bundleScript(
  entry: string,
  input: Parameters<FrontendCompiler>[0],
): Promise<string> {
  try {
    const bundled = await build({
      entryPoints: [entry],
      absWorkingDir: PACKAGES_ROOT,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      minify: true,
      jsx: "automatic",
      jsxImportSource: "react",
      define: { "process.env.NODE_ENV": '"production"' },
      write: false,
      logLevel: "silent",
      plugins: [
        {
          name: "site-sources",
          setup(plugin) {
            plugin.onResolve({ filter: /.*/ }, (args) => {
              if (args.kind === "entry-point") {
                return { path: args.path, namespace: "site" };
              }
              if (args.namespace !== "site") {
                return undefined;
              }
              if (args.path.startsWith(".")) {
                const base = posix.normalize(posix.join(posix.dirname(args.importer), args.path));
                const path = SCRIPT_EXTENSIONS.map((extension) => `${base}${extension}`).find(
                  (candidate) => Object.hasOwn(input.files, candidate),
                );
                return path === undefined
                  ? { errors: [{ text: `'${args.path}' is not among the site's files.` }] }
                  : { path, namespace: "site" };
              }
              // As in production, the site imports only the packages it lists.
              const name = args.path.startsWith("@")
                ? args.path.split("/").slice(0, 2).join("/")
                : args.path.split("/")[0];
              return name !== undefined && Object.hasOwn(input.dependencies, name)
                ? undefined
                : {
                    errors: [
                      {
                        text: `'${args.path}' is not installed; list '${name}' in the dependencies with its version.`,
                      },
                    ],
                  };
            });
            plugin.onLoad({ filter: /.*/, namespace: "site" }, ({ path }) => ({
              contents: input.files[path] ?? "",
              loader: (posix.extname(path).slice(1) || "js") as Loader,
              // Packages resolve from Backoffice's node_modules.
              resolveDir: PACKAGES_ROOT,
            }));
          },
        },
      ],
    });
    return bundled.outputFiles[0]?.text ?? "";
  } catch (error) {
    throw new WorkerCompilationError(
      "INVALID_INPUT",
      `${entry}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/** Every file below `directory`, relative to it, without nested packages. */
function listDirectory(directory: string): string[] {
  if (!existsDirectory(directory)) {
    return [];
  }
  return readdirSync(directory, { recursive: true, encoding: "utf8" }).filter(
    (path) => !path.split("/").includes("node_modules") && existsFile(posix.join(directory, path)),
  );
}

function existsFile(path: string) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function existsDirectory(path: string) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
