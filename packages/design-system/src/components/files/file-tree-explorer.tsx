import { useMemo, useState } from "react";
import { Link, type To } from "react-router";

import { cn } from "../../cn";
import { IconButton } from "../controls/button";
import { Input } from "../controls/input";
import { Spinner } from "../feedback/spinner";
import { Icon, type IconName } from "../icon";

export type FileTreeExplorerNode = {
  kind: "root" | "directory" | "file";
  path: string;
  title: string;
  children: readonly FileTreeExplorerNode[];
};

/**
 * A root whose files are not listed yet: still loading, with the share loaded, null until the
 * size is known, and the last attempt's failure while it retries; or failed for good.
 */
export type FileTreeUnlistedRoot =
  | { status: "loading"; fraction: number | null; error: string | null }
  | { status: "failed"; message: string };

export type FileTreeExplorerProps = {
  nodes: readonly FileTreeExplorerNode[];
  /** The roots whose files are not listed yet, by path; their nodes have no children. */
  unlistedRoots: Readonly<Record<string, FileTreeUnlistedRoot>>;
  selectedPath: string | null;
  buildNodeTo: (path: string) => To;
  onNodeSelect?: (node: FileTreeExplorerNode) => void;
  defaultCollapsedRootPaths: readonly string[];
  collapsedRootPaths?: readonly string[];
  onCollapsedRootPathsChange?: (paths: readonly string[]) => void;
  ariaLabel: string;
  rootIcon: IconName;
};

/**
 * A filterable tree of roots, folders, and files. Roots start expanded and folders start
 * collapsed, but any node on the path to the selection stays open until the user explicitly
 * collapses it.
 */
export function FileTreeExplorer({
  nodes,
  unlistedRoots,
  selectedPath,
  buildNodeTo,
  onNodeSelect,
  defaultCollapsedRootPaths,
  collapsedRootPaths,
  onCollapsedRootPathsChange,
  ariaLabel,
  rootIcon,
}: FileTreeExplorerProps) {
  const [uncontrolledCollapsedRootPaths, setUncontrolledCollapsedRootPaths] = useState(
    () => new Set(defaultCollapsedRootPaths),
  );
  const [expandedDirectoryPaths, setExpandedDirectoryPaths] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [treeNameQuery, setTreeNameQuery] = useState("");
  const [explicitlyCollapsedPaths, setExplicitlyCollapsedPaths] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const effectiveCollapsedRootPaths = useMemo(
    () => new Set(collapsedRootPaths ?? uncontrolledCollapsedRootPaths),
    [collapsedRootPaths, uncontrolledCollapsedRootPaths],
  );
  const setNodeCollapsed = (node: FileTreeExplorerNode, collapsed: boolean) => {
    setExplicitlyCollapsedPaths((current) => {
      const next = new Set(current);
      if (collapsed) {
        next.add(node.path);
      } else {
        next.delete(node.path);
      }
      return next;
    });

    if (node.kind === "root") {
      const next = new Set(effectiveCollapsedRootPaths);
      if (collapsed) {
        next.add(node.path);
      } else {
        next.delete(node.path);
      }
      if (collapsedRootPaths === undefined) {
        setUncontrolledCollapsedRootPaths(next);
      }
      onCollapsedRootPathsChange?.([...next]);
      return;
    }

    if (node.kind === "directory") {
      setExpandedDirectoryPaths((current) => {
        const next = new Set(current);
        if (collapsed) {
          next.delete(node.path);
        } else {
          next.add(node.path);
        }
        return next;
      });
    }
  };
  const isFileSelected = useMemo(
    () => findNode(nodes, selectedPath)?.kind === "file",
    [nodes, selectedPath],
  );
  const treeNameSearch = useMemo(
    () => filterTreeByName(nodes, treeNameQuery, unlistedRoots),
    [nodes, treeNameQuery, unlistedRoots],
  );
  const someRootsUnlisted = Object.keys(unlistedRoots).length > 0;
  const isTreeNameSearchActive = treeNameQuery.trim().length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-[color:var(--bo-border)] p-space-100">
        <div className="relative">
          <Icon
            name="search"
            strokeWidth={1.75}
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--bo-muted-2)]"
          />
          <Input
            role="searchbox"
            value={treeNameQuery}
            onChange={(event) => {
              setTreeNameQuery(event.currentTarget.value);
            }}
            placeholder="Filter by name"
            aria-label="Filter file or folder names"
            className="min-h-10 w-full pr-space-400 pl-space-400"
          />
          {isTreeNameSearchActive ? (
            <IconButton
              label="Clear file name filter"
              onClick={() => {
                setTreeNameQuery("");
              }}
              className="absolute top-1/2 right-0.5 size-8 -translate-y-1/2"
            >
              <Icon name="x" className="size-4" strokeWidth={1.75} />
            </IconButton>
          ) : null}
        </div>
        {isTreeNameSearchActive ? (
          <p className="mt-space-100 px-space-050 text-[11px] font-semibold text-[var(--bo-muted-2)] tabular-nums">
            {treeNameSearch.matchCount}{" "}
            {treeNameSearch.matchCount === 1 ? "matching name" : "matching names"}
          </p>
        ) : null}
      </div>

      <div className="backoffice-scroll min-h-0 flex-1 overflow-y-auto p-space-100">
        {isTreeNameSearchActive && treeNameSearch.matchCount === 0 ? (
          <p className="px-space-100 py-space-200 text-center text-sm text-pretty text-[var(--bo-muted)]">
            {/* A root still loading was not searched, so the filter cannot say nothing matches. */}
            {someRootsUnlisted
              ? `No names among the files listed so far match “${treeNameQuery.trim()}”.`
              : `No file or folder names match “${treeNameQuery.trim()}”.`}
          </p>
        ) : null}

        <nav aria-label={ariaLabel} className="flex flex-col gap-space-100">
          {treeNameSearch.tree.map((node) => (
            <FileTreeNodeRow
              key={node.path}
              node={node}
              unlisted={node.kind === "root" ? (unlistedRoots[node.path] ?? null) : null}
              selectedPath={selectedPath}
              isFileSelected={isFileSelected}
              buildNodeTo={buildNodeTo}
              onNodeSelect={onNodeSelect}
              rootIcon={rootIcon}
              collapsedRootPaths={effectiveCollapsedRootPaths}
              expandedDirectoryPaths={expandedDirectoryPaths}
              explicitlyCollapsedPaths={explicitlyCollapsedPaths}
              onSetCollapsed={setNodeCollapsed}
              forceExpanded={isTreeNameSearchActive}
            />
          ))}
        </nav>
      </div>
    </div>
  );
}

const ROW =
  "flex min-h-9 min-w-0 items-center gap-space-100 rounded-[4px] border px-space-100 text-left text-sm transition-[background-color,border-color,box-shadow,color] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none";
const ROW_SELECTED =
  "border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] font-semibold text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]";
const ROW_RESTING =
  "border-transparent text-[var(--bo-muted)] hover:bg-[var(--bo-panel-2)] hover:text-[var(--bo-fg)]";

function FileTreeNodeRow({
  node,
  unlisted,
  selectedPath,
  isFileSelected,
  buildNodeTo,
  onNodeSelect,
  rootIcon,
  collapsedRootPaths,
  expandedDirectoryPaths,
  explicitlyCollapsedPaths,
  onSetCollapsed,
  forceExpanded,
}: {
  node: FileTreeExplorerNode;
  unlisted: FileTreeUnlistedRoot | null;
  selectedPath: string | null;
  isFileSelected: boolean;
  buildNodeTo: (path: string) => To;
  onNodeSelect?: (node: FileTreeExplorerNode) => void;
  rootIcon: IconName;
  collapsedRootPaths: ReadonlySet<string>;
  expandedDirectoryPaths: ReadonlySet<string>;
  explicitlyCollapsedPaths: ReadonlySet<string>;
  onSetCollapsed: (node: FileTreeExplorerNode, collapsed: boolean) => void;
  forceExpanded: boolean;
}) {
  const isSelected = selectedPath === node.path;
  // A root still loading opens onto its status, so it can be expanded before its files arrive.
  const hasChildren = node.children.length > 0 || unlisted !== null;
  const isCollapsedByState =
    node.kind === "root"
      ? collapsedRootPaths.has(node.path)
      : node.kind === "directory"
        ? !expandedDirectoryPaths.has(node.path)
        : false;
  const isCollapsed =
    !forceExpanded &&
    hasChildren &&
    isCollapsedByState &&
    (explicitlyCollapsedPaths.has(node.path) ||
      (!isSelected && !isAncestorPath(node.path, selectedPath)));

  return (
    <div>
      {node.kind === "root" ? (
        <FileTreeRootRow
          node={node}
          hasChildren={hasChildren}
          isSelected={isSelected}
          isCollapsed={isCollapsed}
          rootIcon={rootIcon}
          onSetCollapsed={onSetCollapsed}
          forceExpanded={forceExpanded}
        />
      ) : (
        <FileTreeEntryRow
          node={node}
          selectedPath={selectedPath}
          isFileSelected={isFileSelected}
          isCollapsed={isCollapsed}
          buildNodeTo={buildNodeTo}
          onNodeSelect={onNodeSelect}
          onSetCollapsed={onSetCollapsed}
          forceExpanded={forceExpanded}
        />
      )}

      {!isCollapsed && hasChildren ? (
        // The guide line sits under the parent's chevron, so each level indents by half a
        // chevron slot and the nesting stays readable without depth bookkeeping.
        <div className="mt-space-025 ml-space-150 flex flex-col gap-space-025 border-l border-[color:var(--bo-border)]">
          {unlisted ? <FileTreeUnlistedRow unlisted={unlisted} /> : null}
          {node.children.map((child) => (
            <FileTreeNodeRow
              key={child.path}
              node={child}
              unlisted={null}
              selectedPath={selectedPath}
              isFileSelected={isFileSelected}
              buildNodeTo={buildNodeTo}
              onNodeSelect={onNodeSelect}
              rootIcon={rootIcon}
              collapsedRootPaths={collapsedRootPaths}
              expandedDirectoryPaths={expandedDirectoryPaths}
              explicitlyCollapsedPaths={explicitlyCollapsedPaths}
              onSetCollapsed={onSetCollapsed}
              forceExpanded={forceExpanded}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Where a root's files would be: why they are not, as the explorer's status. */
function FileTreeUnlistedRow({ unlisted }: { unlisted: FileTreeUnlistedRoot }) {
  const title =
    unlisted.status === "failed"
      ? "Files could not be loaded"
      : unlisted.fraction === null
        ? "Loading files…"
        : `Loading files… ${Math.floor(Math.min(1, Math.max(0, unlisted.fraction)) * 100)}%`;
  const detail =
    unlisted.status === "failed"
      ? unlisted.message
      : unlisted.error === null
        ? null
        : `Retrying: ${unlisted.error}`;

  return (
    <div
      role="status"
      className="flex min-h-9 items-start gap-space-100 px-space-100 py-space-100 text-sm text-[var(--bo-muted)]"
    >
      <span className="flex h-5 shrink-0 items-center">
        {unlisted.status === "failed" ? (
          <Icon name="alert-circle" strokeWidth={1.75} className="size-4 text-[var(--bo-failed)]" />
        ) : (
          <Spinner />
        )}
      </span>
      <span className="min-w-0">
        <span className="block tabular-nums">{title}</span>
        {detail === null ? null : (
          <span className="mt-space-025 block text-xs break-words text-[var(--bo-muted-2)]">
            {detail}
          </span>
        )}
      </span>
    </div>
  );
}

function CollapseChevron({ isCollapsed }: { isCollapsed: boolean }) {
  return (
    <Icon
      name={isCollapsed ? "chevron-right" : "chevron-down"}
      className="size-3.5"
      strokeWidth={1.75}
    />
  );
}

// Roots group the tree like section headings, so they only toggle and never navigate.
function FileTreeRootRow({
  node,
  hasChildren,
  isSelected,
  isCollapsed,
  rootIcon,
  onSetCollapsed,
  forceExpanded,
}: {
  node: FileTreeExplorerNode;
  hasChildren: boolean;
  isSelected: boolean;
  isCollapsed: boolean;
  rootIcon: IconName;
  onSetCollapsed: (node: FileTreeExplorerNode, collapsed: boolean) => void;
  forceExpanded: boolean;
}) {
  return (
    <button
      type="button"
      aria-disabled={forceExpanded}
      aria-expanded={hasChildren ? !isCollapsed : undefined}
      aria-label={hasChildren ? `${isCollapsed ? "Expand" : "Collapse"} ${node.title}` : node.title}
      onClick={() => {
        if (!forceExpanded && hasChildren) {
          onSetCollapsed(node, !isCollapsed);
        }
      }}
      className={cn(
        ROW,
        "w-full gap-space-100 pl-0 font-semibold",
        isSelected
          ? ROW_SELECTED
          : "border-transparent text-[var(--bo-fg)] hover:bg-[var(--bo-panel-2)]",
      )}
    >
      {/* -ml-px cancels the row border so this chevron lines up with the guide line below. */}
      <span className="-ml-px flex size-8 shrink-0 items-center justify-center text-[var(--bo-muted-2)]">
        {hasChildren ? <CollapseChevron isCollapsed={isCollapsed} /> : null}
      </span>
      <Icon name={rootIcon} strokeWidth={1.75} className="size-4 shrink-0 text-[var(--bo-muted)]" />
      <span className="min-w-0 truncate">{node.title}</span>
    </button>
  );
}

function FileTreeEntryRow({
  node,
  selectedPath,
  isFileSelected,
  isCollapsed,
  buildNodeTo,
  onNodeSelect,
  onSetCollapsed,
  forceExpanded,
}: {
  node: FileTreeExplorerNode;
  selectedPath: string | null;
  isFileSelected: boolean;
  isCollapsed: boolean;
  buildNodeTo: (path: string) => To;
  onNodeSelect?: (node: FileTreeExplorerNode) => void;
  onSetCollapsed: (node: FileTreeExplorerNode, collapsed: boolean) => void;
  forceExpanded: boolean;
}) {
  const isSelected = selectedPath === node.path;
  const isDirectory = node.kind === "directory";

  return (
    <div className="flex items-center">
      {node.children.length > 0 ? (
        <button
          type="button"
          aria-disabled={forceExpanded}
          aria-expanded={!isCollapsed}
          aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${node.title}`}
          onClick={() => {
            if (!forceExpanded) {
              onSetCollapsed(node, !isCollapsed);
            }
          }}
          className="flex size-8 shrink-0 items-center justify-center rounded-[4px] text-[var(--bo-muted-2)] transition-colors duration-150 ease-out hover:text-[var(--bo-fg)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none"
        >
          <CollapseChevron isCollapsed={isCollapsed} />
        </button>
      ) : (
        <span className="size-8 shrink-0" aria-hidden="true" />
      )}
      <Link
        to={buildNodeTo(node.path)}
        onClick={(event) => {
          const containsSelectedFile =
            isDirectory && isFileSelected && isAncestorPath(node.path, selectedPath);

          if (containsSelectedFile) {
            onSetCollapsed(node, !isCollapsed);
            event.preventDefault();
            return;
          }
          if (isDirectory) {
            onSetCollapsed(node, false);
          }
          onNodeSelect?.(node);
        }}
        preventScrollReset
        aria-current={isSelected ? "page" : undefined}
        className={cn(ROW, "flex-1", isSelected ? ROW_SELECTED : ROW_RESTING)}
      >
        <Icon
          name={isDirectory ? "folder" : "file"}
          strokeWidth={1.75}
          className={cn(
            "size-4 shrink-0",
            isSelected ? "text-[var(--bo-fg)]" : "text-[var(--bo-muted-2)]",
          )}
        />
        <span className="min-w-0 truncate">{node.title}</span>
      </Link>
    </div>
  );
}

function findNode(
  nodes: readonly FileTreeExplorerNode[],
  path: string | null,
): FileTreeExplorerNode | null {
  if (!path) {
    return null;
  }
  for (const node of nodes) {
    if (node.path === path) {
      return node;
    }
    const descendant = findNode(node.children, path);
    if (descendant) {
      return descendant;
    }
  }
  return null;
}

/**
 * The nodes whose names match `query`, with the folders that lead to them, and every root whose
 * files are not listed yet, which shows why it was not searched.
 */
function filterTreeByName(
  tree: readonly FileTreeExplorerNode[],
  query: string,
  unlistedRoots: Readonly<Record<string, FileTreeUnlistedRoot>>,
): { tree: readonly FileTreeExplorerNode[]; matchCount: number } {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) {
    return { tree, matchCount: 0 };
  }

  const filterNode = (
    node: FileTreeExplorerNode,
  ): { node: FileTreeExplorerNode | null; matchCount: number } => {
    const filteredChildren = node.children.map(filterNode);
    const children = filteredChildren.flatMap((result) => (result.node ? [result.node] : []));
    const descendantMatchCount = filteredChildren.reduce(
      (count, result) => count + result.matchCount,
      0,
    );
    const nameMatches =
      node.kind !== "root" && node.title.toLocaleLowerCase().includes(normalizedQuery);

    const unlisted = node.kind === "root" && node.path in unlistedRoots;
    if (!nameMatches && children.length === 0 && !unlisted) {
      return { node: null, matchCount: 0 };
    }

    return {
      node: { ...node, children },
      matchCount: descendantMatchCount + (nameMatches ? 1 : 0),
    };
  };

  const filteredRoots = tree.map(filterNode);
  return {
    tree: filteredRoots.flatMap((result) => (result.node ? [result.node] : [])),
    matchCount: filteredRoots.reduce((count, result) => count + result.matchCount, 0),
  };
}

function isAncestorPath(path: string, selectedPath: string | null): boolean {
  if (!selectedPath) {
    return false;
  }
  const normalizedPath = path.replace(/\/$/u, "");
  const normalizedSelectedPath = selectedPath.replace(/\/$/u, "");
  return (
    normalizedSelectedPath !== normalizedPath &&
    normalizedSelectedPath.startsWith(`${normalizedPath}/`)
  );
}
