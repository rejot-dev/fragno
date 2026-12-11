import { useState } from "react";

import { FileTreeExplorer, type FileTreeExplorerNode } from "./file-tree-explorer";

export default { title: "Files/File tree explorer" };

const NODES: readonly FileTreeExplorerNode[] = [
  {
    kind: "root",
    path: "/workspace",
    title: "Workspace",
    children: [
      {
        kind: "directory",
        path: "/workspace/automations/",
        title: "automations",
        children: [
          {
            kind: "file",
            path: "/workspace/automations/onboarding.ts",
            title: "onboarding.ts",
            children: [],
          },
          {
            kind: "file",
            path: "/workspace/automations/billing.ts",
            title: "billing.ts",
            children: [],
          },
        ],
      },
      { kind: "file", path: "/workspace/README.md", title: "README.md", children: [] },
    ],
  },
  {
    kind: "root",
    path: "/system",
    title: "System",
    children: [{ kind: "file", path: "/system/config.json", title: "config.json", children: [] }],
  },
];

export function Default() {
  const [selectedPath, setSelectedPath] = useState<string | null>(
    "/workspace/automations/onboarding.ts",
  );

  return (
    <div className="flex h-[32rem] w-72 flex-col bg-[var(--bo-sidebar-bg)] shadow-[0_0_0_1px_var(--bo-border)]">
      <FileTreeExplorer
        nodes={NODES}
        selectedPath={selectedPath}
        buildNodeTo={() => ""}
        onNodeSelect={(node) => {
          setSelectedPath(node.path);
        }}
        defaultCollapsedRootPaths={["/system"]}
        ariaLabel="Files"
        rootIcon="hard-drive"
        unlistedRoots={{}}
      />
    </div>
  );
}

const UNLISTED_NODES: readonly FileTreeExplorerNode[] = [
  { kind: "root", path: "/workspace", title: "Workspace", children: [] },
  {
    kind: "root",
    path: "/static",
    title: "Static",
    children: [{ kind: "file", path: "/static/SYSTEM.md", title: "SYSTEM.md", children: [] }],
  },
];

/** Workspace's files are still on their way into this browser; Static's are listed. */
export function Loading() {
  return (
    <div className="flex h-[32rem] w-72 flex-col bg-[var(--bo-sidebar-bg)] shadow-[0_0_0_1px_var(--bo-border)]">
      <FileTreeExplorer
        nodes={UNLISTED_NODES}
        unlistedRoots={{ "/workspace": { status: "loading", fraction: 0.4, error: null } }}
        selectedPath={null}
        buildNodeTo={() => ""}
        defaultCollapsedRootPaths={[]}
        ariaLabel="Files"
        rootIcon="hard-drive"
      />
    </div>
  );
}

/** The last attempt to load Workspace's files failed, and it retries. */
export function Retrying() {
  return (
    <div className="flex h-[32rem] w-72 flex-col bg-[var(--bo-sidebar-bg)] shadow-[0_0_0_1px_var(--bo-border)]">
      <FileTreeExplorer
        nodes={UNLISTED_NODES}
        unlistedRoots={{
          "/workspace": { status: "loading", fraction: null, error: "TypeError: network error" },
        }}
        selectedPath={null}
        buildNodeTo={() => ""}
        defaultCollapsedRootPaths={[]}
        ariaLabel="Files"
        rootIcon="hard-drive"
      />
    </div>
  );
}

/** Workspace's files could not be loaded at all. */
export function Failed() {
  return (
    <div className="flex h-[32rem] w-72 flex-col bg-[var(--bo-sidebar-bg)] shadow-[0_0_0_1px_var(--bo-border)]">
      <FileTreeExplorer
        nodes={UNLISTED_NODES}
        unlistedRoots={{
          "/workspace": {
            status: "failed",
            message: "Workspace files could not be read from this browser's copy.",
          },
        }}
        selectedPath={null}
        buildNodeTo={() => ""}
        defaultCollapsedRootPaths={[]}
        ariaLabel="Files"
        rootIcon="hard-drive"
      />
    </div>
  );
}
