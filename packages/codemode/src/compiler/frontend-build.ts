import { compile } from "tailwindcss";

import { WorkerCompilationError, type CompileFrontendInput } from "./compile-worker";

/**
 * The files a browser build reads: the app's sources and its installed packages, by relative path,
 * such as `src/app.css` or `node_modules/@leyway/design-system/dist/theme.css`.
 */
export type FrontendFiles = {
  /** The file's text, or null when there is none, as for binary files such as fonts. */
  read(path: string): string | null;
  /** Every file path that starts with `prefix`. */
  list(prefix: string): string[];
};

const SCRIPT_ENTRY = /\.(?:jsx?|tsx?)$/u;

/** Files whose text may name Tailwind classes; declarations and source maps name none. */
const CLASS_SOURCE = /\.(?:[cm]?jsx?|[cm]?tsx?|html?|mdx?|vue|svelte|astro)$/u;
const NOT_CLASS_SOURCE = /\.d\.[cm]?ts$|\.map$/u;

/** A candidate longer than this is data, such as a base64 image, not a class. */
const MAX_CANDIDATE_LENGTH = 300;

export type FrontendEntryKind = "script" | "style";

/** Whether the entry is a script, bundled for the browser, or a stylesheet, compiled by Tailwind. */
export function frontendEntryKind(entry: string): FrontendEntryKind | null {
  return SCRIPT_ENTRY.test(entry) ? "script" : entry.endsWith(".css") ? "style" : null;
}

/**
 * Where the app serves a built entry: its path without the leading `src/`, as a `.js` file for a
 * script, such as `/main.js` for `src/main.jsx` and `/app.css` for `src/app.css`.
 */
export function frontendOutputPath(entry: string): string {
  return `/${entry.replace(/^src\//u, "").replace(SCRIPT_ENTRY, ".js")}`;
}

/** Checks the entries before anything is installed, so a mistake costs no build. */
export function validateFrontendInput(input: CompileFrontendInput): void {
  if (input.entries.length === 0) {
    throw new WorkerCompilationError("INVALID_INPUT", "A frontend build needs an entry.");
  }
  const outputs = new Map<string, string>();
  for (const entry of input.entries) {
    if (!Object.hasOwn(input.files, entry)) {
      throw new WorkerCompilationError(
        "INVALID_INPUT",
        `Frontend entry '${entry}' is missing from the source files.`,
      );
    }
    if (frontendEntryKind(entry) === null) {
      throw new WorkerCompilationError(
        "INVALID_INPUT",
        `Frontend entry '${entry}' is neither a script (.js, .jsx, .ts, .tsx) nor a stylesheet (.css).`,
      );
    }
    const output = frontendOutputPath(entry);
    const other = outputs.get(output);
    if (other !== undefined) {
      throw new WorkerCompilationError(
        "INVALID_INPUT",
        `Frontend entries '${other}' and '${entry}' would both be served at ${output}.`,
      );
    }
    outputs.set(output, entry);
  }
  if (Object.hasOwn(input.dependencies, "tailwindcss")) {
    throw new WorkerCompilationError(
      "INVALID_INPUT",
      "The frontend build brings its own Tailwind CSS; leave tailwindcss out of the dependencies.",
    );
  }
}

/**
 * Compiles a stylesheet with Tailwind CSS: its `@import`s, including packages' stylesheets such as
 * `@import "@leyway/design-system/theme.css"`, are inlined, and it gets the utilities that the
 * app's files and the packages' `@source`s name. A file it refers to with `url()`, such as a
 * package's font, is served under `/assets/`, so the app depends on no other host.
 */
export async function compileFrontendStyles({
  entry,
  files,
  readBinary,
}: {
  entry: string;
  files: FrontendFiles;
  /** The bytes of a package's file that `files` holds no text for, such as a font. */
  readBinary: (path: string) => Promise<Uint8Array<ArrayBuffer>>;
}): Promise<{ css: string; assets: Record<string, string | Uint8Array<ArrayBuffer>> }> {
  const output = frontendOutputPath(entry);
  const referenced = new Map<string, string>();
  const rewrite = (content: string, path: string) =>
    rewriteUrls(content, path, output, files, referenced);

  let compiler: Awaited<ReturnType<typeof compile>>;
  try {
    compiler = await compile(rewrite(readText(files, entry), entry), {
      base: dirname(entry),
      from: entry,
      loadStylesheet: async (id, base) => {
        const path = resolveStylesheet(files, id, base);
        return { path, base: dirname(path), content: rewrite(readText(files, path), path) };
      },
      loadModule: async (id) => {
        throw new Error(`Tailwind plugins and configs, such as '${id}', are not supported.`);
      },
    });
  } catch (error) {
    throw frontendError(`${entry}: ${errorMessage(error)}`, error);
  }

  const candidates = new Set<string>();
  const scanned = new Set<string>();
  const scan = (path: string) => {
    if (scanned.has(path) || !CLASS_SOURCE.test(path) || NOT_CLASS_SOURCE.test(path)) {
      return;
    }
    scanned.add(path);
    const text = files.read(path);
    if (text !== null) {
      collectCandidates(text, candidates);
    }
  };
  // The app's own files, unless the stylesheet turned automatic detection off.
  if (compiler.root !== "none") {
    for (const path of files.list("")) {
      if (!path.startsWith("node_modules/")) {
        scan(path);
      }
    }
  }
  const excluded = compiler.sources
    .filter(({ negated }) => negated)
    .map((source) => sourceDirectory(source));
  for (const source of compiler.sources.filter(({ negated }) => !negated)) {
    const directory = sourceDirectory(source);
    for (const path of files.list(directory === "" ? "" : `${directory}/`)) {
      if (!excluded.some((other) => other !== "" && path.startsWith(`${other}/`))) {
        scan(path);
      }
    }
  }

  let css: string;
  try {
    css = compiler.build([...candidates]);
  } catch (error) {
    throw frontendError(`${entry}: ${errorMessage(error)}`, error);
  }
  const assets: Record<string, string | Uint8Array<ArrayBuffer>> = {};
  await Promise.all(
    [...referenced].map(async ([path, asset]) => {
      assets[asset] = files.read(path) ?? (await readBinary(path));
    }),
  );
  return { css, assets };
}

/** Adds every word of `text` that could be a class, as Tailwind skips those that are not. */
function collectCandidates(text: string, into: Set<string>) {
  for (const token of text.split(/[\s"'`;]+/u)) {
    if (token === "" || token.length > MAX_CANDIDATE_LENGTH) {
      continue;
    }
    into.add(token);
    // Code wraps classes in calls and props, such as cn(p-2, or class={p-2}.
    for (const part of token.split(/[(),={}]+/u)) {
      if (part !== "" && part !== token) {
        into.add(part);
      }
    }
  }
}

/** The directory a `@source` names, as Tailwind reads files below it. */
function sourceDirectory({ base, pattern }: { base: string; pattern: string }) {
  const segments = pattern.split("/");
  const literal = segments.findIndex((segment) => /[*?{[]/u.test(segment));
  return normalize(join(base, (literal === -1 ? segments : segments.slice(0, literal)).join("/")));
}

/**
 * Points each `url()` that names a file the build holds, or a package's file, at its copy under
 * `/assets/`, as seen from the built stylesheet at `output`. Other URLs, such as those of the
 * app's public files, stay as they are.
 */
function rewriteUrls(
  content: string,
  path: string,
  output: string,
  files: FrontendFiles,
  referenced: Map<string, string>,
) {
  // Comments and strings are matched whole, so a url() inside one, as in an inline SVG, is left
  // alone, and an apostrophe in a comment starts no string. A string ends at its line, as in CSS.
  return content.replaceAll(
    /url\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|([^"'()\s]+))\s*\)|\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/gu,
    (match, double?: string, single?: string, bare?: string) => {
      const url = double ?? single ?? bare;
      const quote = double === undefined ? (single === undefined ? "" : "'") : '"';
      if (url === undefined || /^(?:[a-z][a-z0-9+.-]*:|\/|#)/iu.test(url)) {
        return match;
      }
      const [file = "", suffix = ""] = url.split(/(?=[?#])/u, 2);
      const target = normalize(join(dirname(path), file));
      if (!target.startsWith("node_modules/") && files.read(target) === null) {
        return match;
      }
      let asset = referenced.get(target);
      if (asset === undefined) {
        asset = `/assets/${shortHash(target)}-${basename(target)}`;
        referenced.set(target, asset);
      }
      const up = "../".repeat(output.split("/").length - 2);
      return `url(${quote}${up}${asset.slice(1)}${suffix}${quote})`;
    },
  );
}

/** Where a stylesheet `@import` leads: a file beside `base`, or a package's stylesheet. */
function resolveStylesheet(files: FrontendFiles, id: string, base: string): string {
  if (id.startsWith("./") || id.startsWith("../")) {
    return normalize(join(base, id));
  }
  const name = id.startsWith("@") ? id.split("/").slice(0, 2).join("/") : (id.split("/")[0] ?? id);
  const subpath = id.slice(name.length + 1);
  const root = packageRoot(files, name, base);
  if (root === null) {
    throw new Error(
      `Cannot find the package '${name}' that '${id}' imports; list it in the dependencies.`,
    );
  }
  const manifest = JSON.parse(readText(files, `${root}/package.json`)) as {
    exports?: unknown;
    style?: unknown;
  };
  if (manifest.exports === undefined) {
    const file = subpath || (typeof manifest.style === "string" ? manifest.style : "index.css");
    return normalize(join(root, file));
  }
  const target = exportTarget(manifest.exports, subpath === "" ? "." : `./${subpath}`);
  if (target === null) {
    throw new Error(`The package '${name}' exports no stylesheet at '${id}'.`);
  }
  return normalize(join(root, target));
}

/** The installed package's directory as Node finds it from `base`, or null. */
function packageRoot(files: FrontendFiles, name: string, base: string): string | null {
  let directory = base;
  for (;;) {
    const root = normalize(join(directory, `node_modules/${name}`));
    if (files.read(`${root}/package.json`) !== null) {
      return root;
    }
    if (directory === "" || directory === ".") {
      return null;
    }
    directory = dirname(directory);
  }
}

/** The file a package's `exports` names for a stylesheet import of `key`, such as `./theme.css`. */
function exportTarget(exports: unknown, key: string): string | null {
  const map =
    typeof exports === "string" || Array.isArray(exports) || !hasSubpathKeys(exports)
      ? { ".": exports }
      : (exports as Record<string, unknown>);
  if (Object.hasOwn(map, key)) {
    return conditionTarget(map[key]);
  }
  for (const [pattern, value] of Object.entries(map)) {
    const star = pattern.indexOf("*");
    if (star === -1) {
      continue;
    }
    const prefix = pattern.slice(0, star);
    const suffix = pattern.slice(star + 1);
    if (key.startsWith(prefix) && key.endsWith(suffix) && key.length >= pattern.length - 1) {
      const target = conditionTarget(value);
      return target?.replaceAll("*", key.slice(prefix.length, key.length - suffix.length)) ?? null;
    }
  }
  return null;
}

function hasSubpathKeys(exports: unknown): boolean {
  return (
    typeof exports === "object" &&
    exports !== null &&
    Object.keys(exports).some((key) => key.startsWith("."))
  );
}

/** A stylesheet's target among export conditions, preferring `style`, as Tailwind does. */
function conditionTarget(value: unknown): string | null {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const target = conditionTarget(item);
      if (target !== null) {
        return target;
      }
    }
    return null;
  }
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const conditions = value as Record<string, unknown>;
  for (const condition of ["style", "default"]) {
    if (Object.hasOwn(conditions, condition)) {
      return conditionTarget(conditions[condition]);
    }
  }
  return null;
}

function readText(files: FrontendFiles, path: string): string {
  const text = files.read(path);
  if (text === null) {
    throw new Error(`Cannot read the stylesheet '${path}'.`);
  }
  return text;
}

function frontendError(message: string, cause: unknown) {
  return new WorkerCompilationError("INVALID_INPUT", message, { cause });
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** A short stable name for a path, so assets of the same name from two packages differ. */
function shortHash(text: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function join(base: string, path: string) {
  return base === "" || base === "." ? path : `${base}/${path}`;
}

function dirname(path: string) {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

function basename(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Resolves `.` and `..` segments of a relative path, never above its root. */
function normalize(path: string) {
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments.join("/");
}
