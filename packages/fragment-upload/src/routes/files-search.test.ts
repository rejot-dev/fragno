import { afterAll, beforeAll, beforeEach, describe, expect, it, assert } from "vitest";

import { instantiate } from "@fragno-dev/core";
import { getInternalFragment } from "@fragno-dev/db";
import { buildDatabaseFragmentsTest, drainDurableHooks } from "@fragno-dev/test";

import { uploadFragmentDefinition } from "../definition";
import { uploadSchema } from "../schema";
import { MAX_SEARCH_LINE_TEXT_LENGTH, type TextIndexOptions } from "../text-index";
import { uploadRoutes } from "./index";

const createSearchTestBuild = (textIndex: TextIndexOptions) =>
  buildDatabaseFragmentsTest()
    .withTestAdapter({ type: "drizzle-pglite" })
    .withDbRoundtripGuard(true)
    .withFragment(
      "upload",
      instantiate(uploadFragmentDefinition)
        .withConfig({ maxFileBytes: 1024 * 1024, textIndex })
        .withRoutes(uploadRoutes),
    )
    .build();

type SearchTestFragment = Awaited<
  ReturnType<typeof createSearchTestBuild>
>["fragments"]["upload"]["fragment"];

async function writeTextFile(
  fragment: SearchTestFragment,
  fileKey: string,
  content: string,
  contentType: string,
) {
  const form = new FormData();
  form.set("fileKey", fileKey);
  form.set("file", new File([content], fileKey.split("/").at(-1)!, { type: contentType }));
  const response = await fragment.callRoute("POST", "/files", { body: form });
  assert(response.type === "json");
  assert(response.data.status === "ready");
}

type SearchTestBuild = Awaited<ReturnType<typeof createSearchTestBuild>>;

/** The durable hooks the upload fragment has queued, oldest first. */
async function listUploadHooks(build: SearchTestBuild) {
  const internalFragment = getInternalFragment(build.test.adapter);
  return await internalFragment.inContext(async function () {
    return await this.handlerTx()
      .withServiceCalls(
        () => [internalFragment.services.hookService.getHooksByNamespace("upload")] as const,
      )
      .transform(({ serviceResult: [result] }) => result)
      .execute();
  });
}

/** Every match of a search, as `path:text`, through every candidate page. */
async function searchMatches(fragment: SearchTestFragment, glob: string, keywords: string[]) {
  const matches: string[] = [];
  let cursor: { pass: number; indexCursor?: string } | undefined;
  do {
    const candidatePage = await fragment.callRoute("POST", "/files/search", {
      body: { glob, keywords, ...(cursor ? { cursor } : {}) },
    });
    assert(candidatePage.type === "json");
    cursor = candidatePage.data.cursor;
    // A term page can hold only files the index no longer holds, which the last pass finds.
    if (candidatePage.data.candidates.length === 0) {
      continue;
    }
    const hydrated = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: candidatePage.data.candidates.map((candidate) => candidate.key),
        keywords,
        excludedTerms: candidatePage.data.excludedTerms,
        maxBytes: 1024 * 1024,
      },
    });
    assert(hydrated.type === "json");
    matches.push(...hydrated.data.matches.map((match) => `${match.path}:${match.text}`));
  } while (cursor);
  return matches;
}

describe("text index search", () => {
  let build!: SearchTestBuild;

  beforeAll(async () => {
    build = await createSearchTestBuild({ enabled: true });
  });

  beforeEach(async () => {
    await build.test.resetDatabase();
  });

  afterAll(async () => {
    await build.test.cleanup();
  });

  const prepareBatchTextUpload = async (input: {
    fileKey: string;
    content: string;
    contentType?: string;
  }) => {
    const { fragment } = build.fragments.upload;
    const contentType = input.contentType ?? "text/plain";
    const created = await fragment.callRoute("POST", "/uploads", {
      body: {
        fileKey: input.fileKey,
        filename: input.fileKey.split("/").at(-1) ?? "file.txt",
        sizeBytes: Buffer.byteLength(input.content),
        contentType,
        publicationMode: "batch",
      },
    });
    assert(created.type === "json");
    assert(created.data.publicationMode === "batch");

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(input.content));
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

    return { created: created.data, write: prepared.data.write };
  };

  const searchCandidateKeys = async (input: { glob: string; query: string }) => {
    const response = await build.fragments.upload.fragment.callRoute("POST", "/files/search", {
      body: {
        glob: input.glob,
        keywords: [input.query],
      },
    });
    assert(response.type === "json");
    return response.data.candidates.map((candidate) => candidate.key);
  };

  it("stores POST /files content in the upload database", async () => {
    const { fragment, db } = build.fragments.upload;
    const form = new FormData();
    form.set("fileKey", "reports/q1.txt");
    form.set("file", new File(["database bytes"], "q1.txt", { type: "text/plain" }));

    const uploadResponse = await fragment.callRoute("POST", "/files", { body: form });
    assert(uploadResponse.type === "json");
    assert(uploadResponse.data.status === "ready");

    const contentResponse = await fragment.callRouteRaw("GET", "/files/by-key/content", {
      query: { key: "reports/q1.txt" },
    });
    assert(contentResponse.status === 200);
    assert(contentResponse.headers.get("Content-Type") === "text/plain");
    assert((await contentResponse.text()) === "database bytes");

    const fileUow = db
      .createUnitOfWork("read-file")
      .forSchema(uploadSchema)
      .findFirst("file", (b) =>
        b.whereIndex("idx_file_key", (eb) => eb("key", "=", "reports/q1.txt")),
      );
    await fileUow.executeRetrieve();
    const storedFile = (await fileUow.retrievalPhase)[0];
    expect(storedFile?.objectKey).toBeTruthy();

    const objectUow = db
      .createUnitOfWork("read-object")
      .forSchema(uploadSchema)
      .findFirst("storage_object", (b) =>
        b.whereIndex("idx_storage_object_key", (eb) =>
          eb("storageKey", "=", storedFile!.objectKey),
        ),
      );
    await objectUow.executeRetrieve();
    const storedObject = (await objectUow.retrievalPhase)[0];
    assert(Buffer.from(storedObject!.body).toString("utf8") === "database bytes");
  });

  it("indexes uploaded text and searches through the inverted index", async () => {
    const { fragment } = build.fragments.upload;

    await writeTextFile(
      fragment,
      "workspace/src/workflows.ts",
      [
        "import { workflow } from './runtime';",
        "export const createWorkflow = () => workflow();",
        "createWorkflow();",
      ].join("\n"),
      "application/typescript",
    );
    await writeTextFile(
      fragment,
      "workspace/src/users.ts",
      "export const createUser = () => {};",
      "application/typescript",
    );
    await writeTextFile(
      fragment,
      "workspace/README.md",
      "createWorkflow is documented here",
      "text/markdown",
    );

    await drainDurableHooks(fragment);

    const searchResponse = await fragment.callRoute("POST", "/files/search", {
      body: {
        glob: "/workspace/**/*.ts",
        keywords: ["createWorkflow"],
        options: {
          caseSensitive: false,
          contextBefore: 1,
          contextAfter: 1,
          maxMatches: 50,
        },
      },
    });

    assert(searchResponse.type === "json");
    expect(searchResponse.data).toMatchInlineSnapshot(`
      {
        "candidateFiles": 1,
        "candidates": [
          {
            "byteLength": 103,
            "count": 2,
            "key": "workspace/src/workflows.ts",
          },
        ],
        "excludedTerms": [],
        "hasMoreCandidates": false,
      }
    `);

    const hydrateResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: searchResponse.data.candidates.map((candidate) => candidate.key),
        keywords: ["createWorkflow"],
        excludedTerms: [],
        maxBytes: 1024 * 1024,
        options: {
          caseSensitive: false,
          contextBefore: 1,
          contextAfter: 1,
          maxMatches: 50,
        },
      },
    });

    assert(hydrateResponse.type === "json");
    expect(hydrateResponse.data).toMatchInlineSnapshot(`
      {
        "consumedCandidates": 1,
        "matches": [
          {
            "column": 14,
            "contextAfter": [
              "createWorkflow();",
            ],
            "contextBefore": [
              "import { workflow } from './runtime';",
            ],
            "endOffset": 65,
            "line": 2,
            "lineText": "export const createWorkflow = () => workflow();",
            "path": "workspace/src/workflows.ts",
            "startOffset": 51,
            "text": "createWorkflow",
          },
          {
            "column": 1,
            "contextAfter": [],
            "contextBefore": [
              "export const createWorkflow = () => workflow();",
            ],
            "endOffset": 100,
            "line": 3,
            "lineText": "createWorkflow();",
            "path": "workspace/src/workflows.ts",
            "startOffset": 86,
            "text": "createWorkflow",
          },
        ],
        "scannedBytes": 103,
        "scannedFiles": 1,
        "skippedCandidates": [],
        "truncated": false,
      }
    `);
  });

  it("falls back to document candidates for literal queries without index terms", async () => {
    const { fragment } = build.fragments.upload;
    const content = "export const transform = (value) => value => value;";
    const form = new FormData();
    form.set("fileKey", "workspace/src/operator.ts");
    form.set("file", new File([content], "operator.ts", { type: "application/typescript" }));
    const uploadResponse = await fragment.callRoute("POST", "/files", { body: form });
    assert(uploadResponse.type === "json");
    await drainDurableHooks(fragment);

    const candidateResponse = await fragment.callRoute("POST", "/files/search", {
      body: {
        glob: "/workspace/**/*.ts",
        keywords: ["=>"],
      },
    });

    assert(candidateResponse.type === "json");
    expect(candidateResponse.data.candidates).toEqual([
      {
        key: "workspace/src/operator.ts",
        count: 0,
        byteLength: new TextEncoder().encode(content).byteLength,
      },
    ]);

    const hydrateResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: candidateResponse.data.candidates.map((candidate) => candidate.key),
        keywords: ["=>"],
        excludedTerms: [],
        maxBytes: 1024 * 1024,
      },
    });

    assert(hydrateResponse.type === "json");
    expect(hydrateResponse.data.matches).toMatchObject([
      {
        path: "workspace/src/operator.ts",
        line: 1,
        text: "=>",
        lineText: "export const transform = (value) => value => value;",
      },
      {
        path: "workspace/src/operator.ts",
        line: 1,
        text: "=>",
        lineText: "export const transform = (value) => value => value;",
      },
    ]);
    expect(hydrateResponse.data).toMatchObject({
      scannedFiles: 1,
      scannedBytes: Buffer.byteLength(content),
      consumedCandidates: 1,
      truncated: false,
    });
  });

  it("indexes a batch upload only after atomic publication", async () => {
    const { fragment } = build.fragments.upload;
    const prepared = await prepareBatchTextUpload({
      fileKey: "batch/search/new-document.txt",
      content: "batchPublicationToken appears only after commit",
    });

    const preparedStatus = await fragment.callRoute("GET", "/uploads/:uploadId", {
      pathParams: { uploadId: prepared.created.uploadId },
    });
    assert(preparedStatus.type === "json");
    expect(preparedStatus.data).toMatchObject({
      publicationMode: "batch",
      status: "prepared",
    });

    await drainDurableHooks(fragment);
    expect(
      await searchCandidateKeys({
        glob: "batch/**/*.txt",
        query: "batchPublicationToken",
      }),
    ).toEqual([]);

    const committed = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: prepared.write.uploadId,
            fileKey: prepared.write.fileKey,
            precondition: { kind: "absent" },
          },
        ],
      },
    });
    assert(committed.type === "json");

    expect(
      await searchCandidateKeys({
        glob: "batch/**/*.txt",
        query: "batchPublicationToken",
      }),
    ).toEqual([]);

    await drainDurableHooks(fragment);
    expect(
      await searchCandidateKeys({
        glob: "batch/**/*.txt",
        query: "batchPublicationToken",
      }),
    ).toEqual([prepared.write.fileKey]);

    const completedStatus = await fragment.callRoute("GET", "/uploads/:uploadId", {
      pathParams: { uploadId: prepared.created.uploadId },
    });
    assert(completedStatus.type === "json");
    expect(completedStatus.data).toMatchObject({
      publicationMode: "batch",
      status: "completed",
    });
  });

  it("keeps the published search index until a batch replacement commits", async () => {
    const { fragment } = build.fragments.upload;
    const fileKey = "batch/search/replaced-document.txt";
    const form = new FormData();
    form.set("fileKey", fileKey);
    form.set(
      "file",
      new File(["stableSearchToken"], "replaced-document.txt", { type: "text/plain" }),
    );
    const initial = await fragment.callRoute("POST", "/files", { body: form });
    assert(initial.type === "json");
    const initialSnapshot = await fragment.callRoute("GET", "/files/by-key", {
      query: { key: fileKey },
    });
    assert(initialSnapshot.type === "json");
    await drainDurableHooks(fragment);

    const replacement = await prepareBatchTextUpload({
      fileKey,
      content: "replacementSearchToken",
    });
    await drainDurableHooks(fragment);

    expect(
      await searchCandidateKeys({ glob: "batch/**/*.txt", query: "stableSearchToken" }),
    ).toEqual([fileKey]);
    expect(
      await searchCandidateKeys({ glob: "batch/**/*.txt", query: "replacementSearchToken" }),
    ).toEqual([]);

    const committed = await fragment.callRoute("POST", "/files/commit-prepared", {
      body: {
        entries: [
          {
            kind: "write",
            uploadId: replacement.write.uploadId,
            fileKey: replacement.write.fileKey,
            precondition: { kind: "revision", revision: initialSnapshot.data.revision },
          },
        ],
      },
    });
    assert(committed.type === "json");
    await drainDurableHooks(fragment);

    expect(
      await searchCandidateKeys({ glob: "batch/**/*.txt", query: "stableSearchToken" }),
    ).toEqual([]);
    expect(
      await searchCandidateKeys({ glob: "batch/**/*.txt", query: "replacementSearchToken" }),
    ).toEqual([fileKey]);
  });

  it("scans the next candidate when an earlier one was replaced before reindexing", async () => {
    const { fragment } = build.fragments.upload;
    const writeFiles = async (files: Record<string, string>) => {
      const response = await fragment.callRoute("POST", "/files/apply-edits", {
        body: {
          edits: Object.entries(files).map(([fileKey, content]) => ({
            kind: "write" as const,
            fileKey,
            content,
          })),
        },
      });
      assert(response.type === "json");
    };
    await writeFiles({ "notes/first.txt": "needle", "notes/second.txt": "needle" });
    await drainDurableHooks(fragment);
    // Deletes the content the first file's index document names, until its reindexing runs.
    await writeFiles({ "notes/first.txt": "needle, rewritten" });

    const hydrated = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: ["notes/first.txt", "notes/second.txt"],
        keywords: ["needle"],
        excludedTerms: [],
        maxBytes: 6,
      },
    });

    assert(hydrated.type === "json");
    expect(hydrated.data).toMatchObject({
      matches: [{ path: "notes/second.txt", text: "needle" }],
      skippedCandidates: [{ key: "notes/first.txt", reason: "not_found" }],
      consumedCandidates: 2,
      truncated: false,
    });
  });

  it("limits text search candidate files before downloading file contents", async () => {
    const { fragment } = build.fragments.upload;

    for (const fileKey of ["workspace/src/a.ts", "workspace/src/b.ts", "workspace/src/c.ts"]) {
      const form = new FormData();
      form.set("fileKey", fileKey);
      form.set(
        "file",
        new File([`export const createWorkflow = '${fileKey}';\n`], fileKey.split("/").at(-1)!, {
          type: "application/typescript",
        }),
      );
      const uploadResponse = await fragment.callRoute("POST", "/files", { body: form });
      assert(uploadResponse.type === "json");
    }

    await drainDurableHooks(fragment);

    const searchResponse = await fragment.callRoute("POST", "/files/search", {
      body: {
        glob: "workspace/**/*.ts",
        keywords: ["createWorkflow"],
        maxCandidateFiles: 2,
      },
    });

    assert(searchResponse.type === "json");
    expect(searchResponse.data).toMatchInlineSnapshot(`
      {
        "candidateFiles": 2,
        "candidates": [
          {
            "byteLength": 52,
            "count": 1,
            "key": "workspace/src/a.ts",
          },
          {
            "byteLength": 52,
            "count": 1,
            "key": "workspace/src/b.ts",
          },
        ],
        "cursor": {
          "indexCursor": "eyJ2IjoxLCJpbmRleE5hbWUiOiJpZHhfZmlsZV90ZXh0X3Rlcm1fdGVybV9rZXkiLCJvcmRlckRpcmVjdGlvbiI6ImFzYyIsInBhZ2VTaXplIjoyLCJpbmRleFZhbHVlcyI6eyJ0ZXJtIjoiY3JlYXRld29ya2Zsb3ciLCJrZXkiOiJ3b3Jrc3BhY2Uvc3JjL2IudHMiLCJfaW50ZXJuYWxJZCI6IjM1In19",
          "pass": 0,
        },
        "excludedTerms": [],
        "hasMoreCandidates": true,
      }
    `);

    const cursor = searchResponse.data.cursor;
    assert(cursor);

    const nextSearchResponse = await fragment.callRoute("POST", "/files/search", {
      body: {
        glob: "workspace/**/*.ts",
        keywords: ["createWorkflow"],
        maxCandidateFiles: 2,
        cursor,
      },
    });

    assert(nextSearchResponse.type === "json");
    expect(nextSearchResponse.data).toMatchInlineSnapshot(`
      {
        "candidateFiles": 1,
        "candidates": [
          {
            "byteLength": 52,
            "count": 1,
            "key": "workspace/src/c.ts",
          },
        ],
        "excludedTerms": [],
        "hasMoreCandidates": false,
      }
    `);

    const hydrateResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: searchResponse.data.candidates.map((candidate) => candidate.key),
        keywords: ["createWorkflow"],
        excludedTerms: [],
        maxBytes: 1024 * 1024,
      },
    });

    assert(hydrateResponse.type === "json");
    expect(hydrateResponse.data).toMatchInlineSnapshot(`
      {
        "consumedCandidates": 2,
        "matches": [
          {
            "column": 14,
            "contextAfter": [],
            "contextBefore": [],
            "endOffset": 27,
            "line": 1,
            "lineText": "export const createWorkflow = 'workspace/src/a.ts';",
            "path": "workspace/src/a.ts",
            "startOffset": 13,
            "text": "createWorkflow",
          },
          {
            "column": 14,
            "contextAfter": [],
            "contextBefore": [],
            "endOffset": 27,
            "line": 1,
            "lineText": "export const createWorkflow = 'workspace/src/b.ts';",
            "path": "workspace/src/b.ts",
            "startOffset": 13,
            "text": "createWorkflow",
          },
        ],
        "scannedBytes": 104,
        "scannedFiles": 2,
        "skippedCandidates": [],
        "truncated": false,
      }
    `);

    const nextHydrateResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: nextSearchResponse.data.candidates.map((candidate) => candidate.key),
        keywords: ["createWorkflow"],
        excludedTerms: [],
        maxBytes: 1024 * 1024,
      },
    });

    assert(nextHydrateResponse.type === "json");
    expect(nextHydrateResponse.data).toMatchInlineSnapshot(`
      {
        "consumedCandidates": 1,
        "matches": [
          {
            "column": 14,
            "contextAfter": [],
            "contextBefore": [],
            "endOffset": 27,
            "line": 1,
            "lineText": "export const createWorkflow = 'workspace/src/c.ts';",
            "path": "workspace/src/c.ts",
            "startOffset": 13,
            "text": "createWorkflow",
          },
        ],
        "scannedBytes": 52,
        "scannedFiles": 1,
        "skippedCandidates": [],
        "truncated": false,
      }
    `);
  });

  it("matches any keyword through one index pass per keyword without repeating files", async () => {
    const { fragment } = build.fragments.upload;
    const files = {
      "workspace/src/a.ts": "export const alpha = beta;\n",
      "workspace/src/b.ts": "export const beta = 1;\n",
      "workspace/src/c.ts": "export const alpha = 2;\n",
    };
    for (const [fileKey, content] of Object.entries(files)) {
      await writeTextFile(fragment, fileKey, content, "application/typescript");
    }
    await drainDurableHooks(fragment);

    expect(await searchMatches(fragment, "workspace/**/*.ts", ["alpha", "beta"])).toEqual([
      "workspace/src/a.ts:alpha",
      "workspace/src/a.ts:beta",
      "workspace/src/c.ts:alpha",
      "workspace/src/b.ts:beta",
    ]);
  });

  it("resumes hydration from a character offset within one file", async () => {
    const { fragment } = build.fragments.upload;
    const fileKey = "workspace/src/repeated.txt";
    const content = "needle needle needle needle needle";
    const form = new FormData();
    form.set("fileKey", fileKey);
    form.set("file", new File([content], "repeated.txt", { type: "text/plain" }));
    const uploadResponse = await fragment.callRoute("POST", "/files", { body: form });
    assert(uploadResponse.type === "json");
    await drainDurableHooks(fragment);

    const firstPage = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: [fileKey],
        keywords: ["needle"],
        excludedTerms: [],
        options: { maxMatches: 2 },
        maxBytes: 1024 * 1024,
      },
    });

    assert(firstPage.type === "json");
    expect(firstPage.data.matches.map((match) => match.startOffset)).toEqual([0, 7]);
    expect(firstPage.data).toMatchObject({
      consumedCandidates: 0,
      nextSearchOffset: 14,
      truncated: { reason: "max_matches" },
    });

    const secondPage = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: [fileKey],
        keywords: ["needle"],
        excludedTerms: [],
        options: { maxMatches: 2 },
        searchOffset: firstPage.data.nextSearchOffset,
        maxBytes: 1024 * 1024,
      },
    });

    assert(secondPage.type === "json");
    expect(secondPage.data.matches.map((match) => match.startOffset)).toEqual([14, 21]);
    expect(secondPage.data).toMatchObject({
      consumedCandidates: 0,
      nextSearchOffset: 28,
      truncated: { reason: "max_matches" },
    });
  });

  it("continues from a resumed file into the next candidate", async () => {
    const { fragment } = build.fragments.upload;
    const files = [
      { key: "workspace/src/resumed-a.txt", content: "needle needle" },
      { key: "workspace/src/resumed-b.txt", content: "needle" },
    ];

    for (const file of files) {
      const form = new FormData();
      form.set("fileKey", file.key);
      form.set("file", new File([file.content], file.key, { type: "text/plain" }));
      const uploadResponse = await fragment.callRoute("POST", "/files", { body: form });
      assert(uploadResponse.type === "json");
    }
    await drainDurableHooks(fragment);

    const hydrateResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: files.map((file) => file.key),
        keywords: ["needle"],
        excludedTerms: [],
        options: { maxMatches: 2 },
        searchOffset: 7,
        maxBytes: 1024 * 1024,
      },
    });

    assert(hydrateResponse.type === "json");
    expect(
      hydrateResponse.data.matches.map((match) => ({
        path: match.path,
        startOffset: match.startOffset,
      })),
    ).toEqual([
      { path: files[0]?.key, startOffset: 7 },
      { path: files[1]?.key, startOffset: 0 },
    ]);
    expect(hydrateResponse.data).toMatchObject({
      consumedCandidates: 2,
      truncated: false,
    });
    expect(hydrateResponse.data.nextSearchOffset).toBeUndefined();
  });

  it("applies a continuation offset to the current file revision", async () => {
    const { fragment } = build.fragments.upload;
    const fileKey = "workspace/src/replaced-between-pages.txt";
    const uploadFile = async (content: string) => {
      const form = new FormData();
      form.set("fileKey", fileKey);
      form.set("file", new File([content], "replaced-between-pages.txt", { type: "text/plain" }));
      const response = await fragment.callRoute("POST", "/files", { body: form });
      assert(response.type === "json");
      await drainDurableHooks(fragment);
    };

    await uploadFile("needle needle needle");
    const firstPage = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: [fileKey],
        keywords: ["needle"],
        excludedTerms: [],
        options: { maxMatches: 1 },
        maxBytes: 1024 * 1024,
      },
    });
    assert(firstPage.type === "json");
    assert(firstPage.data.nextSearchOffset === 7);

    await uploadFile("prefix needle needle");
    const nextPage = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: [fileKey],
        keywords: ["needle"],
        excludedTerms: [],
        options: { maxMatches: 1 },
        searchOffset: firstPage.data.nextSearchOffset,
        maxBytes: 1024 * 1024,
      },
    });

    assert(nextPage.type === "json");
    expect(nextPage.data.matches.map((match) => match.startOffset)).toEqual([7]);
    assert(nextPage.data.nextSearchOffset === 14);
  });

  it("bounds repeated source lines in hydrated search responses", async () => {
    const { fragment } = build.fragments.upload;
    const fileKey = "workspace/src/large-line.txt";
    const content = `${"a".repeat(10_000)}${" needle".repeat(500)}${"b".repeat(10_000)}`;
    const form = new FormData();
    form.set("fileKey", fileKey);
    form.set("file", new File([content], "large-line.txt", { type: "text/plain" }));
    const uploadResponse = await fragment.callRoute("POST", "/files", { body: form });
    assert(uploadResponse.type === "json");
    await drainDurableHooks(fragment);

    const hydrateResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: [fileKey],
        keywords: ["needle"],
        excludedTerms: [],
        options: { maxMatches: 100 },
        maxBytes: 1024 * 1024,
      },
    });

    assert(hydrateResponse.type === "json");
    expect(hydrateResponse.data.matches).toHaveLength(100);
    assert(
      hydrateResponse.data.matches.every(
        (match) =>
          match.lineText.length <= MAX_SEARCH_LINE_TEXT_LENGTH && match.lineText.includes("needle"),
      ),
    );
    expect(JSON.stringify(hydrateResponse.data).length).toBeLessThan(1_500_000);
  });

  it("hydrates only explicit candidates within the byte budget", async () => {
    const { fragment } = build.fragments.upload;
    const files = [
      {
        key: "workspace/src/a.ts",
        content: "export const createWorkflow = 'a';\n",
      },
      {
        key: "workspace/src/b.ts",
        content: "export const createWorkflow = 'b';\n",
      },
      {
        key: "workspace/src/c.ts",
        content: "export const createWorkflow = 'c';\n",
      },
    ];

    for (const file of files) {
      const form = new FormData();
      form.set("fileKey", file.key);
      form.set(
        "file",
        new File([file.content], file.key.split("/").at(-1)!, {
          type: "application/typescript",
        }),
      );
      const uploadResponse = await fragment.callRoute("POST", "/files", { body: form });
      assert(uploadResponse.type === "json");
    }

    await drainDurableHooks(fragment);

    const firstPage = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: [files[0]!.key, files[2]!.key],
        keywords: ["createWorkflow"],
        excludedTerms: [],
        maxBytes: Buffer.byteLength(files[0]!.content),
      },
    });

    assert(firstPage.type === "json");
    expect(firstPage.data.matches.map((match) => match.path)).toEqual([files[0]!.key]);
    expect(firstPage.data).toMatchObject({
      scannedFiles: 1,
      consumedCandidates: 1,
      skippedCandidates: [],
      nextSearchOffset: 0,
      truncated: { reason: "max_bytes" },
    });

    const remainingPage = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: [files[2]!.key],
        keywords: ["createWorkflow"],
        excludedTerms: [],
        maxBytes: Buffer.byteLength(files[2]!.content),
      },
    });

    assert(remainingPage.type === "json");
    expect(remainingPage.data.matches.map((match) => match.path)).toEqual([files[2]!.key]);
  });

  it("skips a candidate larger than the complete byte budget", async () => {
    const { fragment } = build.fragments.upload;
    const fileKey = "workspace/src/large.ts";
    const content = "export const createWorkflow = 'larger than the budget';\n";
    const form = new FormData();
    form.set("fileKey", fileKey);
    form.set("file", new File([content], "large.ts", { type: "application/typescript" }));
    const uploadResponse = await fragment.callRoute("POST", "/files", { body: form });
    assert(uploadResponse.type === "json");
    await drainDurableHooks(fragment);

    const hydrateResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: [fileKey],
        keywords: ["createWorkflow"],
        excludedTerms: [],
        maxBytes: Buffer.byteLength(content) - 1,
      },
    });

    assert(hydrateResponse.type === "json");
    expect(hydrateResponse.data).toEqual({
      matches: [],
      scannedFiles: 0,
      scannedBytes: 0,
      consumedCandidates: 1,
      skippedCandidates: [{ key: fileKey, reason: "too_large" }],
      truncated: false,
    });
  });

  it("replaces stale text index terms when a file is re-uploaded", async () => {
    const { fragment } = build.fragments.upload;
    const uploadTextFile = async (content: string) => {
      const form = new FormData();
      form.set("fileKey", "workspace/src/stale.ts");
      form.set("file", new File([content], "stale.ts", { type: "application/typescript" }));
      const response = await fragment.callRoute("POST", "/files", { body: form });
      assert(response.type === "json");
    };

    await uploadTextFile("export const createWorkflow = () => {};\n");
    await drainDurableHooks(fragment);

    const before = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: ["workspace/src/stale.ts"],
        keywords: ["createWorkflow"],
        excludedTerms: [],
        maxBytes: 1024 * 1024,
      },
    });
    assert(before.type === "json");
    expect(before.data).toMatchInlineSnapshot(`
      {
        "consumedCandidates": 1,
        "matches": [
          {
            "column": 14,
            "contextAfter": [],
            "contextBefore": [],
            "endOffset": 27,
            "line": 1,
            "lineText": "export const createWorkflow = () => {};",
            "path": "workspace/src/stale.ts",
            "startOffset": 13,
            "text": "createWorkflow",
          },
        ],
        "scannedBytes": 40,
        "scannedFiles": 1,
        "skippedCandidates": [],
        "truncated": false,
      }
    `);

    await uploadTextFile("export const createUser = () => {};\n");
    await drainDurableHooks(fragment);

    const after = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: ["workspace/src/stale.ts"],
        keywords: ["createWorkflow"],
        excludedTerms: [],
        maxBytes: 1024 * 1024,
      },
    });
    assert(after.type === "json");
    expect(after.data).toMatchInlineSnapshot(`
      {
        "consumedCandidates": 1,
        "matches": [],
        "scannedBytes": 36,
        "scannedFiles": 1,
        "skippedCandidates": [],
        "truncated": false,
      }
    `);
  });

  it("clears the text index when a file is replaced by non-indexable content", async () => {
    const { fragment } = build.fragments.upload;
    const uploadFile = async (content: string, contentType: string) => {
      const form = new FormData();
      form.set("fileKey", "workspace/src/replaced.ts");
      form.set("file", new File([content], "replaced.ts", { type: contentType }));
      const response = await fragment.callRoute("POST", "/files", { body: form });
      assert(response.type === "json");
    };

    await uploadFile("export const createWorkflow = () => {};\n", "application/typescript");
    await drainDurableHooks(fragment);

    await uploadFile("binary-ish replacement", "application/octet-stream");
    await drainDurableHooks(fragment);

    const searchResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: ["workspace/src/replaced.ts"],
        keywords: ["createWorkflow"],
        excludedTerms: [],
        maxBytes: 1024 * 1024,
      },
    });

    assert(searchResponse.type === "json");
    expect(searchResponse.data).toEqual({
      matches: [],
      scannedFiles: 0,
      scannedBytes: 0,
      consumedCandidates: 1,
      skippedCandidates: [{ key: "workspace/src/replaced.ts", reason: "not_found" }],
      truncated: false,
    });
  });

  it("clears the text index idempotently when a file is deleted", async () => {
    const { fragment, db } = build.fragments.upload;
    const form = new FormData();
    form.set("fileKey", "workspace/src/deleted.ts");
    form.set(
      "file",
      new File(["export const createWorkflow = () => {};\n"], "deleted.ts", {
        type: "application/typescript",
      }),
    );

    const uploadResponse = await fragment.callRoute("POST", "/files", { body: form });
    assert(uploadResponse.type === "json");
    await drainDurableHooks(fragment);

    const fileUow = db
      .createUnitOfWork("read-file-before-delete")
      .forSchema(uploadSchema)
      .findFirst("file", (b) =>
        b.whereIndex("idx_file_key", (eb) => eb("key", "=", "workspace/src/deleted.ts")),
      );
    await fileUow.executeRetrieve();
    const fileBeforeDelete = (await fileUow.retrievalPhase)[0];
    assert(fileBeforeDelete?.objectKey);

    const deleteResponse = await fragment.callRoute("DELETE", "/files/by-key", {
      query: { key: "workspace/src/deleted.ts" },
    });
    assert(deleteResponse.type === "json");
    await drainDurableHooks(fragment);

    const searchResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: ["workspace/src/deleted.ts"],
        keywords: ["createWorkflow"],
        excludedTerms: [],
        maxBytes: 1024 * 1024,
      },
    });

    assert(searchResponse.type === "json");
    expect(searchResponse.data).toEqual({
      matches: [],
      scannedFiles: 0,
      scannedBytes: 0,
      consumedCandidates: 1,
      skippedCandidates: [{ key: "workspace/src/deleted.ts", reason: "not_found" }],
      truncated: false,
    });

    await fragment.inContext(async function () {
      await this.handlerTx()
        .mutate(({ forSchema }) => {
          forSchema(uploadSchema).triggerHook("onFileDeleted", {
            fileKey: "workspace/src/deleted.ts",
            objectKey: fileBeforeDelete.objectKey,
            sizeBytes: Number(fileBeforeDelete.sizeBytes),
            contentType: fileBeforeDelete.contentType,
          });
        })
        .execute();
    });
    await drainDurableHooks(fragment);

    const repeatedSearchResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: ["workspace/src/deleted.ts"],
        keywords: ["createWorkflow"],
        excludedTerms: [],
        maxBytes: 1024 * 1024,
      },
    });

    assert(repeatedSearchResponse.type === "json");
    expect(repeatedSearchResponse.data).toEqual({
      matches: [],
      scannedFiles: 0,
      scannedBytes: 0,
      consumedCandidates: 1,
      skippedCandidates: [{ key: "workspace/src/deleted.ts", reason: "not_found" }],
      truncated: false,
    });
  });
});

describe("text index limits", () => {
  const maxTerms = 4;
  let build!: SearchTestBuild;

  beforeAll(async () => {
    build = await createSearchTestBuild({ enabled: true, maxTerms });
  });

  beforeEach(async () => {
    await build.test.resetDatabase();
  });

  afterAll(async () => {
    await build.test.cleanup();
  });

  const writeFile = (fileKey: string, content: string) =>
    writeTextFile(build.fragments.upload.fragment, fileKey, content, "text/plain");
  const search = (glob: string, keywords: string[]) =>
    searchMatches(build.fragments.upload.fragment, glob, keywords);

  const indexedTerms = async () => {
    const uow = build.fragments.upload.db
      .createUnitOfWork("read-terms")
      .forSchema(uploadSchema)
      .find("file_text_term", (b) => b.whereIndex("primary"));
    await uow.executeRetrieve();
    const [terms] = await uow.retrievalPhase;
    return terms.map((term) => term.term).sort();
  };

  const countIndexRuns = async () =>
    (await listUploadHooks(build)).filter((hook) => hook.hookName === "onFileTextIndexRequested")
      .length;

  it("finds files with more distinct terms than the index holds", async () => {
    const { fragment } = build.fragments.upload;
    await writeFile("logs/run-1.txt", "id=a1 id=b2 id=c3 id=d4 needle\n");
    await writeFile("logs/run-2.txt", "found the needle\n");
    await drainDurableHooks(fragment);

    // Only the file within the limit has terms; the other is scanned.
    expect(await indexedTerms()).toEqual(["found", "needle", "the"]);
    expect(await search("logs/**", ["needle"])).toEqual([
      "logs/run-2.txt:needle",
      "logs/run-1.txt:needle",
    ]);
    expect(await search("logs/**", ["needle", "found"])).toEqual([
      "logs/run-2.txt:found",
      "logs/run-2.txt:needle",
      "logs/run-1.txt:needle",
    ]);

    // Terms an older index left for the unindexed file go when its index is next requested.
    await fragment.inContext(async function () {
      await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(uploadSchema)
            .findFirst("file", (b) =>
              b.whereIndex("idx_file_key", (eb) => eb("key", "=", "logs/run-1.txt")),
            )
            .findFirst("file_text_document", (b) =>
              b.whereIndex("idx_file_text_document_key", (eb) => eb("key", "=", "logs/run-1.txt")),
            ),
        )
        .mutate(({ forSchema, retrieveResult: [file, document] }) => {
          assert(file && document);
          const uow = forSchema(uploadSchema);
          uow.create("file_text_term", {
            documentId: document.id,
            key: document.key,
            term: "legacy",
            positions: [],
            count: 1,
          });
          uow.triggerHook("onFileTextIndexRequested", {
            fileKey: file.key,
            objectKey: file.objectKey,
            sizeBytes: Number(file.sizeBytes),
            contentType: file.contentType,
          });
        })
        .execute();
    });
    await drainDurableHooks(fragment);
    expect(await indexedTerms()).toEqual(["found", "needle", "the"]);
  });

  it("applies one diff when index runs for a file overlap", async () => {
    const { fragment } = build.fragments.upload;
    await writeFile("notes/today.txt", "alpha beta\n");
    await drainDurableHooks(fragment);
    await writeFile("notes/today.txt", "beta gamma\n");

    // A second run for the same content, which the hook processor runs alongside the first: both
    // read the index as it was, and the later to commit retries against what the first wrote.
    await fragment.inContext(async function () {
      await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(uploadSchema).findFirst("file", (b) =>
            b.whereIndex("idx_file_key", (eb) => eb("key", "=", "notes/today.txt")),
          ),
        )
        .mutate(({ forSchema, retrieveResult: [file] }) => {
          assert(file);
          forSchema(uploadSchema).triggerHook("onFileTextIndexRequested", {
            fileKey: file.key,
            objectKey: file.objectKey,
            sizeBytes: Number(file.sizeBytes),
            contentType: file.contentType,
          });
        })
        .execute();
    });
    await drainDurableHooks(fragment);

    expect(await indexedTerms()).toEqual(["beta", "gamma"]);
  });

  it("deletes an index larger than the limit over several runs, scanning the file meanwhile", async () => {
    const { fragment } = build.fragments.upload;
    await writeFile("logs/old.txt", "needle\n");
    await drainDurableHooks(fragment);

    // Mid-deletion: an index from before the limit, with more rows than one run deletes, and a
    // document that a first run marked unindexed.
    await fragment.inContext(async function () {
      await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(uploadSchema).findFirst("file_text_document", (b) =>
            b.whereIndex("idx_file_text_document_key", (eb) => eb("key", "=", "logs/old.txt")),
          ),
        )
        .mutate(({ forSchema, retrieveResult: [document] }) => {
          assert(document);
          const uow = forSchema(uploadSchema);
          uow.update("file_text_document", document.id, (b) => b.set({ indexState: "unindexed" }));
          for (let index = 0; index < 2 * maxTerms; index += 1) {
            uow.create("file_text_term", {
              documentId: document.id,
              key: document.key,
              term: `legacy${index}`,
              positions: [],
              count: 1,
            });
          }
        })
        .execute();
    });
    // Found once, by the scan, though its leftover terms still include the keyword.
    expect(await search("logs/**", ["needle"])).toEqual(["logs/old.txt:needle"]);

    const indexRunsBefore = await countIndexRuns();
    await writeFile("logs/old.txt", "needle in a haystack\n");
    await drainDurableHooks(fragment);

    // 9 rows: the first run deletes a page of 5, the second the other 4 and indexes the file.
    assert((await countIndexRuns()) - indexRunsBefore === 2);
    expect(await indexedTerms()).toEqual(["haystack", "in", "needle"]);
    expect(await search("logs/**", ["haystack"])).toEqual(["logs/old.txt:haystack"]);

    const deleted = await fragment.callRoute("DELETE", "/files/by-key", {
      query: { key: "logs/old.txt" },
    });
    assert(deleted.type === "json");
    await drainDurableHooks(fragment);
    expect(await indexedTerms()).toEqual([]);
    expect(await search("logs/**", ["needle"])).toEqual([]);
  });
});

describe("text index disabled", () => {
  let build!: SearchTestBuild;

  beforeAll(async () => {
    build = await createSearchTestBuild({ enabled: false });
  });

  afterAll(async () => {
    await build.test.cleanup();
  });

  it("queues no index work, which would read the file's content back", async () => {
    const { fragment } = build.fragments.upload;
    await writeTextFile(fragment, "notes/today.txt", "alpha beta\n", "text/plain");

    expect((await listUploadHooks(build)).map((hook) => hook.hookName)).toEqual(["onFileReady"]);
  });
});
