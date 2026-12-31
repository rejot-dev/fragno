import { z } from "zod";

import type { BackofficeApiOperation } from "../api";
import { ACTION_HINTS } from "./shared/action-hints";
import { base64BytesSchema } from "./shared/bytes";
import { isoDateTimeOutputSchema } from "./shared/datetime";
import { FILE_ROOTS } from "./shared/file-system";
import { BACKOFFICE_PERMISSION } from "./shared/permissions";
import { SHARE_NAME_MAX_LENGTH } from "./shares";

/** R2 accepts at most 5 GiB less 5 MiB in one PUT, and a blob uploads in one PUT. */
export const BLOB_MAX_SIZE_BYTES = 5 * 1024 ** 3 - 5 * 1024 ** 2;

/**
 * Bounds one write of bytes the caller holds, which arrive inside the call. Over HTTP they arrive
 * as base64 in JSON, which the Worker holds several times over while decoding, so a write stays
 * well inside its 128 MB of memory. Larger files take blobs.createUpload, which bypasses the Worker.
 */
export const BLOB_WRITE_MAX_BYTES = 8 * 1024 ** 2;

/** Bounds one read, whose bytes return inside the result. */
export const BLOB_READ_MAX_BYTES = 1024 ** 2;

/** The longest key of a scope's own blob. */
const BLOB_KEY_MAX_LENGTH = 512;

/**
 * A shared blob's key is /shared/<name>/ followed by its key after the share's prefix, which may
 * make it longer than the key itself, so it may hold that much more.
 */
const SHARED_BLOB_KEY_MAX_LENGTH =
  `${FILE_ROOTS.shared}/`.length + SHARE_NAME_MAX_LENGTH + "/".length + BLOB_KEY_MAX_LENGTH;

export const blobKeySchema = z.lazy(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(SHARED_BLOB_KEY_MAX_LENGTH)
    .refine(
      (key) => key.startsWith(`${FILE_ROOTS.shared}/`) || key.length <= BLOB_KEY_MAX_LENGTH,
      `A blob's key holds at most ${BLOB_KEY_MAX_LENGTH} characters.`,
    )
    .describe(
      "The blob's key. A scope's own blob has a key like recordings/2026-10-26.mp4: segments joined by slashes, none empty, '.' or '..'. A blob another scope shares has a key that starts /shared/<name>/, such as /shared/client1-calls/monday.wav: give it whole, leading slash included. Shared blobs are read-only.",
    ),
);

const blobSchema = z.lazy(() =>
  z.object({
    key: z.string(),
    sizeBytes: z.number(),
    contentType: z.string(),
    etag: z
      .string()
      .describe(
        "Storage's tag for the blob's bytes; it changes whenever they do, so equal tags mean the same upload's bytes.",
      ),
  }),
);

export type Blob = z.output<typeof blobSchema>;

const blobUploadSchema = z.lazy(() =>
  z.object({
    uploadId: z.string().describe("Pass to blobs.completeUpload once the bytes are stored."),
    key: z.string(),
    url: z
      .string()
      .describe(
        "Presigned storage URL that accepts one PUT of the blob's bytes, from sandboxes or anywhere else.",
      ),
    headers: z
      .record(z.string(), z.string())
      .describe("Headers the PUT must send unchanged, as they are part of the signature."),
    expiresAt: isoDateTimeOutputSchema.describe(
      "The URL accepts no PUT started after this time. An upload not completed within an hour after it is discarded.",
    ),
  }),
);

export type BlobUpload = z.output<typeof blobUploadSchema>;

const blobDownloadUrlSchema = z.lazy(() =>
  z.object({
    url: z.string().describe("Presigned storage URL; a GET returns the blob's bytes."),
    expiresAt: isoDateTimeOutputSchema,
  }),
);

export type BlobDownloadUrl = z.output<typeof blobDownloadUrlSchema>;

const blobRangeSchema = z.lazy(() =>
  z.object({
    content: base64BytesSchema,
    etag: z
      .string()
      .describe(
        "The tag of the bytes read; when reads of one blob return different tags, the blob was replaced between them.",
      ),
  }),
);

export type BlobRange = z.output<typeof blobRangeSchema>;

const blobPageSchema = z.lazy(() =>
  z.object({
    blobs: z.array(blobSchema),
    cursor: z
      .string()
      .nullable()
      .describe("Pass to blobs.list for the next page; null at the end."),
  }),
);

export type BlobPage = z.output<typeof blobPageSchema>;

export const blobsOperations = {
  "blobs.createUpload": {
    description: `Start storing a large file as a blob of this scope. Blobs are kept apart from /workspace files: state.* does not see them and their bytes never pass through Backoffice. Whoever holds the file PUTs its bytes to \`url\` with \`headers\` before \`expiresAt\`: the URL works from sandboxes, and can be given to people and services outside Backoffice. When the file is on the user's computer, give them that command with the URL and their file filled in, for example \`curl -sS --fail-with-body -X PUT -H "Content-Type: $contentType" -T file "$url"\`. Then call blobs.completeUpload. The size need not be known in advance; a blob may be at most ${BLOB_MAX_SIZE_BYTES} bytes. Creating another upload for the same key replaces an unfinished one, and completing it replaces the existing blob.`,
    hints: ACTION_HINTS.changes,
    permissions: [BACKOFFICE_PERMISSION.upload.modify],
    input: z.lazy(() =>
      z.strictObject({
        key: blobKeySchema,
        contentType: z.string().trim().min(1).default("application/octet-stream"),
      }),
    ),
    output: blobUploadSchema,
  },
  "blobs.write": {
    description: `Store bytes you hold as a blob of this scope, such as a file an integration request downloaded, and return the blob. It replaces the blob at the key. A blob written this way holds at most ${BLOB_WRITE_MAX_BYTES} bytes; store a larger file with blobs.createUpload.`,
    hints: ACTION_HINTS.replaces,
    permissions: [BACKOFFICE_PERMISSION.upload.modify],
    input: z.lazy(() =>
      z.strictObject({
        key: blobKeySchema,
        contentType: z.string().trim().min(1).default("application/octet-stream"),
        // Bounded before decoding, so an oversized write is refused before its bytes are
        // allocated.
        content: z
          .base64()
          .max(4 * Math.ceil(BLOB_WRITE_MAX_BYTES / 3), {
            message: `A blob written this way holds at most ${BLOB_WRITE_MAX_BYTES} bytes; store a larger file with blobs.createUpload.`,
          })
          .describe("Bytes encoded as standard base64."),
      }),
    ),
    output: blobSchema,
  },
  "blobs.completeUpload": {
    description:
      "Finish an upload after its bytes were PUT, and return the stored blob with its size. It fails when storage holds no bytes for the upload yet.",
    hints: ACTION_HINTS.replaces,
    permissions: [BACKOFFICE_PERMISSION.upload.modify],
    input: z.lazy(() => z.strictObject({ uploadId: z.string().trim().min(1) })),
    output: blobSchema,
  },
  "blobs.get": {
    description: "Get a blob's metadata by key, or null when the scope has no such blob.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.upload.read],
    input: z.lazy(() => z.strictObject({ key: blobKeySchema })),
    output: z.lazy(() => blobSchema.nullable()),
  },
  "blobs.list": {
    description:
      "List this scope's blobs by key, optionally only those whose key starts with prefix. A prefix starting /shared/<name>/ lists the blobs of that accepted share instead.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.upload.read],
    input: z.lazy(() =>
      z.strictObject({
        prefix: z.string().optional(),
        cursor: z.string().optional(),
      }),
    ),
    output: blobPageSchema,
  },
  "blobs.createDownloadUrl": {
    description:
      "Create a temporary URL that reads a blob straight from storage without credentials. It works from sandboxes, browsers, and services outside Backoffice. Anyone holding the URL can read the blob until it expires. The URL ends in the blob's name, so browsers save the file under it; browsers show some types, such as videos and PDFs, in a tab.",
    hints: ACTION_HINTS.adds,
    permissions: [BACKOFFICE_PERMISSION.upload.read],
    input: z.lazy(() => z.strictObject({ key: blobKeySchema })),
    output: blobDownloadUrlSchema,
  },
  "blobs.read": {
    description: `Read up to ${BLOB_READ_MAX_BYTES} bytes of a blob from byte \`offset\`, without downloading the rest, to look inside large files in place. For example, a zip archive lists its entries at its end: read its last 64 KiB to find the central directory, then read only the entries needed. It returns fewer bytes when the blob ends sooner, and fails for an offset at or past the end; blobs.get gives the blob's size. It fails rather than return bytes other than the blob's, such as when its upload URL overwrote it after completion.`,
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.upload.read],
    input: z.lazy(() =>
      z.strictObject({
        key: blobKeySchema,
        offset: z.number().int().min(0),
        length: z.number().int().min(1).max(BLOB_READ_MAX_BYTES),
      }),
    ),
    output: blobRangeSchema,
  },
  "blobs.delete": {
    description: "Delete a blob and its stored bytes.",
    hints: ACTION_HINTS.replaces,
    permissions: [BACKOFFICE_PERMISSION.upload.modify],
    input: z.lazy(() => z.strictObject({ key: blobKeySchema })),
    output: z.void(),
  },
} satisfies Record<string, BackofficeApiOperation>;
