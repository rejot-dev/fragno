import {
  WorkerCompilationError,
  type FrontendCompiler,
} from "@fragno-dev/codemode/compiler/compile-worker";
import { frontendEntryKind } from "@fragno-dev/codemode/compiler/frontend-build";
import { CODEMODE_WORKER_RUNTIME } from "@fragno-dev/codemode/execution/codemode-worker-bundle";
import type { AutomationActor } from "@leyway/api/v0/automation";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import { inferFileContentType } from "@/file-collection/file-content-type";
import type { BlobsR2Access } from "@/fragno/blobs-r2-buckets";
import type { CodemodeRunner } from "@/fragno/codemode/codemode-object-execute";
import { buildBackofficeJavaScriptModule } from "@/fragno/codemode/compiled-module-execute";
import {
  readSavedModuleImports,
  SavedModuleImportError,
} from "@/fragno/codemode/saved-module-imports";
import {
  StateFileReadLimitError,
  type BackofficeStateBackend,
} from "@/fragno/codemode/state-backend";
import { sha256Hex } from "@/lib/crypto";

import {
  encodeSiteIndex,
  encodeSiteWorker,
  readSiteIndex,
  SITE_BUILD_LAYOUT,
  SITE_INDEX_FILE,
  SITE_WORKER_FILE,
  siteBuildFiles,
  siteObjectFile,
  type SiteIndex,
} from "./site-build.server";
import { sitePathProblem } from "./site-path";
import { siteStore, type SitePointer, type SiteStore } from "./site-store.server";
import { checkSiteWorker, siteWorkerEntry } from "./site-worker.server";

/** A rejected build names no site to build; a failed one leaves the site serving its last build. */
export type SiteBuildOutcome =
  | { kind: "rejected"; message: string }
  /**
   * `worker` says whether the site has a worker.js, which may read the scope's data, `fires`
   * whether that Worker may fire events, and `public` whether anyone may open the site.
   */
  | { kind: "built"; worker: boolean; fires: boolean; public: boolean }
  | { kind: "failed"; message: string };

/** A build's outcome as Backoffice reports it, with where people open a built site. */
export type SiteBuildResult =
  | Exclude<SiteBuildOutcome, { kind: "built" }>
  | {
      kind: "built";
      worker: boolean;
      fires: boolean;
      public: boolean;
      /** At its scope's subdomain of the sites domain; null where sites have no domain. */
      url: string | null;
    };

/** A file under the site's `public/`, as listed; its bytes are read only to copy it. */
type SiteFileSource = {
  workspacePath: string;
  path: string;
  contentType: string;
  size: number;
  modifiedAt: number;
};

/**
 * What one site may hold under `public/`. A build holds at most `SITE_FILES_AT_ONCE` files in
 * memory, but it runs in the Worker that serves Backoffice, so each build is bounded as a whole.
 */
const SITE_MAX_FILES = 1000;
const SITE_MAX_BYTES = 50 * 1024 * 1024;
const SITE_FILES_AT_ONCE = 8;

/** What a site's `src/` may hold, which the build sends to the compiler as text. */
const SITE_MAX_SOURCE_BYTES = 1024 * 1024;

/**
 * A browser entry `site.json` names: a script or stylesheet under `src/`, which the build compiles
 * and serves at its path without `src/`, such as `/main.js` for `src/main.jsx`.
 */
const siteFrontendEntrySchema = z
  .string()
  .refine(
    (entry) =>
      /^src\/(?:[^/]+\/)*[^/]+$/u.test(entry) &&
      !entry.split("/").some((segment) => segment === "." || segment === "..") &&
      frontendEntryKind(entry) !== null,
    {
      message:
        "A frontend entry is a script (.js, .jsx, .ts, .tsx) or stylesheet (.css) under src/, such as src/main.jsx.",
    },
  );

/** npm packages by name, each with its version, as `package.json` lists them. */
const siteDependenciesSchema = z
  .record(z.string().trim().min(1), z.string().trim().min(1))
  .default({});

// frame-ancestors' port wildcard on a loopback host, such as http://localhost:*.
const LOOPBACK_ANY_PORT = /^https?:\/\/(?:(?:[a-z0-9-]+\.)*localhost|127\.0\.0\.1):\*$/u;

/** A site's settings, which its `site.json` holds when it has them. */
const siteSettingsSchema = z
  .strictObject({
    /** Anyone may open a public site, without signing in to Backoffice. */
    public: z.boolean().default(false),
    /** Origins of other websites that may show the site in a frame, such as a booking popup. */
    embedOrigins: z
      .array(
        z.union(
          [
            // The refinement runs on values z.url refused too, which new URL would throw on.
            z
              .url({ protocol: /^https?$/u })
              .refine((value) => URL.canParse(value) && new URL(value).origin === value),
            // Any port of the developer's own machine, so the website showing the site can be run
            // locally: only loopback hosts, which no one else can serve a visitor from.
            z.string().regex(LOOPBACK_ANY_PORT),
          ],
          {
            error:
              "An embed origin is a scheme and host alone, such as https://example.com, or http://localhost:* for any local port.",
          },
        ),
      )
      .default([]),
    /** The npm packages the Worker imports, each with its version, as `package.json` lists them. */
    dependencies: siteDependenciesSchema,
    /**
     * The scripts bundled and stylesheets compiled with Tailwind CSS for the browser, with the npm
     * packages they import, which the Worker does not install.
     */
    frontend: z
      .strictObject({
        entries: z.array(siteFrontendEntrySchema).min(1),
        dependencies: siteDependenciesSchema,
      })
      .nullable()
      .default(null),
  })
  // A private site signs its viewers in with cookies that other websites' frames do not send.
  .refine((settings) => settings.public || settings.embedOrigins.length === 0, {
    message: "Only a public site may name embedOrigins.",
    path: ["embedOrigins"],
  });

type SiteSettings = z.output<typeof siteSettingsSchema>;

// A publish that keeps losing to other builds of the site gives up rather than spin.
const PUBLISH_ATTEMPTS = 5;

/**
 * How long a replaced build keeps its files. A site request reads the pointer once and the build's
 * files as its Worker asks for them, so a request that runs longer than this after a rebuild may
 * find them gone.
 */
const RETIRED_BUILD_KEPT_MS = 15 * 60 * 1000;

/**
 * Builds a site's `worker.js`, its `frontend` entries, and its `public/` files into a build, kept
 * with the site's pointer in R2 where the deployment has buckets and in the workspace's `.build`
 * otherwise, then serves it.
 * A failed build leaves the previous one serving, and sources that did not change since the
 * served build are not built again. `authorizeWorker` throws unless whoever builds may read what
 * a `worker.js` reads and call the tools it calls, `mayFire` says whether they may emit the events
 * it fires, and `builder` is the principal its tool calls act for.
 */
export async function buildSite({
  state,
  codemode,
  frontendCompiler,
  workerLoader,
  siteStorage,
  scope,
  sitePath,
  authorizeWorker,
  mayFire,
  builder,
}: {
  state: BackofficeStateBackend;
  codemode: CodemodeRunner;
  frontendCompiler: FrontendCompiler | null;
  workerLoader: WorkerLoader | null;
  siteStorage: BlobsR2Access | null;
  scope: BackofficeContextScope;
  sitePath: string;
  authorizeWorker: () => Promise<void>;
  mayFire: () => Promise<boolean>;
  builder: AutomationActor<"principal"> | null;
}): Promise<SiteBuildOutcome> {
  const problem = sitePathProblem(sitePath);
  if (problem !== null) {
    return { kind: "rejected", message: problem };
  }
  if ((await state.stat(sitePath))?.type !== "directory") {
    return { kind: "rejected", message: `${sitePath} is not a directory; write its files first.` };
  }
  const read = await readSiteSettings(state, sitePath);
  if (read.kind === "failed") {
    return read;
  }
  const { settings } = read;
  const worker = await readSiteWorkerSource(state, sitePath);
  if (worker.kind === "failed") {
    return worker;
  }
  // A worker.js reads the scope's automation data, and serves what it reads to the site's viewers.
  if (worker.kind === "worker.js") {
    await authorizeWorker();
  }
  // Recorded in the build, which fires as its builder could, until someone builds it again.
  const fires = worker.kind === "worker.js" && (await mayFire());
  const built = {
    kind: "built",
    worker: worker.kind === "worker.js",
    fires,
    public: settings.public,
  } as const;
  const listed = await listSiteFiles(state, sitePath);
  if (listed.kind === "failed") {
    return listed;
  }
  const { files } = listed;
  if (worker.kind === "files only" && files.length === 0 && settings.frontend === null) {
    return {
      kind: "failed",
      message: `${sitePath} has no worker.js, frontend entries, or files under public/.`,
    };
  }
  const frontend = await readSiteFrontendSources(state, sitePath, settings, files);
  if (frontend.kind === "failed") {
    return frontend;
  }
  const sources = await siteSourcesFingerprint(
    worker.modules,
    frontend.sources,
    files,
    fires,
    builder,
    settings,
  );
  const store = siteStore({ siteStorage, state, scope, sitePath });
  const current = await store.readPointer();
  if (current.status === "built" && current.pointer.served.sources === sources) {
    return built;
  }
  if (!workerLoader) {
    return { kind: "failed", message: "This Backoffice runtime cannot run site Workers." };
  }
  const compiled = await buildBackofficeJavaScriptModule({
    entry: worker.entry,
    modules: worker.modules,
    dependencies: settings.dependencies,
    codemode,
  });
  if (compiled.status === "error") {
    return { kind: "failed", message: compiled.error };
  }
  const unusable = await checkSiteWorker(workerLoader, compiled.bundle);
  if (unusable !== null) {
    return { kind: "failed", message: unusable };
  }
  const browser = await compileSiteFrontend(frontendCompiler, settings, frontend.sources, files);
  if (browser.kind === "failed") {
    return browser;
  }

  // Each build has an id of its own, even from sources built before, so retiring one build never
  // removes files that another build, of the same sources, is about to publish.
  const build = crypto.randomUUID();
  await store.writeFile(
    build,
    SITE_WORKER_FILE,
    encodeSiteWorker({ bundle: compiled.bundle, fires, builder }),
    "application/json",
  );
  const index: SiteIndex = { files: {} };
  for (const [path, content] of Object.entries(browser.files)) {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const contentType = siteFileContentType(path);
    await store.writeFile(build, siteObjectFile(path), bytes, contentType);
    index.files[path] = { contentType, etag: await sha256Hex(bytes) };
  }
  const copied = await copySiteFiles(state, store, build, files, index);
  if (copied !== null) {
    // No pointer names the build, so no request reads what it wrote.
    await store.removeBuild(build, siteBuildFiles(index));
    return { kind: "failed", message: copied };
  }
  // Written after the files it lists, so a build with an index is complete.
  await store.writeFile(build, SITE_INDEX_FILE, encodeSiteIndex(index), "application/json");
  const published = await publishSiteBuild(store, sitePath, {
    build,
    sources,
    public: settings.public,
    embedOrigins: settings.embedOrigins,
  });
  return published.kind === "built" ? built : published;
}

/**
 * Points the site at a written build. The build it replaces, and every build replaced within
 * `RETIRED_BUILD_KEPT_MS`, keep their files for requests that read the pointer before; older ones
 * leave the pointer and are removed. In R2 the pointer changes only if no other build changed it
 * since it was read, and a build that loses that race publishes again over the winner, so
 * concurrent builds each publish, and only the build that took a retired one off the pointer
 * removes it.
 */
async function publishSiteBuild(
  store: SiteStore,
  sitePath: string,
  served: SitePointer["served"],
): Promise<{ kind: "built" } | { kind: "failed"; message: string }> {
  // @topology once publishes again only when another build changed the pointer first
  for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt += 1) {
    const current = await store.readPointer();
    const now = Date.now();
    const retired =
      current.status === "built"
        ? [...current.pointer.retired, { build: current.pointer.served.build, at: now }]
        : [];
    const kept = retired.filter(({ at }) => now - at < RETIRED_BUILD_KEPT_MS);
    const expired = retired.filter(({ at }) => now - at >= RETIRED_BUILD_KEPT_MS);
    const written = await store.writePointer(
      { served, retired: kept },
      current.status === "none" ? null : current.revision,
    );
    if (written === "conflict") {
      continue;
    }
    for (const { build } of expired) {
      await removeSiteBuild(store, build);
    }
    return { kind: "built" };
  }
  // No pointer names the build, so no request reads it.
  await removeSiteBuild(store, served.build);
  return {
    kind: "failed",
    message: `Other builds of ${sitePath} kept replacing it; build it again.`,
  };
}

async function removeSiteBuild(store: SiteStore, build: string) {
  await store.removeBuild(build, siteBuildFiles(await readSiteIndex(store, build)));
}

/** The site's settings from its `site.json`, those of a private site without one, or why not. */
async function readSiteSettings(
  state: BackofficeStateBackend,
  sitePath: string,
): Promise<{ kind: "read"; settings: SiteSettings } | { kind: "failed"; message: string }> {
  const path = `${sitePath}/site.json`;
  if ((await state.stat(path))?.type !== "file") {
    return { kind: "read", settings: siteSettingsSchema.parse({}) };
  }
  let file: unknown;
  try {
    file = JSON.parse(await state.readFile(path));
  } catch (error) {
    return { kind: "failed", message: `${path} is not JSON: ${String(error)}` };
  }
  const parsed = siteSettingsSchema.safeParse(file);
  return parsed.success
    ? { kind: "read", settings: parsed.data }
    : {
        kind: "failed",
        message: `${path} is not site settings, such as { "public": true, "dependencies": { "zod": "4.1.5" }, "frontend": { "entries": ["src/main.jsx"], "dependencies": { "react": "19.3.1" } } }: ${parsed.error.message}`,
      };
}

/**
 * The Worker's entry and every module it imports: the site's `worker.js` wrapped, or, for a site
 * of files only, the Worker that serves them.
 */
async function readSiteWorkerSource(
  state: BackofficeStateBackend,
  sitePath: string,
): Promise<
  | { kind: "worker.js" | "files only"; entry: string; modules: Record<string, string> }
  | { kind: "failed"; message: string }
> {
  const entry = `${sitePath}/worker.js`;
  if ((await state.stat(entry))?.type !== "file") {
    const main = siteWorkerEntry(sitePath, "files only");
    return { kind: "files only", entry: main.path, modules: main.modules };
  }
  try {
    // Package imports are left for the compiler, which installs those `site.json` lists.
    const { modules } = await readSavedModuleImports({
      readFile: (path) => state.readFile(path),
      program: { kind: "file", path: entry },
    });
    const main = siteWorkerEntry(sitePath, "worker.js");
    return {
      kind: "worker.js",
      entry: main.path,
      modules: { ...modules, ...main.modules },
    };
  } catch (error) {
    if (!(error instanceof SavedModuleImportError)) {
      throw error;
    }
    return {
      kind: "failed",
      message: `${error.path ?? entry}:${error.line}:${error.column}: ${error.message}`,
    };
  }
}

/**
 * Every file under the site's `public/`, at the URL path it is served at, without reading any, so
 * a site over its limits fails before its bytes are read.
 */
async function listSiteFiles(
  state: BackofficeStateBackend,
  sitePath: string,
): Promise<{ kind: "listed"; files: SiteFileSource[] } | { kind: "failed"; message: string }> {
  const root = `${sitePath}/public`;
  const paths = await state.glob(`${root}/**`);
  const stats = await mapAtMost(paths, SITE_FILES_AT_ONCE, async (path) => await state.stat(path));
  const files: SiteFileSource[] = [];
  let bytes = 0;
  for (const [i, workspacePath] of paths.entries()) {
    const stat = stats[i];
    if (stat?.type !== "file") {
      continue;
    }
    bytes += stat.size;
    files.push({
      workspacePath,
      path: workspacePath.slice(root.length),
      contentType: siteFileContentType(workspacePath),
      size: stat.size,
      modifiedAt: stat.mtime.getTime(),
    });
  }
  if (files.length > SITE_MAX_FILES) {
    return {
      kind: "failed",
      message: `${root} holds ${files.length} files; a site may serve at most ${SITE_MAX_FILES}.`,
    };
  }
  if (bytes > SITE_MAX_BYTES) {
    return {
      kind: "failed",
      message: `${root} holds ${bytes} bytes; a site may serve at most ${SITE_MAX_BYTES}.`,
    };
  }
  return { kind: "listed", files };
}

/** The content type a site serves a file with, by its name. */
function siteFileContentType(path: string): string {
  const contentType = inferFileContentType(path);
  // Text without a declared charset would be decoded by the browser's guess.
  return contentType.startsWith("text/") ? `${contentType}; charset=utf-8` : contentType;
}

/**
 * What the frontend build reads, by path within the site: every file under `src/`, and the HTML
 * under `public/`, whose classes the stylesheets are compiled for. A site without `frontend`
 * entries has none.
 */
async function readSiteFrontendSources(
  state: BackofficeStateBackend,
  sitePath: string,
  settings: SiteSettings,
  files: readonly SiteFileSource[],
): Promise<
  { kind: "read"; sources: Record<string, string> } | { kind: "failed"; message: string }
> {
  if (settings.frontend === null) {
    return { kind: "read", sources: {} };
  }
  const root = `${sitePath}/src`;
  const paths = await state.glob(`${root}/**`);
  const stats = await mapAtMost(paths, SITE_FILES_AT_ONCE, async (path) => await state.stat(path));
  const sourcePaths = paths.filter((_, i) => stats[i]?.type === "file");
  const bytes = stats.reduce((sum, stat) => sum + (stat?.type === "file" ? stat.size : 0), 0);
  if (bytes > SITE_MAX_SOURCE_BYTES) {
    return {
      kind: "failed",
      message: `${root} holds ${bytes} bytes; a site's sources may hold at most ${SITE_MAX_SOURCE_BYTES}.`,
    };
  }
  const html = files.filter(({ path }) => /\.html?$/u.test(path));
  const sources: Record<string, string> = {};
  await mapAtMost(sourcePaths, SITE_FILES_AT_ONCE, async (path) => {
    sources[path.slice(sitePath.length + 1)] = await state.readFile(path);
  });
  await mapAtMost(html, SITE_FILES_AT_ONCE, async (file) => {
    sources[`public${file.path}`] = await state.readFile(file.workspacePath);
  });
  const missing = settings.frontend.entries.filter((entry) => !Object.hasOwn(sources, entry));
  return missing.length === 0
    ? { kind: "read", sources }
    : {
        kind: "failed",
        message: `${sitePath}/site.json names frontend entries that do not exist: ${missing.join(", ")}.`,
      };
}

/**
 * The site's built browser files, by the URL path it serves them at, which no file under
 * `public/` may take.
 */
async function compileSiteFrontend(
  compiler: FrontendCompiler | null,
  settings: SiteSettings,
  sources: Record<string, string>,
  files: readonly SiteFileSource[],
): Promise<
  | { kind: "compiled"; files: Record<string, string | Uint8Array<ArrayBuffer>> }
  | { kind: "failed"; message: string }
> {
  if (settings.frontend === null) {
    return { kind: "compiled", files: {} };
  }
  if (compiler === null) {
    return { kind: "failed", message: "This Backoffice runtime cannot build site frontends." };
  }
  let compiled: Awaited<ReturnType<FrontendCompiler>>;
  try {
    compiled = await compiler({
      files: sources,
      entries: settings.frontend.entries,
      dependencies: settings.frontend.dependencies,
    });
  } catch (error) {
    if (error instanceof WorkerCompilationError) {
      return { kind: "failed", message: error.message };
    }
    throw error;
  }
  const taken = files.filter(({ path }) => Object.hasOwn(compiled.files, path));
  if (taken.length > 0) {
    return {
      kind: "failed",
      message: `The frontend build serves ${taken.map(({ path }) => path).join(", ")}, which public/ holds too; rename one.`,
    };
  }
  const builtFiles = Object.keys(compiled.files).length;
  const builtBytes = Object.values(compiled.files).reduce(
    (sum, content) =>
      sum +
      (typeof content === "string" ? new TextEncoder().encode(content).length : content.length),
    0,
  );
  const publicBytes = files.reduce((sum, { size }) => sum + size, 0);
  if (files.length + builtFiles > SITE_MAX_FILES || publicBytes + builtBytes > SITE_MAX_BYTES) {
    return {
      kind: "failed",
      message: `With its frontend build, the site serves ${files.length + builtFiles} files and ${publicBytes + builtBytes} bytes; a site may serve at most ${SITE_MAX_FILES} files and ${SITE_MAX_BYTES} bytes.`,
    };
  }
  return { kind: "compiled", files: compiled.files };
}

/**
 * Copies the listed files into the build, a few at a time, adding each to the index once it is
 * stored. Returns why it stopped, or null once every file is copied.
 */
async function copySiteFiles(
  state: BackofficeStateBackend,
  store: SiteStore,
  build: string,
  files: readonly SiteFileSource[],
  index: SiteIndex,
): Promise<string | null> {
  const changed: string[] = [];
  await mapAtMost(files, SITE_FILES_AT_ONCE, async (file) => {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      // Bounded by the listed size, so a file that grew since cannot take the build over its limit.
      bytes = await state.readFileBytes(file.workspacePath, file.size);
    } catch (error) {
      if (error instanceof StateFileReadLimitError) {
        changed.push(file.workspacePath);
        return;
      }
      throw error;
    }
    await store.writeFile(build, siteObjectFile(file.path), bytes, file.contentType);
    index.files[file.path] = { contentType: file.contentType, etag: await sha256Hex(bytes) };
  });
  return changed.length === 0
    ? null
    : `${changed.join(", ")} changed while ${files.length === 1 ? "it was" : "they were"} built; build the site again.`;
}

/** Runs `operation` on every item, at most `limit` at once, keeping the items' order. */
async function mapAtMost<T, R>(
  items: readonly T[],
  limit: number,
  operation: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = Array.from({ length: items.length });
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      results[i] = await operation(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

/**
 * Fingerprints everything a build is made of, so sources that did not change are not built again.
 * It includes the Worker runtime because a stored bundle only loads on the runtime it was built
 * for, so a new runtime must rebuild it, whether it fires, so a build by someone who may emit
 * events, or no longer may, replaces it, who built it, so a build by someone else acts for them,
 * and the settings, which the pointer to the build records.
 */
async function siteSourcesFingerprint(
  modules: Record<string, string>,
  frontendSources: Record<string, string>,
  assets: readonly SiteFileSource[],
  fires: boolean,
  builder: AutomationActor<"principal"> | null,
  settings: SiteSettings,
): Promise<string> {
  const inputs = JSON.stringify([
    SITE_BUILD_LAYOUT,
    CODEMODE_WORKER_RUNTIME,
    fires,
    builder,
    settings,
    Object.entries(modules).sort(([left], [right]) => left.localeCompare(right)),
    Object.entries(frontendSources).sort(([left], [right]) => left.localeCompare(right)),
    // Sizes and modification times, not contents, so an unchanged site is not read: a file
    // written again with the same bytes builds the site again, which is harmless.
    assets.map(({ path, size, modifiedAt }) => [path, size, modifiedAt]),
  ]);
  return await sha256Hex(new TextEncoder().encode(inputs));
}
