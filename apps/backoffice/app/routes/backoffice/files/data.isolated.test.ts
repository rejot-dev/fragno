import { beforeEach, describe, expect, test, vi, assert } from "vitest";

import { createStaticFileCollection } from "@/file-collection/create-static-file-collection";

const { createFilesOverviewCollectionsMock, fetchUploadAdapterIdentityMock } = vi.hoisted(() => ({
  createFilesOverviewCollectionsMock: vi.fn(),
  fetchUploadAdapterIdentityMock: vi.fn(),
}));

vi.mock("./file-collections.server", () => ({
  createFilesOverviewCollections: createFilesOverviewCollectionsMock,
}));

vi.mock("@/fragno/upload/adapter-identity.server", () => ({
  fetchUploadAdapterIdentity: fetchUploadAdapterIdentityMock,
}));

import { loadFilesExplorerData } from "./data";

const mockContext = { get: () => ({ runtime: { objects: {}, config: {} } }) } as never;

beforeEach(() => {
  createFilesOverviewCollectionsMock.mockReset();
  fetchUploadAdapterIdentityMock.mockReset();
  fetchUploadAdapterIdentityMock.mockResolvedValue("adapter-1");
  createFilesOverviewCollectionsMock.mockResolvedValue([
    {
      rootPath: "/static",
      rootTitle: "Static",
      rootKind: "static",
      readOnly: true,
      persistence: "persistent",
      collection: createStaticFileCollection({ "SYSTEM.md": "Static guidance" }),
    },
    {
      rootPath: "/system",
      rootTitle: "System",
      rootKind: "static",
      readOnly: true,
      persistence: "persistent",
      collection: createStaticFileCollection({ "README.md": "System files" }),
    },
    {
      rootPath: "/workspace",
      rootTitle: "Workspace",
      rootKind: "upload",
      readOnly: false,
      persistence: "persistent",
      collection: createStaticFileCollection({
        "automations/example.workflow.js": "export default {};",
      }),
      clientSynchronization: { kind: "upload" },
    },
  ]);
});

describe("files explorer route data", () => {
  test("returns FileTree sources from registered collections", async () => {
    const result = await loadFilesExplorerData({
      request: new Request(
        "https://backoffice.test/files/acme-org/workspace/automations/example.workflow.js",
      ),
      context: mockContext,
      scope: { kind: "org", orgId: "acme-org", jurisdiction: null },
      requestedPath: "/workspace/automations/example.workflow.js",
    });

    expect(result.sources.map((source) => source.rootPath)).toEqual([
      "/workspace",
      "/static",
      "/system",
    ]);
    expect(
      result.sources.find((source) => source.rootPath === "/workspace")?.synchronization,
    ).toEqual({
      kind: "upload",
      source: {
        scope: { kind: "org", orgId: "acme-org", jurisdiction: null },
        adapterIdentity: "adapter-1",
      },
    });
    assert(result.selectedPath === "/workspace/automations/example.workflow.js");
    expect(result.selectedContent).toEqual({
      path: "/workspace/automations/example.workflow.js",
      text: "export default {};",
      contentType: "text/javascript",
    });
    assert(result.loadError === null);
  });

  test("searches every mounted collection and returns absolute result paths", async () => {
    const result = await loadFilesExplorerData({
      request: new Request("https://backoffice.test/files/acme-org?q=guidance"),
      context: mockContext,
      scope: { kind: "org", orgId: "acme-org", jurisdiction: null },
    });

    assert(result.searchQuery === "guidance");
    expect(result.searchGroups).toContainEqual({
      rootPath: "/static",
      rootTitle: "Static",
      matches: [
        expect.objectContaining({
          path: "/static/SYSTEM.md",
          line: 1,
          column: 8,
          text: "guidance",
        }),
      ],
    });
  });

  test("uses project-scoped Upload data and synchronization", async () => {
    const scope = {
      kind: "project" as const,
      owner: { kind: "org" as const, orgId: "acme-org", jurisdiction: null },
      projectId: "project-1",
    };
    const result = await loadFilesExplorerData({
      request: new Request("https://backoffice.test/files/project/acme-org:project-1"),
      context: mockContext,
      scope,
    });

    expect(createFilesOverviewCollectionsMock).toHaveBeenCalledWith({
      request: expect.any(Request),
      context: mockContext,
      scope,
    });
    expect(fetchUploadAdapterIdentityMock).toHaveBeenCalledWith(
      expect.any(Request),
      mockContext,
      scope,
    );
    expect(
      result.sources.find((source) => source.rootPath === "/workspace")?.synchronization,
    ).toEqual({
      kind: "upload",
      source: { scope, adapterIdentity: "adapter-1" },
    });
  });

  test("retains paths that may exist optimistically in a synchronized collection", async () => {
    const result = await loadFilesExplorerData({
      request: new Request(
        "https://backoffice.test/files/acme-org/workspace/new-optimistic-file.txt",
      ),
      context: mockContext,
      scope: { kind: "org", orgId: "acme-org", jurisdiction: null },
      requestedPath: "/workspace/new-optimistic-file.txt",
    });

    assert(result.selectedPath === "/workspace/new-optimistic-file.txt");
    assert(result.selectedContent === null);
    assert(result.loadError === null);
  });

  test("falls back to the first collection for an unknown path", async () => {
    const result = await loadFilesExplorerData({
      request: new Request("https://backoffice.test/files/acme-org/missing"),
      context: mockContext,
      scope: { kind: "org", orgId: "acme-org", jurisdiction: null },
      requestedPath: "/missing",
    });

    assert(result.selectedPath === "/workspace");
    assert(result.selectedContent === null);
    assert(result.loadError === "Path '/missing' could not be found.");
  });

  test("does not retrieve text content that exceeds the preview limit", async () => {
    const getFile = vi.fn();
    createFilesOverviewCollectionsMock.mockResolvedValue([
      {
        rootPath: "/workspace",
        rootTitle: "Workspace",
        collection: {
          async getTree() {
            return {
              entries: [
                {
                  kind: "file" as const,
                  path: "large.txt",
                  sizeBytes: 1024 * 1024 + 1,
                  contentType: "text/plain",
                  updatedAt: null,
                  metadata: null,
                },
              ],
            };
          },
          getFile,
        },
      },
    ]);

    const result = await loadFilesExplorerData({
      request: new Request("https://backoffice.test/files/acme-org/workspace/large.txt"),
      context: mockContext,
      scope: { kind: "org", orgId: "acme-org", jurisdiction: null },
      requestedPath: "/workspace/large.txt",
    });

    assert(result.selectedContent === null);
    expect(getFile).not.toHaveBeenCalled();
  });

  test("reads synchronized files without listing their collection", async () => {
    const workspaceFiles = createStaticFileCollection({
      "reports/q3.csv": { content: "month,total", contentType: "text/csv" },
    });
    createFilesOverviewCollectionsMock.mockResolvedValue([
      {
        rootPath: "/workspace",
        rootTitle: "Workspace",
        collection: {
          ...workspaceFiles,
          async getTree() {
            throw new Error("Upload file listing exceeded its 1-page retrieval limit.");
          },
        },
        clientSynchronization: { kind: "upload" },
      },
    ]);

    const result = await loadFilesExplorerData({
      request: new Request("https://backoffice.test/files/acme-org/workspace/reports/q3.csv"),
      context: mockContext,
      scope: { kind: "org", orgId: "acme-org", jurisdiction: null },
      requestedPath: "/workspace/reports/q3.csv",
    });

    expect(result.sources.map((source) => source.listing)).toEqual([
      { status: "loading", fraction: null, error: null },
    ]);
    assert(result.selectedPath === "/workspace/reports/q3.csv");
    expect(result.selectedContent).toEqual({
      path: "/workspace/reports/q3.csv",
      text: "month,total",
      contentType: "text/csv",
    });
    assert(result.loadError === null);
  });

  test("keeps available collections when another tree fails to load", async () => {
    createFilesOverviewCollectionsMock.mockResolvedValue([
      {
        rootPath: "/static",
        rootTitle: "Static",
        collection: createStaticFileCollection({ "SYSTEM.md": "Static guidance" }),
      },
      {
        rootPath: "/workspace",
        rootTitle: "Workspace",
        collection: {
          async getTree() {
            throw new Error("Collection is unavailable.");
          },
          async getFile() {
            return null;
          },
        },
      },
    ]);

    const result = await loadFilesExplorerData({
      request: new Request("https://backoffice.test/files"),
      context: mockContext,
      scope: { kind: "org", orgId: "acme-org", jurisdiction: null },
    });

    expect(result.sources.map((source) => source.rootPath)).toEqual(["/static"]);
    assert(result.loadError === "Workspace could not be loaded: Collection is unavailable.");
  });
});
