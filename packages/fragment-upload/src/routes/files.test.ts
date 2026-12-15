import { afterAll, beforeEach, describe, expect, it, assert, vi } from "vitest";

import path from "node:path";

import { instantiate } from "@fragno-dev/core";
import { getInternalFragment } from "@fragno-dev/db";
import { buildDatabaseFragmentsTest, drainDurableHooks } from "@fragno-dev/test";

import { uploadFragmentDefinition } from "../definition";
import { uploadRoutes } from "../index";
import { uploadSchema } from "../schema";
import type { FileMutationResult, UploadFileWritePrecondition } from "../types";

describe("upload file routes", async () => {
  const { fragments, test: testContext } = await buildDatabaseFragmentsTest()
    .withTestAdapter({ type: "kysely-sqlite" })
    .withDbRoundtripGuard(true)
    .withFragment(
      "upload",
      instantiate(uploadFragmentDefinition)
        .withConfig({ maxFileBytes: 1024 * 1024, textIndex: { enabled: true } })
        .withRoutes(uploadRoutes),
    )
    .build();

  const { fragment, db } = fragments["upload"];

  beforeEach(async () => {
    await testContext.resetDatabase();
  });

  afterAll(async () => {
    await testContext.cleanup();
  });

  const createFileForm = (input: {
    content: string;
    filename: string;
    fileKey: string;
    precondition?: UploadFileWritePrecondition;
  }) => {
    const form = new FormData();
    form.set(
      "file",
      new File([Buffer.from(input.content)], input.filename, { type: "text/plain" }),
    );
    form.set("fileKey", input.fileKey);
    if (input.precondition) {
      form.set("precondition", JSON.stringify(input.precondition));
    }
    return form;
  };

  const expectMutationResultWithoutTimestamps = (result: FileMutationResult) => {
    expect(result).not.toHaveProperty("createdAt");
    expect(result).not.toHaveProperty("updatedAt");
    expect(result).not.toHaveProperty("completedAt");
    expect(result).not.toHaveProperty("deletedAt");
  };

  const listStoredContents = async () =>
    await fragment.inContext(function () {
      return this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(uploadSchema).find("storage_object", (b) => b.whereIndex("primary")),
        )
        .transformRetrieve(([objects]) =>
          objects.map((object) => new TextDecoder().decode(object.body)),
        )
        .execute();
    });

  const listUploadHooks = async () => {
    const internalFragment = getInternalFragment(testContext.adapter);
    return await internalFragment.inContext(async function () {
      return await this.handlerTx()
        .withServiceCalls(
          () => [internalFragment.services.hookService.getHooksByNamespace("upload")] as const,
        )
        .transform(({ serviceResult: [result] }) => result)
        .execute();
    });
  };

  const prepareProxyFile = async (fileKey: string, content: string) => {
    const created = await fragment.callRoute("POST", "/uploads", {
      body: {
        fileKey,
        filename: path.basename(fileKey),
        sizeBytes: Buffer.byteLength(content),
        contentType: "text/plain",
        publicationMode: "batch",
      },
    });
    assert(created.type === "json");

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(content));
        controller.close();
      },
    });
    const prepared = await fragment.callRoute("PUT", "/uploads/:uploadId/content", {
      pathParams: { uploadId: created.data.uploadId },
      query: { key: created.data.fileKey },
      body: stream,
    });
    assert(prepared.type === "json");
    assert(prepared.data.kind === "prepared");
    return prepared.data.write;
  };

  it("never publishes a file below another file, by any write", async () => {
    const write = (fileKey: string) =>
      fragment.callRoute("POST", "/files", {
        body: createFileForm({ content: fileKey, filename: path.basename(fileKey), fileKey }),
      });
    const failure = (response: Awaited<ReturnType<typeof write>>) => {
      assert(response.type === "error");
      return [response.status, response.error.code];
    };
    assert((await write("notes")).type === "json");
    assert((await write("docs/guide.md")).type === "json");

    expect(failure(await write("notes/today.md"))).toEqual([409, "FILE_PARENT_IS_FILE"]);
    expect(failure(await write("docs"))).toEqual([409, "FILE_HAS_CHILDREN"]);

    const edited = await fragment.callRoute("POST", "/files/apply-edits", {
      body: { edits: [{ kind: "write", fileKey: "notes/today.md", content: "today" }] },
    });
    assert(edited.type === "error");
    expect([edited.status, edited.error.code]).toEqual([409, "FILE_PARENT_IS_FILE"]);

    const parent = await prepareProxyFile("drafts", "parent");
    const child = await prepareProxyFile("drafts/one.md", "child");
    const together = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [parent, child].map((prepared) => ({
          kind: "write" as const,
          uploadId: prepared.uploadId,
          fileKey: prepared.fileKey,
        })),
      },
    });
    assert(together.type === "error");
    expect([together.status, together.error.code]).toEqual([409, "FILE_HAS_CHILDREN"]);
    const misnamed = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: { entries: [{ kind: "write", uploadId: child.uploadId, fileKey: "drafts/two.md" }] },
    });
    assert(misnamed.type === "error");
    expect([misnamed.status, misnamed.error.code]).toEqual([400, "INVALID_REQUEST"]);

    // A batch that deletes a file may write below it, and a deleted file no longer counts.
    const notes = await fragment.callRoute("GET", "/files/by-key", { query: { key: "notes" } });
    assert(notes.type === "json");
    const below = await prepareProxyFile("notes/today.md", "today");
    const replaced = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          { kind: "write", uploadId: below.uploadId, fileKey: below.fileKey },
          {
            kind: "delete",
            fileKey: "notes",
            precondition: { kind: "revision", revision: notes.data.revision },
          },
        ],
      },
    });
    assert(replaced.type === "json");
    const deleted = await fragment.callRoute("DELETE", "/files/by-key", {
      query: { key: "docs/guide.md" },
    });
    assert(deleted.type === "json");
    assert((await write("docs")).type === "json");
  });

  it("publishes an immediate upload where the files stored by then allow it", async () => {
    const startUpload = async (fileKey: string) => {
      const created = await fragment.callRoute("POST", "/uploads", {
        body: {
          fileKey,
          filename: path.basename(fileKey),
          sizeBytes: 5,
          contentType: "text/plain",
        },
      });
      assert(created.type === "json");
      return created.data.uploadId;
    };
    const sendContent = (uploadId: string, key: string) =>
      fragment.callRoute("PUT", "/uploads/:uploadId/content", {
        pathParams: { uploadId },
        query: { key },
        body: new Blob(["hello"]).stream(),
      });
    const writeFile = (fileKey: string) =>
      fragment.callRoute("POST", "/files", {
        body: createFileForm({ content: fileKey, filename: path.basename(fileKey), fileKey }),
      });

    // Nothing is below or above it when the upload starts; a file takes its parent's place before
    // its content arrives.
    const below = await startUpload("inbox/today.md");
    assert((await writeFile("inbox")).type === "json");
    const refused = await sendContent(below, "inbox/today.md");
    assert(refused.type === "error");
    expect([refused.status, refused.error.code]).toEqual([409, "FILE_PARENT_IS_FILE"]);
    const missing = await fragment.callRoute("GET", "/files/by-key", {
      query: { key: "inbox/today.md" },
    });
    assert(missing.type === "error" && missing.error.code === "FILE_NOT_FOUND");

    const above = await startUpload("later");
    const child = await startUpload("later/one.md");
    // The content names the upload's file, so the place it checks is the one it publishes.
    const misnamed = await sendContent(child, "later/two.md");
    assert(misnamed.type === "error");
    expect([misnamed.status, misnamed.error.code]).toEqual([400, "INVALID_REQUEST"]);
    const published = await sendContent(child, "later/one.md");
    assert(published.type === "json" && published.data.kind === "published");
    const hasChildren = await sendContent(above, "later");
    assert(hasChildren.type === "error");
    expect([hasChildren.status, hasChildren.error.code]).toEqual([409, "FILE_HAS_CHILDREN"]);
  });

  it("bounds the folders a write reads", async () => {
    const deep = Array(65).fill("d").join("/");
    const tooDeep = await fragment.callRoute("POST", "/files", {
      body: createFileForm({ content: "deep", filename: "d", fileKey: deep }),
    });
    assert(tooDeep.type === "error");
    expect([tooDeep.status, tooDeep.error.code]).toEqual([400, "INVALID_FILE_KEY"]);
    // A prepared write's key is checked too, before its upload is looked up.
    const misnamed = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: { entries: [{ kind: "write", uploadId: "missing-upload", fileKey: deep }] },
    });
    assert(misnamed.type === "error");
    expect([misnamed.status, misnamed.error.code]).toEqual([400, "INVALID_FILE_KEY"]);

    // Each key is valid, but together their folders are too many to read in one request.
    const segment = "s".repeat(15);
    const entries = Array.from({ length: 300 }, (_, index) => ({
      kind: "write" as const,
      uploadId: `upload-${index}`,
      fileKey: [`batch-${index}`, ...Array(62).fill(segment), "file.md"].join("/"),
    }));
    const tooMany = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: { entries },
    });
    assert(tooMany.type === "error");
    expect([tooMany.status, tooMany.error.code]).toEqual([400, "INVALID_REQUEST"]);
  });

  it("batch snapshots preserve revisions and distinguish ready, deleted, and missing files", async () => {
    for (const fileKey of ["ready.txt", "deleted.txt"]) {
      const result = await fragment.callRoute("POST", "/files", {
        body: createFileForm({ fileKey, filename: fileKey, content: "original" }),
      });
      assert(result.type === "json");
    }
    const replacement = await fragment.callRoute("POST", "/files", {
      body: createFileForm({ fileKey: "ready.txt", filename: "ready.txt", content: "replacement" }),
    });
    assert(replacement.type === "json");
    const deleted = await fragment.callRoute("DELETE", "/files/by-key", {
      query: { key: "deleted.txt" },
    });
    assert(deleted.type === "json");
    const prepared = await prepareProxyFile("prepared.txt", "invisible");
    const snapshots = await fragment.callRoute("POST", "/files/snapshots", {
      body: { fileKeys: ["ready.txt", "deleted.txt", "missing.txt", prepared.fileKey] },
    });
    assert(snapshots.type === "json");
    expect(snapshots.data.files).toHaveLength(2);
    expect(snapshots.data.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fileKey: "ready.txt", status: "ready", revision: 1 }),
        expect.objectContaining({ fileKey: "deleted.txt", status: "deleted", revision: 1 }),
      ]),
    );
    const snapshot = await fragment.callRoute("GET", "/files/by-key", {
      query: { key: "ready.txt" },
    });
    assert(snapshot.type === "json");
    expect(snapshots.data.files.find((file) => file.fileKey === "ready.txt")).toEqual(
      snapshot.data,
    );
  });

  it("rejects invalid keys and unbounded batch snapshot reads", async () => {
    for (const fileKeys of [
      ["../invalid"],
      [],
      Array.from({ length: 501 }, (_, index) => `file-${index}`),
    ]) {
      const result = await fragment.callRoute("POST", "/files/snapshots", {
        body: { fileKeys },
      });
      assert(result.status === 400);
    }
  });

  it("publishes prepared proxy uploads atomically and replays the committed batch", async () => {
    const first = await prepareProxyFile("prepared/first.txt", "first-v1");
    const second = await prepareProxyFile("prepared/second.txt", "second-v1");

    for (const fileKey of [first.fileKey, second.fileKey]) {
      const invisible = await fragment.callRoute("GET", "/files/by-key", {
        query: { key: fileKey },
      });
      assert(invisible.type === "error");
      assert(invisible.error.code === "FILE_NOT_FOUND");
    }

    const entries = [first, second].map((prepared) => ({
      kind: "write" as const,
      uploadId: prepared.uploadId,
      fileKey: prepared.fileKey,
      precondition: { kind: "absent" as const },
    }));
    const committed = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: { entries },
    });
    assert(committed.type === "json");
    expect(committed.data.files.map((file) => [file.fileKey, file.revision])).toEqual([
      [first.fileKey, 0],
      [second.fileKey, 0],
    ]);
    committed.data.files.forEach(expectMutationResultWithoutTimestamps);

    const replayed = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: { entries },
    });
    assert(replayed.type === "json");
    expect(replayed.data.files.map((file) => [file.fileKey, file.revision])).toEqual([
      [first.fileKey, 0],
      [second.fileKey, 0],
    ]);
    replayed.data.files.forEach(expectMutationResultWithoutTimestamps);

    const firstContent = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: first.fileKey },
    });
    const secondContent = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: second.fileKey },
    });
    assert((await firstContent.text()) === "first-v1");
    assert((await secondContent.text()) === "second-v1");
  });

  it("commits and replays prepared writes with revision-conditional deletions", async () => {
    const removedKey = "prepared/removed.txt";
    const removed = await fragment.callRoute("POST", "/files", {
      body: createFileForm({ content: "remove me", filename: "removed.txt", fileKey: removedKey }),
    });
    assert(removed.type === "json");
    const removedSnapshot = await fragment.callRoute("GET", "/files/by-key", {
      query: { key: removedKey },
    });
    assert(removedSnapshot.type === "json");
    const prepared = await prepareProxyFile("prepared/created-with-delete.txt", "created");
    const entries = [
      {
        kind: "write" as const,
        uploadId: prepared.uploadId,
        fileKey: prepared.fileKey,
        precondition: { kind: "absent" as const },
      },
      {
        kind: "delete" as const,
        fileKey: removedKey,
        precondition: { kind: "revision" as const, revision: removedSnapshot.data.revision },
      },
    ];

    const committed = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: { entries },
    });
    assert(committed.type === "json");
    expect(committed.data.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fileKey: prepared.fileKey, status: "ready" }),
        expect.objectContaining({ fileKey: removedKey, status: "deleted" }),
      ]),
    );

    const replayed = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: { entries },
    });
    assert(replayed.type === "json");
    expect(replayed.data.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fileKey: prepared.fileKey, status: "ready" }),
        expect.objectContaining({ fileKey: removedKey, status: "deleted" }),
      ]),
    );

    const removedContent = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: removedKey },
    });
    assert(removedContent.status === 410);
    const createdContent = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: prepared.fileKey },
    });
    await expect(createdContent.text()).resolves.toBe("created");
  });

  it("leaves prepared writes unpublished when a conditional deletion loses its revision", async () => {
    const removedKey = "prepared/stale-delete.txt";
    const removed = await fragment.callRoute("POST", "/files", {
      body: createFileForm({
        content: "current",
        filename: "stale-delete.txt",
        fileKey: removedKey,
      }),
    });
    assert(removed.type === "json");
    const removedSnapshot = await fragment.callRoute("GET", "/files/by-key", {
      query: { key: removedKey },
    });
    assert(removedSnapshot.type === "json");
    const prepared = await prepareProxyFile("prepared/rejected-by-delete.txt", "unpublished");

    const rejected = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: prepared.uploadId,
            fileKey: prepared.fileKey,
            precondition: { kind: "absent" },
          },
          {
            kind: "delete",
            fileKey: removedKey,
            precondition: { kind: "revision", revision: removedSnapshot.data.revision + 1 },
          },
        ],
      },
    });
    assert(rejected.type === "error");
    assert(rejected.status === 412);
    assert(rejected.error.code === "FILE_PRECONDITION_FAILED");

    const removedContent = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: removedKey },
    });
    await expect(removedContent.text()).resolves.toBe("current");
    const unpublished = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: prepared.fileKey },
    });
    assert(unpublished.status === 404);
  });

  it("leaves prepared writes unpublished when a conditional deletion target is missing", async () => {
    const missingKey = "prepared/missing-delete.txt";
    const prepared = await prepareProxyFile(
      "prepared/rejected-by-missing-delete.txt",
      "unpublished",
    );

    const rejected = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: prepared.uploadId,
            fileKey: prepared.fileKey,
            precondition: { kind: "absent" },
          },
          {
            kind: "delete",
            fileKey: missingKey,
            precondition: { kind: "revision", revision: 0 },
          },
        ],
      },
    });
    assert(rejected.type === "error");
    assert(rejected.status === 412);
    assert(rejected.error.code === "FILE_PRECONDITION_FAILED");

    const unpublished = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: prepared.fileKey },
    });
    assert(unpublished.status === 404);
  });

  it("leaves every file unchanged when a prepared batch assertion fails", async () => {
    const stableKey = "prepared/stable.txt";
    const changedKey = "prepared/changed.txt";
    for (const [fileKey, content] of [
      [stableKey, "stable-v1"],
      [changedKey, "changed-v1"],
    ] as const) {
      const created = await fragment.callRoute("POST", "/files", {
        body: createFileForm({ content, filename: path.basename(fileKey), fileKey }),
      });
      assert(created.type === "json");
    }

    const stable = await fragment.callRoute("GET", "/files/by-key", {
      query: { key: stableKey },
    });
    const changed = await fragment.callRoute("GET", "/files/by-key", {
      query: { key: changedKey },
    });
    assert(stable.type === "json");
    assert(changed.type === "json");

    const prepared = await prepareProxyFile(changedKey, "changed-v2");
    const rejected = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: prepared.uploadId,
            fileKey: prepared.fileKey,
            precondition: { kind: "revision", revision: changed.data.revision },
          },
          {
            kind: "assert",
            fileKey: stableKey,
            precondition: { kind: "revision", revision: stable.data.revision + 1 },
          },
        ],
      },
    });
    assert(rejected.type === "error");
    assert(rejected.status === 412);
    assert(rejected.error.code === "FILE_PRECONDITION_FAILED");

    for (const [fileKey, content] of [
      [stableKey, "stable-v1"],
      [changedKey, "changed-v1"],
    ] as const) {
      const response = await fragment.callRouteRaw("GET", "/files/by-key/content", {
        query: { key: fileKey },
      });
      expect(await response.text()).toBe(content);
    }
  });

  it("commits a prepared write with a matching read-only assertion", async () => {
    const observedKey = "prepared/observed.txt";
    const observed = await fragment.callRoute("POST", "/files", {
      body: createFileForm({
        content: "observed",
        filename: "observed.txt",
        fileKey: observedKey,
      }),
    });
    assert(observed.type === "json");
    const observedSnapshot = await fragment.callRoute("GET", "/files/by-key", {
      query: { key: observedKey },
    });
    assert(observedSnapshot.type === "json");
    const prepared = await prepareProxyFile("prepared/asserted-write.txt", "new");

    const committed = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: prepared.uploadId,
            fileKey: prepared.fileKey,
            precondition: { kind: "absent" },
          },
          {
            kind: "assert",
            fileKey: observedKey,
            precondition: { kind: "revision", revision: observedSnapshot.data.revision },
          },
        ],
      },
    });
    assert(committed.type === "json");
    expect(committed.data.files.map((file) => file.fileKey)).toEqual([prepared.fileKey]);
  });

  it("accepts a mixture of exactly published and still-prepared writes", async () => {
    const alreadyCommitted = await prepareProxyFile("prepared/mixed-a.txt", "a");
    const stillPrepared = await prepareProxyFile("prepared/mixed-b.txt", "b");
    const firstCommit = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: alreadyCommitted.uploadId,
            fileKey: alreadyCommitted.fileKey,
            precondition: { kind: "absent" },
          },
        ],
      },
    });
    assert(firstCommit.type === "json");

    const mixedCommit = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: alreadyCommitted.uploadId,
            fileKey: alreadyCommitted.fileKey,
            precondition: { kind: "absent" },
          },
          {
            kind: "write",
            uploadId: stillPrepared.uploadId,
            fileKey: stillPrepared.fileKey,
            precondition: { kind: "absent" },
          },
        ],
      },
    });
    assert(mixedCommit.type === "json");
    expect(mixedCommit.data.files.map((file) => [file.fileKey, file.revision])).toEqual([
      [alreadyCommitted.fileKey, 0],
      [stillPrepared.fileKey, 0],
    ]);
  });

  it("keeps the published object visible when an unpublished replacement is aborted", async () => {
    const fileKey = "prepared/abort-replacement.txt";
    const created = await fragment.callRoute("POST", "/files", {
      body: createFileForm({ content: "published", filename: "current.txt", fileKey }),
    });
    assert(created.type === "json");
    const prepared = await prepareProxyFile(fileKey, "unpublished");

    const aborted = await fragment.callRoute("POST", "/uploads/:uploadId/abort", {
      pathParams: { uploadId: prepared.uploadId },
    });
    assert(aborted.type === "json");
    await drainDurableHooks(fragment);

    const content = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: fileKey },
    });
    assert((await content.text()) === "published");
  });

  it("rejects aborting a prepared upload after its batch commit wins", async () => {
    const prepared = await prepareProxyFile("prepared/committed-before-abort.txt", "committed");
    const committed = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: prepared.uploadId,
            fileKey: prepared.fileKey,
            precondition: { kind: "absent" },
          },
        ],
      },
    });
    assert(committed.type === "json");

    const aborted = await fragment.callRoute("POST", "/uploads/:uploadId/abort", {
      pathParams: { uploadId: prepared.uploadId },
    });
    assert(aborted.type === "error");
    assert(aborted.status === 409);
    assert(aborted.error.code === "UPLOAD_INVALID_STATE");

    const content = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: prepared.fileKey },
    });
    assert(content.status === 200);
    assert((await content.text()) === "committed");
  });

  it("replaces content and queues ready effects only when prepared replacements commit", async () => {
    const fileKeys = ["prepared/hooks-a.txt", "prepared/hooks-b.txt"];
    for (const fileKey of fileKeys) {
      const created = await fragment.callRoute("POST", "/files", {
        body: createFileForm({ content: "old", filename: path.basename(fileKey), fileKey }),
      });
      assert(created.type === "json");
    }
    const snapshots = await Promise.all(
      fileKeys.map(async (fileKey) => {
        const response = await fragment.callRoute("GET", "/files/by-key", {
          query: { key: fileKey },
        });
        assert(response.type === "json");
        return response.data;
      }),
    );
    const baselineHooks = await listUploadHooks();
    const baselineEffectCount = baselineHooks.filter((hook) =>
      ["onFileReady", "onFileTextIndexRequested"].includes(hook.hookName),
    ).length;

    const prepared = await Promise.all(
      fileKeys.map((fileKey, index) => prepareProxyFile(fileKey, `new-${index}`)),
    );
    const afterPrepareHooks = await listUploadHooks();
    expect(
      afterPrepareHooks.filter((hook) =>
        ["onFileReady", "onFileTextIndexRequested"].includes(hook.hookName),
      ),
    ).toHaveLength(baselineEffectCount);
    expect((await listStoredContents()).toSorted()).toEqual(["new-0", "new-1", "old", "old"]);

    const committed = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: prepared.map((upload, index) => ({
          kind: "write" as const,
          uploadId: upload.uploadId,
          fileKey: upload.fileKey,
          precondition: {
            kind: "revision" as const,
            revision: snapshots[index]?.revision ?? -1,
          },
        })),
      },
    });
    assert(committed.type === "json");

    const committedHooks = await listUploadHooks();
    const newlyQueuedHooks = committedHooks.slice(baselineHooks.length);
    expect((await listStoredContents()).toSorted()).toEqual(["new-0", "new-1"]);
    expect(newlyQueuedHooks.filter((hook) => hook.hookName === "onFileReady")).toHaveLength(2);
    expect(
      newlyQueuedHooks.filter((hook) => hook.hookName === "onFileTextIndexRequested"),
    ).toHaveLength(2);
  });

  it("rejects duplicate prepared upload identities and destinations", async () => {
    const first = await prepareProxyFile("prepared/duplicate.txt", "first");
    const duplicateUploadId = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: first.uploadId,
            fileKey: first.fileKey,
            precondition: { kind: "absent" },
          },
          {
            kind: "write",
            uploadId: first.uploadId,
            fileKey: first.fileKey,
            precondition: { kind: "absent" },
          },
        ],
      },
    });
    assert(duplicateUploadId.type === "error");
    assert(duplicateUploadId.status === 400);
    assert(duplicateUploadId.error.code === "INVALID_REQUEST");

    const second = await prepareProxyFile("prepared/duplicate.txt", "second");
    const duplicateDestination = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: first.uploadId,
            fileKey: first.fileKey,
            precondition: { kind: "absent" },
          },
          {
            kind: "write",
            uploadId: second.uploadId,
            fileKey: second.fileKey,
            precondition: { kind: "absent" },
          },
        ],
      },
    });
    assert(duplicateDestination.type === "error");
    assert(duplicateDestination.status === 400);
    assert(duplicateDestination.error.code === "INVALID_REQUEST");
  });

  it("rejects the losing prepared batch without publishing any of its objects", async () => {
    const firstBatch = [
      await prepareProxyFile("prepared/concurrent-a.txt", "first-a"),
      await prepareProxyFile("prepared/concurrent-b.txt", "first-b"),
    ];
    const secondBatch = [
      await prepareProxyFile("prepared/concurrent-a.txt", "second-a"),
      await prepareProxyFile("prepared/concurrent-b.txt", "second-b"),
    ];
    const toEntries = (batch: typeof firstBatch) =>
      batch.map((prepared) => ({
        kind: "write" as const,
        uploadId: prepared.uploadId,
        fileKey: prepared.fileKey,
        precondition: { kind: "absent" as const },
      }));

    const winner = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: { entries: toEntries(firstBatch) },
    });
    assert(winner.type === "json");
    const loser = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: { entries: toEntries(secondBatch) },
    });
    assert(loser.type === "error");
    assert(loser.status === 412);
    assert(loser.error.code === "FILE_PRECONDITION_FAILED");

    for (const [fileKey, content] of [
      ["prepared/concurrent-a.txt", "first-a"],
      ["prepared/concurrent-b.txt", "first-b"],
    ] as const) {
      const response = await fragment.callRouteRaw("GET", "/files/by-key/content", {
        query: { key: fileKey },
      });
      expect(await response.text()).toBe(content);
    }
  });

  it("retries a unique create race and re-evaluates the original absence precondition", async () => {
    const attempts = [
      await prepareProxyFile("prepared/unique-race.txt", "first"),
      await prepareProxyFile("prepared/unique-race.txt", "second"),
    ];
    const responses = await Promise.all(
      attempts.map((prepared) =>
        fragment.callRoute("POST", "/files/commit-prepared", {
          body: {
            entries: [
              {
                kind: "write",
                uploadId: prepared.uploadId,
                fileKey: prepared.fileKey,
                precondition: { kind: "absent" },
              },
            ],
          },
        }),
      ),
    );
    const successfulIndex = responses.findIndex((response) => response.type === "json");
    const failures = responses.filter((response) => response.type === "error");
    expect(successfulIndex).not.toBe(-1);
    expect(failures).toHaveLength(1);
    const failure = failures[0];
    assert(failure?.type === "error");
    assert(failure.status === 412);
    assert(failure.error.code === "FILE_PRECONDITION_FAILED");

    const content = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: "prepared/unique-race.txt" },
    });
    expect(await content.text()).toBe(successfulIndex === 0 ? "first" : "second");
  });

  it("rejects unknown, active, failed, aborted, and expired uploads", async () => {
    const active = await fragment.callRoute("POST", "/uploads", {
      body: {
        fileKey: "prepared/active.txt",
        filename: "active.txt",
        sizeBytes: 1,
        contentType: "text/plain",
      },
    });
    assert(active.type === "json");
    const failed = await prepareProxyFile("prepared/failed.txt", "failed");
    const aborted = await prepareProxyFile("prepared/aborted.txt", "aborted");
    const expired = await prepareProxyFile("prepared/expired.txt", "expired");

    for (const [uploadId, status, expiresAt] of [
      [failed.uploadId, "failed", undefined],
      [aborted.uploadId, "aborted", undefined],
      [expired.uploadId, "prepared", new Date(Date.now() - 1_000)],
    ] as const) {
      const uow = db.createUnitOfWork("write").forSchema(uploadSchema);
      uow.update("upload", uploadId, (b) => b.set({ status, ...(expiresAt ? { expiresAt } : {}) }));
      assert((await uow.executeMutations()).success);
    }

    const cases = [
      {
        uploadId: "missing-upload",
        fileKey: "prepared/missing.txt",
        code: "UPLOAD_NOT_FOUND",
        status: 404,
      },
      { ...active.data, code: "UPLOAD_INVALID_STATE", status: 409 },
      { ...failed, code: "UPLOAD_INVALID_STATE", status: 409 },
      { ...aborted, code: "UPLOAD_INVALID_STATE", status: 409 },
      { ...expired, code: "UPLOAD_EXPIRED", status: 410 },
    ];
    for (const expected of cases) {
      const response = await fragment.callRoute("POST", "/files/commit-prepared", {
        body: {
          entries: [
            {
              kind: "write",
              uploadId: expected.uploadId,
              fileKey: expected.fileKey,
              precondition: { kind: "absent" },
            },
          ],
        },
      });
      assert(response.type === "error");
      expect(response.status).toBe(expected.status);
      expect(response.error.code).toBe(expected.code);
    }
  });

  it("POST /files uploads and allows reading back content", async () => {
    const form = new FormData();
    const file = new File([Buffer.from("hello")], "hello.txt", {
      type: "text/plain",
    });
    form.set("file", file);
    form.set("keyParts", JSON.stringify(["users", 1, "avatar"]));
    form.set("metadata", JSON.stringify({ purpose: "test" }));
    form.set("tags", JSON.stringify(["profile"]));

    const response = await fragment.callRoute("POST", "/files", { body: form });
    assert(response.type === "json");
    assert(response.status === 200);
    assert(response.data.status === "ready");
    expectMutationResultWithoutTimestamps(response.data);
    const { fileKey } = response.data;

    const getResponse = await fragment.callRoute("GET", "/files/by-key", {
      query: { key: fileKey },
    });
    assert(getResponse.type === "json");
    expect(getResponse.data.fileKey).toBe(fileKey);
    assert(getResponse.data.filename === "hello.txt");
    assert(getResponse.data.revision === 0);

    const contentResponse = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: fileKey },
    });
    assert(contentResponse.status === 200);
    assert((await contentResponse.text()) === "hello");
  });

  it("enforces absent and revision preconditions and stores nothing for rejected writes", async () => {
    const fileKey = "workspace/conditional.txt";
    const initialResponse = await fragment.callRoute("POST", "/files", {
      body: createFileForm({
        content: "initial",
        filename: "conditional.txt",
        fileKey,
        precondition: { kind: "absent" },
      }),
    });
    assert(initialResponse.type === "json");

    const initialSnapshot = await fragment.callRoute("GET", "/files/by-key", {
      query: { key: fileKey },
    });
    assert(initialSnapshot.type === "json");
    assert(initialSnapshot.data.revision === 0);

    const replacementResponse = await fragment.callRoute("POST", "/files", {
      body: createFileForm({
        content: "replacement",
        filename: "conditional.txt",
        fileKey,
        precondition: { kind: "revision", revision: initialSnapshot.data.revision },
      }),
    });
    assert(replacementResponse.type === "json");

    const replacementSnapshot = await fragment.callRoute("GET", "/files/by-key", {
      query: { key: fileKey },
    });
    assert(replacementSnapshot.type === "json");
    assert(replacementSnapshot.data.revision === 1);

    const staleResponse = await fragment.callRoute("POST", "/files", {
      body: createFileForm({
        content: "stale overwrite",
        filename: "conditional.txt",
        fileKey,
        precondition: { kind: "revision", revision: initialSnapshot.data.revision },
      }),
    });
    assert(staleResponse.type === "error");
    assert(staleResponse.status === 412);
    assert(staleResponse.error.code === "FILE_PRECONDITION_FAILED");
    expect(await listStoredContents()).toEqual(["replacement"]);

    const contentResponse = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: fileKey },
    });
    assert(contentResponse.status === 200);
    assert((await contentResponse.text()) === "replacement");
  });

  it("keeps only the winning content when concurrent writes begin in the same millisecond", async () => {
    const fileKey = "workspace/concurrent.txt";
    const attempts = [
      { content: "first", filename: "concurrent.txt" },
      { content: "second", filename: "concurrent.txt" },
    ];
    const now = vi.spyOn(Date, "now").mockReturnValue(1_750_000_000_000);

    try {
      const responses = await Promise.all(
        attempts.map((attempt) =>
          fragment.callRoute("POST", "/files", {
            body: createFileForm({
              ...attempt,
              fileKey,
              precondition: { kind: "absent" },
            }),
          }),
        ),
      );

      const successfulIndex = responses.findIndex((response) => response.type === "json");
      const rejected = responses.filter((response) => response.type === "error");
      assert(successfulIndex !== -1);
      assert(rejected.length === 1);
      assert(rejected[0]?.type === "error");
      assert(rejected[0].status === 412);
      assert(rejected[0].error.code === "FILE_PRECONDITION_FAILED");

      const contentResponse = await fragment.callRouteRaw("GET", "/files/by-key/content", {
        query: { key: fileKey },
      });
      assert(contentResponse.status === 200);
      assert((await contentResponse.text()) === attempts[successfulIndex]?.content);

      expect(await listStoredContents()).toEqual([attempts[successfulIndex]?.content]);
    } finally {
      now.mockRestore();
    }
  });

  it("rejects malformed file write preconditions", async () => {
    const form = createFileForm({
      content: "unsafe",
      filename: "unsafe.txt",
      fileKey: "workspace/unsafe.txt",
    });
    form.set("precondition", "not-json");

    const response = await fragment.callRoute("POST", "/files", { body: form });
    assert(response.type === "error");
    assert(response.status === 400);
    assert(response.error.code === "INVALID_REQUEST");
  });

  it("GET /files/by-key/content rejects deleted files", async () => {
    const form = new FormData();
    const file = new File([Buffer.from("goodbye")], "goodbye.txt", {
      type: "text/plain",
    });
    form.set("file", file);
    form.set("keyParts", JSON.stringify(["users", 9, "goodbye"]));

    const createResponse = await fragment.callRoute("POST", "/files", {
      body: form,
    });
    assert(createResponse.type === "json");
    const { fileKey } = createResponse.data;

    const deleteResponse = await fragment.callRoute("DELETE", "/files/by-key", {
      query: { key: fileKey },
    });
    assert(deleteResponse.type === "json");
    expect(deleteResponse.data).toEqual({ ok: true });

    const contentResponse = await fragment.callRoute("GET", "/files/by-key/content", {
      query: { key: fileKey },
    });
    assert(contentResponse.type === "error");
    assert(contentResponse.status === 410);
    assert(contentResponse.error.code === "FILE_DELETED");
  });

  it("DELETE /files/by-key deletes the file's content with it", async () => {
    const form = new FormData();
    const file = new File([Buffer.from("deleted")], "deleted.txt", { type: "text/plain" });
    form.set("file", file);
    form.set("keyParts", JSON.stringify(["users", 10, "deleted"]));

    const createResponse = await fragment.callRoute("POST", "/files", { body: form });
    assert(createResponse.type === "json");
    expect(await listStoredContents()).toEqual(["deleted"]);

    const deleteResponse = await fragment.callRoute("DELETE", "/files/by-key", {
      query: { key: createResponse.data.fileKey },
    });
    assert(deleteResponse.type === "json");
    expect(deleteResponse.data).toEqual({ ok: true });
    expect(await listStoredContents()).toEqual([]);
  });

  it("POST /files allows re-uploading a deleted path without deleting the replacement bytes", async () => {
    const firstForm = new FormData();
    firstForm.set("file", new File([Buffer.from("first")], "first.txt", { type: "text/plain" }));
    firstForm.set("keyParts", JSON.stringify(["users", 11, "avatar"]));

    const firstCreate = await fragment.callRoute("POST", "/files", {
      body: firstForm,
    });
    assert(firstCreate.type === "json");

    const deleteResponse = await fragment.callRoute("DELETE", "/files/by-key", {
      query: { key: firstCreate.data.fileKey },
    });
    assert(deleteResponse.type === "json");

    const secondForm = new FormData();
    secondForm.set("file", new File([Buffer.from("second")], "second.txt", { type: "text/plain" }));
    secondForm.set("fileKey", firstCreate.data.fileKey);
    secondForm.set("precondition", JSON.stringify({ kind: "absent" }));

    const secondCreate = await fragment.callRoute("POST", "/files", {
      body: secondForm,
    });
    assert(secondCreate.type === "json");
    assert(secondCreate.data.status === "ready");
    assert(secondCreate.data.filename === "second.txt");

    const beforeDrain = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: firstCreate.data.fileKey },
    });
    assert(beforeDrain.status === 200);
    assert((await beforeDrain.text()) === "second");

    await drainDurableHooks(fragment);

    const afterDrain = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: firstCreate.data.fileKey },
    });
    assert(afterDrain.status === 200);
    assert((await afterDrain.text()) === "second");
  });

  it("GET /files supports prefix pagination", async () => {
    const createForm = (name: string, keyParts: (string | number)[]) => {
      const form = new FormData();
      const file = new File([Buffer.from(name)], `${name}.txt`, {
        type: "text/plain",
      });
      form.set("file", file);
      form.set("keyParts", JSON.stringify(keyParts));
      return form;
    };

    await fragment.callRoute("POST", "/files", {
      body: createForm("one", ["users", 1, "one"]),
    });
    await fragment.callRoute("POST", "/files", {
      body: createForm("two", ["users", 1, "two"]),
    });
    await fragment.callRoute("POST", "/files", {
      body: createForm("other", ["users", 2, "other"]),
    });

    const response = await fragment.callRoute("GET", "/files", {
      query: {
        prefix: "users/1/",
        pageSize: "1",
      },
    });
    assert(response.type === "json");
    expect(response.data.files).toHaveLength(1);
    assert(response.data.hasNextPage);
    assert(response.data.files[0]?.fileKey.startsWith("users/1/"));
  });

  it("GET /files paginates prefixes without SQL pattern matching", async () => {
    const prefix = "bla/wilcokruijer.github.io/.git/refs/remotes/origin/";
    expect(Buffer.byteLength(`${prefix}%`, "utf8")).toBeGreaterThan(50);

    for (const fileKey of [`${prefix}HEAD`, `${prefix}main`, `${prefix.slice(0, -1)}0/outside`]) {
      const response = await fragment.callRoute("POST", "/files", {
        body: createFileForm({ content: fileKey, filename: path.basename(fileKey), fileKey }),
      });
      assert(response.type === "json");
    }

    const firstPage = await fragment.callRoute("GET", "/files", {
      query: { prefix, pageSize: "1", status: "ready" },
    });
    assert(firstPage.type === "json");
    expect(firstPage.data.files.map((file) => file.fileKey)).toEqual([`${prefix}HEAD`]);
    assert(firstPage.data.hasNextPage);
    assert(firstPage.data.cursor);

    const secondPage = await fragment.callRoute("GET", "/files", {
      query: {
        prefix,
        pageSize: "1",
        status: "ready",
        cursor: firstPage.data.cursor,
      },
    });
    assert(secondPage.type === "json");
    expect(secondPage.data.files.map((file) => file.fileKey)).toEqual([`${prefix}main`]);
    assert(!secondPage.data.hasNextPage);
    expect(secondPage.data.cursor).toBeUndefined();
  });

  it("GET /files treats unscoped prefix pattern characters literally", async () => {
    const prefix = "literal_%/";
    for (const fileKey of [
      "literal-/before.txt",
      `${prefix}inside.txt`,
      "literal_ax/outside.txt",
    ]) {
      const response = await fragment.callRoute("POST", "/files", {
        body: createFileForm({ content: fileKey, filename: path.basename(fileKey), fileKey }),
      });
      assert(response.type === "json");
    }

    const response = await fragment.callRoute("GET", "/files", {
      query: { prefix, pageSize: "20", status: "ready" },
    });
    assert(response.type === "json");
    expect(response.data.files.map((file) => file.fileKey)).toEqual([`${prefix}inside.txt`]);
    assert(!response.data.hasNextPage);
  });

  it("GET /files filters prefix-scoped pages with a glob", async () => {
    const createForm = (fileKey: string) => {
      const form = new FormData();
      form.set("file", new File([fileKey], fileKey.split("/").at(-1) ?? "file.txt"));
      form.set("fileKey", fileKey);
      return form;
    };

    await fragment.callRoute("POST", "/files", {
      body: createForm("projects/one.ts"),
    });
    await fragment.callRoute("POST", "/files", {
      body: createForm("projects/nested/two.ts"),
    });
    await fragment.callRoute("POST", "/files", {
      body: createForm("outside/three.ts"),
    });

    const response = await fragment.callRoute("GET", "/files", {
      query: { glob: "projects/**/*.ts", pageSize: "20" },
    });

    assert(response.type === "json");
    expect(response.data.files.map((file) => file.fileKey)).toEqual([
      "projects/nested/two.ts",
      "projects/one.ts",
    ]);
  });

  it("GET /files preserves the underlying cursor when a glob produces an empty page", async () => {
    const createForm = (fileKey: string) => {
      const form = new FormData();
      form.set("file", new File([fileKey], fileKey.split("/").at(-1) ?? "file.txt"));
      form.set("fileKey", fileKey);
      return form;
    };

    await fragment.callRoute("POST", "/files", {
      body: createForm("scope/a.bin"),
    });
    await fragment.callRoute("POST", "/files", {
      body: createForm("scope/b.txt"),
    });

    const firstPage = await fragment.callRoute("GET", "/files", {
      query: { glob: "scope/*.txt", pageSize: "1" },
    });
    assert(firstPage.type === "json");
    expect(firstPage.data.files).toEqual([]);
    assert(firstPage.data.hasNextPage);
    assert(firstPage.data.cursor);

    const secondPage = await fragment.callRoute("GET", "/files", {
      query: { glob: "scope/*.txt", pageSize: "1", cursor: firstPage.data.cursor },
    });
    assert(secondPage.type === "json");
    expect(secondPage.data.files.map((file) => file.fileKey)).toEqual(["scope/b.txt"]);
  });

  it("GET /files rejects combining prefix and glob", async () => {
    const response = await fragment.callRoute("GET", "/files", {
      query: { prefix: "projects/", glob: "projects/**/*.ts" },
    });

    assert(response.type === "error");
    assert(response.status === 400);
    assert(response.error.code === "INVALID_REQUEST");
  });

  it("GET /files supports larger explicit page sizes", async () => {
    const response = await fragment.callRoute("GET", "/files", {
      query: { pageSize: "200" },
    });

    assert(response.type === "json");
    assert(response.status === 200);
    expect(response.data.files).toEqual([]);
  });

  it("GET /files rejects invalid page sizes", async () => {
    const response = await fragment.callRoute("GET", "/files", {
      query: { pageSize: "501" },
    });

    assert(response.type === "error");
    assert(response.status === 400);
    assert(response.error.code === "INVALID_REQUEST");
  });

  it("POST /files/search/hydrate rejects search offsets above 30 MiB", async () => {
    const response = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: ["workspace/file.txt"],
        keywords: ["workflow"],
        excludedTerms: [],
        searchOffset: 30 * 1024 * 1024 + 1,
        maxBytes: 30 * 1024 * 1024,
      },
    });

    assert(response.type === "error");
    assert(response.status === 400);
  });

  it("POST /files/search/hydrate rejects hydration budgets above 30 MiB", async () => {
    const response = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: ["workspace/file.txt"],
        keywords: ["workflow"],
        excludedTerms: [],
        maxBytes: 30 * 1024 * 1024 + 1,
      },
    });

    assert(response.type === "error");
    assert(response.status === 400);
  });

  it("GET /files supports delimiter directory listings", async () => {
    const createForm = (name: string, keyParts: (string | number)[]) => {
      const form = new FormData();
      const file = new File([Buffer.from(name)], `${name}.txt`, {
        type: "text/plain",
      });
      form.set("file", file);
      form.set("keyParts", JSON.stringify(keyParts));
      return form;
    };

    await fragment.callRoute("POST", "/files", {
      body: createForm("one", ["users", 1, "one"]),
    });
    await fragment.callRoute("POST", "/files", {
      body: createForm("two", ["users", 1, "nested", "two"]),
    });
    await fragment.callRoute("POST", "/files", {
      body: createForm("other", ["users", 2, "other"]),
    });

    const response = await fragment.callRoute("GET", "/files", {
      query: {
        prefix: "users/1/",
        delimiter: "/",
        pageSize: "20",
      },
    });

    assert(response.type === "json");
    expect(response.data.files.map((file) => file.fileKey)).toEqual(["users/1/one"]);
    expect(response.data.directories).toMatchObject([
      {
        name: "nested",
        prefix: "users/1/nested/",
      },
    ]);
    assert(!response.data.hasNextPage);
  });
});
