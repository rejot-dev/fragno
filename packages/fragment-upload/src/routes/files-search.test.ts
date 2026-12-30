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

/** Text with about as many distinct grams as characters, like a log of random IDs. */
function noise(length: number) {
  let state = 1;
  let text = "";
  for (let index = 0; index < length; index += 1) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    text += "0123456789abcdefghijklmnopqrstuvwxyz"[(state >>> 16) % 36];
  }
  return text;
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
async function searchMatches(
  fragment: SearchTestFragment,
  glob: string,
  keywords: string[],
  options: { caseSensitive?: boolean } = {},
) {
  const matches: string[] = [];
  let cursor: { afterKey: string } | undefined;
  do {
    const candidatePage = await fragment.callRoute("POST", "/files/search", {
      body: { glob, keywords, options, ...(cursor ? { cursor } : {}) },
    });
    assert(candidatePage.type === "json");
    cursor = candidatePage.data.cursor;
    // Filters can rule out every file of a page.
    if (candidatePage.data.candidates.length === 0) {
      continue;
    }
    const hydrated = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: candidatePage.data.candidates.map((candidate) => candidate.key),
        keywords,
        options,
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

  it("indexes uploaded text and searches through its filters", async () => {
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
    expect(searchResponse.data).toEqual({
      candidates: [{ key: "workspace/src/workflows.ts", byteLength: 103 }],
      hasMoreCandidates: false,
    });

    const hydrateResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: searchResponse.data.candidates.map((candidate) => candidate.key),
        keywords: ["createWorkflow"],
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

  it("scans every file for a keyword too short to filter by", async () => {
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
        byteLength: new TextEncoder().encode(content).byteLength,
      },
    ]);

    const hydrateResponse = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: candidateResponse.data.candidates.map((candidate) => candidate.key),
        keywords: ["=>"],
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

  it("finds keywords inside words, and rules out files without them", async () => {
    const { fragment } = build.fragments.upload;
    const traceId = "4f1c9e07b2d84a6c93e5a1f07d2b6c18";
    await writeTextFile(
      fragment,
      "workspace/src/pool.ts",
      "export const createConnection = () => pool;\n",
      "application/typescript",
    );
    await writeTextFile(
      fragment,
      "workspace/src/other.ts",
      "export const unrelated = 1;\n",
      "application/typescript",
    );
    await writeTextFile(
      fragment,
      "workspace/logs/run.log",
      `trace_id=${traceId} status=500\n`,
      "text/plain",
    );
    await writeTextFile(
      fragment,
      "workspace/notes/greek.md",
      "L'ÉCOLE est fermée\nΕΙΣΑΙ ΕΔΩ\n",
      "text/markdown",
    );
    await drainDurableHooks(fragment);

    expect(await searchCandidateKeys({ glob: "workspace/**", query: "Conn" })).toEqual([
      "workspace/src/pool.ts",
    ]);
    expect(await searchMatches(fragment, "workspace/**", ["Conn"])).toEqual([
      "workspace/src/pool.ts:Conn",
    ]);
    const idPart = traceId.slice(6, 18);
    expect(await searchCandidateKeys({ glob: "workspace/**", query: idPart })).toEqual([
      "workspace/logs/run.log",
    ]);
    expect(await searchMatches(fragment, "workspace/**", [idPart])).toEqual([
      `workspace/logs/run.log:${idPart}`,
    ]);
    expect(await searchMatches(fragment, "workspace/**", ["école"])).toEqual([
      "workspace/notes/greek.md:ÉCOLE",
    ]);
    // Lowercased on its own, ΕΙΣ ends in ς; inside ΕΙΣΑΙ the file lowercases it to σ.
    expect(await searchMatches(fragment, "workspace/**", ["ΕΙΣ"], { caseSensitive: true })).toEqual(
      ["workspace/notes/greek.md:ΕΙΣ"],
    );
    expect(await searchCandidateKeys({ glob: "workspace/**", query: "zebrafinch" })).toEqual([]);
  });

  it("reads small and large filters together, in key order", async () => {
    const { fragment } = build.fragments.upload;
    await writeTextFile(fragment, "workspace/a.txt", "a needle in a small file", "text/plain");
    await writeTextFile(fragment, "workspace/c.txt", "another small needle", "text/plain");
    // Enough distinct grams for a filter past the small size.
    await writeTextFile(fragment, "workspace/b.log", `${noise(40_000)} needle`, "text/plain");
    await drainDurableHooks(fragment);

    const response = await fragment.callRoute("POST", "/files/search", {
      body: { glob: "workspace/**", keywords: ["needle"] },
    });
    assert(response.type === "json");
    expect(response.data).toEqual({
      candidates: [
        { key: "workspace/a.txt", byteLength: 24 },
        { key: "workspace/b.log", byteLength: 40_007 },
        { key: "workspace/c.txt", byteLength: 20 },
      ],
      hasMoreCandidates: false,
    });
  });

  it("matches any keyword in one pass over the files, in key order", async () => {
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
      "workspace/src/b.ts:beta",
      "workspace/src/c.ts:alpha",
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

  it("replaces a file's filter when it is re-uploaded", async () => {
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
    expect(await searchCandidateKeys({ glob: "workspace/**", query: "createWorkflow" })).toEqual(
      [],
    );
    expect(await searchCandidateKeys({ glob: "workspace/**", query: "createUser" })).toEqual([
      "workspace/src/stale.ts",
    ]);

    const after = await fragment.callRoute("POST", "/files/search/hydrate", {
      body: {
        candidateKeys: ["workspace/src/stale.ts"],
        keywords: ["createWorkflow"],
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

describe("text filters", () => {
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

  const writeFile = (fileKey: string, content: string) =>
    writeTextFile(build.fragments.upload.fragment, fileKey, content, "text/plain");
  const search = (glob: string, keywords: string[]) =>
    searchMatches(build.fragments.upload.fragment, glob, keywords);
  /** Every candidate of a search, through every page. */
  const candidateKeys = async (glob: string, keyword: string) => {
    const keys: string[] = [];
    let cursor: { afterKey: string } | undefined;
    do {
      const response = await build.fragments.upload.fragment.callRoute("POST", "/files/search", {
        body: { glob, keywords: [keyword], ...(cursor ? { cursor } : {}) },
      });
      assert(response.type === "json");
      keys.push(...response.data.candidates.map((candidate) => candidate.key));
      cursor = response.data.cursor;
    } while (cursor);
    return keys;
  };

  /** Each document's filter, as search reads it. */
  const readDocuments = async () => {
    const uow = build.fragments.upload.db
      .createUnitOfWork("read-documents")
      .forSchema(uploadSchema)
      .find("file_text_document", (b) => b.whereIndex("idx_file_text_document_key"));
    await uow.executeRetrieve();
    const [documents] = await uow.retrievalPhase;
    return documents.map((document) => ({
      key: document.key,
      filterVersion: document.filterVersion,
      sizeClass: document.sizeClass,
      filterBytes: document.filter?.byteLength ?? 0,
    }));
  };

  const countIndexRuns = async () =>
    (await listUploadHooks(build)).filter((hook) => hook.hookName === "onFileTextIndexRequested")
      .length;

  /** Requests another index run for a file's current content. */
  const requestIndexRun = async (fileKey: string) => {
    await build.fragments.upload.fragment.inContext(async function () {
      await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(uploadSchema).findFirst("file", (b) =>
            b.whereIndex("idx_file_key", (eb) => eb("key", "=", fileKey)),
          ),
        )
        .mutate(({ forSchema, retrieveResult: [file] }) => {
          assert(file);
          forSchema(uploadSchema).triggerHook("onFileTextIndexRequested", {
            fileKey: file.key,
            objectKey: file.objectKey,
          });
        })
        .execute();
    });
  };

  it("keeps one bounded filter per file, however many distinct grams it has", async () => {
    const { fragment } = build.fragments.upload;
    const traceId = "4f1c9e07b2d84a6c93e5a1f07d2b6c18";
    await writeFile("logs/big.log", `${noise(900_000)}\ntrace_id=${traceId}\n`);
    await writeFile("logs/small.txt", "nothing to see\n");
    await drainDurableHooks(fragment);

    expect(await readDocuments()).toEqual([
      { key: "logs/big.log", filterVersion: 1, sizeClass: "large", filterBytes: 192 * 1024 + 1 },
      { key: "logs/small.txt", filterVersion: 1, sizeClass: "small", filterBytes: 33 },
    ]);
    assert.equal(await countIndexRuns(), 2);
    const idPart = traceId.slice(4, 20);
    expect(await candidateKeys("logs/**", idPart)).toEqual(["logs/big.log"]);
    expect(await search("logs/**", [idPart])).toEqual([`logs/big.log:${idPart}`]);
  });

  it("builds one document when index runs for a new file overlap", async () => {
    const { fragment } = build.fragments.upload;
    await writeFile("notes/today.txt", "alpha beta\n");
    // A second run for the same content, which the hook processor runs alongside the first: both
    // find no document, and the later to commit retries and finds the first one's.
    await requestIndexRun("notes/today.txt");
    await drainDurableHooks(fragment);

    expect(await readDocuments()).toEqual([
      { key: "notes/today.txt", filterVersion: 1, sizeClass: "small", filterBytes: 33 },
    ]);
    expect(await search("notes/**", ["beta"])).toEqual(["notes/today.txt:beta"]);
  });

  /**
   * Creates or moves documents without a filter, all for one file, as search reads only the
   * documents.
   */
  const setDocuments = async (documents: { key: string; sizeClass: "small" | "large" }[]) => {
    await build.fragments.upload.fragment.inContext(async function () {
      await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(uploadSchema)
            .findFirst("file", (b) =>
              b.whereIndex("idx_file_key", (eb) => eb("key", "=", "anchor.txt")),
            )
            .find("file_text_document", (b) =>
              b.whereIndex("idx_file_text_document_key", (eb) =>
                eb(
                  "key",
                  "in",
                  documents.map((document) => document.key),
                ),
              ),
            ),
        )
        .mutate(({ forSchema, retrieveResult: [file, existing] }) => {
          assert(file);
          const uow = forSchema(uploadSchema);
          const existingByKey = new Map(existing.map((document) => [document.key, document]));
          for (const { key, sizeClass } of documents) {
            const document = existingByKey.get(key);
            if (document) {
              uow.update("file_text_document", document.id, (b) => b.set({ sizeClass }));
            } else {
              uow.create("file_text_document", {
                key,
                fileId: file.id,
                objectKey: file.objectKey,
                byteLength: 7n,
                filter: null,
                filterVersion: 0,
                sizeClass,
              });
            }
          }
        })
        .execute();
    });
  };

  /** Leaves documents as the upgrade to filters leaves every one: no filter, at version 0. */
  const clearFilters = async (keys: string[]) => {
    await build.fragments.upload.fragment.inContext(async function () {
      await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(uploadSchema).find("file_text_document", (b) =>
            b.whereIndex("idx_file_text_document_key", (eb) => eb("key", "in", keys)),
          ),
        )
        .mutate(({ forSchema, retrieveResult: [documents] }) => {
          const uow = forSchema(uploadSchema);
          for (const document of documents) {
            uow.update("file_text_document", document.id, (b) =>
              b.set({ filter: null, filterVersion: 0 }),
            );
          }
        })
        .execute();
    });
  };

  it("scans documents without a current filter, and rebuilds them one after another", async () => {
    const { fragment } = build.fragments.upload;
    await writeFile("notes/a.txt", "alpha\n");
    await writeFile("notes/b.txt", "beta\n");
    await writeFile("notes/c.txt", "gamma\n");
    await drainDurableHooks(fragment);

    await clearFilters(["notes/a.txt", "notes/b.txt"]);
    expect(await candidateKeys("notes/**", "delta")).toEqual(["notes/a.txt", "notes/b.txt"]);
    expect(await search("notes/**", ["beta"])).toEqual(["notes/b.txt:beta"]);

    // Any write starts the rebuild: its run requests a's, whose run requests b's.
    const indexRunsBefore = await countIndexRuns();
    await writeFile("notes/d.txt", "delta\n");
    await drainDurableHooks(fragment);

    assert.equal((await countIndexRuns()) - indexRunsBefore, 3);
    expect((await readDocuments()).map((document) => document.filterVersion)).toEqual([1, 1, 1, 1]);
    expect(await candidateKeys("notes/**", "delta")).toEqual(["notes/d.txt"]);
  });

  it("rebuilds documents without a current filter when the fragment starts, before any write", async () => {
    const { fragment } = build.fragments.upload;
    await writeFile("notes/a.txt", "alpha\n");
    await writeFile("notes/b.txt", "beta\n");
    await drainDurableHooks(fragment);
    await clearFilters(["notes/a.txt", "notes/b.txt"]);

    await fragment.callServices(() => fragment.services.requestStaleTextFilters());
    await drainDurableHooks(fragment);

    expect((await readDocuments()).map((document) => document.filterVersion)).toEqual([1, 1]);
    expect(await candidateKeys("notes/**", "gamma")).toEqual([]);

    // Once every filter is current, starting again requests nothing.
    const indexRunsBefore = await countIndexRuns();
    await fragment.callServices(() => fragment.services.requestStaleTextFilters());
    assert.equal(await countIndexRuns(), indexRunsBefore);
  });

  it("goes on rebuilding past a document whose file was deleted", async () => {
    const { fragment } = build.fragments.upload;
    await writeFile("notes/a.txt", "alpha\n");
    await writeFile("notes/b.txt", "beta\n");
    await writeFile("notes/c.txt", "gamma\n");
    await drainDurableHooks(fragment);
    await clearFilters(["notes/a.txt", "notes/b.txt", "notes/c.txt"]);

    // Its index run deletes a's document, and requests b's.
    const deleted = await fragment.callRoute("DELETE", "/files/by-key", {
      query: { key: "notes/a.txt" },
    });
    assert(deleted.type === "json");
    await drainDurableHooks(fragment);

    expect(await readDocuments()).toEqual([
      { key: "notes/b.txt", filterVersion: 1, sizeClass: "small", filterBytes: 33 },
      { key: "notes/c.txt", filterVersion: 1, sizeClass: "small", filterBytes: 33 },
    ]);
  });

  it("returns each file once while filters change size class between pages", async () => {
    const { fragment } = build.fragments.upload;
    await writeFile("anchor.txt", "anchor\n");
    await drainDurableHooks(fragment);
    // More documents than a page of small filters holds, all without a filter, as an upgrade
    // leaves them, so every one is a candidate.
    const keys = Array.from(
      { length: 600 },
      (_, index) => `bulk/${String(index).padStart(3, "0")}`,
    );
    await setDocuments(keys.map((key) => ({ key, sizeClass: "small" })));

    const first = await fragment.callRoute("POST", "/files/search", {
      body: { glob: "bulk/**", keywords: ["needle"] },
    });
    assert(first.type === "json");
    expect(first.data.cursor).toEqual({ afterKey: "bulk/499" });

    // Rebuilt filters past the small size: one the first page returned, one it did not.
    await setDocuments([
      { key: "bulk/010", sizeClass: "large" },
      { key: "bulk/550", sizeClass: "large" },
    ]);
    const keysFound = first.data.candidates.map((candidate) => candidate.key);
    let cursor = first.data.cursor;
    while (cursor) {
      const response = await fragment.callRoute("POST", "/files/search", {
        body: { glob: "bulk/**", keywords: ["needle"], cursor },
      });
      assert(response.type === "json");
      keysFound.push(...response.data.candidates.map((candidate) => candidate.key));
      cursor = response.data.cursor;
    }
    expect(keysFound).toEqual(keys);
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
