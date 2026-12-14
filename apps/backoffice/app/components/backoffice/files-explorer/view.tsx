import { CopyButton } from "@fragno-private/design-system/controls/copy-button";
import { Input } from "@fragno-private/design-system/controls/input";
import { BackofficeSystemState } from "@fragno-private/design-system/feedback/system-state";
import {
  FileTreeExplorer,
  type FileTreeExplorerNode,
  type FileTreeUnlistedRoot,
} from "@fragno-private/design-system/files/file-tree-explorer";
import { Icon, type IconName } from "@fragno-private/design-system/icon";
import { pathBelowRoot } from "@leyway/api/v0/shared/file-system";
import { useMemo, useState, type ReactNode } from "react";
import { Form, Link, type To } from "react-router";

import { artifactKind } from "@/artifacts/kinds";
import { isSitePath } from "@/artifacts/sites/site-path";
import type { FileTree, FileTreeEntry } from "@/file-collection/file-collection";

import { resolveFilesContentRenderer, type WorkflowFileRouting } from "./content-renderers";

type NarrowPane = "tree" | "detail";

type FilesExplorerRootKind = "static" | "upload" | "custom";
type FilesExplorerPersistence = "ephemeral" | "persistent" | "session";

type FilesExplorerDetailField = {
  label: string;
  value: string;
};

type FilesExplorerNode = {
  kind: "root" | "directory" | "file";
  path: string;
  title: string;
  sizeBytes?: number | null;
  contentType?: string | null;
  updatedAt?: string | null;
  fileCount?: number;
  folderCount?: number;
  children: FilesExplorerNode[];
};

type ExplorerNodeDetail = {
  node: FilesExplorerNode;
  description: string;
  fields: FilesExplorerDetailField[];
  metadata: Record<string, unknown> | null;
  textContent: string | null;
};

const PUBLIC_FILE_METADATA_FIELDS = [
  "filename",
  "status",
  "visibility",
  "createdAt",
  "previewUrl",
] as const;

const UTC_DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

/**
 * A root's files: listed, or not listed yet, such as while they load into this browser, which the
 * tree shows in their place.
 */
export type FilesExplorerListing = { status: "listed"; tree: FileTree } | FileTreeUnlistedRoot;

export type FilesExplorerSource = {
  listing: FilesExplorerListing;
  rootPath: string;
  rootTitle: string;
  rootDescription?: string;
  rootKind?: FilesExplorerRootKind;
  readOnly?: boolean;
  persistence?: FilesExplorerPersistence;
  detailFields?: readonly FilesExplorerDetailField[];
};

export type FilesExplorerSelectedContent = {
  path: string;
  text: string;
  /** The type the file was read with, which picks its preview before the tree lists the file. */
  contentType: string | null;
};

type FilesExplorerSearchMatch = {
  path: string;
  line: number;
  column: number;
  text: string;
  contextBefore: readonly string[];
  contextAfter: readonly string[];
};

export type FilesExplorerSearchGroup = {
  rootPath: string;
  rootTitle: string;
  matches: readonly FilesExplorerSearchMatch[];
};

type FilesExplorerContentSearch = {
  query: string;
  groups: readonly FilesExplorerSearchGroup[];
};

export type FilesExplorerViewProps = {
  sources: readonly FilesExplorerSource[];
  selectedPath: string | null;
  selectedContent?: FilesExplorerSelectedContent | null;
  loadError: string | null;
  buildNodeTo: (path: string) => To;
  onNodeSelect?: (node: FileTreeExplorerNode) => void;
  buildFileHref?: (path: string, disposition: "attachment" | "inline") => string;
  defaultCollapsedRootPaths?: readonly string[];
  collapsedRootPaths?: readonly string[];
  onCollapsedRootPathsChange?: (paths: readonly string[]) => void;
  treeAriaLabel?: string;
  rootIcon?: IconName;
  rootSelection?: "summary" | "detail";
  detailHeadingLevel?: 2 | 3 | 4;
  emptySelection?: ReactNode;
  contentSearch?: FilesExplorerContentSearch;
  workflowRouting: WorkflowFileRouting;
  /** Where a `/workspace` page file opens; null in hosts where pages do not open. */
  pageHref: ((sourcePath: string) => string) | null;
  /** Where a `/workspace` site directory is served; null in hosts that do not serve sites. */
  siteHref: ((sitePath: string) => string) | null;
};

export function FilesExplorerView({
  sources,
  selectedPath,
  selectedContent = null,
  loadError,
  buildNodeTo,
  onNodeSelect,
  buildFileHref,
  defaultCollapsedRootPaths = [],
  collapsedRootPaths,
  onCollapsedRootPathsChange,
  treeAriaLabel = "Files explorer",
  rootIcon = "hard-drive",
  rootSelection = "summary",
  detailHeadingLevel = 2,
  emptySelection = null,
  contentSearch,
  workflowRouting,
  pageHref,
  siteHref,
}: FilesExplorerViewProps) {
  const { tree, unlistedRoots, selectedDetail } = useMemo(
    () => createExplorerViewModel(sources, selectedPath, selectedContent),
    [selectedContent, selectedPath, sources],
  );
  const selectedRoot =
    rootSelection === "summary" && selectedDetail?.node.kind === "root" ? selectedDetail : null;
  // Narrow screens show one pane at a time: opening a file or searching shows the detail, and its
  // back button the tree. Folders are browsed in the tree.
  const searchQuery = contentSearch?.query ?? "";
  const openedPane: NarrowPane =
    searchQuery !== "" || selectedDetail?.node.kind === "file" ? "detail" : "tree";
  const [narrowPane, setNarrowPane] = useState(openedPane);
  // Workspace files can reach the tree after it first renders, so a linked file is opened once it
  // appears, not only when the selection changes.
  const [paneOpenedFor, setPaneOpenedFor] = useState({ selectedPath, searchQuery, openedPane });
  if (
    paneOpenedFor.selectedPath !== selectedPath ||
    paneOpenedFor.searchQuery !== searchQuery ||
    paneOpenedFor.openedPane !== openedPane
  ) {
    setPaneOpenedFor({ selectedPath, searchQuery, openedPane });
    setNarrowPane(openedPane);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-space-150">
      {loadError ? <MessageTone tone="error">{loadError}</MessageTone> : null}

      {tree.length === 0 ? (
        <BackofficeSystemState
          tone="empty"
          label="No file sources"
          title="This workspace has no files yet."
          description="Files will appear here when a collection becomes available."
        />
      ) : (
        // The tree column plus the 1px gap divider matches the top bar's w-72 project selector,
        // whose border-r sits inside its width, so both dividers line up.
        <section
          data-narrow-pane={narrowPane}
          className="flex min-h-[22rem] flex-1 flex-col gap-px overflow-hidden bg-[var(--bo-border)] shadow-[0_0_0_1px_var(--bo-border)] md:grid md:min-h-0 md:grid-cols-[calc(--spacing(72)-1px)_minmax(0,1fr)] md:grid-rows-1"
        >
          {narrowPane === "detail" ? (
            <button
              type="button"
              onClick={() => {
                setNarrowPane("tree");
              }}
              className="flex min-h-11 shrink-0 cursor-pointer items-center gap-space-100 bg-[var(--bo-sidebar-bg)] px-space-100 text-sm font-semibold text-[var(--bo-fg)] transition-[background-color] duration-150 ease-out hover:bg-[var(--bo-panel)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none focus-visible:ring-inset md:hidden"
            >
              <Icon name="chevron-left" className="size-4 text-[var(--bo-muted)]" />
              Back to files
            </button>
          ) : null}

          <aside
            className={`${narrowPane === "detail" ? "hidden" : "flex flex-1"} min-h-0 flex-col overflow-hidden bg-[var(--bo-sidebar-bg)] md:flex`}
          >
            <FileTreeExplorer
              nodes={tree}
              unlistedRoots={unlistedRoots}
              selectedPath={selectedPath}
              buildNodeTo={buildNodeTo}
              onNodeSelect={(node) => {
                // Reopens the file the back button left, whose selection does not change.
                if (node.kind === "file") {
                  setNarrowPane("detail");
                }
                onNodeSelect?.(node);
              }}
              defaultCollapsedRootPaths={defaultCollapsedRootPaths}
              collapsedRootPaths={collapsedRootPaths}
              onCollapsedRootPathsChange={onCollapsedRootPathsChange}
              ariaLabel={treeAriaLabel}
              rootIcon={rootIcon}
            />
          </aside>

          {/* Files sit on the panel surface; the toolbars around them share the tree's recessed one. */}
          <div
            className={`${narrowPane === "detail" ? "flex-1" : contentSearch ? "order-first md:order-none" : "hidden"} flex min-h-0 min-w-0 flex-col bg-[var(--bo-panel)] md:flex`}
          >
            {contentSearch ? (
              <div className="shrink-0 border-b border-[var(--bo-border)] bg-[var(--bo-sidebar-bg)] p-space-100">
                <Form method="get" className="relative">
                  <Icon
                    name="search"
                    strokeWidth={1.75}
                    className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--bo-muted-2)]"
                  />
                  <Input
                    key={contentSearch.query}
                    type="text"
                    role="searchbox"
                    name="q"
                    defaultValue={contentSearch.query}
                    placeholder="Search file contents"
                    aria-label="Search file contents"
                    className="min-h-10 w-full pr-space-400 pl-space-400"
                  />
                  {contentSearch.query ? (
                    <Link
                      to={buildNodeTo(selectedPath ?? tree[0]?.path ?? "")}
                      aria-label="Clear file search"
                      className="absolute top-1/2 right-0 flex size-10 -translate-y-1/2 items-center justify-center text-[var(--bo-muted-2)] transition-[scale,color] duration-150 ease-out hover:text-[var(--bo-fg)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none active:scale-[0.96]"
                    >
                      <Icon name="x" className="size-4" />
                    </Link>
                  ) : null}
                </Form>
              </div>
            ) : null}

            <div className={`min-h-0 flex-1 ${narrowPane === "detail" ? "" : "hidden md:block"}`}>
              {contentSearch?.query ? (
                <FilesSearchResults
                  query={contentSearch.query}
                  groups={contentSearch.groups}
                  buildNodeTo={buildNodeTo}
                />
              ) : selectedRoot ? (
                <RootSelectionState
                  detail={selectedRoot}
                  unlisted={unlistedRoots[selectedRoot.node.path] ?? null}
                  icon={rootIcon}
                  headingLevel={detailHeadingLevel}
                />
              ) : selectedDetail ? (
                <ExplorerNodeDetailPanel
                  detail={selectedDetail}
                  buildFileHref={buildFileHref}
                  headingLevel={detailHeadingLevel}
                  workflowRouting={workflowRouting}
                  pageHref={pageHref}
                  siteHref={siteHref}
                />
              ) : (
                emptySelection
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

function FilesSearchResults({
  query,
  groups,
  buildNodeTo,
}: {
  query: string;
  groups: readonly FilesExplorerSearchGroup[];
  buildNodeTo: (path: string) => To;
}) {
  const matchCount = groups.reduce((count, group) => count + group.matches.length, 0);

  if (matchCount === 0) {
    return (
      <div className="flex min-h-full items-center justify-center p-space-200">
        <div className="max-w-sm border border-dashed border-[var(--bo-border)] px-space-200 py-space-300 text-center">
          <p className="text-sm font-medium text-[var(--bo-fg)]">No content matches</p>
          <p className="mt-space-050 text-xs text-pretty text-[var(--bo-muted-2)]">
            No indexed files contain “{query}”.
          </p>
        </div>
      </div>
    );
  }

  return (
    <nav
      aria-label="File search results"
      className="backoffice-scroll h-full overflow-x-hidden overflow-y-auto p-space-150 md:p-space-200"
    >
      <div className="flex items-end justify-between gap-space-150 border-b border-[var(--bo-border)] pb-space-100">
        <div>
          <p className="text-[9px] font-semibold tracking-[0.2em] text-[var(--bo-muted-2)] uppercase">
            Search results
          </p>
          <h2 className="mt-space-050 text-xl font-semibold tracking-tight text-[var(--bo-fg)]">
            “{query}”
          </h2>
        </div>
        <p className="shrink-0 text-[10px] text-[var(--bo-muted-2)]">
          {matchCount} {matchCount === 1 ? "match" : "matches"}
        </p>
      </div>

      <div className="mt-space-200 space-y-space-200">
        {groups.map((group) =>
          group.matches.length > 0 ? (
            <section key={group.rootPath}>
              <p className="text-[9px] font-semibold tracking-[0.16em] text-[var(--bo-muted-2)] uppercase">
                {group.rootTitle}
              </p>
              <div className="mt-space-100 grid gap-space-100">
                {groupSearchMatchesByPath(group.matches).map(({ path, matches }) => (
                  <Link
                    key={path}
                    to={buildNodeTo(path)}
                    preventScrollReset
                    className="block min-w-0 bg-[var(--bo-panel-2)] px-space-150 py-space-100 shadow-[inset_0_0_0_1px_var(--bo-border)] transition-[background-color,box-shadow] hover:bg-[var(--bo-accent-bg)] hover:shadow-[inset_0_0_0_1px_var(--bo-accent)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none"
                  >
                    <span className="flex min-w-0 items-center justify-between gap-space-100">
                      <span className="truncate text-sm font-medium text-[var(--bo-fg)]">
                        {path}
                      </span>
                      <span className="shrink-0 text-[9px] text-[var(--bo-muted-2)] tabular-nums">
                        {matches.length} {matches.length === 1 ? "match" : "matches"}
                      </span>
                    </span>
                    <span className="mt-space-100 grid gap-space-050">
                      {matches.map((match) => (
                        <span
                          key={`${path}:${match.line}:${match.column}`}
                          className="block min-w-0 truncate font-mono text-[11px] leading-5 text-[var(--bo-muted)]"
                        >
                          <span className="text-[var(--bo-accent-text)] tabular-nums">
                            {match.line}:{match.column}
                          </span>{" "}
                          · {searchMatchPreview(match)}
                        </span>
                      ))}
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          ) : null,
        )}
      </div>
    </nav>
  );
}

function groupSearchMatchesByPath(matches: readonly FilesExplorerSearchMatch[]) {
  const matchesByPath = new Map<string, FilesExplorerSearchMatch[]>();

  for (const match of matches) {
    matchesByPath.set(match.path, [...(matchesByPath.get(match.path) ?? []), match]);
  }

  return [...matchesByPath].map(([path, pathMatches]) => ({ path, matches: pathMatches }));
}

function searchMatchPreview(match: FilesExplorerSearchMatch): string {
  return [...match.contextBefore, match.text, ...match.contextAfter].join(" ").trim();
}

function ExplorerNodeDetailPanel({
  detail,
  buildFileHref,
  headingLevel,
  workflowRouting,
  pageHref,
  siteHref,
}: {
  detail: ExplorerNodeDetail;
  buildFileHref?: (path: string, disposition: "attachment" | "inline") => string;
  headingLevel: 2 | 3 | 4;
  workflowRouting: WorkflowFileRouting;
  pageHref: ((sourcePath: string) => string) | null;
  siteHref: ((sitePath: string) => string) | null;
}) {
  const selectedWorkflowRouting: WorkflowFileRouting =
    workflowRouting.status === "ready"
      ? {
          status: "ready",
          routes: workflowRouting.routes.filter(
            (route) =>
              route.action.kind === "start_workflow" &&
              route.action.workflowScriptPath === detail.node.path,
          ),
        }
      : workflowRouting;
  const selectedPageHref =
    pageHref !== null &&
    artifactKind(detail.node.path) === "page" &&
    pathBelowRoot("workspace", detail.node.path)
      ? pageHref(detail.node.path)
      : null;
  // Folder paths end in `/`; a site is named by its folder.
  const sitePath = detail.node.kind === "directory" ? detail.node.path.replace(/\/$/u, "") : null;
  const selectedSiteHref =
    siteHref !== null && sitePath !== null && isSitePath(sitePath) ? siteHref(sitePath) : null;
  const fileHrefs =
    detail.node.kind === "file" && buildFileHref
      ? {
          download: buildFileHref(detail.node.path, "attachment"),
          inline: buildFileHref(detail.node.path, "inline"),
        }
      : null;
  const contentPreview = {
    title: detail.node.title,
    contentType: detail.node.contentType ?? null,
    metadata: detail.metadata,
    textContent: detail.textContent,
    inlineHref: fileHrefs?.inline ?? null,
    workflowRouting: selectedWorkflowRouting,
    pageHref: selectedPageHref,
  };
  const contentRenderer = resolveFilesContentRenderer(contentPreview);
  const contentPreamble = contentRenderer?.renderBefore?.(contentPreview) ?? null;
  const downloadHref = fileHrefs?.download ?? null;
  const Heading = getHeadingComponent(headingLevel);
  const displayedMetadata = Object.fromEntries(
    PUBLIC_FILE_METADATA_FIELDS.flatMap((field) => {
      const value = detail.metadata?.[field];
      return value === undefined ? [] : [[field, value]];
    }),
  );

  return (
    // A narrow pane, as on a phone, keeps the header to one line: the name truncates, copy actions
    // shorten to what they copy, and the rest show only their icons.
    <section className="@container/file-header flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-space-150 border-b border-[var(--bo-border)] p-space-150 md:px-space-200 @max-lg/file-header:flex-nowrap @max-lg/file-header:gap-space-100">
        <Heading className="min-w-0 text-2xl font-semibold tracking-tight text-balance break-all text-[var(--bo-fg)] @max-lg/file-header:flex-1 @max-lg/file-header:truncate @max-lg/file-header:text-lg">
          {detail.node.title}
        </Heading>
        <div className="relative flex shrink-0 items-center gap-space-100">
          <CopyButton
            value={detail.node.path}
            label="Copy path"
            text={<FileHeaderCopyText wide="Copy path" narrow="Path" />}
          />
          {detail.textContent === null ? null : (
            <CopyButton
              value={detail.textContent}
              label="Copy contents"
              text={<FileHeaderCopyText wide="Copy contents" narrow="Contents" />}
            />
          )}
          {selectedSiteHref ? (
            // A site is its own app, served outside the router.
            <a
              href={selectedSiteHref}
              target="_blank"
              rel="noopener"
              aria-label="Open site"
              className={FILE_HEADER_LINK_CLASS_NAME}
            >
              <Icon name="globe" className="h-3.5 w-3.5" />
              <span className="@max-lg/file-header:hidden">Open site</span>
            </a>
          ) : null}
          {downloadHref ? (
            <a href={downloadHref} aria-label="Download" className={FILE_HEADER_LINK_CLASS_NAME}>
              <Icon name="download" className="h-3.5 w-3.5" />
              <span className="@max-lg/file-header:hidden">Download</span>
            </a>
          ) : null}
          <details className="group relative">
            <summary className="bo-control-surface flex size-10 cursor-pointer list-none items-center justify-center bg-[var(--bo-panel-2)] text-[var(--bo-muted)] transition-[scale,background-color,color,box-shadow] duration-150 ease-out marker:content-none hover:bg-[var(--bo-panel)] hover:text-[var(--bo-fg)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none active:scale-[0.96] [&::-webkit-details-marker]:hidden">
              <Icon name="info" className="size-4" />
              <span className="sr-only">File information</span>
            </summary>
            <div className="backoffice-scroll absolute top-12 right-0 z-20 max-h-[calc(100dvh-8rem)] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain bg-[var(--bo-panel)] p-space-100 shadow-[0_12px_32px_rgba(0,0,0,0.2),0_0_0_1px_var(--bo-border)]">
              <p className="text-[9px] font-semibold tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
                File information
              </p>
              <dl className="mt-space-100 grid gap-space-100 sm:grid-cols-2">
                {detail.fields.map((field) => (
                  <div
                    key={`${field.label}-${field.value}`}
                    className="min-w-0 bg-[var(--bo-panel-2)] px-space-100 py-space-100"
                  >
                    <dt className="text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
                      {field.label}
                    </dt>
                    <dd className="mt-space-050 text-xs break-all text-[var(--bo-muted)]">
                      {field.value}
                    </dd>
                  </div>
                ))}
              </dl>
              {Object.keys(displayedMetadata).length > 0 ? (
                <pre className="backoffice-scroll mt-space-100 max-h-56 overflow-auto bg-[var(--bo-panel-2)] p-space-100 font-mono text-[11px] leading-5 text-[var(--bo-muted)]">
                  {JSON.stringify(displayedMetadata, null, 2)}
                </pre>
              ) : null}
            </div>
          </details>
        </div>
      </div>

      {/* The header stays put while the file scrolls; previews that fill the height scroll inside. */}
      {contentRenderer ? (
        <div className="backoffice-scroll min-h-0 flex-1 overflow-auto p-space-150 md:p-space-200">
          {contentPreamble ? <div className="mb-space-150">{contentPreamble}</div> : null}
          {contentRenderer.render(contentPreview)}
        </div>
      ) : null}
    </section>
  );
}

const FILE_HEADER_LINK_CLASS_NAME =
  "bo-control-surface inline-flex min-h-10 items-center gap-space-100 bg-[var(--bo-panel-2)] px-space-150 text-[10px] font-semibold tracking-[0.2em] text-[var(--bo-muted)] uppercase transition-[scale,background-color,color,box-shadow] duration-150 ease-out hover:bg-[var(--bo-panel)] hover:text-[var(--bo-fg)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none active:scale-[0.96] @max-lg/file-header:w-10 @max-lg/file-header:justify-center @max-lg/file-header:px-0";

/** Copy-button text that shortens to name only what it copies when the header is narrow. */
function FileHeaderCopyText({ wide, narrow }: { wide: string; narrow: string }) {
  return (
    <>
      <span className="@max-lg/file-header:hidden">{wide}</span>
      <span className="hidden @max-lg/file-header:inline">{narrow}</span>
    </>
  );
}

function RootSelectionState({
  detail,
  unlisted,
  icon,
  headingLevel,
}: {
  detail: ExplorerNodeDetail;
  unlisted: FileTreeUnlistedRoot | null;
  icon: IconName;
  headingLevel: 2 | 3 | 4;
}) {
  const isEmpty = (detail.node.fileCount ?? 0) + (detail.node.folderCount ?? 0) === 0;
  const Heading = getHeadingComponent(headingLevel);

  return (
    <section className="flex min-h-full items-center justify-center p-space-200">
      <div className="max-w-sm text-center">
        <div className="bo-control-surface mx-auto flex size-12 items-center justify-center bg-[var(--bo-panel-2)] text-[var(--bo-accent-text)]">
          <Icon name={icon} className="size-5" />
        </div>
        <p className="mt-space-150 text-[9px] tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
          Root selected
        </p>
        <Heading className="mt-space-100 text-xl font-semibold tracking-tight text-balance text-[var(--bo-fg)]">
          {detail.node.title}
        </Heading>
        <p className="mt-space-100 text-sm text-pretty text-[var(--bo-muted)]">
          {unlisted?.status === "loading"
            ? "Its files are still loading; they appear in the sidebar once they arrive."
            : unlisted?.status === "failed"
              ? "Its files could not be loaded; the sidebar says why."
              : isEmpty
                ? "This root is empty. Files and folders will appear here when they become available."
                : "Choose a file or folder in the sidebar to inspect its contents."}
        </p>
      </div>
    </section>
  );
}

type ExplorerViewNode = {
  explorerNode: FilesExplorerNode;
  entry: FileTreeEntry | null;
  source: FilesExplorerSource;
  children: ExplorerViewNode[];
};

function createExplorerViewModel(
  sources: readonly FilesExplorerSource[],
  selectedPath: string | null,
  selectedContent: FilesExplorerSelectedContent | null,
): {
  tree: FilesExplorerNode[];
  unlistedRoots: Record<string, FileTreeUnlistedRoot>;
  selectedDetail: ExplorerNodeDetail | null;
} {
  const unlistedRoots: Record<string, FileTreeUnlistedRoot> = {};
  const nodesByPath = new Map<string, ExplorerViewNode>();
  const roots = sources.map((source) => {
    const rootPath = source.rootPath.replace(/\/$/u, "");
    const root: ExplorerViewNode = {
      explorerNode: {
        kind: "root",
        path: rootPath,
        title: source.rootTitle,
        children: [],
      },
      entry: null,
      source,
      children: [],
    };
    nodesByPath.set(rootPath, root);
    if (source.listing.status !== "listed") {
      unlistedRoots[rootPath] = source.listing;
    }

    const nodesByRelativePath = new Map<string, ExplorerViewNode>();
    const entries = source.listing.status === "listed" ? source.listing.tree.entries : [];
    for (const entry of entries) {
      const path = `${rootPath}/${entry.path}${entry.kind === "directory" ? "/" : ""}`;
      const node: ExplorerViewNode = {
        explorerNode: {
          kind: entry.kind,
          path,
          title: entry.displayName ?? leafName(entry.path),
          ...(entry.kind === "file"
            ? {
                sizeBytes: entry.sizeBytes,
                contentType: entry.contentType,
              }
            : {}),
          updatedAt: entry.updatedAt,
          children: [],
        },
        entry,
        source,
        children: [],
      };
      nodesByRelativePath.set(entry.path, node);
      nodesByPath.set(path, node);
    }

    for (const [relativePath, node] of nodesByRelativePath) {
      const parentPath = relativePath.includes("/")
        ? relativePath.slice(0, relativePath.lastIndexOf("/"))
        : null;
      const parent = parentPath ? nodesByRelativePath.get(parentPath) : root;
      parent?.children.push(node);
    }

    populateExplorerChildren(root);
    return root.explorerNode;
  });

  const selectedNode = selectedPath
    ? (nodesByPath.get(selectedPath) ??
      unlistedFileNode(sources, unlistedRoots, selectedPath, selectedContent))
    : null;
  return {
    tree: roots,
    unlistedRoots,
    selectedDetail: selectedNode
      ? createExplorerNodeDetail(
          selectedNode,
          selectedContent?.path === selectedNode.explorerNode.path ? selectedContent.text : null,
        )
      : null,
  };
}

/**
 * The selected file of a root whose files are not listed yet, which the server read: shown
 * before the tree lists it. Only content the server read says the path is a file, since an
 * explorer URL drops a folder's trailing slash.
 */
function unlistedFileNode(
  sources: readonly FilesExplorerSource[],
  unlistedRoots: Readonly<Record<string, FileTreeUnlistedRoot>>,
  selectedPath: string,
  selectedContent: FilesExplorerSelectedContent | null,
): ExplorerViewNode | null {
  const source = sources.find((candidate) =>
    selectedPath.startsWith(`${candidate.rootPath.replace(/\/$/u, "")}/`),
  );
  if (
    !source ||
    !(source.rootPath.replace(/\/$/u, "") in unlistedRoots) ||
    selectedContent?.path !== selectedPath
  ) {
    return null;
  }
  return {
    explorerNode: {
      kind: "file",
      path: selectedPath,
      title: leafName(selectedPath),
      contentType: selectedContent.contentType,
      children: [],
    },
    entry: null,
    source,
    children: [],
  };
}

function populateExplorerChildren(node: ExplorerViewNode): void {
  node.children.sort((left, right) => {
    const kindOrder =
      (left.explorerNode.kind === "directory" ? 0 : 1) -
      (right.explorerNode.kind === "directory" ? 0 : 1);
    return (
      kindOrder ||
      left.explorerNode.title.localeCompare(right.explorerNode.title, "en", {
        numeric: true,
        sensitivity: "base",
      })
    );
  });

  for (const child of node.children) {
    populateExplorerChildren(child);
  }

  node.explorerNode.children = node.children.map((child) => child.explorerNode);
  if (node.explorerNode.kind !== "file") {
    node.explorerNode.folderCount = node.children.filter(
      (child) => child.explorerNode.kind === "directory",
    ).length;
    node.explorerNode.fileCount = node.children.filter(
      (child) => child.explorerNode.kind === "file",
    ).length;
  }
}

function createExplorerNodeDetail(
  node: ExplorerViewNode,
  textContent: string | null,
): ExplorerNodeDetail {
  const { explorerNode, source } = node;
  const fields: FilesExplorerDetailField[] = [
    { label: "Path", value: explorerNode.path },
    {
      label: "Type",
      value:
        explorerNode.kind === "root"
          ? "Root"
          : explorerNode.kind === "directory"
            ? "Folder"
            : "File",
    },
    { label: "Root", value: source.rootTitle },
    { label: "Kind", value: source.rootKind ?? "custom" },
    { label: "Access", value: source.readOnly === false ? "Writable" : "Read-only" },
    { label: "Persistence", value: source.persistence ?? "persistent" },
    ...(source.detailFields ?? []),
  ];

  if (explorerNode.kind === "file") {
    if (explorerNode.sizeBytes !== null && explorerNode.sizeBytes !== undefined) {
      fields.push({ label: "Size", value: formatBytesValue(explorerNode.sizeBytes) });
    }
    if (explorerNode.contentType) {
      fields.push({ label: "Content type", value: explorerNode.contentType });
    }
    if (explorerNode.updatedAt) {
      fields.push({ label: "Updated", value: formatDateValue(explorerNode.updatedAt) });
    }
  } else {
    fields.push(
      { label: "Folders", value: String(explorerNode.folderCount ?? 0) },
      { label: "Files", value: String(explorerNode.fileCount ?? 0) },
    );
  }

  return {
    node: explorerNode,
    description:
      source.rootDescription ??
      (explorerNode.kind === "root"
        ? `Top-level file tree at ${source.rootPath}.`
        : `${explorerNode.kind === "directory" ? "Folder" : "File"} in ${source.rootTitle}.`),
    fields,
    metadata: node.entry?.metadata ?? null,
    textContent: explorerNode.kind === "file" ? textContent : null,
  };
}

function leafName(path: string): string {
  return path.replace(/\/$/u, "").split("/").at(-1) ?? path;
}

function formatBytesValue(value: number): string {
  if (value === 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const size = value / 1024 ** exponent;
  return `${size >= 10 || exponent === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[exponent]}`;
}

function formatDateValue(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : UTC_DATE_TIME_FORMATTER.format(date);
}

function MessageTone({ tone, children }: { tone: "error" | "success"; children: ReactNode }) {
  const toneClass =
    tone === "error"
      ? "border-[color:var(--bo-failed)] bg-[var(--bo-failed-bg)] text-[var(--bo-failed)]"
      : "border-[color:var(--bo-live)] bg-[var(--bo-live-bg)] text-[var(--bo-live)]";

  return <section className={`border p-space-100 text-sm ${toneClass}`}>{children}</section>;
}

function getHeadingComponent(level: 2 | 3 | 4): "h2" | "h3" | "h4" {
  if (level === 3) {
    return "h3";
  }
  if (level === 4) {
    return "h4";
  }
  return "h2";
}
