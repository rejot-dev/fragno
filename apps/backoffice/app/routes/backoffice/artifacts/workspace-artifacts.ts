import { workspacePath } from "@leyway/api/v0/shared/file-system";

import { artifactKind } from "@/artifacts/kinds";
import { isSitePath } from "@/artifacts/sites/site-path";
import {
  createUploadFileTree,
  type UploadFileTreeRecord,
} from "@/file-collection/create-upload-file-tree";
import type { FileTreeEntry } from "@/file-collection/file-collection";

/**
 * A file or site of the workspace, with when it was created and last changed, in milliseconds
 * since the epoch.
 */
type WorkspaceArtifact = { path: string; createdAt: number; editedAt: number };

export type WorkspaceArtifacts = {
  pages: WorkspaceArtifact[];
  sites: WorkspaceArtifact[];
};

/** The pages and sites among a workspace's files, sorted by path. */
export function workspaceArtifacts(
  files: readonly (UploadFileTreeRecord & { createdAt?: string | Date })[],
): WorkspaceArtifacts {
  // The file tree keeps only when entries changed, so creation times come from the records.
  const createdAtByPath = new Map(
    files.map((file) => [file.fileKey, file.createdAt === undefined ? 0 : timeOf(file.createdAt)]),
  );
  const pages: WorkspaceArtifact[] = [];
  // A site changed when any of its files last did, and was created with its first file.
  const siteEditedAt = new Map<string, number>();
  const siteCreatedAt = new Map<string, number>();
  for (const entry of createUploadFileTree(files).entries) {
    const path = workspacePath(entry.path);
    const site = containingSite(entry);
    const createdAt = createdAtByPath.get(entry.path) ?? 0;
    if (site !== null) {
      siteEditedAt.set(site, Math.max(siteEditedAt.get(site) ?? 0, editedAt(entry)));
      if (entry.kind === "file") {
        siteCreatedAt.set(
          site,
          Math.min(siteCreatedAt.get(site) ?? Number.POSITIVE_INFINITY, createdAt),
        );
      }
    }
    if (entry.kind === "directory") {
      continue;
    }
    if (artifactKind(path) === "page") {
      pages.push({ path, createdAt, editedAt: editedAt(entry) });
    }
  }
  return {
    pages,
    sites: Array.from(siteEditedAt, ([path, editedAt]) => ({
      path,
      // A site of folders alone has no file to date it.
      createdAt: siteCreatedAt.get(path) ?? 0,
      editedAt,
    })),
  };
}

/** The site the entry is, or is in. Sites cannot nest, so the first `.site` folder names it. */
function containingSite(entry: FileTreeEntry): string | null {
  const folder = entry.kind === "directory" ? `${entry.path}/` : entry.path;
  const end = folder.indexOf(".site/");
  if (end === -1) {
    return null;
  }
  const path = workspacePath(folder.slice(0, end + ".site".length));
  return isSitePath(path) ? path : null;
}

/** Folders that only their files imply have no time of their own. */
function editedAt(entry: FileTreeEntry): number {
  return entry.updatedAt === null ? 0 : Date.parse(entry.updatedAt);
}

function timeOf(value: string | Date): number {
  return new Date(value).getTime();
}
