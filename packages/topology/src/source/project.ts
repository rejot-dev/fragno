import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, join, relative, sep } from "node:path";

import { parseSync, type Comment } from "oxc-parser";
import { ResolverFactory } from "oxc-resolver";

import type { Site } from "../model.ts";
import type { AstNode } from "./ast.ts";

export type SourceFile = {
  /** Absolute path. */
  path: string;
  /** Path relative to the project root, used in reports. */
  relativePath: string;
  text: string;
  program: AstNode;
  comments: readonly Comment[];
  lineStarts: readonly number[];
};

export type Resolution = { kind: "source"; path: string } | { kind: "library"; specifier: string };

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs"];

/** Reads, parses, and resolves the files of the analyzed code base. */
export class Project {
  readonly root: string;
  readonly #libraries: readonly string[];
  readonly #ignore: readonly RegExp[];
  readonly #resolver: ResolverFactory;
  readonly #files = new Map<string, SourceFile | null>();
  readonly #resolutions = new Map<string, Resolution>();

  constructor(options: {
    root: string;
    tsconfig: string;
    libraries: readonly string[];
    ignore: readonly string[];
  }) {
    // Paths are canonical, so a file reached through a symlink is the same module.
    this.root = realpathSync(options.root);
    this.#libraries = options.libraries;
    this.#ignore = options.ignore.map(globToRegExp);
    this.#resolver = new ResolverFactory({
      tsconfig: { configFile: join(options.root, options.tsconfig), references: "auto" },
      extensions: [...SOURCE_EXTENSIONS, ".json"],
      extensionAlias: { ".js": [".ts", ".tsx", ".js"], ".mjs": [".mts", ".mjs"] },
      conditionNames: ["import", "workerd", "worker", "node", "default"],
      mainFields: ["module", "main"],
    });
  }

  isIgnored(path: string): boolean {
    const relativePath = this.relativePath(path);
    return this.#ignore.some((pattern) => pattern.test(relativePath));
  }

  relativePath(path: string): string {
    return relative(this.root, path).split(sep).join("/");
  }

  /** The source files under the given directories, relative to the root, that are not ignored. */
  sourceFiles(directories: readonly string[]): string[] {
    const files: string[] = [];
    const visit = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) {
          continue;
        }
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
          visit(path);
        } else if (
          SOURCE_EXTENSIONS.includes(extname(entry.name)) &&
          !entry.name.endsWith(".d.ts") &&
          !this.isIgnored(path)
        ) {
          files.push(path);
        }
      }
    };
    for (const directory of directories) {
      const path = join(this.root, directory);
      if (statSync(path).isDirectory()) {
        visit(path);
      } else {
        files.push(path);
      }
    }
    return files.sort();
  }

  /** The parsed file, or null when it cannot be read or parsed. */
  /** The canonical path of a file: its real path, when it exists. */
  canonical(path: string): string {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  }

  file(path: string): SourceFile | null {
    const cached = this.#files.get(path);
    if (cached !== undefined) {
      return cached;
    }
    const file = this.#parse(path);
    this.#files.set(path, file);
    return file;
  }

  #parse(path: string): SourceFile | null {
    if (!existsSync(path) || !SOURCE_EXTENSIONS.includes(extname(path))) {
      return null;
    }
    const text = readFileSync(path, "utf8");
    const result = parseSync(path, text, { preserveParens: false });
    const lineStarts = [0];
    for (let index = 0; index < text.length; index += 1) {
      if (text.charCodeAt(index) === 10) {
        lineStarts.push(index + 1);
      }
    }
    return {
      path,
      relativePath: this.relativePath(path),
      text,
      program: result.program as unknown as AstNode,
      comments: result.comments,
      lineStarts,
    };
  }

  site(file: SourceFile, offset: number): Site {
    let low = 0;
    let high = file.lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (file.lineStarts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return { file: file.relativePath, line: low + 1, column: offset - file.lineStarts[low] + 1 };
  }

  resolve(fromFile: string, specifier: string): Resolution {
    const key = `${dirname(fromFile)}\0${specifier}`;
    const cached = this.#resolutions.get(key);
    if (cached) {
      return cached;
    }
    const resolution = this.#resolve(fromFile, specifier);
    this.#resolutions.set(key, resolution);
    return resolution;
  }

  #resolve(fromFile: string, specifier: string): Resolution {
    if (
      this.#libraries.some(
        (library) => specifier === library || specifier.startsWith(`${library}/`),
      )
    ) {
      return { kind: "library", specifier };
    }
    if (specifier.startsWith("node:") || /^[a-z]+:/.test(specifier)) {
      return { kind: "library", specifier };
    }
    const result = this.#resolver.sync(dirname(fromFile), specifier);
    if (!result.path || result.path.split(sep).includes("node_modules")) {
      return { kind: "library", specifier };
    }
    return { kind: "source", path: sourceOfBuiltFile(result.path) };
  }
}

/**
 * Workspace packages resolve to their build output; their source keeps the type annotations and
 * names the analysis reads, so prefer it when it sits where the build output mirrors it.
 */
function sourceOfBuiltFile(path: string): string {
  const match = /^(.*)[/\\]dist[/\\](?:(?:node|browser|esm|cjs|mjs)[/\\])?(.*)\.(?:m?js)$/.exec(
    path,
  );
  if (!match) {
    return path;
  }
  const [, packageRoot, modulePath] = match;
  for (const candidate of [
    `${modulePath}.ts`,
    `${modulePath}.tsx`,
    `${modulePath}/index.ts`,
    `${modulePath.replace(/^mod$/, "mod")}.ts`,
  ]) {
    const sourcePath = join(packageRoot, "src", candidate);
    if (existsSync(sourcePath)) {
      return sourcePath;
    }
  }
  return path;
}

/** Supports `**` (any directories), `*` (within a segment), and `?`. */
export function globToRegExp(glob: string): RegExp {
  let pattern = "";
  for (let index = 0; index < glob.length; index += 1) {
    const character = glob[index];
    if (character === "*") {
      if (glob[index + 1] === "*") {
        const followedBySlash = glob[index + 2] === "/";
        pattern += followedBySlash ? "(?:.*/)?" : ".*";
        index += followedBySlash ? 2 : 1;
      } else {
        pattern += "[^/]*";
      }
    } else if (character === "?") {
      pattern += "[^/]";
    } else {
      pattern += character.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${pattern}$`);
}
