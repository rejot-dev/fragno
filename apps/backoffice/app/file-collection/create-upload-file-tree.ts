import { DIRECTORY_MARKER_NAME } from "@leyway/api/v0/shared/file-system";

import { createFileTree } from "./create-file-tree";
import type { FileTree, FileTreeEntry } from "./file-collection";

export type UploadFileTreeRecord = {
  fileKey: string;
  filename: string;
  sizeBytes: number;
  contentType: string;
  checksum?: { algo: "sha256" | "md5"; value: string } | null;
  metadata?: Record<string, unknown> | null;
  updatedAt?: string | Date | null;
  status?: string;
  deletedAt?: string | Date | null;
};

export type UploadFileTreeOptions = {
  prefix?: string;
};

export function createUploadFileTree(
  records: readonly UploadFileTreeRecord[],
  options: UploadFileTreeOptions = {},
): FileTree {
  return createFileTree(createUploadFileTreeEntries(records, options));
}

export function createUploadFileTreeEntries(
  records: readonly UploadFileTreeRecord[],
  options: UploadFileTreeOptions,
): FileTreeEntry[] {
  const prefix = normalizeFileCollectionPrefix(options.prefix);
  const entries: FileTreeEntry[] = [];

  for (const record of records) {
    if ((record.status !== undefined && record.status !== "ready") || record.deletedAt) {
      continue;
    }
    if (!record.fileKey.startsWith(prefix)) {
      continue;
    }

    const path = record.fileKey.slice(prefix.length);

    if (isUploadDirectoryMarker(record)) {
      const directory = path.slice(0, -`/${DIRECTORY_MARKER_NAME}`.length);
      // The prefix's own folder is the tree's implicit root.
      if (!directory) {
        continue;
      }
      entries.push({
        kind: "directory",
        path: directory,
        updatedAt: serializeDate(record.updatedAt),
        metadata: record.metadata ?? null,
      });
      continue;
    }

    entries.push({
      kind: "file",
      path,
      displayName: record.filename,
      sizeBytes: record.sizeBytes,
      contentType: record.contentType,
      updatedAt: serializeDate(record.updatedAt),
      metadata: record.metadata ?? null,
      ...(record.checksum
        ? { contentVersion: `${record.checksum.algo}:${record.checksum.value}` }
        : {}),
    });
  }

  return entries;
}

export function normalizeFileCollectionPrefix(prefix: string | undefined): string {
  if (!prefix || prefix.endsWith("/")) {
    return prefix ?? "";
  }
  return `${prefix}/`;
}

function serializeDate(value: string | Date | null | undefined): string | null {
  return value instanceof Date ? value.toISOString() : (value ?? null);
}

export const UPLOAD_DIRECTORY_MARKER_CONTENT_TYPE = "application/x.fragno-directory-marker";

/** Recognizes persisted directory markers so upload consumers never present them as user files. */
export function isUploadDirectoryMarker(
  record: Pick<UploadFileTreeRecord, "fileKey" | "contentType" | "metadata">,
): boolean {
  if (!record.fileKey.endsWith(`/${DIRECTORY_MARKER_NAME}`)) {
    return false;
  }

  return (
    record.contentType === UPLOAD_DIRECTORY_MARKER_CONTENT_TYPE ||
    record.metadata?.__docsDirectoryMarker === true
  );
}
