import { workspacePath } from "@leyway/api/v0/shared/file-system";

import { artifactKind } from "@/artifacts/kinds";
import { isSitePath } from "@/artifacts/sites/site-path";
import {
  createUploadFileTree,
  type UploadFileTreeRecord,
} from "@/file-collection/create-upload-file-tree";
import type { FileTreeEntry } from "@/file-collection/file-collection";

/** A file or site of the workspace, with when it last changed, in milliseconds since the epoch. */
type WorkspaceArtifact = { path: string; editedAt: number };

export type WorkspaceArtifacts = {
  pages: WorkspaceArtifact[];
  sites: WorkspaceArtifact[];
  workflows: WorkspaceArtifact[];
};

/** The pages, sites, and workflows among a workspace's files, sorted by path. */
export function workspaceArtifacts(files: readonly UploadFileTreeRecord[]): WorkspaceArtifacts {
  const pages: WorkspaceArtifact[] = [];
  const workflows: WorkspaceArtifact[] = [];
  // A site changed when any of its files last did.
  const siteEditedAt = new Map<string, number>();
  for (const entry of createUploadFileTree(files).entries) {
    const path = workspacePath(entry.path);
    const site = containingSite(entry);
    if (site !== null) {
      siteEditedAt.set(site, Math.max(siteEditedAt.get(site) ?? 0, editedAt(entry)));
    }
    if (entry.kind === "directory") {
      continue;
    }
    switch (artifactKind(path)) {
      case "page":
        pages.push({ path, editedAt: editedAt(entry) });
        break;
      case "workflow":
        workflows.push({ path, editedAt: editedAt(entry) });
        break;
      case null:
        break;
    }
  }
  return {
    pages,
    sites: Array.from(siteEditedAt, ([path, editedAt]) => ({ path, editedAt })),
    workflows,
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
