import { afterAll, assert, beforeEach, describe, expect, test, vi } from "vitest";

import { instantiate } from "@fragno-dev/core";
import { getInternalFragment } from "@fragno-dev/db";
import { buildDatabaseFragmentsTest, drainDurableHooks } from "@fragno-dev/test";

import { blobsFragmentDefinition, type StoredBlob } from "./definition";
import { BLOBS_MAX_WRITE_BYTES, blobsRoutesFactory } from "./routes";
import { createS3BlobStorage, type S3Signer } from "./storage";

const BUCKET_URL = "https://storage.example/blobs-bucket/";

/**
 * Reads a PUT's body as S3 does: given a Content-Length, it stops once it holds that many bytes,
 * and the object is stored whatever follows. Null when the body ends sooner.
 */
async function readStatedLength(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  const statedLength = request.headers.get("content-length");
  if (statedLength === null || request.body === null) {
    return new Uint8Array(await request.arrayBuffer());
  }
  const bytes = new Uint8Array(Number(statedLength));
  const reader = request.body.getReader();
  let filled = 0;
  while (filled < bytes.byteLength) {
    const { done, value } = await reader.read();
    if (done) {
      return null;
    }
    const taken = value.subarray(0, bytes.byteLength - filled);
    bytes.set(taken, filled);
    filled += taken.byteLength;
  }
  reader.releaseLock();
  return bytes;
}

/**
 * An S3 bucket that accepts requests signed by `signer`: the server's own signed requests, and
 * presigned ones from callers holding a URL.
 */
function createFakeBucket() {
  const objects = new Map<string, Uint8Array<ArrayBuffer>>();
  const etags = new Map<string, string>();

  const signer: S3Signer = {
    sign: async ({ url, headers }) => ({ url, headers: { ...headers, authorization: "signed" } }),
    presign: async ({ url, headers, expiresInSeconds }) => ({
      url: `${url}?X-Amz-Expires=${expiresInSeconds}`,
      headers,
    }),
  };

  // Like Workers' global `fetch`, it refuses to be called as a method of another object.
  const fetch = async function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError("Illegal invocation: function called with incorrect `this` reference.");
    }
    const request = new Request(input, init);
    const url = new URL(request.url);
    const objectKey = decodeURIComponent(url.pathname.slice(new URL(BUCKET_URL).pathname.length));
    if (!url.searchParams.has("X-Amz-Expires") && !request.headers.has("authorization")) {
      return new Response("AccessDenied", { status: 403 });
    }
    const object = objects.get(objectKey);
    switch (request.method) {
      case "PUT": {
        const bytes = await readStatedLength(request);
        if (bytes === null) {
          return new Response("IncompleteBody", { status: 400 });
        }
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        objects.set(objectKey, bytes);
        etags.set(objectKey, `"${Buffer.from(digest).toString("hex").slice(0, 32)}"`);
        return new Response(null, { status: 200, headers: { etag: etags.get(objectKey)! } });
      }
      case "HEAD":
      case "GET": {
        if (!object) {
          return new Response(null, { status: 404 });
        }
        const etag = etags.get(objectKey)!;
        const ifMatch = request.headers.get("if-match");
        if (ifMatch !== null && ifMatch !== etag) {
          return new Response(null, { status: 412 });
        }
        const range = request.headers.get("range")?.match(/^bytes=(\d+)-(\d+)$/);
        if (request.method === "GET" && range) {
          return new Response(object.slice(Number(range[1]), Number(range[2]) + 1), {
            status: 206,
            headers: { etag },
          });
        }
        return new Response(request.method === "GET" ? object : null, {
          headers: { "content-length": String(object.byteLength), etag },
        });
      }
      case "DELETE":
        objects.delete(objectKey);
        return new Response(null, { status: 204 });
      default:
        return new Response(null, { status: 405 });
    }
  };

  return { objects, signer, fetch };
}

describe("blobs fragment", async () => {
  const bucket = createFakeBucket();
  // Requests from outside Backoffice, such as a browser following a presigned URL.
  const storageFetch = bucket.fetch;
  const events: Array<{ event: "stored" | "deleted"; blob: StoredBlob }> = [];
  const { fragments, test: testContext } = await buildDatabaseFragmentsTest()
    .withTestAdapter({ type: "drizzle-pglite" })
    .withDbRoundtripGuard({ maxRoundtrips: 2 })
    .withFragment(
      "blobs",
      instantiate(blobsFragmentDefinition)
        .withConfig({
          storage: createS3BlobStorage({
            endpoint: "https://storage.example",
            bucket: "blobs-bucket",
            pathStyle: true,
            signer: bucket.signer,
            fetch: bucket.fetch,
          }),
          storageKeyPrefix: "scope-1/",
          onBlobStored: async (blob) => {
            events.push({ event: "stored", blob });
          },
          onBlobDeleted: async (blob) => {
            events.push({ event: "deleted", blob });
          },
        })
        .withRoutes([blobsRoutesFactory]),
    )
    .build();
  const { fragment } = fragments.blobs;

  beforeEach(async () => {
    await testContext.resetDatabase();
    bucket.objects.clear();
    events.length = 0;
  });

  afterAll(async () => {
    await testContext.cleanup();
  });

  async function createUpload(key: string) {
    const response = await fragment.callRoute("POST", "/uploads", {
      body: { key, contentType: "audio/wav" },
    });
    assert(response.type === "json");
    return response.data;
  }

  /** Sends the bytes where a caller holding the URL would: straight to storage. */
  async function putBytes(upload: { url: string; headers: Record<string, string> }, text: string) {
    const response = await storageFetch(upload.url, {
      method: "PUT",
      headers: upload.headers,
      body: new TextEncoder().encode(text),
    });
    assert(response.ok);
  }

  async function completeUpload(uploadId: string) {
    return await fragment.callRoute("POST", "/uploads/:uploadId/complete", {
      pathParams: { uploadId },
    });
  }

  /** Moves every scheduled discard to now, as if every upload URL had expired. */
  async function expireUploads() {
    const internalFragment = getInternalFragment(testContext.adapter);
    const hooks = await internalFragment.inContext(async function () {
      return await this.handlerTx()
        .withServiceCalls(
          () => [internalFragment.services.hookService.getHooksByNamespace("blobs")] as const,
        )
        .transform(({ serviceResult: [result] }) => result)
        .execute();
    });
    await internalFragment.inContext(async function () {
      await this.handlerTx()
        .mutate(({ forSchema }) => {
          for (const hook of hooks) {
            if (hook.hookName === "discardUnfinishedUpload" && hook.status === "pending") {
              forSchema(internalFragment.$internal.deps.schema).update(
                "fragno_hooks",
                hook.id,
                (b) => b.set({ nextRetryAt: new Date(0) }),
              );
            }
          }
        })
        .execute();
    });
  }

  test("stores a blob, replaces it, and deletes it along with its bytes, telling the integrator", async () => {
    const first = await createUpload("recordings/call.wav");
    // The object's key ends in the blob's name, so browsers save its downloads under that name.
    expect(new URL(first.url).pathname).toMatch(
      new RegExp(`^${new URL(BUCKET_URL).pathname}scope-1/recordings/[0-9a-f-]{36}/call\\.wav$`),
    );

    const early = await completeUpload(first.uploadId);
    assert(early.type === "error");
    assert(early.error.code === "UPLOAD_CONTENT_MISSING");

    await putBytes(first, "first take");
    const stored = await completeUpload(first.uploadId);
    assert(stored.type === "json");
    expect(stored.data).toEqual({
      key: "recordings/call.wav",
      sizeBytes: 10,
      contentType: "audio/wav",
      etag: expect.stringMatching(/^[0-9a-f]{32}$/),
    });

    const download = await fragment.callRoute("GET", "/blobs/by-key/download-url", {
      query: { key: "recordings/call.wav" },
    });
    assert(download.type === "json");
    assert((await (await storageFetch(download.data.url)).text()) === "first take");

    const second = await createUpload("recordings/call.wav");
    await putBytes(second, "the second, longer take");
    const replaced = await completeUpload(second.uploadId);
    assert(replaced.type === "json");
    assert(replaced.data.sizeBytes === 23);
    assert(replaced.data.etag !== stored.data.etag);
    await drainDurableHooks(fragment);
    expect([...bucket.objects.values()].map((bytes) => new TextDecoder().decode(bytes))).toEqual([
      "the second, longer take",
    ]);

    // A completed upload is spent.
    const again = await completeUpload(second.uploadId);
    assert(again.type === "error");
    assert(again.error.code === "UPLOAD_NOT_FOUND");

    const deleted = await fragment.callRoute("DELETE", "/blobs/by-key", {
      query: { key: "recordings/call.wav" },
    });
    assert(deleted.type === "json");
    await drainDurableHooks(fragment);
    assert(bucket.objects.size === 0);

    const missing = await fragment.callRoute("GET", "/blobs/by-key", {
      query: { key: "recordings/call.wav" },
    });
    assert(missing.type === "error");
    assert(missing.error.code === "BLOB_NOT_FOUND");

    expect(events).toEqual([
      { event: "stored", blob: stored.data },
      { event: "stored", blob: replaced.data },
      { event: "deleted", blob: replaced.data },
    ]);
  });

  test("writes a blob's bytes directly, replacing the uploaded one at its key", async () => {
    // Streamed, as a request's body reaches the route.
    const write = (
      key: string,
      contentType: string,
      bytes: Uint8Array<ArrayBuffer>,
      contentLength = String(bytes.byteLength),
    ) =>
      fragment.callRoute("PUT", "/blobs/by-key", {
        query: { key, contentType },
        headers: { "Content-Length": contentLength },
        body: new Blob([bytes]).stream(),
      });

    const upload = await createUpload("mail/invoice.pdf");
    await putBytes(upload, "uploaded");
    const uploaded = await completeUpload(upload.uploadId);
    assert(uploaded.type === "json");

    const written = await write(
      "mail/invoice.pdf",
      "application/pdf",
      new TextEncoder().encode("%PDF-written"),
    );
    assert(written.type === "json", JSON.stringify(written));
    expect(written.data).toEqual({
      key: "mail/invoice.pdf",
      sizeBytes: 12,
      contentType: "application/pdf",
      etag: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
    const read = await fragment.callRouteRaw("GET", "/blobs/by-key/range", {
      query: { key: "mail/invoice.pdf", offset: "0", length: "12" },
    });
    assert((await read.text()) === "%PDF-written");
    await drainDurableHooks(fragment);
    expect([...bucket.objects.values()].map((bytes) => new TextDecoder().decode(bytes))).toEqual([
      "%PDF-written",
    ]);
    expect(events).toEqual([
      { event: "stored", blob: uploaded.data },
      { event: "stored", blob: written.data },
    ]);

    const note = new TextEncoder().encode("note");
    // The size is checked before any byte is read.
    const tooLarge = await write(
      "mail/huge.bin",
      "application/octet-stream",
      note,
      String(BLOBS_MAX_WRITE_BYTES + 1),
    );
    assert(tooLarge.type === "error");
    expect([tooLarge.status, tooLarge.error.code]).toEqual([413, "BLOB_TOO_LARGE"]);
    for (const contentLength of ["3", "5"]) {
      const misstated = await write("mail/note.txt", "text/plain", note, contentLength);
      assert(misstated.type === "error");
      expect([misstated.status, misstated.error.code]).toEqual([400, "LENGTH_MISMATCH"]);
    }
    // Storage holds the stated bytes before the extra ones arrive, so the write waits for the end.
    const overlong = await fragment.callRoute("PUT", "/blobs/by-key", {
      query: { key: "mail/invoice.pdf", contentType: "application/pdf" },
      headers: { "Content-Length": "4" },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("%PDF"));
          controller.enqueue(new TextEncoder().encode("-more"));
          controller.close();
        },
      }),
    });
    assert(overlong.type === "error");
    expect([overlong.status, overlong.error.code]).toEqual([400, "LENGTH_MISMATCH"]);
    const bodiless = await fragment.callRoute("PUT", "/blobs/by-key", {
      query: { key: "mail/note.txt", contentType: "text/plain" },
      headers: { "Content-Length": "4" },
    });
    assert(bodiless.type === "error");
    expect([bodiless.status, bodiless.error.code]).toEqual([400, "LENGTH_MISMATCH"]);
    const unsized = await fragment.callRoute("PUT", "/blobs/by-key", {
      query: { key: "mail/note.txt", contentType: "text/plain" },
      body: new Blob([note]).stream(),
    });
    assert(unsized.type === "error");
    expect([unsized.status, unsized.error.code]).toEqual([411, "LENGTH_REQUIRED"]);
    const untyped = await write("mail/note.txt", "", new TextEncoder().encode("note"));
    assert(untyped.type === "error");
    assert(untyped.error.code === "INVALID_CONTENT_TYPE");
    const badKey = await write("mail/../note.txt", "text/plain", new TextEncoder().encode("note"));
    assert(badKey.type === "error");
    assert(badKey.error.code === "INVALID_KEY");
    // Refused writes store nothing.
    assert(bucket.objects.size === 1);
  });

  test("reads ranges of a blob's bytes, ending at the blob's end", async () => {
    const upload = await createUpload("archives/site.zip");
    await putBytes(upload, "local entries, then the directory");
    const blob = await completeUpload(upload.uploadId);
    assert(blob.type === "json");
    const readRange = (offset: number, length: number) =>
      fragment.callRouteRaw("GET", "/blobs/by-key/range", {
        query: { key: "archives/site.zip", offset: String(offset), length: String(length) },
      });

    const middle = await readRange(6, 7);
    assert(middle.status === 206);
    assert((await middle.text()) === "entries");
    assert(middle.headers.get("content-range") === "bytes 6-12/33");
    expect(middle.headers.get("etag")).toBe(`"${blob.data.etag}"`);

    const tail = await readRange(20, 1024);
    assert((await tail.text()) === "the directory");
    assert(tail.headers.get("content-range") === "bytes 20-32/33");

    const pastEnd = await fragment.callRoute("GET", "/blobs/by-key/range", {
      query: { key: "archives/site.zip", offset: "33", length: "1" },
    });
    assert(pastEnd.type === "error");
    expect([pastEnd.status, pastEnd.error.code]).toEqual([416, "RANGE_NOT_SATISFIABLE"]);

    const empty = await fragment.callRoute("GET", "/blobs/by-key/range", {
      query: { key: "archives/site.zip", offset: "0", length: "0" },
    });
    assert(empty.type === "error");
    assert(empty.error.code === "INVALID_RANGE");

    // The completed upload's URL still accepts PUTs until it expires.
    await putBytes(upload, "other entries, and another directory");
    const changed = await fragment.callRoute("GET", "/blobs/by-key/range", {
      query: { key: "archives/site.zip", offset: "0", length: "5" },
    });
    assert(changed.type === "error");
    expect([changed.status, changed.error.code]).toEqual([409, "BLOB_CHANGED"]);
  });

  test("lists blobs under a prefix, a page at a time", async () => {
    for (const key of ["recordings/a.wav", "recordings/b.wav", "recordingsx.wav", "notes.txt"]) {
      const upload = await createUpload(key);
      await putBytes(upload, key);
      assert((await completeUpload(upload.uploadId)).type === "json");
    }

    const firstPage = await fragment.callRoute("GET", "/blobs", {
      query: { prefix: "recordings/", pageSize: "1" },
    });
    assert(firstPage.type === "json");
    expect(firstPage.data.blobs.map((blob) => blob.key)).toEqual(["recordings/a.wav"]);
    assert(firstPage.data.cursor);

    const secondPage = await fragment.callRoute("GET", "/blobs", {
      query: { prefix: "recordings/", pageSize: "1", cursor: firstPage.data.cursor },
    });
    assert(secondPage.type === "json");
    expect(secondPage.data.blobs.map((blob) => blob.key)).toEqual(["recordings/b.wav"]);

    const all = await fragment.callRoute("GET", "/blobs", { query: {} });
    assert(all.type === "json");
    expect(all.data.blobs.map((blob) => blob.key)).toEqual([
      "notes.txt",
      "recordings/a.wav",
      "recordings/b.wav",
      "recordingsx.wav",
    ]);
    expect(all.data.cursor).toBeNull();
  });

  test("completes an upload whose bytes finished arriving after its URL expired", async () => {
    const upload = await createUpload("recordings/long-call.wav");
    await putBytes(upload, "a slow upload");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(upload.expiresAt).getTime() + 60_000);
      const completed = await completeUpload(upload.uploadId);
      assert(completed.type === "json", JSON.stringify(completed));
      assert(completed.data.sizeBytes === 13);
    } finally {
      vi.useRealTimers();
    }
  });

  test("discards what unfinished and replaced uploads stored once their URLs expire", async () => {
    const abandoned = await createUpload("recordings/call.wav");
    await putBytes(abandoned, "abandoned");
    const replacement = await createUpload("recordings/call.wav");
    await putBytes(replacement, "kept");

    const replaced = await completeUpload(abandoned.uploadId);
    assert(replaced.type === "error");
    assert(replaced.error.code === "UPLOAD_NOT_FOUND");
    assert((await completeUpload(replacement.uploadId)).type === "json");

    const unfinished = await createUpload("recordings/other.wav");
    await putBytes(unfinished, "never completed");

    await expireUploads();
    await drainDurableHooks(fragment);

    expect([...bucket.objects.values()].map((bytes) => new TextDecoder().decode(bytes))).toEqual([
      "kept",
    ]);
    const expired = await completeUpload(unfinished.uploadId);
    assert(expired.type === "error");
    assert(expired.error.code === "UPLOAD_NOT_FOUND");
  });
});
