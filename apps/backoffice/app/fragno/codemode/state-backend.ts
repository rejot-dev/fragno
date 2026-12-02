import { createHash } from "node:crypto";
import { posix } from "node:path";

import type { JsonValue } from "@fragno-dev/backoffice-api/v0/shared/json";
import { SHARED_MOUNT_POINT } from "@fragno-dev/backoffice-api/v0/shares";
import {
  findTextLineIndex,
  getStaticGlobPrefix,
  getTextLineStarts,
  globToRegExp,
  searchTextContent,
  type StateSearchOptions as UploadStateSearchOptions,
} from "@fragno-dev/upload/text-index";

import type { AppliedFileEdit, FileEditOperation, FileEditSearchOptions } from "@fragno-dev/upload";

import type { FetchCommands } from "@/backoffice-runtime/object-registry";
import {
  BackofficeOperationError,
  type BackofficeOperationErrorKind,
} from "@/backoffice-runtime/operation-error";
import {
  createUploadFileCollection,
  listUploadFiles,
} from "@/file-collection/create-upload-file-collection";
import { createUploadFileTree } from "@/file-collection/create-upload-file-tree";
import type {
  FileCollection,
  FileContent,
  FileSearchMatch,
  FileTree,
  FileTreeEntry,
} from "@/file-collection/file-collection";
import { inferFileContentType } from "@/file-collection/file-content-type";
import { createBackofficeSystemFileCollection } from "@/files/content/system";
import { isSuccessStatus } from "@/fragno/runtime-tools/runtime-errors";
import { createUploadRouteCaller, type UploadRouteCaller } from "@/fragno/upload-server";
import { readBoundedBytes } from "@/lib/bounded-bytes";

const UPLOAD_MOUNT_POINT = "/workspace";
const STATIC_MOUNT_POINT = "/static";
const UPLOAD_TREE_MAX_PAGES = 100;
const DIRECTORY_MARKER_SUFFIX = "/.fragno/dir-marker";
const DIRECTORY_MARKER_CONTENT_TYPE = "application/x.fragno-directory-marker";

type StateSearchOptions = UploadStateSearchOptions & { regex?: boolean };
export type StateFileEditOperation =
  | { kind: "write"; path: string; content: string }
  | {
      kind: "replace";
      path: string;
      search: string;
      replacement: string;
      options?: FileEditSearchOptions;
    }
  | {
      kind: "writeJson";
      path: string;
      value: JsonValue;
      options?: { spaces?: number };
    };
export type AppliedStateFileEdit = Omit<AppliedFileEdit, "fileKey"> & { path: string };
export type ApplyStateFileEditsResult = {
  edits: AppliedStateFileEdit[];
  totalChanged: number;
};
type StateMountSearchOptions = UploadStateSearchOptions & { cursor?: string };
type UploadWritePrecondition = { kind: "absent" } | { kind: "revision"; revision: number };
type StateFileSearchOptions = {
  upload?: StateMountSearchOptions;
  static?: StateMountSearchOptions;
  shared?: StateMountSearchOptions;
};

type StateTextMatch = {
  line: number;
  column: number;
  match: string;
  lineText: string;
  beforeLines?: string[];
  afterLines?: string[];
};

type StateStat = {
  type: "file" | "directory";
  size: number;
  mtime: Date;
};

type StateDirent = {
  name: string;
  type: "file" | "directory";
};

type StateFileSearchResult = {
  path: string;
  matches: StateTextMatch[];
};

type StateMountSearchPage = {
  results: StateFileSearchResult[];
  cursor?: string;
  hasMore: boolean;
};

type StateFileSearchPage = {
  upload: StateMountSearchPage;
  static: StateMountSearchPage;
  /** Only when the pattern names a share. */
  shared?: StateMountSearchPage;
};

type StateMount = {
  mountPoint: string;
  collection: FileCollection;
};

type UploadStateMount = StateMount & {
  routes: UploadRouteCaller;
};

type UploadFileEntry = Extract<FileTreeEntry, { kind: "file" }>;

type ResolvedStatePath = {
  kind: "upload" | "static";
  absolutePath: string;
  relativePath: string;
};

/** A path below /shared: the mount itself when `name` is null, else a path in that share. */
type ResolvedSharedPath = {
  kind: "shared";
  absolutePath: string;
  name: string | null;
  relativePath: string;
};

/**
 * The folders other scopes shared with this one and it accepted, read-only at /shared/<name>/
 * under the names it accepted them as. Each share is opened through its sharing scope, which can
 * revoke it at any time.
 */
export type SharedFolders = {
  /** The accepted shares, including those revoked since. */
  list(): Promise<SharedFolder[]>;
  /** The share this scope accepted as `name`, or null when it accepted none. */
  find(name: string): Promise<SharedFolder | null>;
};

/** An accepted share; opening it asks the sharing scope whether it still stands. */
export type SharedFolder = {
  name: string;
  /** The shared folder, or null when the sharing scope revoked the share. */
  open(): Promise<OpenSharedFolder | null>;
};

/** A shared folder that stood when it was opened. */
export type OpenSharedFolder = {
  collection: FileCollection;
  /** Whether the share still stands, asked of the sharing scope, which may revoke it at any time. */
  standing(): Promise<boolean>;
};

/** An open share, whose tree is listed only when a call needs more than one file. */
type OpenedShare = OpenSharedFolder & { tree(): Promise<FileTree> };

type StateBackendMounts = {
  upload: UploadStateMount;
  static: StateMount;
  shared: SharedFolders | null;
};

export interface BackofficeStateBackend {
  /** Refresh cached metadata when an operation must detect writes from other executions. */
  refreshMetadata(): void;
  readFile(path: string): Promise<string>;
  readFileBytes(path: string, maxBytes?: number): Promise<Uint8Array<ArrayBuffer>>;
  writeFile(path: string, content: string): Promise<void>;
  writeFileBytes(path: string, content: Uint8Array): Promise<void>;
  appendFile(path: string, content: string | Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<StateStat | null>;
  lstat(path: string): Promise<StateStat | null>;
  mkdir(path: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  readdirWithFileTypes(path: string): Promise<StateDirent[]>;
  rm(path: string, options?: { force?: boolean }): Promise<void>;
  cp(src: string, dest: string): Promise<void>;
  mv(src: string, dest: string): Promise<void>;
  symlink(target: string, linkPath: string): never;
  readlink(path: string): never;
  realpath(path: string): Promise<string>;
  resolvePath(base: string, path: string): string;
  glob(pattern: string): Promise<string[]>;
  readJson(path: string): Promise<JsonValue>;
  writeJson(path: string, value: JsonValue, options?: { spaces?: number }): Promise<void>;
  applyEdits(edits: StateFileEditOperation[]): Promise<ApplyStateFileEditsResult>;
  searchText(path: string, query: string, options?: StateSearchOptions): Promise<StateTextMatch[]>;
  /** Finds lines containing any of `keywords` in the upload and static mounts. */
  searchFiles(
    pattern: string,
    keywords: readonly string[],
    options?: StateFileSearchOptions,
  ): Promise<StateFileSearchPage>;
  hashFile(path: string, algorithm: "md5" | "sha1" | "sha256"): Promise<string>;
}

/** A scope's workspace files, or those below `prefix`, a folder key such as `reports/`. */
export function createWorkspaceFileCollection(
  uploadObject: FetchCommands,
  prefix?: string,
): FileCollection {
  return createUploadFileCollection({
    routes: createUploadRouteCaller(uploadObject),
    ...(prefix ? { prefix } : {}),
    maxPages: UPLOAD_TREE_MAX_PAGES,
    getFileResponse: ({ fileKey }) =>
      uploadObject.fetch(
        new Request(
          `https://upload.internal/api/upload/files/by-key/content?${new URLSearchParams({
            key: fileKey,
          })}`,
        ),
      ),
  });
}

export const createBackofficeStateBackend = (input: {
  uploadObject: FetchCommands;
  staticFileCollection: FileCollection;
  sharedFolders?: SharedFolders;
}): BackofficeStateBackend =>
  new UploadStaticStateBackend({
    upload: {
      mountPoint: UPLOAD_MOUNT_POINT,
      routes: createUploadRouteCaller(input.uploadObject),
      collection: createWorkspaceFileCollection(input.uploadObject),
    },
    static: {
      mountPoint: STATIC_MOUNT_POINT,
      collection: input.staticFileCollection,
    },
    shared: input.sharedFolders ?? null,
  });

export const createBackofficeSystemStateBackend = (input: {
  staticFileCollection: FileCollection;
  systemFileCollection?: FileCollection;
}): BackofficeStateBackend =>
  new SystemStaticStateBackend({
    system: {
      mountPoint: "/system",
      collection: input.systemFileCollection ?? createBackofficeSystemFileCollection(),
    },
    static: { mountPoint: STATIC_MOUNT_POINT, collection: input.staticFileCollection },
  });

/** A bounded read refused the file, whether its size was known or discovered while streaming. */
export class StateFileReadLimitError extends Error {
  constructor(maxBytes: number) {
    super(`State file exceeds its ${maxBytes} byte read limit.`);
    this.name = "StateFileReadLimitError";
  }
}

async function readStateFileBytes(
  content: FileContent,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = await readBoundedBytes(content.body, content.sizeBytes, maxBytes);
  if (bytes === null) {
    throw new StateFileReadLimitError(maxBytes);
  }
  return bytes;
}

class SystemStaticStateBackend implements BackofficeStateBackend {
  refreshMetadata(): void {
    // System and static mounts are immutable within this runtime.
  }
  readonly #system: StateMount;
  readonly #static: StateMount;

  constructor(options: { system: StateMount; static: StateMount }) {
    this.#system = options.system;
    this.#static = options.static;
  }

  async readFile(path: string): Promise<string> {
    return await new Response((await this.#getFile(path)).body).text();
  }

  async readFileBytes(
    path: string,
    maxBytes = Number.MAX_SAFE_INTEGER,
  ): Promise<Uint8Array<ArrayBuffer>> {
    return await readStateFileBytes(await this.#getFile(path), maxBytes);
  }

  async writeFile(path: string, _content: string): Promise<void> {
    this.#throwReadOnly("write", path);
  }

  async writeFileBytes(path: string, _content: Uint8Array): Promise<void> {
    this.#throwReadOnly("write", path);
  }

  async appendFile(path: string, _content: string | Uint8Array): Promise<void> {
    this.#throwReadOnly("append", path);
  }

  async exists(path: string): Promise<boolean> {
    if (isStateRoot(path)) {
      return true;
    }
    return (await this.#getEntry(this.#resolvePath(path))) !== null;
  }

  async stat(path: string): Promise<StateStat | null> {
    if (isStateRoot(path)) {
      return { type: "directory", size: 0, mtime: new Date(0) };
    }
    const resolved = this.#resolvePath(path);
    const entry = await this.#getEntry(resolved);
    if (!entry) {
      return null;
    }
    return {
      type: entry.kind,
      size: entry.kind === "file" ? (entry.sizeBytes ?? 0) : 0,
      mtime: entry.updatedAt ? new Date(entry.updatedAt) : new Date(0),
    };
  }

  lstat(path: string): Promise<StateStat | null> {
    return this.stat(path);
  }

  async mkdir(path: string): Promise<void> {
    this.#throwReadOnly("mkdir", path);
  }

  async readdir(path: string): Promise<string[]> {
    return (await this.readdirWithFileTypes(path)).map((entry) => entry.name);
  }

  async readdirWithFileTypes(path: string): Promise<StateDirent[]> {
    if (isStateRoot(path)) {
      return [this.#system.mountPoint, this.#static.mountPoint]
        .map((mountPoint) => ({ name: posix.basename(mountPoint), type: "directory" as const }))
        .sort((left, right) => left.name.localeCompare(right.name));
    }

    const resolved = this.#resolvePath(path);
    const tree = await this.#collectionFor(resolved.kind).getTree();
    const entry = resolved.relativePath
      ? tree.entries.find((candidate) => candidate.path === resolved.relativePath)
      : { kind: "directory" as const };
    if (!entry) {
      throw stateError("ENOENT", "readdir", resolved.absolutePath);
    }
    if (entry.kind !== "directory") {
      throw stateError("ENOTDIR", "readdir", resolved.absolutePath);
    }

    const parentPrefix = resolved.relativePath ? `${resolved.relativePath}/` : "";
    return tree.entries
      .flatMap<StateDirent>((candidate) => {
        if (!candidate.path.startsWith(parentPrefix)) {
          return [];
        }
        const remainder = candidate.path.slice(parentPrefix.length);
        if (!remainder || remainder.includes("/")) {
          return [];
        }
        return [{ name: remainder, type: candidate.kind }];
      })
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  async rm(path: string, _options?: { force?: boolean }): Promise<void> {
    this.#throwReadOnly("rm", path);
  }

  async cp(_src: string, dest: string): Promise<void> {
    this.#throwReadOnly("cp", dest);
  }

  async mv(_src: string, dest: string): Promise<void> {
    this.#throwReadOnly("mv", dest);
  }

  symlink(_target: string, linkPath: string): never {
    this.#throwReadOnly("symlink", linkPath);
  }

  readlink(path: string): never {
    throw stateError("ENOTSUP", "readlink", path);
  }

  async realpath(path: string): Promise<string> {
    if (isStateRoot(path)) {
      return "/";
    }
    const resolved = this.#resolvePath(path);
    if (!(await this.#getEntry(resolved))) {
      throw stateError("ENOENT", "realpath", resolved.absolutePath);
    }
    return resolved.absolutePath;
  }

  resolvePath(base: string, path: string): string {
    const normalizedBase = base.startsWith("/") ? base : posix.join(this.#system.mountPoint, base);
    return posix.resolve(normalizedBase, path);
  }

  async glob(pattern: string): Promise<string[]> {
    const absolutePattern =
      pattern.startsWith("/") || pattern.startsWith("**/")
        ? pattern
        : posix.join(this.#system.mountPoint, pattern);
    const expression = globToRegExp(absolutePattern);
    const [systemTree, staticTree] = await Promise.all([
      patternCanMatchMount(absolutePattern, this.#system.mountPoint)
        ? this.#system.collection.getTree()
        : null,
      patternCanMatchMount(absolutePattern, this.#static.mountPoint)
        ? this.#static.collection.getTree()
        : null,
    ]);
    return [
      this.#system.mountPoint,
      this.#static.mountPoint,
      ...(systemTree?.entries.map((entry) => joinMountPath(this.#system.mountPoint, entry.path)) ??
        []),
      ...(staticTree?.entries.map((entry) => joinMountPath(this.#static.mountPoint, entry.path)) ??
        []),
    ]
      .filter((path) => expression.test(path.replace(/^\/+/, "")))
      .sort();
  }

  async readJson(path: string): Promise<JsonValue> {
    return JSON.parse(await this.readFile(path)) as JsonValue;
  }

  async writeJson(path: string, _value: JsonValue, _options?: { spaces?: number }): Promise<void> {
    this.#throwReadOnly("write", path);
  }

  async applyEdits(edits: StateFileEditOperation[]): Promise<ApplyStateFileEditsResult> {
    this.#throwReadOnly("applyEdits", edits[0]?.path ?? this.#system.mountPoint);
  }

  async searchText(
    path: string,
    query: string,
    options: StateSearchOptions = {},
  ): Promise<StateTextMatch[]> {
    return toStateTextMatches(await this.readFile(path), query, options);
  }

  async searchFiles(
    pattern: string,
    keywords: readonly string[],
    options?: StateFileSearchOptions,
  ): Promise<StateFileSearchPage> {
    const searchMount = async (
      mount: StateMount,
      mountOptions: StateMountSearchOptions | undefined,
      shouldSearch: boolean,
    ): Promise<StateMountSearchPage> => {
      if (!shouldSearch || !patternCanMatchMount(pattern, mount.mountPoint)) {
        return { results: [], hasMore: false };
      }
      const { cursor, ...searchOptions } = mountOptions ?? {};
      const page = await mount.collection.searchFiles(
        stripMountFromPattern(pattern, mount.mountPoint),
        keywords,
        searchOptions,
        cursor,
      );
      return {
        results: groupStateFileSearchMatches(mount.mountPoint, page.matches),
        ...(page.cursor ? { cursor: page.cursor } : {}),
        hasMore: page.hasMore,
      };
    };

    const hasMountSelection = options?.upload !== undefined || options?.static !== undefined;
    const [system, staticFiles] = await Promise.all([
      searchMount(
        this.#system,
        options?.upload,
        !hasMountSelection || options?.upload !== undefined,
      ),
      searchMount(
        this.#static,
        options?.static,
        !hasMountSelection || options?.static !== undefined,
      ),
    ]);
    return { upload: system, static: staticFiles };
  }

  async hashFile(path: string, algorithm: "md5" | "sha1" | "sha256"): Promise<string> {
    return createHash(algorithm)
      .update(await this.readFileBytes(path))
      .digest("hex");
  }

  async #getFile(path: string) {
    const resolved = this.#resolvePath(path);
    if (!resolved.relativePath) {
      throw stateError("EISDIR", "read", resolved.absolutePath);
    }
    const file = await this.#collectionFor(resolved.kind).getFile(resolved.relativePath);
    if (file) {
      return file;
    }
    const entry = await this.#getEntry(resolved);
    if (entry?.kind === "directory") {
      throw stateError("EISDIR", "read", resolved.absolutePath);
    }
    throw stateError("ENOENT", "read", resolved.absolutePath);
  }

  async #getEntry(resolved: ResolvedStatePath): Promise<FileTreeEntry | null> {
    if (!resolved.relativePath) {
      return { kind: "directory", path: "", updatedAt: null, metadata: null };
    }
    const tree = await this.#collectionFor(resolved.kind).getTree();
    return tree.entries.find((entry) => entry.path === resolved.relativePath) ?? null;
  }

  #collectionFor(kind: ResolvedStatePath["kind"]): FileCollection {
    return kind === "upload" ? this.#system.collection : this.#static.collection;
  }

  #resolvePath(path: string): ResolvedStatePath {
    const absolutePath = path.startsWith("/")
      ? posix.resolve("/", path)
      : posix.resolve(this.#system.mountPoint, path);
    const systemRelativePath = relativePathWithinMount(absolutePath, this.#system.mountPoint);
    if (systemRelativePath !== null) {
      return { kind: "upload", absolutePath, relativePath: systemRelativePath };
    }
    const staticRelativePath = relativePathWithinMount(absolutePath, this.#static.mountPoint);
    if (staticRelativePath !== null) {
      return { kind: "static", absolutePath, relativePath: staticRelativePath };
    }
    throw Object.assign(
      new BackofficeOperationError(
        "not_found",
        `State path '${path}' is outside '${this.#system.mountPoint}' and '${this.#static.mountPoint}'.`,
      ),
      { code: "ENOENT" },
    );
  }

  #throwReadOnly(operation: string, path: string): never {
    const absolutePath = path.startsWith("/")
      ? posix.resolve("/", path)
      : posix.resolve(this.#system.mountPoint, path);
    throw stateError("EROFS", operation, absolutePath);
  }
}

class UploadStaticStateBackend implements BackofficeStateBackend {
  refreshMetadata(): void {
    this.#uploadTreePromise = undefined;
    this.#openedShares.clear();
  }
  readonly #upload: UploadStateMount;
  readonly #static: StateMount;
  readonly #shared: SharedFolders | null;
  #uploadTreePromise: Promise<FileTree> | undefined;
  // Each share is opened, and its tree read, once per execution; whether it stands is asked anew.
  readonly #openedShares = new Map<string, Promise<OpenedShare | null>>();

  constructor(options: StateBackendMounts) {
    this.#upload = options.upload;
    this.#static = options.static;
    this.#shared = options.shared;
  }

  async readFile(path: string): Promise<string> {
    const content = await this.#getFile(path);
    return await new Response(content.body).text();
  }

  async readFileBytes(
    path: string,
    maxBytes = Number.MAX_SAFE_INTEGER,
  ): Promise<Uint8Array<ArrayBuffer>> {
    return await readStateFileBytes(await this.#getFile(path), maxBytes);
  }

  async writeFile(path: string, content: string): Promise<void> {
    await this.#writeUploadFile(path, content);
  }

  async writeFileBytes(path: string, content: Uint8Array): Promise<void> {
    await this.#writeUploadFile(path, content);
  }

  async appendFile(path: string, content: string | Uint8Array): Promise<void> {
    const resolved = this.#resolveWritableUploadPath(path, "append");
    const appendedBytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const existingEntry = await this.#getWritableFileEntry(resolved, "append");
    if (existingEntry) {
      const existingFile = await this.#upload.collection.getFile(resolved.relativePath);
      if (!existingFile || existingEntry.contentVersion === undefined) {
        throw new Error(
          `Unable to append '${resolved.absolutePath}': the file changed while reading.`,
        );
      }

      const currentBytes = new Uint8Array(await new Response(existingFile.body).arrayBuffer());
      const nextBytes = new Uint8Array(currentBytes.byteLength + appendedBytes.byteLength);
      nextBytes.set(currentBytes);
      nextBytes.set(appendedBytes, currentBytes.byteLength);
      await this.#writeResolvedUploadFile(resolved, nextBytes, {
        kind: "revision",
        revision: Number(existingEntry.contentVersion),
      });
      return;
    }

    await this.#writeResolvedUploadFile(resolved, appendedBytes, {
      kind: "absent",
    });
  }

  async exists(path: string): Promise<boolean> {
    if (isStateRoot(path)) {
      return true;
    }
    return (await this.#getEntry(this.#resolvePath(path))) !== null;
  }

  async stat(path: string): Promise<StateStat | null> {
    if (isStateRoot(path)) {
      return { type: "directory", size: 0, mtime: new Date(0) };
    }
    const resolved = this.#resolvePath(path);
    const entry = await this.#getEntry(resolved);
    if (!entry) {
      return null;
    }

    return {
      type: entry.kind,
      size: entry.kind === "file" ? (entry.sizeBytes ?? 0) : 0,
      mtime: entry.updatedAt ? new Date(entry.updatedAt) : new Date(0),
    };
  }

  lstat(path: string): Promise<StateStat | null> {
    return this.stat(path);
  }

  async mkdir(path: string): Promise<void> {
    const resolved = this.#resolveWritableUploadPath(path, "mkdir");
    if (!resolved.relativePath) {
      return;
    }

    const tree = await this.#getUploadTree();
    const entriesByPath = new Map(tree.entries.map((entry) => [entry.path, entry]));
    const existing = entriesByPath.get(resolved.relativePath);
    if (existing) {
      throw stateError(existing.kind === "directory" ? "EEXIST" : "ENOTDIR", "mkdir", path);
    }

    const parentPath = posix.dirname(resolved.relativePath);
    const parent = parentPath === "." ? undefined : entriesByPath.get(parentPath);
    if (parentPath !== "." && !parent) {
      throw stateError("ENOENT", "mkdir", path);
    }
    if (parent?.kind === "file") {
      throw stateError("ENOTDIR", "mkdir", path);
    }

    await this.#writeDirectoryMarker(resolved.relativePath);
  }

  async readdir(path: string): Promise<string[]> {
    return (await this.readdirWithFileTypes(path)).map((entry) => entry.name);
  }

  async readdirWithFileTypes(path: string): Promise<StateDirent[]> {
    if (isStateRoot(path)) {
      return this.#mountPoints()
        .map((mountPoint) => ({
          name: posix.basename(mountPoint),
          type: "directory" as const,
        }))
        .sort((left, right) => left.name.localeCompare(right.name));
    }
    const resolved = this.#resolvePath(path);
    if (resolved.kind === "shared" && resolved.name === null) {
      return (await this.#standingShares())
        .map(({ name }) => ({ name, type: "directory" as const }))
        .sort((left, right) => left.name.localeCompare(right.name));
    }
    const tree = await (resolved.kind === "shared"
      ? (await this.#requireShare(resolved, "readdir")).tree()
      : this.#getTree(resolved.kind));
    const entry = resolved.relativePath
      ? tree.entries.find((candidate) => candidate.path === resolved.relativePath)
      : { kind: "directory" as const };
    if (!entry) {
      throw stateError("ENOENT", "readdir", resolved.absolutePath);
    }
    if (entry.kind !== "directory") {
      throw stateError("ENOTDIR", "readdir", resolved.absolutePath);
    }

    const parentPrefix = resolved.relativePath ? `${resolved.relativePath}/` : "";
    return tree.entries
      .flatMap<StateDirent>((candidate) => {
        if (!candidate.path.startsWith(parentPrefix)) {
          return [];
        }
        const remainder = candidate.path.slice(parentPrefix.length);
        if (!remainder || remainder.includes("/")) {
          return [];
        }
        return [{ name: remainder, type: candidate.kind }];
      })
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  async rm(path: string, options?: { force?: boolean }): Promise<void> {
    const resolved = this.#resolveWritableUploadPath(path, "rm");
    if (!resolved.relativePath) {
      throw stateError("EPERM", "rm", resolved.absolutePath);
    }

    if (await this.#tryDeleteUploadKey(this.#toUploadKey(resolved.relativePath))) {
      return;
    }

    const tree = await this.#getUploadTree();
    const entry = tree.entries.find((candidate) => candidate.path === resolved.relativePath);
    if (!entry) {
      if (options?.force) {
        return;
      }
      throw stateError("ENOENT", "rm", resolved.absolutePath);
    }

    if (entry.kind === "file") {
      await this.#deleteUploadKey(this.#toUploadKey(entry.path), options?.force === true);
      return;
    }

    const descendantPrefix = `${entry.path}/`;
    const descendants = tree.entries.filter((candidate) =>
      candidate.path.startsWith(descendantPrefix),
    );
    if (descendants.length > 0) {
      throw stateError("ENOTEMPTY", "rm", resolved.absolutePath);
    }

    if (isDirectoryMarkerEntry(entry)) {
      await this.#deleteUploadKey(
        this.#toUploadKey(`${entry.path}${DIRECTORY_MARKER_SUFFIX}`),
        options?.force === true,
      );
    }
  }

  async cp(src: string, dest: string): Promise<void> {
    const source = this.#resolveWritableUploadPath(src, "cp");
    const destination = this.#resolveWritableUploadPath(dest, "cp");
    await this.#writeResolvedUploadFile(destination, await this.readFileBytes(source.absolutePath));
  }

  async mv(src: string, dest: string): Promise<void> {
    const source = this.#resolveWritableUploadPath(src, "mv");
    const destination = this.#resolveWritableUploadPath(dest, "mv");
    const sourceEntry = await this.#requireUploadFileEntry(source, "mv");
    if (source.absolutePath === destination.absolutePath) {
      return;
    }
    // Upload lets a batch write where the files it deletes were, which a move must not: a file
    // cannot move below itself, nor onto a folder it is the last file of.
    if (destination.absolutePath.startsWith(`${source.absolutePath}/`)) {
      throw stateError("ENOTDIR", "mv", destination.absolutePath);
    }
    if (source.absolutePath.startsWith(`${destination.absolutePath}/`)) {
      throw stateError("EISDIR", "mv", destination.absolutePath);
    }

    const [destinationEntry, content] = await Promise.all([
      this.#getWritableFileEntry(destination, "mv"),
      this.readFileBytes(source.absolutePath),
    ]);
    const preparedUploadId = await this.#prepareUploadFile(
      destination,
      content,
      sourceEntry.contentType ?? inferFileContentType(destination.relativePath),
    );
    const sourceRevision = requireContentRevision(sourceEntry, source.absolutePath, "mv");
    const destinationPrecondition: UploadWritePrecondition = destinationEntry
      ? {
          kind: "revision",
          revision: requireContentRevision(destinationEntry, destination.absolutePath, "mv"),
        }
      : { kind: "absent" };
    const response = await this.#upload.routes("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: preparedUploadId,
            fileKey: this.#toUploadKey(destination.relativePath),
            precondition: destinationPrecondition,
          },
          {
            kind: "delete",
            fileKey: this.#toUploadKey(source.relativePath),
            precondition: { kind: "revision", revision: sourceRevision },
          },
        ],
      },
    });
    requireUploadWrite(response, "mv", destination.absolutePath);
    this.#invalidateUploadTree();
  }

  symlink(_target: string, linkPath: string): never {
    throw stateError("ENOTSUP", "symlink", linkPath);
  }

  readlink(path: string): never {
    throw stateError("ENOTSUP", "readlink", path);
  }

  async realpath(path: string): Promise<string> {
    if (isStateRoot(path)) {
      return "/";
    }
    const resolved = this.#resolvePath(path);
    if (!(await this.#getEntry(resolved))) {
      throw stateError("ENOENT", "realpath", resolved.absolutePath);
    }
    return resolved.absolutePath;
  }

  resolvePath(base: string, path: string): string {
    const normalizedBase = base.startsWith("/") ? base : posix.join(this.#upload.mountPoint, base);
    return posix.resolve(normalizedBase, path);
  }

  async glob(pattern: string): Promise<string[]> {
    const absolutePattern =
      pattern.startsWith("/") || pattern.startsWith("**/")
        ? pattern
        : posix.join(this.#upload.mountPoint, pattern);
    const expression = globToRegExp(absolutePattern);
    const uploadPattern = stripMountFromPattern(absolutePattern, this.#upload.mountPoint);
    const uploadPrefix = getStaticGlobPrefix(uploadPattern);
    const uploadTreePromise = patternCanMatchMount(absolutePattern, this.#upload.mountPoint)
      ? uploadPrefix
        ? listUploadFiles({
            routes: this.#upload.routes,
            glob: uploadPattern,
            maxPages: UPLOAD_TREE_MAX_PAGES,
          }).then((files) => createUploadFileTree(files))
        : this.#getUploadTree()
      : null;
    const [uploadTree, staticTree, sharedPaths] = await Promise.all([
      uploadTreePromise,
      patternCanMatchMount(absolutePattern, this.#static.mountPoint)
        ? this.#static.collection.getTree()
        : null,
      this.#globSharedPaths(absolutePattern),
    ]);

    return [
      ...this.#mountPoints(),
      ...(uploadTree?.entries.map((entry) => this.#toUploadAbsolutePath(entry.path)) ?? []),
      ...(staticTree?.entries.map((entry) => joinMountPath(this.#static.mountPoint, entry.path)) ??
        []),
      ...sharedPaths,
    ]
      .filter((path) => expression.test(path.replace(/^\/+/, "")))
      .sort();
  }

  async readJson(path: string): Promise<JsonValue> {
    return JSON.parse(await this.readFile(path)) as JsonValue;
  }

  async writeJson(path: string, value: JsonValue, options?: { spaces?: number }): Promise<void> {
    const content = JSON.stringify(value, null, options?.spaces ?? 2);
    if (content === undefined) {
      throw new TypeError("State JSON value is not serializable.");
    }
    await this.writeFile(path, content);
  }

  async applyEdits(edits: StateFileEditOperation[]): Promise<ApplyStateFileEditsResult> {
    const uploadEdits: FileEditOperation[] = edits.map((edit) => {
      const resolved = this.#resolveWritableUploadPath(edit.path, "applyEdits");
      if (!resolved.relativePath) {
        throw stateError("EISDIR", "applyEdits", resolved.absolutePath);
      }
      const fileKey = this.#toUploadKey(resolved.relativePath);
      if (edit.kind === "write") {
        return { kind: "write", fileKey, content: edit.content };
      }
      if (edit.kind === "replace") {
        return {
          kind: "replace",
          fileKey,
          search: edit.search,
          replacement: edit.replacement,
          ...(edit.options ? { options: edit.options } : {}),
        };
      }
      return {
        kind: "writeJson",
        fileKey,
        value: edit.value,
        ...(edit.options ? { options: edit.options } : {}),
      };
    });
    const response = await this.#upload.routes("POST", "/files/apply-edits", {
      body: { edits: uploadEdits },
    });
    if (response.type === "error") {
      throw new Error(
        `Unable to apply file edits: ${response.error.message} (${response.error.code}, HTTP ${response.status}).`,
      );
    }
    if (response.type !== "json" || !isSuccessStatus(response.status)) {
      throw new Error(
        `Unable to apply file edits: Upload returned ${response.type}, HTTP ${response.status}.`,
      );
    }
    this.#invalidateUploadTree();
    return {
      totalChanged: response.data.totalChanged,
      edits: response.data.edits.map(({ fileKey, ...edit }) => ({
        ...edit,
        path: this.#toUploadAbsolutePath(fileKey),
      })),
    };
  }

  async searchText(
    path: string,
    query: string,
    options: StateSearchOptions = {},
  ): Promise<StateTextMatch[]> {
    return toStateTextMatches(await this.readFile(path), query, options);
  }

  async searchFiles(
    pattern: string,
    keywords: readonly string[],
    options?: StateFileSearchOptions,
  ): Promise<StateFileSearchPage> {
    const searchMount = async (
      mount: StateMount,
      mountOptions: StateMountSearchOptions | undefined,
      shouldSearch: boolean,
    ): Promise<StateMountSearchPage> => {
      if (!shouldSearch || !patternCanMatchMount(pattern, mount.mountPoint)) {
        return { results: [], hasMore: false };
      }

      const { cursor, ...searchOptions } = mountOptions ?? {};
      const page = await mount.collection.searchFiles(
        stripMountFromPattern(pattern, mount.mountPoint),
        keywords,
        searchOptions,
        cursor,
      );

      return {
        results: groupStateFileSearchMatches(mount.mountPoint, page.matches),
        ...(page.cursor ? { cursor: page.cursor } : {}),
        hasMore: page.hasMore,
      };
    };

    const name = namedShare(pattern);
    if (name !== null && this.#shared) {
      const share = await this.#openShare(name);
      const emptyPage = { results: [], hasMore: false };
      return {
        upload: emptyPage,
        static: emptyPage,
        shared: share
          ? await searchMount(
              { mountPoint: sharedMountPath(name), collection: share.collection },
              options?.shared,
              true,
            )
          : emptyPage,
      };
    }

    const hasMountSelection = options?.upload !== undefined || options?.static !== undefined;
    const [upload, staticFiles] = await Promise.all([
      searchMount(
        this.#upload,
        options?.upload,
        !hasMountSelection || options?.upload !== undefined,
      ),
      searchMount(
        this.#static,
        options?.static,
        !hasMountSelection || options?.static !== undefined,
      ),
    ]);

    return { upload, static: staticFiles };
  }

  async hashFile(path: string, algorithm: "md5" | "sha1" | "sha256"): Promise<string> {
    return createHash(algorithm)
      .update(await this.readFileBytes(path))
      .digest("hex");
  }

  async #getFile(path: string) {
    const resolved = this.#resolvePath(path);
    // Collection roots are implicit directories and cannot be requested as files with an empty path.
    if (!resolved.relativePath) {
      throw stateError("EISDIR", "read", resolved.absolutePath);
    }

    const collection =
      resolved.kind === "shared"
        ? (await this.#requireShare(resolved, "read")).collection
        : this.#collectionFor(resolved.kind);
    const content = await collection.getFile(resolved.relativePath);
    if (content) {
      return content;
    }

    const entry = await this.#getEntry(resolved);
    if (entry?.kind === "directory") {
      throw stateError("EISDIR", "read", resolved.absolutePath);
    }
    throw stateError("ENOENT", "read", resolved.absolutePath);
  }

  async #writeUploadFile(path: string, content: string | Uint8Array): Promise<void> {
    await this.#writeResolvedUploadFile(this.#resolveWritableUploadPath(path, "write"), content);
  }

  /**
   * The file a write replaces; null when there is none. Upload refuses a file below another file
   * or in place of a directory, which `requireUploadWrite` reports.
   */
  async #getWritableFileEntry(
    resolved: ResolvedStatePath,
    operation: string,
  ): Promise<UploadFileEntry | null> {
    if (!resolved.relativePath) {
      throw stateError("EISDIR", operation, resolved.absolutePath);
    }
    return await this.#getUploadFileEntry(resolved.relativePath);
  }

  async #requireUploadFileEntry(
    resolved: ResolvedStatePath,
    operation: string,
  ): Promise<UploadFileEntry> {
    if (!resolved.relativePath) {
      throw stateError("EISDIR", operation, resolved.absolutePath);
    }

    const entry = await this.#getUploadFileEntry(resolved.relativePath);
    if (entry) {
      return entry;
    }

    const resolvedEntry = await this.#getEntry(resolved);
    if (resolvedEntry?.kind === "directory") {
      throw stateError("EISDIR", operation, resolved.absolutePath);
    }
    throw stateError("ENOENT", operation, resolved.absolutePath);
  }

  async #prepareUploadFile(
    destination: ResolvedStatePath,
    content: Uint8Array,
    contentType: string,
  ): Promise<string> {
    const created = await this.#upload.routes("POST", "/uploads", {
      body: {
        fileKey: this.#toUploadKey(destination.relativePath),
        filename: posix.basename(destination.relativePath),
        sizeBytes: content.byteLength,
        contentType,
        publicationMode: "batch",
      },
    });
    if (created.type === "error") {
      throw new Error(
        `Unable to prepare '${destination.absolutePath}': ${created.error.message} (${created.error.code}, HTTP ${created.status}).`,
      );
    }
    if (created.type !== "json") {
      throw new Error(
        `Unable to prepare '${destination.absolutePath}': Upload returned ${created.type}.`,
      );
    }
    const prepared = await this.#upload.routes("PUT", "/uploads/:uploadId/content", {
      pathParams: { uploadId: created.data.uploadId },
      query: { key: created.data.fileKey },
      headers: { "content-type": "application/octet-stream" },
      body: new Blob([Uint8Array.from(content)]).stream(),
    });
    if (prepared.type === "error") {
      throw new Error(
        `Unable to prepare '${destination.absolutePath}': ${prepared.error.message} (${prepared.error.code}, HTTP ${prepared.status}).`,
      );
    }
    if (prepared.type !== "json" || prepared.data.kind !== "prepared") {
      throw new Error(`Unable to prepare '${destination.absolutePath}' as an atomic file write.`);
    }
    return prepared.data.write.uploadId;
  }

  async #writeResolvedUploadFile(
    resolved: ResolvedStatePath,
    content: string | Uint8Array,
    precondition?: UploadWritePrecondition,
  ): Promise<void> {
    if (!resolved.relativePath) {
      throw stateError("EISDIR", "write", resolved.absolutePath);
    }

    const form = new FormData();
    const contentType = inferFileContentType(resolved.relativePath);
    const body = typeof content === "string" ? content : Uint8Array.from(content);
    form.set("fileKey", this.#toUploadKey(resolved.relativePath));
    form.set("filename", posix.basename(resolved.relativePath));
    form.set("file", new Blob([body], { type: contentType }));
    if (precondition) {
      form.set("precondition", JSON.stringify(precondition));
    }
    requireUploadWrite(
      await this.#upload.routes("POST", "/files", { body: form }),
      "write",
      resolved.absolutePath,
    );
    this.#invalidateUploadTree();
  }

  async #writeDirectoryMarker(relativePath: string): Promise<void> {
    const form = new FormData();
    form.set("fileKey", this.#toUploadKey(`${relativePath}${DIRECTORY_MARKER_SUFFIX}`));
    form.set("filename", "dir-marker");
    form.set("metadata", JSON.stringify({ __docsDirectoryMarker: true }));
    form.set("file", new Blob([""], { type: DIRECTORY_MARKER_CONTENT_TYPE }));
    requireUploadWrite(
      await this.#upload.routes("POST", "/files", { body: form }),
      "mkdir",
      this.#toUploadAbsolutePath(relativePath),
    );
    this.#invalidateUploadTree();
  }

  async #tryDeleteUploadKey(key: string): Promise<boolean> {
    const response = await this.#upload.routes("DELETE", "/files/by-key", {
      query: { key },
    });
    this.#invalidateUploadTree();
    if (response.type === "error" && response.error.code === "FILE_NOT_FOUND") {
      return false;
    }
    requireUploadMutation(response, `delete '${key}'`);
    return true;
  }

  async #deleteUploadKey(key: string, force: boolean): Promise<void> {
    const response = await this.#upload.routes("DELETE", "/files/by-key", {
      query: { key },
    });
    if (!(force && response.type === "error" && response.error.code === "FILE_NOT_FOUND")) {
      requireUploadMutation(response, `delete '${key}'`);
    }
    this.#invalidateUploadTree();
  }

  async #getEntry(resolved: ResolvedStatePath | ResolvedSharedPath): Promise<FileTreeEntry | null> {
    const directory: FileTreeEntry = {
      kind: "directory",
      path: "",
      updatedAt: null,
      metadata: null,
    };
    if (resolved.kind === "shared") {
      if (resolved.name === null) {
        return directory;
      }
      const share = await this.#openShare(resolved.name);
      if (!share) {
        return null;
      }
      return resolved.relativePath
        ? ((await share.tree()).entries.find((entry) => entry.path === resolved.relativePath) ??
            null)
        : directory;
    }
    if (!resolved.relativePath) {
      return directory;
    }
    if (resolved.kind === "upload") {
      const file = await this.#getUploadFileEntry(resolved.relativePath);
      if (file) {
        return file;
      }
    }
    const tree = await this.#getTree(resolved.kind);
    return tree.entries.find((entry) => entry.path === resolved.relativePath) ?? null;
  }

  async #getUploadFileEntry(relativePath: string): Promise<UploadFileEntry | null> {
    const response = await this.#upload.routes("GET", "/files/by-key", {
      query: {
        key: this.#toUploadKey(relativePath),
      },
    });
    if (response.type === "error") {
      if (response.error.code === "FILE_NOT_FOUND") {
        return null;
      }
      throw new Error(
        `Unable to inspect '${this.#toUploadAbsolutePath(relativePath)}': ${response.error.message} (${response.error.code}, HTTP ${response.status}).`,
      );
    }
    if (response.type !== "json") {
      throw new Error(
        `Unable to inspect '${this.#toUploadAbsolutePath(relativePath)}': Upload returned ${response.type}.`,
      );
    }
    if (response.data.status === "deleted") {
      return null;
    }
    return {
      kind: "file",
      path: relativePath,
      displayName: response.data.filename,
      sizeBytes: response.data.sizeBytes,
      contentType: response.data.contentType,
      updatedAt: response.data.updatedAt,
      metadata: response.data.metadata,
      contentVersion: String(response.data.revision),
    };
  }

  #getTree(kind: ResolvedStatePath["kind"]): Promise<FileTree> {
    return kind === "upload" ? this.#getUploadTree() : this.#static.collection.getTree();
  }

  #getUploadTree(): Promise<FileTree> {
    return (this.#uploadTreePromise ??= this.#upload.collection.getTree());
  }

  #invalidateUploadTree(): void {
    this.#uploadTreePromise = undefined;
  }

  #collectionFor(kind: ResolvedStatePath["kind"]): FileCollection {
    return kind === "upload" ? this.#upload.collection : this.#static.collection;
  }

  #resolveWritableUploadPath(path: string, operation: string): ResolvedStatePath {
    const resolved = this.#resolvePath(path);
    if (resolved.kind !== "upload") {
      throw stateError("EROFS", operation, resolved.absolutePath);
    }
    return resolved;
  }

  #resolvePath(path: string): ResolvedStatePath | ResolvedSharedPath {
    const absolutePath = path.startsWith("/")
      ? posix.resolve("/", path)
      : posix.resolve(this.#upload.mountPoint, path);

    const uploadRelativePath = relativePathWithinMount(absolutePath, this.#upload.mountPoint);
    if (uploadRelativePath !== null) {
      return { kind: "upload", absolutePath, relativePath: uploadRelativePath };
    }

    const staticRelativePath = relativePathWithinMount(absolutePath, this.#static.mountPoint);
    if (staticRelativePath !== null) {
      return { kind: "static", absolutePath, relativePath: staticRelativePath };
    }

    const sharedRelativePath = this.#shared
      ? relativePathWithinMount(absolutePath, SHARED_MOUNT_POINT)
      : null;
    if (sharedRelativePath !== null) {
      const [name = "", ...rest] = sharedRelativePath.split("/");
      return {
        kind: "shared",
        absolutePath,
        name: name || null,
        relativePath: rest.join("/"),
      };
    }

    const mounts = this.#mountPoints().map((mountPoint) => `'${mountPoint}'`);
    throw Object.assign(
      new Error(
        `State path '${path}' is outside ${mounts.slice(0, -1).join(", ")}${mounts.length > 2 ? "," : ""} and ${mounts.at(-1)}.`,
      ),
      { code: "ENOENT" },
    );
  }

  #mountPoints(): string[] {
    return [
      this.#upload.mountPoint,
      this.#static.mountPoint,
      ...(this.#shared ? [SHARED_MOUNT_POINT] : []),
    ];
  }

  #openShare(name: string): Promise<OpenedShare | null> {
    return this.#standingShare(name, async () => (await this.#shared?.find(name)) ?? null);
  }

  /**
   * The share accepted as `name`, while it stands. Opening it asked the sharing scope; every later
   * use in the execution asks again, so a revocation stops reads already under way.
   */
  async #standingShare(
    name: string,
    folder: () => Promise<SharedFolder | null>,
  ): Promise<OpenedShare | null> {
    const alreadyOpen = this.#openedShares.has(name);
    const opened = await this.#openFolder(name, folder);
    if (!opened || !alreadyOpen) {
      return opened;
    }
    return (await opened.standing()) ? opened : null;
  }

  /** Opens each share once per execution; `folder` finds it unless it is already open. */
  #openFolder(
    name: string,
    folder: () => Promise<SharedFolder | null>,
  ): Promise<OpenedShare | null> {
    let opened = this.#openedShares.get(name);
    if (!opened) {
      opened = (async () => {
        const open = await (await folder())?.open();
        if (!open) {
          return null;
        }
        let tree: Promise<FileTree> | undefined;
        return { ...open, tree: () => (tree ??= open.collection.getTree()) };
      })();
      this.#openedShares.set(name, opened);
    }
    return opened;
  }

  async #requireShare(resolved: ResolvedSharedPath, operation: string) {
    const share = resolved.name === null ? null : await this.#openShare(resolved.name);
    if (!share) {
      throw stateError("ENOENT", operation, resolved.absolutePath);
    }
    return share;
  }

  /** Accepted shares the sharing scope has not revoked. */
  async #standingShares(): Promise<{ name: string; share: OpenedShare }[]> {
    const folders = (await this.#shared?.list()) ?? [];
    const standing = await Promise.all(
      folders.map(async (folder) => {
        const share = await this.#standingShare(folder.name, async () => folder);
        return share && { name: folder.name, share };
      }),
    );
    return standing.filter((entry) => entry !== null);
  }

  /**
   * Shared files match only patterns that start in /shared, so a pattern such as `**` never reads
   * every share, and nothing another scope shares is found by a search that did not ask for it.
   */
  async #globSharedPaths(absolutePattern: string): Promise<string[]> {
    if (!this.#shared || !absolutePattern.startsWith(`${SHARED_MOUNT_POINT}/`)) {
      return [];
    }
    // A wildcard in the share's segment, as in /shared/*/report.pdf, may match any share.
    const named = namedShare(absolutePattern);
    const shares =
      named === null
        ? await this.#standingShares()
        : [{ name: named, share: await this.#openShare(named) }];
    const paths = await Promise.all(
      shares.map(async ({ name, share }) =>
        share
          ? [
              sharedMountPath(name),
              ...(await share.tree()).entries.map((entry) =>
                joinMountPath(sharedMountPath(name), entry.path),
              ),
            ]
          : [],
      ),
    );
    return paths.flat();
  }

  #toUploadKey(relativePath: string): string {
    return relativePath;
  }

  #toUploadAbsolutePath(relativePath: string): string {
    return joinMountPath(this.#upload.mountPoint, relativePath);
  }
}

const isStateRoot = (path: string): boolean =>
  path.startsWith("/") && posix.resolve("/", path) === "/";

const relativePathWithinMount = (path: string, mountPoint: string): string | null => {
  if (path === mountPoint) {
    return "";
  }
  return path.startsWith(`${mountPoint}/`) ? path.slice(mountPoint.length + 1) : null;
};

const joinMountPath = (mountPoint: string, relativePath: string): string =>
  relativePath ? `${mountPoint}/${relativePath}` : mountPoint;

const isDirectoryMarkerEntry = (entry: FileTreeEntry): boolean =>
  entry.kind === "directory" && entry.metadata?.__docsDirectoryMarker === true;

/** POSIX codes stay on the error because the shell file system branches on them. */
const STATE_ERROR_KIND = {
  ENOENT: "not_found",
  EEXIST: "conflict",
  ENOTEMPTY: "conflict",
  EISDIR: "invalid_request",
  ENOTDIR: "invalid_request",
  ENOTSUP: "invalid_request",
  EPERM: "invalid_request",
  EROFS: "invalid_request",
} as const satisfies Record<string, BackofficeOperationErrorKind>;

function stateError(
  code: keyof typeof STATE_ERROR_KIND,
  operation: string,
  path: string,
): BackofficeOperationError {
  return Object.assign(
    new BackofficeOperationError(STATE_ERROR_KIND[code], `${code}: ${operation} '${path}'`),
    { code },
  );
}

const requireContentRevision = (
  entry: UploadFileEntry,
  path: string,
  operation: string,
): number => {
  if (entry.contentVersion === undefined) {
    throw new Error(`Unable to ${operation} '${path}': Upload omitted the file revision.`);
  }
  return Number(entry.contentVersion);
};

// A body without a Fragno error code, such as an empty 5xx, still failed.
const requireUploadMutation = (
  response:
    | { type: "error"; error: { message: string; code: string }; status: number }
    | { type: string; status: number },
  operation: string,
): void => {
  if (response.type === "error" && "error" in response) {
    throw new Error(
      `Unable to ${operation}: ${response.error.message} (${response.error.code}, HTTP ${response.status}).`,
    );
  }
  if (response.type !== "json" || !isSuccessStatus(response.status)) {
    throw new Error(
      `Unable to ${operation}: Upload returned ${response.type}, HTTP ${response.status}.`,
    );
  }
};

/** A write's failure; one Upload refuses for the file's place carries its POSIX code. */
const requireUploadWrite = (
  response: Parameters<typeof requireUploadMutation>[0],
  operation: string,
  path: string,
): void => {
  if (response.type === "error" && "error" in response) {
    if (response.error.code === "FILE_PARENT_IS_FILE") {
      throw stateError("ENOTDIR", operation, path);
    }
    if (response.error.code === "FILE_HAS_CHILDREN") {
      throw stateError("EISDIR", operation, path);
    }
  }
  requireUploadMutation(response, `${operation} '${path}'`);
};

const sharedMountPath = (name: string): string => `${SHARED_MOUNT_POINT}/${name}`;

/** The share a search pattern names, as in /shared/<name>/**; null for other patterns. */
const namedShare = (pattern: string): string | null => {
  const sharedRelativePath = relativePathWithinMount(pattern, SHARED_MOUNT_POINT);
  const name = sharedRelativePath?.split("/")[0];
  return name && !/[*?[\]{}]/u.test(name) ? name : null;
};

const patternCanMatchMount = (pattern: string, mountPoint: string): boolean =>
  !pattern.startsWith("/") || pattern === mountPoint || pattern.startsWith(`${mountPoint}/`);

const stripMountFromPattern = (pattern: string, mountPoint: string): string => {
  if (!pattern.startsWith("/")) {
    return pattern;
  }
  if (pattern === mountPoint) {
    return "";
  }
  return pattern.slice(mountPoint.length + 1);
};

const groupStateFileSearchMatches = (
  mountPoint: string,
  matches: readonly FileSearchMatch[],
): StateFileSearchResult[] => {
  const matchesByPath = new Map<string, StateTextMatch[]>();

  for (const match of matches) {
    const path = joinMountPath(mountPoint, match.path);
    matchesByPath.set(path, [
      ...(matchesByPath.get(path) ?? []),
      {
        line: match.line,
        column: match.column,
        match: match.text,
        lineText: match.lineText,
        ...(match.contextBefore.length > 0 ? { beforeLines: [...match.contextBefore] } : {}),
        ...(match.contextAfter.length > 0 ? { afterLines: [...match.contextAfter] } : {}),
      },
    ]);
  }

  return [...matchesByPath].map(([path, pathMatches]) => ({
    path,
    matches: pathMatches,
  }));
};

const toStateTextMatches = (
  content: string,
  query: string,
  options: StateSearchOptions,
): StateTextMatch[] => {
  return searchStateContent("", content, query, options).map((match) => ({
    line: match.line,
    column: match.column,
    match: match.text,
    lineText: match.lineText,
    ...(match.contextBefore.length > 0 ? { beforeLines: [...match.contextBefore] } : {}),
    ...(match.contextAfter.length > 0 ? { afterLines: [...match.contextAfter] } : {}),
  }));
};

const searchStateContent = (
  path: string,
  content: string,
  query: string,
  options: StateSearchOptions,
): FileSearchMatch[] => {
  if (!options.regex) {
    const lines = content.split(/\r?\n/);
    return searchTextContent(path, content, [query], options).map((match) => ({
      ...match,
      lineText: lines[match.line - 1] ?? "",
    }));
  }

  const maxMatches = Math.max(0, options.maxMatches ?? 50);
  if (!query || maxMatches === 0) {
    return [];
  }

  const source = options.wholeWord ? `\\b(?:${query})\\b` : query;
  const expression = new RegExp(source, `g${options.caseSensitive ? "" : "i"}`);
  const lines = content.split(/\r?\n/);
  const lineStarts = getTextLineStarts(content);

  const matches: FileSearchMatch[] = [];
  for (const match of content.matchAll(expression)) {
    if (matches.length >= maxMatches) {
      break;
    }
    const startOffset = match.index;
    const matchedLineIndex = findTextLineIndex(lineStarts, startOffset);
    const lineIndex = typeof matchedLineIndex === "number" ? matchedLineIndex : 0;
    const contextBefore = Math.max(
      0,
      typeof options.contextBefore === "number" ? options.contextBefore : 0,
    );
    const contextAfter = Math.max(
      0,
      typeof options.contextAfter === "number" ? options.contextAfter : 0,
    );
    matches.push({
      path,
      line: lineIndex + 1,
      column: startOffset - (lineStarts[lineIndex] ?? 0) + 1,
      text: match[0],
      lineText: lines[lineIndex] ?? "",
      contextBefore: lines.slice(Math.max(0, lineIndex - contextBefore), lineIndex),
      contextAfter: lines.slice(lineIndex + 1, lineIndex + 1 + contextAfter),
    });
  }
  return matches;
};
