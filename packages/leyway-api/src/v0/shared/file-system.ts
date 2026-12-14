/**
 * A scope's file system joins several stores, each mounted at its own root, and paths name files
 * by root, such as `/workspace/reports/q3.csv`. This module is the one place the file system's
 * well-known paths are named: its roots, and the paths in them the system gives a meaning.
 */
export const FILE_ROOTS = {
  /** The scope's own files, which people and agents edit. The System scope has none. */
  workspace: "/workspace",
  /** Read-only files Leyway ships: guidance, skills, codemode declarations, and automations. */
  static: "/static",
  /** The System scope's own files, in place of a workspace. */
  system: "/system",
  /** What other scopes share with this one, read-only, one folder per share: `/shared/<name>/`. */
  shared: "/shared",
} as const;

export type FileRoot = keyof typeof FILE_ROOTS;

/** Paths in a workspace the system reads or writes. */
export const WORKSPACE_PATHS = {
  /** Instructions every agent of the scope is given with its system prompt. */
  instructions: `${FILE_ROOTS.workspace}/AGENTS.md`,
  /** Where relative automation script paths resolve. */
  automations: `${FILE_ROOTS.workspace}/automations`,
  /** Cached builds of pages, sites, and JavaScript modules, each at its source's path below it. */
  builds: `${FILE_ROOTS.workspace}/.build`,
  /** Files agents keep for themselves, one folder per agent, such as outputs too long to show. */
  agents: `${FILE_ROOTS.workspace}/.pi`,
  /** Files people upload to agents and to generated interfaces. */
  uploads: `${FILE_ROOTS.workspace}/uploads`,
  /**
   * Installations used to be recorded in this file. Backoffice now keeps installation records
   * itself and only reads the file to import them with `packages.importLegacy`, which deletes it.
   */
  marketplaceLock: `${FILE_ROOTS.workspace}/marketplace-lock.json`,
} as const;

/** Where agents find a workspace's skills: in `skills` folders at any depth. */
export const WORKSPACE_SKILL_FOLDERS_GLOB = `${FILE_ROOTS.workspace}/**/skills`;

const CODEMODE_DECLARATIONS = `${FILE_ROOTS.static}/codemode`;

/** Paths in `/static`, which Backoffice's `content/static` folder holds at the same paths. */
export const STATIC_PATHS = {
  /** Built-in skills, one folder with a `SKILL.md` each. */
  skills: `${FILE_ROOTS.static}/skills`,
  /** Automations every scope can start. */
  automations: `${FILE_ROOTS.static}/automations`,
  /** The commands the terminal offers. */
  terminalSpec: `${FILE_ROOTS.static}/terminal/terminal-spec.json`,
  /** Declarations of what codemode programs can call. */
  codemode: {
    root: CODEMODE_DECLARATIONS,
    system: `${CODEMODE_DECLARATIONS}/system.d.ts`,
    workflowAuthoring: `${CODEMODE_DECLARATIONS}/workflow-authoring.d.ts`,
    ui: `${CODEMODE_DECLARATIONS}/ui.d.ts`,
    uiCatalog: `${CODEMODE_DECLARATIONS}/ui-catalog.d.ts`,
    page: `${CODEMODE_DECLARATIONS}/page.d.ts`,
    pageSchema: `${CODEMODE_DECLARATIONS}/page-schema.d.ts`,
    /** One `<provider>.d.ts` per provider namespace, such as `state.d.ts`. */
    providers: `${CODEMODE_DECLARATIONS}/providers`,
  },
} as const;

/** Paths in the System scope's `/system`. */
export const SYSTEM_PATHS = {
  /** Automations only the System scope runs. */
  automations: `${FILE_ROOTS.system}/automations`,
} as const;

/**
 * Upload stores files, not folders, so an empty workspace folder is kept as a file with this name
 * inside it, which listings leave out.
 */
export const DIRECTORY_MARKER_NAME = ".fragno/dir-marker";

/** Where an agent keeps the whole output of a task that is too long to show. */
export function agentTaskOutputPath(agentName: string, taskId: string): string {
  return `${WORKSPACE_PATHS.agents}/${agentName}/outputs/${taskId}.txt`;
}

/**
 * Where the chat uploads the files of messages to `agentName`, each in a folder of its own: the key
 * of a workspace file, or of a blob, as blobs use the same keys.
 */
export function agentAttachmentsKeyPrefix(agentName: string): string {
  return `${workspaceFileKey(WORKSPACE_PATHS.uploads)}/agents/${agentName}/`;
}

/** Where a workflow run's generated interfaces upload files; it alone identifies their uploads. */
export function runUploadsKeyPrefix(instanceId: string): string {
  return `${workspaceFileKey(WORKSPACE_PATHS.uploads)}/${encodeURIComponent(instanceId)}/`;
}

/**
 * The path below a folder, such as `reports/q3.csv` for `/workspace/reports/q3.csv` below
 * `/workspace`, "" for the folder itself, or null for a path outside it. Folders match whole
 * segments, so `/workspaces` is outside `/workspace`.
 */
export function pathBelow(folder: string, path: string): string | null {
  if (path === folder) {
    return "";
  }
  return path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : null;
}

/** The path below a root, as `pathBelow` reads it. */
export function pathBelowRoot(root: FileRoot, path: string): string | null {
  return pathBelow(FILE_ROOTS[root], path);
}

/**
 * Whether a path below a root is normalized: no empty, `.`, or `..` segments, which would name
 * another file, and no backslashes or control characters, which path normalizers read as
 * separators or which end a path early.
 */
export function isNormalizedPath(relativePath: string): boolean {
  return (
    !/[\\\p{Cc}]/u.test(relativePath) &&
    relativePath
      .split("/")
      .every((segment) => segment !== "" && segment !== "." && segment !== "..")
  );
}

/** Whether `path` names a file or folder inside `root` by a normalized path. */
export function isNormalizedPathIn(root: FileRoot, path: string): boolean {
  const below = pathBelowRoot(root, path);
  return below !== null && isNormalizedPath(below);
}

/** A workspace file's key in the scope's Upload store: its path below `/workspace`. */
export function workspaceFileKey(path: string): string {
  const key = pathBelowRoot("workspace", path);
  if (key === null) {
    throw new Error(`${path} is not in ${FILE_ROOTS.workspace}.`);
  }
  return key;
}

/** The path of the workspace file Upload stores under `fileKey`. */
export function workspacePath(fileKey: string): string {
  return `${FILE_ROOTS.workspace}/${fileKey}`;
}
