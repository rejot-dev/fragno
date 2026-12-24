import { assert, describe, expect, test } from "vitest";

import { createStaticFileCollection } from "@/file-collection/create-static-file-collection";
import { createCodemodeStateRuntime } from "@/fragno/runtime-tools/codemode-state-runtime";

import {
  createWorkspaceFileCollection,
  createWorkspacelessStateBackend,
  type SharedFolders,
} from "./state-backend";
import { MemoryUploadObject, createTestStateBackend } from "./state-backend.test-utils";

const UNIQUE_SEARCH_TEXT = "state-backend-unique-telegram-token";

describe("BackofficeStateBackend", () => {
  test("provides an empty read-only workspace and the static mount without Upload", async () => {
    const state = createWorkspacelessStateBackend({
      staticFileCollection: createStaticFileCollection({
        "fixtures/state-backend-fixture-static.md": UNIQUE_SEARCH_TEXT,
      }),
    });

    await expect(state.readdir("/")).resolves.toEqual(["static", "workspace"]);
    await expect(state.readdir("/workspace")).resolves.toEqual([]);
    await expect(state.readFile("/static/fixtures/state-backend-fixture-static.md")).resolves.toBe(
      UNIQUE_SEARCH_TEXT,
    );
    await expect(state.searchFiles("/static/**", [UNIQUE_SEARCH_TEXT])).resolves.toMatchObject({
      upload: { results: [] },
      static: { results: [{ path: "/static/fixtures/state-backend-fixture-static.md" }] },
    });
    await expect(state.writeFile("/workspace/generated.txt", "blocked")).rejects.toThrow("EROFS");
  });

  test("applies state edits atomically through Upload", async () => {
    const upload = new MemoryUploadObject({
      "batch/first.txt": "first old",
      "batch/second.json": "{}\n",
    });
    const tools = createStateTools(upload);

    const result = await tools.applyEdits?.execute({
      edits: [
        {
          kind: "replace",
          path: "/workspace/batch/first.txt",
          search: "old",
          replacement: "new",
        },
        {
          kind: "writeJson",
          path: "/workspace/batch/second.json",
          value: { enabled: true },
        },
      ],
    });

    expect(result).toMatchObject({
      totalChanged: 2,
      edits: [
        { path: "/workspace/batch/first.txt", changed: true, content: "first new" },
        {
          path: "/workspace/batch/second.json",
          changed: true,
          content: '{\n  "enabled": true\n}\n',
        },
      ],
    });
    expect(upload.requests).toContain("POST /api/upload/files/apply-edits");
    await expect(tools.readFile?.execute({ path: "/workspace/batch/first.txt" })).resolves.toBe(
      "first new",
    );
    await expect(tools.readFile?.execute({ path: "/workspace/batch/second.json" })).resolves.toBe(
      '{\n  "enabled": true\n}\n',
    );
  });

  test("rejects state edits outside the mutable Upload mount", async () => {
    const upload = new MemoryUploadObject();
    const tools = createStateTools(upload, { "read-only.txt": "static" });

    await expect(
      tools.applyEdits?.execute({
        edits: [{ kind: "write", path: "/static/read-only.txt", content: "changed" }],
      }),
    ).rejects.toThrow("EROFS");
    expect(upload.requests).not.toContain("POST /api/upload/files/apply-edits");
  });

  test("reports regex positions correctly after CRLF line endings", async () => {
    const backend = createTestStateBackend({
      staticFiles: {
        "crlf.txt": "first\r\nprefix target suffix\r\nlast",
      },
    });

    await expect(
      backend.searchText("/static/crlf.txt", "target", { regex: true }),
    ).resolves.toMatchObject([
      {
        line: 2,
        column: 8,
        match: "target",
        lineText: "prefix target suffix",
      },
    ]);
  });

  test("uses Upload indexed search and merges static matches", async () => {
    const upload = new MemoryUploadObject({
      "automations/telegram.workflow.js": `export const token = '${UNIQUE_SEARCH_TEXT}';`,
      "outside.txt": "unrelated",
    });
    const tools = createStateTools(upload, {
      "fixtures/state-backend-fixture-static.md": UNIQUE_SEARCH_TEXT,
    });

    const results = (await searchAllFiles(tools, {
      pattern: "**/*",
      keywords: [UNIQUE_SEARCH_TEXT],
      options: { caseSensitive: false },
    })) as Array<{ path: string }>;

    expect(results.map((result) => result.path)).toEqual([
      "/static/fixtures/state-backend-fixture-static.md",
      "/workspace/automations/telegram.workflow.js",
    ]);
    expect(upload.requests).toContain("POST /api/upload/files/search");
    expect(upload.requests).toContain("POST /api/upload/files/search/hydrate");
    expect(upload.requests).not.toContain("GET /api/upload/files/by-key/content");
  });

  test("persists directory markers and rejects non-empty directory removal", async () => {
    const upload = new MemoryUploadObject();
    const tools = createStateTools(upload);

    await tools.mkdir?.execute({ path: "/workspace/generated" });
    await tools.mkdir?.execute({ path: "/workspace/generated/empty" });
    await tools.writeFile?.execute({
      path: "/workspace/generated/file.txt",
      content: "content",
    });

    expect(upload.readyKeys()).toContain("generated/.fragno/dir-marker");
    expect(upload.readyKeys()).toContain("generated/empty/.fragno/dir-marker");
    await expect(
      tools.stat?.execute({ path: "/workspace/generated/empty" }),
    ).resolves.toMatchObject({
      type: "directory",
    });

    await expect(tools.rm?.execute({ path: "/workspace/generated" })).rejects.toThrow("ENOTEMPTY");
    expect(upload.readyKeys()).toContain("generated/file.txt");
    expect(upload.readyKeys()).toContain("generated/empty/.fragno/dir-marker");
  });

  test("rejects static and cross-mount mutations", async () => {
    const upload = new MemoryUploadObject();
    const tools = createStateTools(upload, { "SYSTEM.md": "read only" });

    await expect(
      tools.writeFile?.execute({ path: "/static/new.md", content: "nope" }),
    ).rejects.toThrow("EROFS");
    await expect(tools.rm?.execute({ path: "/static/SYSTEM.md" })).rejects.toThrow("EROFS");
    await expect(
      tools.cp?.execute({
        src: "/static/SYSTEM.md",
        dest: "/workspace/SYSTEM.md",
      }),
    ).rejects.toThrow("EROFS");
    await expect(
      tools.mv?.execute({
        src: "/static/SYSTEM.md",
        dest: "/workspace/SYSTEM.md",
      }),
    ).rejects.toThrow("EROFS");
  });

  test("retrieves Upload trees across metadata pages", async () => {
    const files = Object.fromEntries(
      Array.from({ length: 501 }, (_, index) => [
        `generated/state-backend-page-${index}.txt`,
        String(index),
      ]),
    );
    const upload = new MemoryUploadObject(files);
    const tools = createStateTools(upload);

    const paths = (await tools.glob?.execute({
      pattern: "/workspace/generated/state-backend-page-*.txt",
    })) as string[];

    expect(paths).toHaveLength(501);
    expect(upload.requests.filter((request) => request === "GET /api/upload/files")).toHaveLength(
      2,
    );
  });

  describe("reads and metadata", () => {
    test("stat on an existing Upload file only performs an exact metadata lookup", async () => {
      const upload = new MemoryUploadObject({ "notes.txt": "hello" });
      const tools = createStateTools(upload);

      await expect(tools.stat?.execute({ path: "/workspace/notes.txt" })).resolves.toMatchObject({
        type: "file",
        size: 5,
      });
      expect(upload.requests).toEqual(["GET /api/upload/files/by-key"]);
    });

    test("missing Upload files fall back to tree enumeration for virtual directories", async () => {
      const upload = new MemoryUploadObject({
        "generated/nested/file.txt": "hello",
      });
      const tools = createStateTools(upload);

      await expect(tools.exists?.execute({ path: "/workspace/generated" })).resolves.toBe(true);
      expect(upload.requests).toEqual(["GET /api/upload/files/by-key", "GET /api/upload/files"]);
    });

    test("reading a virtual Upload directory throws EISDIR", async () => {
      const upload = new MemoryUploadObject({ "generated/file.txt": "hello" });
      const tools = createStateTools(upload);

      await expect(tools.readFile?.execute({ path: "/workspace/generated" })).rejects.toThrow(
        "EISDIR",
      );
    });

    test("readdir classifies and lists an Upload directory from one tree request", async () => {
      const upload = new MemoryUploadObject({
        "generated/first.txt": "first",
        "generated/nested/second.txt": "second",
      });
      const tools = createStateTools(upload);

      await expect(
        tools.readdirWithFileTypes?.execute({ path: "/workspace/generated" }),
      ).resolves.toEqual([
        { name: "first.txt", type: "file" },
        { name: "nested", type: "directory" },
      ]);
      expect(upload.requests).toEqual(["GET /api/upload/files"]);
    });
  });

  describe("tree cache invalidation", () => {
    test("writeFile invalidates a previously populated Upload tree", async () => {
      const upload = new MemoryUploadObject({ "existing.txt": "existing" });
      const tools = createStateTools(upload);

      await tools.glob?.execute({ pattern: "/workspace/**/*.txt" });
      await tools.writeFile?.execute({
        path: "/workspace/created.txt",
        content: "created",
      });

      await expect(tools.glob?.execute({ pattern: "/workspace/**/*.txt" })).resolves.toEqual([
        "/workspace/created.txt",
        "/workspace/existing.txt",
      ]);
      assert(countUploadTreeRequests(upload) === 2);
    });

    test("rm invalidates a previously populated Upload tree", async () => {
      const upload = new MemoryUploadObject({
        "deleted.txt": "deleted",
        "preserved.txt": "preserved",
      });
      const tools = createStateTools(upload);

      await tools.glob?.execute({ pattern: "/workspace/**/*.txt" });
      await tools.rm?.execute({ path: "/workspace/deleted.txt" });

      await expect(tools.exists?.execute({ path: "/workspace/deleted.txt" })).resolves.toBe(false);
      await expect(tools.stat?.execute({ path: "/workspace/deleted.txt" })).resolves.toBeNull();
      await expect(tools.realpath?.execute({ path: "/workspace/deleted.txt" })).rejects.toThrow(
        "ENOENT",
      );
      await expect(tools.glob?.execute({ pattern: "/workspace/**/*.txt" })).resolves.toEqual([
        "/workspace/preserved.txt",
      ]);
      expect(upload.requests).toContain("GET /api/upload/files/by-key");
      assert(countUploadTreeRequests(upload) === 2);
    });
  });

  describe("append", () => {
    test("rejects an append when the observed file revision changes before the write", async () => {
      const upload = new MemoryUploadObject({ "notes.txt": "first" });
      const tools = createStateTools(upload);
      upload.beforeNextWrite(() => {
        upload.replaceFile("notes.txt", "concurrent");
      });

      await expect(
        tools.appendFile?.execute({
          path: "/workspace/notes.txt",
          content: " appended",
        }),
      ).rejects.toThrow("FILE_PRECONDITION_FAILED");
      await expect(tools.readFile?.execute({ path: "/workspace/notes.txt" })).resolves.toBe(
        "concurrent",
      );
    });

    test("appends bytes to an existing file", async () => {
      const tools = createStateTools(
        new MemoryUploadObject({ "data.bin": new Uint8Array([0, 1]) }),
      );

      await tools.appendFile?.execute({
        path: "/workspace/data.bin",
        content: new Uint8Array([254, 255]),
      });

      await expect(tools.readFileBytes?.execute({ path: "/workspace/data.bin" })).resolves.toEqual(
        new Uint8Array([0, 1, 254, 255]),
      );
    });

    test("creates a missing file when appending", async () => {
      const tools = createStateTools(new MemoryUploadObject());

      await tools.appendFile?.execute({
        path: "/workspace/created.txt",
        content: "created",
      });

      await expect(tools.readFile?.execute({ path: "/workspace/created.txt" })).resolves.toBe(
        "created",
      );
    });
  });

  describe("directories", () => {
    test("writeFile rejects an existing virtual directory", async () => {
      const upload = new MemoryUploadObject({
        "generated/file.txt": "preserved",
      });
      const tools = createStateTools(upload);

      await expect(
        tools.writeFile?.execute({
          path: "/workspace/generated",
          content: "invalid",
        }),
      ).rejects.toThrow("EISDIR");
      expect(upload.readyKeys()).toEqual(["generated/file.txt"]);
    });

    test("mkdir throws ENOENT when its parent is missing", async () => {
      const upload = new MemoryUploadObject();
      const tools = createStateTools(upload);

      await expect(tools.mkdir?.execute({ path: "/workspace/missing/nested" })).rejects.toThrow(
        "ENOENT",
      );
      expect(upload.readyKeys()).toEqual([]);
    });

    test("mkdir throws ENOTDIR when a parent segment is a file", async () => {
      const upload = new MemoryUploadObject({ "parent.txt": "file" });
      const tools = createStateTools(upload);

      await expect(tools.mkdir?.execute({ path: "/workspace/parent.txt/child" })).rejects.toThrow(
        "ENOTDIR",
      );
      expect(upload.readyKeys()).toEqual(["parent.txt"]);
    });
  });

  describe("removal", () => {
    test("rm throws EPERM for the workspace root", async () => {
      const upload = new MemoryUploadObject({ "preserved.txt": "preserved" });
      const tools = createStateTools(upload);

      await expect(tools.rm?.execute({ path: "/workspace" })).rejects.toThrow("EPERM");
      expect(upload.readyKeys()).toEqual(["preserved.txt"]);
    });

    test("rm of one file preserves sibling files", async () => {
      const upload = new MemoryUploadObject({
        "generated/deleted.txt": "deleted",
        "generated/preserved.txt": "preserved",
      });
      const tools = createStateTools(upload);

      await tools.rm?.execute({ path: "/workspace/generated/deleted.txt" });

      expect(upload.requests).toEqual(["DELETE /api/upload/files/by-key"]);
      expect(upload.readyKeys()).toEqual(["generated/preserved.txt"]);
      await expect(
        tools.readFile?.execute({ path: "/workspace/generated/preserved.txt" }),
      ).resolves.toBe("preserved");
    });
  });

  describe("copy and move", () => {
    test("file copy preserves binary content", async () => {
      const content = new Uint8Array([0, 255, 1, 128]);
      const tools = createStateTools(new MemoryUploadObject({ "source.bin": content }));

      await tools.cp?.execute({
        src: "/workspace/source.bin",
        dest: "/workspace/copied.bin",
      });

      await expect(
        tools.readFileBytes?.execute({ path: "/workspace/copied.bin" }),
      ).resolves.toEqual(content);
      await expect(
        tools.readFileBytes?.execute({ path: "/workspace/source.bin" }),
      ).resolves.toEqual(content);
    });

    test("moving a file is a no-op when source and destination are identical", async () => {
      const upload = new MemoryUploadObject({ "source.txt": "preserved" });
      const tools = createStateTools(upload);

      await tools.mv?.execute({
        src: "/workspace/source.txt",
        dest: "/workspace/source.txt",
      });

      await expect(tools.readFile?.execute({ path: "/workspace/source.txt" })).resolves.toBe(
        "preserved",
      );
      expect(upload.readyKeys()).toEqual(["source.txt"]);
    });

    test("moving a file preserves a concurrent source update", async () => {
      const upload = new MemoryUploadObject({ "source.txt": "initial" });
      const tools = createStateTools(upload);
      upload.beforeNextWrite(() => {
        upload.replaceFile("source.txt", "concurrent");
      });

      await expect(
        tools.mv?.execute({
          src: "/workspace/source.txt",
          dest: "/workspace/moved.txt",
        }),
      ).rejects.toThrow("FILE_PRECONDITION_FAILED");

      await expect(tools.readFile?.execute({ path: "/workspace/source.txt" })).resolves.toBe(
        "concurrent",
      );
      await expect(tools.exists?.execute({ path: "/workspace/moved.txt" })).resolves.toBe(false);
    });

    test("moving a file preserves a concurrent destination update", async () => {
      const upload = new MemoryUploadObject({
        "source.txt": "source",
        "moved.txt": "destination",
      });
      const tools = createStateTools(upload);
      upload.beforeNextWrite(() => {
        upload.replaceFile("moved.txt", "concurrent");
      });

      await expect(
        tools.mv?.execute({
          src: "/workspace/source.txt",
          dest: "/workspace/moved.txt",
        }),
      ).rejects.toThrow("FILE_PRECONDITION_FAILED");

      await expect(tools.readFile?.execute({ path: "/workspace/source.txt" })).resolves.toBe(
        "source",
      );
      await expect(tools.readFile?.execute({ path: "/workspace/moved.txt" })).resolves.toBe(
        "concurrent",
      );
    });

    test("moving a file below itself or onto its own folder throws and preserves it", async () => {
      const upload = new MemoryUploadObject({ notes: "notes", "drafts/only.md": "only" });
      const tools = createStateTools(upload);

      await expect(
        tools.mv?.execute({ src: "/workspace/notes", dest: "/workspace/notes/today.md" }),
      ).rejects.toThrow("ENOTDIR");
      await expect(
        tools.mv?.execute({ src: "/workspace/drafts/only.md", dest: "/workspace/drafts" }),
      ).rejects.toThrow("EISDIR");
      expect(upload.readyKeys()).toEqual(["drafts/only.md", "notes"]);
    });

    test("moving a directory throws EISDIR and preserves every source descendant", async () => {
      const upload = new MemoryUploadObject({
        "source/first.txt": "first",
        "source/nested/second.txt": "second",
      });
      const tools = createStateTools(upload);

      await expect(
        tools.mv?.execute({
          src: "/workspace/source",
          dest: "/workspace/moved",
        }),
      ).rejects.toThrow("EISDIR");

      expect(upload.readyKeys()).toEqual(["source/first.txt", "source/nested/second.txt"]);
    });
  });

  describe("mount boundaries", () => {
    test("does not mutate either mount when a cross-mount operation fails", async () => {
      const upload = new MemoryUploadObject({
        "source.txt": "workspace source",
        "target.txt": "workspace target",
      });
      const tools = createStateTools(upload, {
        "source.txt": "static source",
        "target.txt": "static target",
      });

      await expect(
        tools.mv?.execute({
          src: "/workspace/source.txt",
          dest: "/static/target.txt",
        }),
      ).rejects.toThrow("EROFS");
      await expect(
        tools.cp?.execute({
          src: "/static/source.txt",
          dest: "/workspace/target.txt",
        }),
      ).rejects.toThrow("EROFS");

      await expect(tools.readFile?.execute({ path: "/workspace/source.txt" })).resolves.toBe(
        "workspace source",
      );
      await expect(tools.readFile?.execute({ path: "/workspace/target.txt" })).resolves.toBe(
        "workspace target",
      );
      await expect(tools.readFile?.execute({ path: "/static/source.txt" })).resolves.toBe(
        "static source",
      );
      await expect(tools.readFile?.execute({ path: "/static/target.txt" })).resolves.toBe(
        "static target",
      );
    });

    test("searchFiles returns an independent cursor for each mount", async () => {
      const tools = createStateTools(
        new MemoryUploadObject(
          Object.fromEntries(
            Array.from({ length: 2 }, (_, index) => [`upload-${index}.txt`, "needle"]),
          ),
        ),
        { "static.txt": "needle needle" },
      );

      const firstPage = (await tools.searchFiles?.execute({
        pattern: "**/*.txt",
        keywords: ["needle"],
        options: {
          upload: { maxMatches: 1 },
          static: { maxMatches: 1 },
        },
      })) as
        | {
            upload: { cursor?: string; hasMore: boolean };
            static: { cursor?: string; hasMore: boolean };
          }
        | undefined;
      assert(firstPage);

      expect(firstPage.upload).toMatchObject({
        hasMore: true,
        cursor: expect.any(String),
      });
      expect(firstPage.static).toMatchObject({
        hasMore: true,
        cursor: expect.any(String),
      });

      await expect(
        tools.searchFiles?.execute({
          pattern: "**/*.txt",
          keywords: ["needle"],
          options: {
            upload: { maxMatches: 1, cursor: firstPage.upload.cursor },
            static: { maxMatches: 1, cursor: firstPage.static.cursor },
          },
        }),
      ).resolves.toMatchObject({
        upload: {
          results: [{ path: expect.stringMatching(/^\/workspace\/upload-/) }],
          hasMore: false,
        },
        static: { results: [{ path: "/static/static.txt" }], hasMore: false },
      });
    });

    test("searchFiles can continue one mount after the other is exhausted", async () => {
      const tools = createStateTools(new MemoryUploadObject({ "upload.txt": "needle" }), {
        "static.txt": "needle needle needle",
      });
      const firstPage = (await tools.searchFiles?.execute({
        pattern: "**/*.txt",
        keywords: ["needle"],
        options: { upload: { maxMatches: 1 }, static: { maxMatches: 1 } },
      })) as SearchFilesPage;

      expect(firstPage.upload).toMatchObject({ hasMore: false });
      expect(firstPage.static).toMatchObject({
        hasMore: true,
        cursor: expect.any(String),
      });

      const secondPage = (await tools.searchFiles?.execute({
        pattern: "**/*.txt",
        keywords: ["needle"],
        options: { static: { maxMatches: 1, cursor: firstPage.static.cursor } },
      })) as SearchFilesPage;
      expect(secondPage.upload).toEqual({ results: [], hasMore: false });
      expect(secondPage.static).toMatchObject({
        hasMore: true,
        cursor: expect.any(String),
      });

      const thirdPage = (await tools.searchFiles?.execute({
        pattern: "**/*.txt",
        keywords: ["needle"],
        options: {
          static: { maxMatches: 1, cursor: secondPage.static.cursor },
        },
      })) as SearchFilesPage;
      expect(thirdPage.upload).toEqual({ results: [], hasMore: false });
      expect(thirdPage.static).toMatchObject({ hasMore: false });
      expect(
        [
          ...firstPage.static.results,
          ...secondPage.static.results,
          ...thirdPage.static.results,
        ].flatMap((result) => result.matches),
      ).toHaveLength(3);
    });

    test("searchFiles rejects invalid cursors from either mount", async () => {
      const tools = createStateTools(new MemoryUploadObject({ "upload.txt": "needle" }), {
        "static.txt": "needle",
      });

      await expect(
        tools.searchFiles?.execute({
          pattern: "**/*.txt",
          keywords: ["needle"],
          options: { upload: { cursor: "invalid" } },
        }),
      ).rejects.toThrow("Invalid Upload file search cursor.");
      await expect(
        tools.searchFiles?.execute({
          pattern: "**/*.txt",
          keywords: ["needle"],
          options: { static: { cursor: "invalid" } },
        }),
      ).rejects.toThrow("Invalid static file search cursor.");
    });

    test.each([
      ["keywords", { pattern: "**/*.txt", keywords: ["different"], caseSensitive: false }],
      ["pattern", { pattern: "**/*.md", keywords: ["needle"], caseSensitive: false }],
      ["options", { pattern: "**/*.txt", keywords: ["needle"], caseSensitive: true }],
    ] as const)(
      "searchFiles rejects a static cursor reused with changed %s",
      async (_label, changed) => {
        const tools = createStateTools(new MemoryUploadObject(), {
          "static.txt": "needle needle",
        });
        const firstPage = (await tools.searchFiles?.execute({
          pattern: "**/*.txt",
          keywords: ["needle"],
          options: { static: { maxMatches: 1, caseSensitive: false } },
        })) as SearchFilesPage;
        expect(firstPage.static.cursor).toEqual(expect.any(String));

        await expect(
          tools.searchFiles?.execute({
            pattern: changed.pattern,
            keywords: [...changed.keywords],
            options: {
              static: {
                maxMatches: 1,
                caseSensitive: changed.caseSensitive,
                cursor: firstPage.static.cursor,
              },
            },
          }),
        ).rejects.toThrow("Invalid static file search cursor.");
      },
    );

    test.each([
      ["keywords", { pattern: "**/*.txt", keywords: ["different"], caseSensitive: false }],
      ["pattern", { pattern: "**/*.md", keywords: ["needle"], caseSensitive: false }],
      ["options", { pattern: "**/*.txt", keywords: ["needle"], caseSensitive: true }],
    ] as const)(
      "searchFiles rejects an Upload cursor reused with changed %s",
      async (_label, changed) => {
        const tools = createStateTools(
          new MemoryUploadObject(
            Object.fromEntries(
              Array.from({ length: 101 }, (_, index) => [`upload-${index}.txt`, "needle"]),
            ),
          ),
        );
        const firstPage = (await tools.searchFiles?.execute({
          pattern: "**/*.txt",
          keywords: ["needle"],
          options: { upload: { caseSensitive: false } },
        })) as SearchFilesPage;
        expect(firstPage.upload.cursor).toEqual(expect.any(String));

        await expect(
          tools.searchFiles?.execute({
            pattern: changed.pattern,
            keywords: [...changed.keywords],
            options: {
              upload: {
                caseSensitive: changed.caseSensitive,
                cursor: firstPage.upload.cursor,
              },
            },
          }),
        ).rejects.toThrow("Invalid Upload file search cursor.");
      },
    );
  });

  describe("path resolution", () => {
    test("normalizes dot and dot-dot path segments", async () => {
      const tools = createStateTools(
        new MemoryUploadObject({ "projects/notes.txt": "normalized" }),
      );

      await expect(
        tools.readFile?.execute({
          path: "/workspace/./projects/generated/../notes.txt",
        }),
      ).resolves.toBe("normalized");
    });

    test("rejects paths that escape the supported mounts", async () => {
      const tools = createStateTools(new MemoryUploadObject());

      await expect(tools.exists?.execute({ path: "/outside/file.txt" })).rejects.toThrow(
        "outside '/workspace' and '/static'",
      );
    });

    test("does not treat workspace-prefixed sibling names as the workspace mount", async () => {
      const tools = createStateTools(new MemoryUploadObject());

      await expect(tools.exists?.execute({ path: "/workspace-other/file.txt" })).rejects.toThrow(
        "outside '/workspace' and '/static'",
      );
    });
  });

  describe("glob", () => {
    test("uses prefix-scoped Upload pagination for patterns with a static prefix", async () => {
      const matchingFiles = Object.fromEntries(
        Array.from({ length: 501 }, (_, index) => [
          `projects/generated/file-${index}.txt`,
          String(index),
        ]),
      );
      const upload = new MemoryUploadObject({
        ...matchingFiles,
        "outside/unrelated.txt": "unrelated",
      });
      const tools = createStateTools(upload);

      const paths = (await tools.glob?.execute({
        pattern: "/workspace/projects/**/*.txt",
      })) as string[];

      expect(paths).toHaveLength(501);
      expect(upload.listGlobs).toEqual(["projects/**/*.txt", "projects/**/*.txt"]);
      assert(countUploadTreeRequests(upload) === 2);
    });

    test("workspace-only patterns do not load the static tree", async () => {
      let staticResolutionCount = 0;
      const upload = new MemoryUploadObject({ "file.txt": "workspace" });
      const tools = createCodemodeStateRuntime(
        createTestStateBackend({
          upload,
          staticFiles: { "file.txt": "static" },
          onResolveStaticFiles: () => {
            staticResolutionCount += 1;
          },
        }),
      ).tools;
      assert(tools);

      await expect(tools.glob?.execute({ pattern: "/workspace/**/*.txt" })).resolves.toEqual([
        "/workspace/file.txt",
      ]);
      assert(staticResolutionCount === 0);
    });
  });

  describe("shared folders", () => {
    /**
     * Shares of `source`'s `docs/` folder, counting how often each is found, opened, and asked
     * whether it stands. The sharing scope revokes a share by adding its name to `revoked`.
     */
    const sharedDocs = (source: MemoryUploadObject, names: string[]) => {
      const calls: string[] = [];
      const revoked = new Set<string>();
      const folder = (name: string) => ({
        name,
        async open() {
          calls.push(`open ${name}`);
          return revoked.has(name)
            ? null
            : {
                collection: createWorkspaceFileCollection(source, "docs/"),
                async standing() {
                  calls.push(`standing ${name}`);
                  return !revoked.has(name);
                },
              };
        },
      });
      const folders: SharedFolders = {
        async list() {
          calls.push("list");
          return names.map(folder);
        },
        async find(name) {
          calls.push(`find ${name}`);
          return names.includes(name) ? folder(name) : null;
        },
      };
      return { folders, calls, revoked };
    };

    test("reading a shared file opens its share once and lists no tree", async () => {
      const source = new MemoryUploadObject({ "docs/a.txt": "a", "docs/b.txt": "b" });
      const { folders, calls } = sharedDocs(source, ["client"]);
      const state = createTestStateBackend({ sharedFolders: folders });

      await expect(state.readFile("/shared/client/a.txt")).resolves.toBe("a");
      await expect(state.readFile("/shared/client/b.txt")).resolves.toBe("b");

      // Opening asked whether the share stands; the next read asks again.
      expect(calls).toEqual(["find client", "open client", "standing client"]);
      assert.equal(countUploadTreeRequests(source), 0);
    });

    test("listing shares opens each from the list, without finding it again", async () => {
      const source = new MemoryUploadObject({ "docs/a.txt": "a" });
      const { folders, calls } = sharedDocs(source, ["client", "other"]);
      const state = createTestStateBackend({ sharedFolders: folders });

      await expect(state.readdir("/shared")).resolves.toEqual(["client", "other"]);
      await expect(state.glob("/shared/*/a.txt")).resolves.toEqual([
        "/shared/client/a.txt",
        "/shared/other/a.txt",
      ]);
      await expect(state.readFile("/shared/client/a.txt")).resolves.toBe("a");

      expect(calls).toEqual([
        "list",
        "open client",
        "open other",
        "list",
        "standing client",
        "standing other",
        "standing client",
      ]);
      assert.equal(countUploadTreeRequests(source), 2);
    });

    test("a share revoked after it opened is read no more", async () => {
      const source = new MemoryUploadObject({ "docs/a.txt": "a", "docs/b.txt": "b" });
      const { folders, revoked } = sharedDocs(source, ["client"]);
      const state = createTestStateBackend({ sharedFolders: folders });
      await expect(state.readdir("/shared/client")).resolves.toEqual(["a.txt", "b.txt"]);

      revoked.add("client");
      await expect(state.readFile("/shared/client/b.txt")).rejects.toMatchObject({
        code: "ENOENT",
      });
      await expect(state.readdir("/shared")).resolves.toEqual([]);
      await expect(state.glob("/shared/client/*")).resolves.toEqual([]);
    });
  });
});

type SearchFilesPage = {
  upload: SearchMountPage;
  static: SearchMountPage;
};

type SearchMountPage = {
  results: Array<{ path: string; matches: unknown[] }>;
  cursor?: string;
  hasMore: boolean;
};

const searchAllFiles = async (
  tools: ReturnType<typeof createStateTools>,
  input: {
    pattern: string;
    keywords: string[];
    options?: {
      caseSensitive?: boolean;
      wholeWord?: boolean;
      contextBefore?: number;
      contextAfter?: number;
      maxMatches?: number;
    };
  },
) => {
  const results = [];
  type MountSearchOptions = NonNullable<typeof input.options> & {
    cursor?: string;
  };
  let options: {
    upload?: MountSearchOptions;
    static?: MountSearchOptions;
  } = {
    upload: { ...input.options },
    static: { ...input.options },
  };

  do {
    const page = (await tools.searchFiles?.execute({
      pattern: input.pattern,
      keywords: input.keywords,
      options,
    })) as
      | {
          upload: {
            results: Array<{ path: string; matches: unknown[] }>;
            cursor?: string;
            hasMore: boolean;
          };
          static: {
            results: Array<{ path: string; matches: unknown[] }>;
            cursor?: string;
            hasMore: boolean;
          };
        }
      | undefined;
    assert(page);
    results.push(...page.upload.results, ...page.static.results);
    options = {
      ...(page.upload.cursor ? { upload: { ...input.options, cursor: page.upload.cursor } } : {}),
      ...(page.static.cursor ? { static: { ...input.options, cursor: page.static.cursor } } : {}),
    };
  } while (options.upload || options.static);

  return results.sort((left, right) => left.path.localeCompare(right.path));
};

const countUploadTreeRequests = (upload: MemoryUploadObject): number =>
  upload.requests.filter((request) => request === "GET /api/upload/files").length;

const createStateTools = (
  upload: MemoryUploadObject,
  staticFiles: Record<string, string | Uint8Array> = {},
) => {
  const tools = createCodemodeStateRuntime(createTestStateBackend({ upload, staticFiles })).tools;
  assert(tools);
  return tools;
};
