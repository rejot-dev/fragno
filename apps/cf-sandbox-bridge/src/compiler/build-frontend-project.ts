import {
  WorkerCompilationError,
  type CompiledFrontend,
  type CompileFrontendInput,
} from "@fragno-dev/codemode/compiler/compile-worker";
import {
  compileFrontendStyles,
  frontendEntryKind,
  frontendOutputPath,
  validateFrontendInput,
} from "@fragno-dev/codemode/compiler/frontend-build";

import { createWorker, InMemoryFileSystem, installDependencies } from "@cloudflare/worker-bundler";

// Tailwind's stylesheets, from the copy this compiler runs, so the CSS and the code that compiles
// it are the same version, and builds fetch nothing for it.
import tailwindFiles from "./tailwind-stylesheets.generated.json";

/** Where a package's binary files are read from, as the installer keeps only text files. */
const PACKAGE_FILES_CDN = "https://cdn.jsdelivr.net/npm";

/** Builds a web app's browser files in memory without retaining request state. */
export async function buildFrontendProject(input: CompileFrontendInput): Promise<CompiledFrontend> {
  validateFrontendInput(input);
  const fileSystem = new InMemoryFileSystem({
    ...input.files,
    "package.json": JSON.stringify({ private: true, dependencies: input.dependencies }),
  });
  if (Object.keys(input.dependencies).length > 0) {
    const installation = await installDependencies(fileSystem);
    if (installation.warnings.length > 0) {
      throw new WorkerCompilationError(
        "DEPENDENCY_INSTALL_FAILED",
        `Failed to install frontend dependencies: ${installation.warnings.join("; ")}`,
      );
    }
  }
  for (const [path, content] of Object.entries(tailwindFiles)) {
    fileSystem.write(path, content);
  }

  const files: CompiledFrontend["files"] = {};
  const warnings: string[] = [];
  for (const entry of input.entries) {
    if (frontendEntryKind(entry) === "script") {
      const built = await bundleScript(fileSystem, entry);
      const code = built.modules[built.mainModule];
      if (typeof code !== "string") {
        throw new WorkerCompilationError(
          "UNSUPPORTED_MODULE",
          `Frontend entry '${entry}' did not bundle to one ES module.`,
        );
      }
      files[frontendOutputPath(entry)] = code;
      warnings.push(...(built.warnings ?? []));
    } else {
      const styles = await compileFrontendStyles({
        entry,
        files: fileSystem,
        readBinary: (path) => readPackageFile(fileSystem, path),
      });
      files[frontendOutputPath(entry)] = styles.css;
      Object.assign(files, styles.assets);
    }
  }
  return { files, warnings };
}

/** Bundles one script for the browser; what fails it is the app's to fix. */
async function bundleScript(fileSystem: InMemoryFileSystem, entry: string) {
  try {
    return await createWorker({
      files: fileSystem,
      entryPoint: entry,
      bundle: true,
      target: "es2022",
      minify: true,
      jsx: "automatic",
      jsxImportSource: "react",
      define: { "process.env.NODE_ENV": '"production"' },
      // Not semver-stable, which the pinned bundler version covers.
      __dangerouslyUseEsBuildPluginsDoNotUseOrYouWillBeFired: [installedPackagesOnly(fileSystem)],
    });
  } catch (error) {
    throw new WorkerCompilationError(
      "INVALID_INPUT",
      `${entry}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/** The export conditions a browser bundle resolves, as esbuild's browser platform does. */
const BROWSER_CONDITIONS = new Set(["browser", "import", "module", "default"]);

type ResolveArgs = { path: string; kind: string; importer: string; resolveDir: string };
type ResolveResult =
  | { path: string; namespace: string }
  | { errors: { text: string }[] }
  | undefined;
type PluginBuild = {
  onResolve(
    options: { filter: RegExp },
    callback: (args: ResolveArgs) => ResolveResult | Promise<ResolveResult>,
  ): void;
  resolve(
    path: string,
    options: { kind: string; importer: string; resolveDir: string },
  ): Promise<{ path: string; namespace: string; errors: { text: string }[] }>;
};

/**
 * Resolves what the bundler leaves to the runtime, where a browser cannot load it: a package's
 * own `#` imports, which the bundler does not read, and an import of a package that is not
 * installed, which fails the build.
 */
function installedPackagesOnly(fileSystem: InMemoryFileSystem) {
  return {
    name: "installed-packages-only",
    setup(build: PluginBuild) {
      // esbuild runs filters as Go regular expressions, which take no flags.
      // oxlint-disable-next-line require-unicode-regexp
      build.onResolve({ filter: /^[^./]/ }, async (args) => {
        if (args.kind === "entry-point") {
          return undefined;
        }
        // esbuild makes the bundler's directories absolute; the file system's paths are relative.
        const resolveDir = args.resolveDir.replace(/^\/+/u, "");
        if (args.path.startsWith("#")) {
          return await resolvePackageImport(
            fileSystem,
            build,
            { ...args, resolveDir },
            args.resolveDir,
          );
        }
        const name = packageName(args.path);
        for (let directory = resolveDir; ; directory = parentDirectory(directory)) {
          const root = directory === "" ? "node_modules" : `${directory}/node_modules`;
          if (fileSystem.read(`${root}/${name}/package.json`) !== null) {
            return undefined;
          }
          if (directory === "") {
            return {
              errors: [
                {
                  text: `'${args.path}' is not installed; list '${name}' in the dependencies with its version.`,
                },
              ],
            };
          }
        }
      });
    },
  };
}

/** A package's `#` import, by the `imports` of the package that holds the importing file. */
async function resolvePackageImport(
  fileSystem: InMemoryFileSystem,
  build: PluginBuild,
  args: ResolveArgs,
  /** The directory as esbuild gave it, for resolving another package from there. */
  bundlerResolveDir: string,
): Promise<ResolveResult> {
  for (let directory = args.resolveDir; ; directory = parentDirectory(directory)) {
    const manifest = fileSystem.read(
      directory === "" ? "package.json" : `${directory}/package.json`,
    );
    const imports =
      manifest === null ? undefined : (JSON.parse(manifest) as { imports?: unknown }).imports;
    if (typeof imports === "object" && imports !== null) {
      const target = importTarget(imports as Record<string, unknown>, args.path);
      if (target === null) {
        return { errors: [{ text: `'${args.path}' is not among its package's imports.` }] };
      }
      if (!target.startsWith("./")) {
        // Another package, which the bundler resolves as any import.
        const resolved = await build.resolve(target, {
          kind: args.kind,
          importer: args.importer,
          resolveDir: bundlerResolveDir,
        });
        return resolved.errors.length > 0
          ? { errors: resolved.errors }
          : { path: resolved.path, namespace: resolved.namespace };
      }
      const path = `${directory === "" ? "" : `${directory}/`}${target.slice(2)}`;
      return fileSystem.read(path) === null
        ? { errors: [{ text: `'${args.path}' leads to '${path}', which its package lacks.` }] }
        : { path, namespace: "virtual" };
    }
    if (directory === "") {
      return { errors: [{ text: `'${args.path}' is imported outside any package.` }] };
    }
  }
}

/** The target an `imports` map names for `specifier`, through its key or a `*` pattern. */
function importTarget(imports: Record<string, unknown>, specifier: string): string | null {
  if (Object.hasOwn(imports, specifier)) {
    return conditionTarget(imports[specifier]);
  }
  for (const [pattern, value] of Object.entries(imports)) {
    const star = pattern.indexOf("*");
    if (star === -1) {
      continue;
    }
    const prefix = pattern.slice(0, star);
    const suffix = pattern.slice(star + 1);
    if (specifier.startsWith(prefix) && specifier.endsWith(suffix)) {
      const match = specifier.slice(prefix.length, specifier.length - suffix.length);
      return conditionTarget(value)?.replaceAll("*", match) ?? null;
    }
  }
  return null;
}

/** The first target whose conditions a browser bundle meets, in the order the map lists them. */
function conditionTarget(value: unknown): string | null {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  for (const [condition, target] of Object.entries(value)) {
    if (BROWSER_CONDITIONS.has(condition)) {
      const resolved = conditionTarget(target);
      if (resolved !== null) {
        return resolved;
      }
    }
  }
  return null;
}

function packageName(specifier: string) {
  return specifier.startsWith("@")
    ? specifier.split("/").slice(0, 2).join("/")
    : (specifier.split("/")[0] ?? specifier);
}

/** The bytes of an installed package's file, at the version installed. */
async function readPackageFile(
  fileSystem: InMemoryFileSystem,
  path: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const inPackage = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
  const name = packageName(inPackage);
  const root = path.slice(0, path.length - inPackage.length) + name;
  const manifest = fileSystem.read(`${root}/package.json`);
  if (manifest === null) {
    throw new WorkerCompilationError(
      "INVALID_INPUT",
      `A stylesheet refers to '${path}', which no installed package holds.`,
    );
  }
  const { version } = JSON.parse(manifest) as { version: string };
  const url = `${PACKAGE_FILES_CDN}/${name}@${version}/${inPackage.slice(name.length + 1)}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new WorkerCompilationError(
      "DEPENDENCY_INSTALL_FAILED",
      `Could not fetch '${path}' from ${url}: ${response.status}.`,
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}

function parentDirectory(path: string) {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}
