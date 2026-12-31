// Large files kept outside /workspace, written from bytes a run holds or uploaded and downloaded through presigned storage URLs. Read to store or share a file too large for the workspace, such as one an integration downloaded.
type BlobsCodemodeProvider = {
  /**
   * Start storing a large file as a blob of this scope. Blobs are kept apart from /workspace files: state.* does not see them and their bytes never pass through Backoffice. Whoever holds the file PUTs its bytes to `url` with `headers` before `expiresAt`: the URL works from sandboxes, and can be given to people and services outside Backoffice. When the file is on the user's computer, give them that command with the URL and their file filled in, for example `curl -sS --fail-with-body -X PUT -H "Content-Type: $contentType" -T file "$url"`. Then call blobs.completeUpload. The size need not be known in advance; a blob may be at most 5363466240 bytes. Creating another upload for the same key replaces an unfinished one, and completing it replaces the existing blob.
   * Requires `upload.modify`.
   * @remarks Can overwrite, delete, or stop things.
   */
  createUpload(input: BlobsCreateUploadInput): Promise<BlobsCreateUploadOutput>;
  /**
   * Finish an upload after its bytes were PUT, and return the stored blob with its size. It fails when storage holds no bytes for the upload yet.
   * Requires `upload.modify`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  completeUpload(input: BlobsCompleteUploadInput): Promise<BlobsCompleteUploadOutput>;
  /**
   * Store bytes you hold as a blob of this scope, such as a file an integration request downloaded, and return the blob. It replaces the blob at the key. A blob written this way holds at most 8388608 bytes; store a larger file with blobs.createUpload.
   * Requires `upload.modify`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  write(input: BlobsWriteInput): Promise<BlobsWriteOutput>;
  /**
   * Get a blob's metadata by key, or null when the scope has no such blob.
   * Requires `upload.read`.
   * @remarks Read-only.
   */
  get(input: BlobsGetInput): Promise<BlobsGetOutput>;
  /**
   * List this scope's blobs by key, optionally only those whose key starts with prefix. A prefix starting /shared/<name>/ lists the blobs of that accepted share instead.
   * Requires `upload.read`.
   * @remarks Read-only.
   */
  list(input: BlobsListInput): Promise<BlobsListOutput>;
  /**
   * Create a temporary URL that reads a blob straight from storage without credentials. It works from sandboxes, browsers, and services outside Backoffice. Anyone holding the URL can read the blob until it expires. The URL ends in the blob's name, so browsers save the file under it; browsers show some types, such as videos and PDFs, in a tab.
   * Requires `upload.read`.
   * @remarks Writes without overwriting or deleting.
   */
  createDownloadUrl(input: BlobsCreateDownloadUrlInput): Promise<BlobsCreateDownloadUrlOutput>;
  /**
   * Read up to 1048576 bytes of a blob from byte `offset`, without downloading the rest, to look inside large files in place. For example, a zip archive lists its entries at its end: read its last 64 KiB to find the central directory, then read only the entries needed. It returns fewer bytes when the blob ends sooner, and fails for an offset at or past the end; blobs.get gives the blob's size. It fails rather than return bytes other than the blob's, such as when its upload URL overwrote it after completion.
   * Requires `upload.read`.
   * @remarks Read-only.
   */
  read(input: BlobsReadInput): Promise<BlobsReadOutput>;
  /**
   * Delete a blob and its stored bytes.
   * Requires `upload.modify`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  delete(input: BlobsDeleteInput): Promise<void>;
};
declare const blobs: BlobsCodemodeProvider;

type BlobsCreateUploadInput = {
  /** The blob's key. A scope's own blob has a key like recordings/2026-10-26.mp4: segments joined by slashes, none empty, '.' or '..'. A blob another scope shares has a key that starts /shared/<name>/, such as /shared/client1-calls/monday.wav: give it whole, leading slash included. Shared blobs are read-only. */
  key: string;
  contentType?: string;
};
type BlobsCreateUploadOutput = {
  /** Pass to blobs.completeUpload once the bytes are stored. */
  uploadId: string;
  key: string;
  /** Presigned storage URL that accepts one PUT of the blob's bytes, from sandboxes or anywhere else. */
  url: string;
  /** Headers the PUT must send unchanged, as they are part of the signature. */
  headers: {
    [key: string]: string;
  };
  /** The URL accepts no PUT started after this time. An upload not completed within an hour after it is discarded. */
  expiresAt: string;
};
type BlobsCompleteUploadInput = {
  uploadId: string;
};
type BlobsCompleteUploadOutput = {
  key: string;
  sizeBytes: number;
  contentType: string;
  /** Storage's tag for the blob's bytes; it changes whenever they do, so equal tags mean the same upload's bytes. */
  etag: string;
};
type BlobsWriteInput = {
  /** The blob's key. A scope's own blob has a key like recordings/2026-10-26.mp4: segments joined by slashes, none empty, '.' or '..'. A blob another scope shares has a key that starts /shared/<name>/, such as /shared/client1-calls/monday.wav: give it whole, leading slash included. Shared blobs are read-only. */
  key: string;
  contentType?: string;
  content: Uint8Array;
};
type BlobsWriteOutput = {
  key: string;
  sizeBytes: number;
  contentType: string;
  /** Storage's tag for the blob's bytes; it changes whenever they do, so equal tags mean the same upload's bytes. */
  etag: string;
};
type BlobsGetInput = {
  /** The blob's key. A scope's own blob has a key like recordings/2026-10-26.mp4: segments joined by slashes, none empty, '.' or '..'. A blob another scope shares has a key that starts /shared/<name>/, such as /shared/client1-calls/monday.wav: give it whole, leading slash included. Shared blobs are read-only. */
  key: string;
};
type BlobsGetOutput = {
  key: string;
  sizeBytes: number;
  contentType: string;
  /** Storage's tag for the blob's bytes; it changes whenever they do, so equal tags mean the same upload's bytes. */
  etag: string;
} | null;
type BlobsListInput = {
  prefix?: string;
  cursor?: string;
};
type BlobsListOutput = {
  blobs: {
    key: string;
    sizeBytes: number;
    contentType: string;
    /** Storage's tag for the blob's bytes; it changes whenever they do, so equal tags mean the same upload's bytes. */
    etag: string;
  }[];
  /** Pass to blobs.list for the next page; null at the end. */
  cursor: string | null;
};
type BlobsCreateDownloadUrlInput = {
  /** The blob's key. A scope's own blob has a key like recordings/2026-10-26.mp4: segments joined by slashes, none empty, '.' or '..'. A blob another scope shares has a key that starts /shared/<name>/, such as /shared/client1-calls/monday.wav: give it whole, leading slash included. Shared blobs are read-only. */
  key: string;
};
type BlobsCreateDownloadUrlOutput = {
  /** Presigned storage URL; a GET returns the blob's bytes. */
  url: string;
  /** ISO 8601 datetime string. */
  expiresAt: string;
};
type BlobsReadInput = {
  /** The blob's key. A scope's own blob has a key like recordings/2026-10-26.mp4: segments joined by slashes, none empty, '.' or '..'. A blob another scope shares has a key that starts /shared/<name>/, such as /shared/client1-calls/monday.wav: give it whole, leading slash included. Shared blobs are read-only. */
  key: string;
  offset: number;
  length: number;
};
type BlobsReadOutput = {
  content: Uint8Array;
  /** The tag of the bytes read; it changes when the blob is replaced. */
  etag: string;
};
type BlobsDeleteInput = {
  /** The blob's key. A scope's own blob has a key like recordings/2026-10-26.mp4: segments joined by slashes, none empty, '.' or '..'. A blob another scope shares has a key that starts /shared/<name>/, such as /shared/client1-calls/monday.wav: give it whole, leading slash included. Shared blobs are read-only. */
  key: string;
};
