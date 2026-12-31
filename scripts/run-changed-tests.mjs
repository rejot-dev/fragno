// Runs the package's Vitest tests affected by changes since the Turbo SCM base. Import-graph
// selection only sees source files: this package's own, and those of dependencies it loads from
// source. Anything else that changed runs the full suite. Selection is never authoritative: `test`
// on main still runs every test.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Shared by every worktree on the machine. A fixed path rather than `os.tmpdir()`: Turbo filters a
// task's environment, and runs through Turbo and direct runs must share the lock.
const testLock = "/tmp/fragno-test.lock";
// What `flock -E` and `lockf -t 0` (EX_TEMPFAIL) exit with when another process holds the lock.
const testLockBusyStatus = 75;
const packagePath = relative(repositoryRoot, process.cwd()).split(sep).join("/");
const importGraphExtensions = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".css",
]);
// Bundles sites with the workspace packages on disk, which the import graph does not see. A test
// that imports it may depend on any file of a package loaded from source.
const sourceBundler =
  "apps/backoffice/app/backoffice-runtime/dynamic-workers/compile-node-frontend.ts";
// Coverage of a partial run is meaningless and slows it down. Arguments pass through to Vitest,
// such as `--project` filters.
const vitestOptions = [
  "--run",
  "--passWithNoTests",
  "--coverage.enabled=false",
  ...process.argv.slice(2),
];

function git(args) {
  const result = spawnSync("git", args, { cwd: repositoryRoot, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  }
  return result.stdout.split("\n").filter(Boolean);
}

function changedFiles(base) {
  const [mergeBase] = git(["merge-base", base, "HEAD"]);
  return [
    ...new Set([
      ...git(["diff", "--name-only", "--no-renames", mergeBase]),
      ...git(["ls-files", "--others", "--exclude-standard"]),
    ]),
  ];
}

function workspacePaths() {
  const { name } = JSON.parse(readFileSync("package.json", "utf8"));
  const result = spawnSync(
    "pnpm",
    [
      "exec",
      "turbo",
      "query",
      `query {
        packages { items { path } }
        package(name: ${JSON.stringify(name)}) { allDependencies { items { path } } }
      }`,
    ],
    { cwd: repositoryRoot, encoding: "utf8" },
  );
  if (result.status !== 0) {
    throw new Error(`turbo query failed: ${result.stderr.trim()}`);
  }
  const { data } = JSON.parse(result.stdout);
  // The root workspace has an empty path; its files count as repository files.
  const paths = (items) => items.map((item) => item.path).filter(Boolean);
  return {
    all: paths(data.packages.items),
    dependencies: paths(data.package.allDependencies.items),
  };
}

function isInside(file, directory) {
  return file.startsWith(`${directory}/`);
}

/**
 * Whether tests load this package's source files rather than its build. A built package's tests
 * load `dist`, which the import graph cannot trace back to the source that changed.
 */
function isLoadedFromSource(directory) {
  const { exports } = JSON.parse(
    readFileSync(resolve(repositoryRoot, directory, "package.json"), "utf8"),
  );
  function pointsAtSource(target) {
    return typeof target === "string"
      ? target.startsWith("./src/")
      : Object.values(target ?? {}).every(pointsAtSource);
  }
  return exports !== undefined && pointsAtSource(exports);
}

/** Returns why the import graph cannot select tests for these changes, or null if it can. */
function fullRunReason(files, workspaces, sourceDirectories) {
  for (const file of files) {
    // Markdown is documentation unless the package's `forceRerunTriggers` match it.
    if (extname(file) === ".md") {
      continue;
    }
    if (sourceDirectories.some((directory) => isInside(file, directory))) {
      if (!existsSync(resolve(repositoryRoot, file))) {
        return `${file} was deleted`;
      }
      if (!importGraphExtensions.has(extname(file))) {
        return `${file} is not part of the import graph`;
      }
    } else if (workspaces.dependencies.some((directory) => isInside(file, directory))) {
      return `dependency file ${file} changed`;
    } else if (!workspaces.all.some((directory) => isInside(file, directory))) {
      return `repository file ${file} changed`;
    }
  }
  return null;
}

function spawn([command, ...args]) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) {
    throw result.error;
  }
  return result.status ?? 1;
}

/**
 * Runs Vitest holding the machine-wide test lock, so worktrees take turns instead of overloading
 * the machine together. The kernel releases the lock when Vitest exits, even on a crash. Linux
 * ships `flock`, macOS `lockf`.
 */
function run(args) {
  const hasFlock = spawnSync("sh", ["-c", "command -v flock"]).status === 0;
  function lock(wait) {
    if (hasFlock) {
      return ["flock", ...(wait ? [] : ["-n", "-E", `${testLockBusyStatus}`]), testLock];
    }
    // `-k` keeps the lock file, so waiters never race on its deletion.
    return ["lockf", "-k", ...(wait ? [] : ["-t", "0"]), testLock];
  }
  const command = ["pnpm", "exec", ...args];
  const status = spawn([...lock(false), ...command]);
  if (status !== testLockBusyStatus) {
    return status;
  }
  console.log(`Waiting for another worktree's tests to release ${testLock}.`);
  return spawn([...lock(true), ...command]);
}

function runChangedTests() {
  const base = process.env.TURBO_SCM_BASE ?? "main";
  const files = changedFiles(base);
  const workspaces = workspacePaths();
  const sourceDirectories = [packagePath, ...workspaces.dependencies.filter(isLoadedFromSource)];
  const reason = fullRunReason(files, workspaces, sourceDirectories);
  if (reason) {
    console.log(`Running all tests: ${reason}.`);
    return run(["vitest", ...vitestOptions]);
  }

  const sourceFiles = files.filter((file) =>
    sourceDirectories.some((directory) => isInside(file, directory)),
  );
  if (sourceFiles.length === 0) {
    console.log(`No changes affect this package's tests since ${base}.`);
    return 0;
  }
  console.log(`Running tests related to ${sourceFiles.length} changed files since ${base}.`);
  const relatedFiles = sourceFiles.every((file) => isInside(file, packagePath))
    ? sourceFiles
    : [...sourceFiles, sourceBundler];
  // `forceRerunTriggers` widens this to the full suite for files the import graph cannot see.
  return run([
    "vitest",
    "related",
    ...vitestOptions,
    ...relatedFiles.map((file) => resolve(repositoryRoot, file)),
  ]);
}

process.exit(runChangedTests());
