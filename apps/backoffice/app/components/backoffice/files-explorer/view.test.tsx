// @vitest-environment happy-dom

import { afterEach, assert, describe, test } from "vitest";

import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { createFileTree } from "@/file-collection/create-file-tree";

import {
  FilesExplorerView as FilesExplorerViewComponent,
  type FilesExplorerSource,
  type FilesExplorerViewProps,
} from "./view";

afterEach(cleanup);

const filePath = "/package/1.0.0/README.md";
function FilesExplorerView(
  props: Omit<FilesExplorerViewProps, "workflowRouting" | "pageHref" | "siteHref">,
) {
  return (
    <FilesExplorerViewComponent
      {...props}
      workflowRouting={{ status: "unavailable" }}
      pageHref={null}
      siteHref={null}
    />
  );
}

const source: FilesExplorerSource = {
  listing: {
    status: "listed",
    tree: createFileTree([
      {
        kind: "file",
        path: "1.0.0/README.md",
        sizeBytes: 20,
        contentType: "text/markdown",
        updatedAt: null,
        metadata: null,
      },
    ]),
  },
  rootPath: "/package",
  rootTitle: "Published versions",
};

describe("FilesExplorerView", () => {
  test("renders only public file metadata", () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <FilesExplorerView
          sources={[
            {
              ...source,
              listing: {
                status: "listed",
                tree: createFileTree([
                  {
                    kind: "file",
                    path: "1.0.0/README.md",
                    sizeBytes: 20,
                    contentType: "text/markdown",
                    updatedAt: null,
                    metadata: {
                      filename: "README.md",
                      status: "ready",
                      visibility: "public",
                      createdAt: "2026-01-01T00:00:00.000Z",
                      previewUrl: "/preview/README.md",
                      fileKey: "internal/README.md",
                      uploadId: "upload-internal",
                      uploaderId: "user-internal",
                      customInternalValue: "hidden",
                    },
                  },
                ]),
              },
            },
          ]}
          selectedPath={filePath}
          loadError={null}
          buildNodeTo={(path) => ({ pathname: "/files", search: `?path=${path}` })}
        />
      </MemoryRouter>,
    );

    assert(markup.includes("/preview/README.md"));
    assert(!markup.includes("internal/README.md"));
    assert(!markup.includes("upload-internal"));
    assert(!markup.includes("user-internal"));
    assert(!markup.includes("customInternalValue"));
  });

  test("toggles a root by clicking the root itself", () => {
    const workspaceSource: FilesExplorerSource = {
      listing: {
        status: "listed",
        tree: createFileTree([
          {
            kind: "file",
            path: "visible.txt",
            sizeBytes: 7,
            contentType: "text/plain",
            updatedAt: null,
            metadata: null,
          },
        ]),
      },
      rootPath: "/workspace",
      rootTitle: "Workspace",
    };

    render(
      <MemoryRouter>
        <FilesExplorerView
          sources={[workspaceSource]}
          selectedPath="/workspace"
          loadError={null}
          buildNodeTo={(path) => ({ pathname: "/files", search: `?path=${path}` })}
        />
      </MemoryRouter>,
    );

    const root = screen.getByRole("button", { name: "Collapse Workspace" });
    assert(!root.className.includes("active:scale"));
    screen.getByText("visible.txt");

    fireEvent.click(root);
    screen.getByRole("button", { name: "Expand Workspace" });
    assert(screen.queryByText("visible.txt") === null);
  });

  test("allows a root to close while one of its files is selected", () => {
    const nestedSource = createNestedWorkspaceSource();
    render(
      <ExplorerHarness source={nestedSource} initialSelectedPath="/workspace/notes/todo.txt" />,
    );

    assert(screen.getAllByText("todo.txt").length > 0);
    fireEvent.click(screen.getByRole("button", { name: "Collapse Workspace" }));

    screen.getByRole("button", { name: "Expand Workspace" });
    assert(screen.queryByRole("link", { name: "notes" }) === null);
  });

  test("narrow screens show an opened file in place of the tree until going back", () => {
    render(
      <ExplorerHarness source={createNestedWorkspaceSource()} initialSelectedPath="/workspace" />,
    );
    const pane = () =>
      document.querySelector("[data-narrow-pane]")?.getAttribute("data-narrow-pane");
    assert.equal(pane(), "tree");

    fireEvent.click(screen.getByRole("link", { name: "notes" }));
    assert.equal(pane(), "tree");

    fireEvent.click(screen.getByRole("link", { name: "todo.txt" }));
    assert.equal(pane(), "detail");

    fireEvent.click(screen.getByRole("button", { name: "Back to files" }));
    assert.equal(pane(), "tree");
    assert(screen.queryByRole("button", { name: "Back to files" }) === null);

    // The file is still selected, so opening it again does not change the selection.
    fireEvent.click(screen.getByRole("link", { name: "todo.txt" }));
    assert.equal(pane(), "detail");
  });

  test("starts folders collapsed and expands them when their row is selected", () => {
    const nestedSource = createNestedWorkspaceSource();
    render(<ExplorerHarness source={nestedSource} initialSelectedPath="/workspace" />);

    const folderLink = screen.getByRole("link", { name: "notes" });
    assert(screen.queryByText("todo.txt") === null);

    fireEvent.click(folderLink);
    screen.getByText("todo.txt");
  });

  test("expands a directory selected by the current route", () => {
    render(
      <ExplorerHarness
        source={createNestedWorkspaceSource()}
        initialSelectedPath="/workspace/notes/"
      />,
    );

    screen.getByRole("heading", { name: "notes" });
    screen.getByRole("link", { name: "todo.txt" });
  });

  test("keeps a selected file open when its parent folder is pressed", () => {
    const nestedSource = createNestedWorkspaceSource();
    render(
      <ExplorerHarness source={nestedSource} initialSelectedPath="/workspace/notes/todo.txt" />,
    );

    assert(screen.getAllByText("todo.txt").length > 0);
    fireEvent.click(screen.getByRole("link", { name: "notes" }));

    screen.getByRole("heading", { name: "todo.txt" });
    assert(screen.queryByRole("link", { name: "todo.txt" }) === null);
  });

  test("navigates to unrelated folders while a file is selected", () => {
    const nestedSource: FilesExplorerSource = {
      ...createNestedWorkspaceSource(),
      listing: {
        status: "listed",
        tree: createFileTree([
          {
            kind: "file",
            path: "notes/todo.txt",
            sizeBytes: 4,
            contentType: "text/plain",
            updatedAt: null,
            metadata: null,
          },
          {
            kind: "file",
            path: "archive/done.txt",
            sizeBytes: 4,
            contentType: "text/plain",
            updatedAt: null,
            metadata: null,
          },
        ]),
      },
    };
    render(
      <ExplorerHarness source={nestedSource} initialSelectedPath="/workspace/notes/todo.txt" />,
    );

    fireEvent.click(screen.getByRole("link", { name: "archive" }));

    screen.getByRole("heading", { name: "archive" });
  });

  test("filters the tree by file and folder name while preserving ancestors", () => {
    render(
      <MemoryRouter>
        <FilesExplorerView
          sources={[
            {
              ...source,
              listing: {
                status: "listed",
                tree: createFileTree([
                  {
                    kind: "file",
                    path: "1.0.0/README.md",
                    sizeBytes: 20,
                    contentType: "text/markdown",
                    updatedAt: null,
                    metadata: null,
                  },
                  {
                    kind: "file",
                    path: "1.0.0/LICENSE.txt",
                    sizeBytes: 12,
                    contentType: "text/plain",
                    updatedAt: null,
                    metadata: null,
                  },
                ]),
              },
            },
          ]}
          selectedPath={filePath}
          loadError={null}
          buildNodeTo={(path) => ({ pathname: "/files", search: `?path=${path}` })}
        />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter file or folder names" }), {
      target: { value: "license" },
    });

    screen.getByText("1 matching name");
    screen.getByRole("link", { name: "LICENSE.txt" });
    assert(screen.queryByRole("link", { name: "README.md" }) === null);
    screen.getByRole("link", { name: "1.0.0" });

    fireEvent.click(screen.getByRole("button", { name: "Clear file name filter" }));
    screen.getByRole("link", { name: "README.md" });
    screen.getByRole("link", { name: "LICENSE.txt" });
  });

  test("renders content search results instead of the selected file", () => {
    const router = createMemoryRouter(
      [
        {
          path: "*",
          element: (
            <FilesExplorerView
              sources={[source]}
              selectedPath={filePath}
              loadError={null}
              contentSearch={{
                query: "published",
                groups: [
                  {
                    rootPath: "/package",
                    rootTitle: "Published versions",
                    matches: [
                      {
                        path: filePath,
                        line: 1,
                        column: 3,
                        text: "Published",
                        contextBefore: [],
                        contextAfter: ["Install this version"],
                      },
                      {
                        path: filePath,
                        line: 4,
                        column: 2,
                        text: "published",
                        contextBefore: ["Already"],
                        contextAfter: [],
                      },
                    ],
                  },
                ],
              }}
              buildNodeTo={(path) => ({ pathname: "/files", search: `?path=${path}` })}
            />
          ),
        },
      ],
      { initialEntries: ["/files?q=published"] },
    );
    render(<RouterProvider router={router} />);

    screen.getByRole("searchbox", { name: "Search file contents" });
    screen.getByRole("navigation", { name: "File search results" });
    screen.getByText("1:3");
    screen.getByText("4:2");
    assert.equal(
      screen.getAllByRole("link").filter((link) => link.textContent?.includes(filePath)).length,
      1,
    );
    screen.getByRole("navigation", { name: "Files explorer" });
    assert(screen.queryByRole("heading", { name: "README.md" }) === null);
  });
});
function createNestedWorkspaceSource(): FilesExplorerSource {
  return {
    listing: {
      status: "listed",
      tree: createFileTree([
        {
          kind: "file",
          path: "notes/todo.txt",
          sizeBytes: 4,
          contentType: "text/plain",
          updatedAt: null,
          metadata: null,
        },
      ]),
    },
    rootPath: "/workspace",
    rootTitle: "Workspace",
  };
}

function ExplorerHarness({
  source,
  initialSelectedPath,
}: {
  source: FilesExplorerSource;
  initialSelectedPath: string;
}) {
  const [selectedPath, setSelectedPath] = useState(initialSelectedPath);
  return (
    <MemoryRouter>
      <FilesExplorerView
        sources={[source]}
        selectedPath={selectedPath}
        loadError={null}
        onNodeSelect={(node) => setSelectedPath(node.path)}
        buildNodeTo={(path) => ({ pathname: "/files", search: `?path=${path}` })}
      />
    </MemoryRouter>
  );
}
