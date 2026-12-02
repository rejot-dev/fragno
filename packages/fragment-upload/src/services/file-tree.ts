import type { UploadMutationUnitOfWork } from "./context";
import { UploadServiceError } from "./errors";
import type { FileRow } from "./file-publication";

// The parents a request's writes read, deduplicated, at most this many characters. Keys are short
// and shallow, but a batch of thousands of deep, distinct ones would otherwise make the lookup huge.
const MAX_PARENT_KEY_CHARACTERS = 4 * 1024 * 1024;

/**
 * A write's publications and deletions, with the parents of what it publishes. File keys are
 * paths, so a write must leave no file below another: a file's key is never the parent of
 * another's. Writes check this as they commit; two concurrent writes, one of a key and one below
 * it, can both commit, since a key range has no row to guard.
 */
export type FileTreeChange = {
  published: string[];
  deleted: string[];
  parents: string[];
};

/** What `findFileTree` read: the files the published keys sit below, then each one's children. */
export type FileTreeReads = [parents: FileRow[], ...children: FileRow[][]];

/** The keys `fileKey` sits below: `a` and `a/b` for `a/b/c`. */
function parentKeys(fileKey: string): string[] {
  const parents: string[] = [];
  for (let index = fileKey.indexOf("/"); index !== -1; index = fileKey.indexOf("/", index + 1)) {
    parents.push(fileKey.slice(0, index));
  }
  return parents;
}

/** Plans the change of a write of valid keys; one with too many parents to read is refused. */
export function planFileTree(published: string[], deleted: string[]): FileTreeChange {
  const parents = new Set<string>();
  let characters = 0;
  for (const fileKey of published) {
    for (const parent of parentKeys(fileKey)) {
      if (parents.has(parent)) {
        continue;
      }
      characters += parent.length;
      if (characters > MAX_PARENT_KEY_CHARACTERS) {
        throw new UploadServiceError(
          "INVALID_REQUEST",
          "The request writes too many distinct folders; split it into smaller ones.",
        );
      }
      parents.add(parent);
    }
  }
  return { published, deleted, parents: [...parents] };
}

/** Reads, in a write's retrieval, what `assertFileTree` needs; its results come after the others. */
export function findFileTree(uow: UploadMutationUnitOfWork, change: FileTreeChange): void {
  uow.find("file", (b) => b.whereIndex("idx_file_key", (eb) => eb("key", "in", change.parents)));
  for (const fileKey of change.published) {
    const prefix = `${fileKey}/`;
    // A child the change deletes does not count, so one more than those shows whether one stays.
    // Files are ready or deleted. Asked for `status = "ready"`, SQLite reads every ready file
    // through the status index; `!=` cannot use an index, so the key range leads.
    const deletedChildren = change.deleted.filter((key) => key.startsWith(prefix)).length;
    uow.find("file", (b) =>
      b
        .whereIndex("idx_file_key_status", (eb) =>
          eb.and(eb("key", "starts with", prefix), eb("status", "!=", "deleted")),
        )
        .orderByIndex("idx_file_key_status", "asc")
        .pageSize(deletedChildren + 1),
    );
  }
}

/** Refuses a change that would leave a file below another, from what `findFileTree` read for it. */
export function assertFileTree(change: FileTreeChange, [parents, ...children]: FileTreeReads) {
  const published = new Set(change.published);
  const deleted = new Set(change.deleted);
  // A key one of the published keys sits below.
  const publishedParents = new Set(change.parents);
  const readyParents = new Set(
    parents.filter((file) => file.status === "ready" && !deleted.has(file.key)).map((f) => f.key),
  );
  change.published.forEach((fileKey, index) => {
    const parentFile = parentKeys(fileKey).find(
      (parentKey) => published.has(parentKey) || readyParents.has(parentKey),
    );
    if (parentFile !== undefined) {
      throw new UploadServiceError(
        "FILE_PARENT_IS_FILE",
        `'${fileKey}' cannot be written below the file '${parentFile}'.`,
        { fileKey },
      );
    }
    if (children[index].some((child) => !deleted.has(child.key)) || publishedParents.has(fileKey)) {
      throw new UploadServiceError(
        "FILE_HAS_CHILDREN",
        `'${fileKey}' cannot be written: files sit below it.`,
        { fileKey },
      );
    }
  });
}
