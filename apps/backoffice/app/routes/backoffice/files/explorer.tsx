import type { LofiSqliteClient } from "@fragno-dev/lofi/sqlite";
import { ClientOnly } from "@fragno-private/design-system/client-only";
import { FILE_ROOTS } from "@leyway/api/v0/shared/file-system";
import { Suspense, use, useMemo } from "react";
import { useLoaderData, useOutletContext } from "react-router";

import {
  backofficeResolvedScopeId,
  backofficeRuntimeScopeFromResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { useCurrentBackofficeContext } from "@/components/backoffice/current-context";
import type { AutomationReplicaSourceState } from "@/components/backoffice/current-context-state";
import {
  FilesExplorerView,
  type FilesExplorerListing,
  type FilesExplorerSelectedContent,
  type FilesExplorerSource,
} from "@/components/backoffice/files-explorer";
import type { WorkflowFileRouting } from "@/components/backoffice/files-explorer/content-renderers";
import type { FilesExplorerSearchGroup } from "@/components/backoffice/files-explorer/view";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { createUploadFileTree } from "@/file-collection/create-upload-file-tree";
import type { FileTree } from "@/file-collection/file-collection";
import { getAutomationReplica, useAutomationRead } from "@/fragno/automation/lofi/replica";
import type { AutomationReplicaSource } from "@/fragno/automation/lofi/replica-source";
import { useLofiReplicaStatus } from "@/fragno/lofi/replica-gate";
import { useLofiView } from "@/fragno/lofi/use-lofi-view";
import {
  describeUploadReplicaSource,
  getUploadReplica,
  readyUploadFilesView,
} from "@/fragno/upload/lofi/replica";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";

import { pageName, pagePath } from "../pages/path";
import { siteHref } from "../sites/path";
import type { Route } from "./+types/explorer";
import { loadFilesExplorerData, type FilesExplorerSourceSnapshot } from "./data";
import type { FilesLayoutContext } from "./layout-context";
import { filesDownloadPath, filesExplorerPath } from "./scope";

export async function loader({ request, context }: Route.LoaderArgs) {
  const scope = backofficeRuntimeScopeFromResolvedScope(requireScopeSelection(context));
  return loadFilesExplorerData({ request, context, scope });
}

export function meta({ loaderData }: Route.MetaArgs) {
  const selectedTitle = loaderData?.selectedPath?.split("/").filter(Boolean).at(-1);
  return [{ title: selectedTitle ? `Files · ${selectedTitle}` : "Files Explorer" }];
}

export default function BackofficeFilesExplorer() {
  const loaderData = useLoaderData<typeof loader>();
  const { selectedScope } = useOutletContext<FilesLayoutContext>();
  const { resolvedScope, automationReplicaSource } = useCurrentBackofficeContext();
  // The server's snapshot shows until this tab's replica opens.
  const initialView = (
    <FilesExplorerRouteView
      {...loaderData}
      selectedScope={selectedScope}
      workflowRouting={{ status: "loading" }}
    />
  );

  return (
    <div className={`${backofficePageBodyClassName} flex min-h-0 flex-1 flex-col`}>
      <ClientOnly fallback={initialView}>
        {/* A navigation keeps a boundary that shows content until its new data arrives, so
            without the key, switching scopes would wait for the new scope's replicas. */}
        <Suspense key={backofficeResolvedScopeId(resolvedScope)} fallback={initialView}>
          <LocalFirstFilesExplorer
            {...loaderData}
            selectedScope={selectedScope}
            automationReplicaSource={automationReplicaSource}
          />
        </Suspense>
      </ClientOnly>
    </div>
  );
}

function LocalFirstFilesExplorer({
  automationReplicaSource,
  ...props
}: FilesExplorerLocalDataProps & {
  automationReplicaSource: Promise<AutomationReplicaSourceState>;
}) {
  const replicaSource = use(automationReplicaSource);
  if (replicaSource.status === "unavailable") {
    return (
      <FilesExplorerWithLocalData
        {...props}
        workflowRouting={{ status: "error", message: replicaSource.message }}
      />
    );
  }

  return <SynchronizedAutomationRoutesFilesExplorer {...props} source={replicaSource.source} />;
}

/** Which routes start each workflow file, from the scope's Automations replica. */
function SynchronizedAutomationRoutesFilesExplorer({
  source,
  ...props
}: FilesExplorerLocalDataProps & {
  source: AutomationReplicaSource;
}) {
  const replica = use(getAutomationReplica(source));
  const status = useLofiReplicaStatus(replica);
  const routes = useAutomationRead(replica, "automationRoutes", undefined);
  // Until the replica first catches up, it may lack routes, which would mark files unrouted.
  const workflowRouting: WorkflowFileRouting =
    routes.status === "error"
      ? { status: "error", message: routes.message }
      : routes.status === "loading" || status.phase !== "caught-up"
        ? { status: "loading" }
        : { status: "ready", routes: routes.data };

  return <FilesExplorerWithLocalData {...props} workflowRouting={workflowRouting} />;
}

function FilesExplorerWithLocalData(props: FilesExplorerRouteViewProps) {
  const synchronizedSource = props.sources.find(hasUploadSynchronization);
  if (!synchronizedSource?.synchronization) {
    return <FilesExplorerRouteView {...props} />;
  }

  const replica = use(getUploadReplica(synchronizedSource.synchronization.source));
  return (
    <SynchronizedFilesExplorer
      key={describeUploadReplicaSource(synchronizedSource.synchronization.source).resourceKey}
      {...props}
      synchronizedSource={synchronizedSource}
      replica={replica}
    />
  );
}

/**
 * A synchronized source's files, which only its replica lists, and only once it holds everything
 * its backend had, so the tree never shows a partial listing as the current one. Until then the
 * tree shows the download and the files are not read: their view would rerun with every batch.
 */
function SynchronizedFilesExplorer({
  sources,
  selectedPath,
  loadError,
  synchronizedSource,
  replica,
  ...props
}: FilesExplorerRouteViewProps & {
  synchronizedSource: SynchronizedFilesExplorerSource;
  replica: LofiSqliteClient;
}) {
  const status = useLofiReplicaStatus(replica);
  const caughtUp = status.phase === "caught-up";
  // One component either way, so catching up keeps what the explorer holds, such as its filter.
  const files = useLofiView(
    useMemo(() => (caughtUp ? readyUploadFilesView(replica) : null), [caughtUp, replica]),
  );
  const localTree = useMemo(
    () => (caughtUp && files.status === "ready" ? createUploadFileTree(files.data) : null),
    [caughtUp, files],
  );
  const listing = useMemo<FilesExplorerListing>(
    () =>
      localTree
        ? { status: "listed", tree: localTree }
        : files.status === "error"
          ? {
              status: "failed",
              message: "Workspace files could not be read from this browser's copy.",
            }
          : {
              status: "loading",
              // A caught-up replica still reading its files has nothing left to download.
              fraction: status.phase === "catching-up" ? status.fraction : null,
              error: status.error,
            },
    [files.status, localTree, status],
  );
  const effectiveSources = useMemo<readonly FilesExplorerSource[]>(
    () =>
      sources.map((source) =>
        source.rootPath === synchronizedSource.rootPath ? { ...source, listing } : source,
      ),
    [listing, sources, synchronizedSource.rootPath],
  );
  // While the listing loads, the tree says why it is not there yet.
  const synchronizationError =
    localTree && status.error !== null
      ? `Workspace local synchronization failed and is retrying: ${status.error}`
      : null;
  const canonicalSelectedPath =
    localTree && selectedPath
      ? canonicalTreePath(localTree, synchronizedSource.rootPath, selectedPath)
      : selectedPath;
  const selectedPathError =
    localTree &&
    canonicalSelectedPath &&
    isPathWithinRoot(canonicalSelectedPath, synchronizedSource.rootPath) &&
    !fileTreeContainsPath(localTree, synchronizedSource.rootPath, canonicalSelectedPath)
      ? `Path '${canonicalSelectedPath}' could not be found.`
      : null;

  return (
    <FilesExplorerRouteView
      {...props}
      sources={effectiveSources}
      selectedPath={canonicalSelectedPath}
      loadError={appendErrors(loadError, synchronizationError, selectedPathError)}
    />
  );
}

type FilesExplorerLocalDataProps = Omit<FilesExplorerRouteViewProps, "workflowRouting">;

type FilesExplorerRouteViewProps = {
  sources: readonly FilesExplorerSourceSnapshot[];
  selectedPath: string | null;
  selectedContent: FilesExplorerSelectedContent | null;
  loadError: string | null;
  searchQuery: string;
  searchGroups: FilesExplorerSearchGroup[];
  selectedScope: BackofficeScopeSelection;
  workflowRouting: WorkflowFileRouting;
};

function FilesExplorerRouteView({
  sources,
  selectedPath,
  selectedContent,
  loadError,
  searchQuery,
  searchGroups,
  selectedScope,
  workflowRouting,
}: FilesExplorerRouteViewProps) {
  const { sites } = useOutletContext<FilesLayoutContext>();
  return (
    <FilesExplorerView
      sources={sources}
      selectedPath={selectedPath}
      selectedContent={selectedContent}
      loadError={loadError}
      contentSearch={{ query: searchQuery, groups: searchGroups }}
      defaultCollapsedRootPaths={[FILE_ROOTS.static, FILE_ROOTS.system]}
      buildNodeTo={(path) => ({ pathname: filesExplorerPath(selectedScope, path) })}
      buildFileHref={(path, disposition) => filesDownloadPath(selectedScope, path, disposition)}
      workflowRouting={workflowRouting}
      pageHref={(sourcePath) => pagePath(selectedScope, pageName(sourcePath))}
      siteHref={sites ? (sitePath) => siteHref(selectedScope, sitePath) : null}
    />
  );
}

type SynchronizedFilesExplorerSource = FilesExplorerSourceSnapshot & {
  synchronization: NonNullable<FilesExplorerSourceSnapshot["synchronization"]>;
};

function hasUploadSynchronization(
  source: FilesExplorerSourceSnapshot,
): source is SynchronizedFilesExplorerSource {
  return source.synchronization?.kind === "upload";
}

/** Explorer URLs drop a directory's trailing slash, so only the tree can restore it. */
function canonicalTreePath(tree: FileTree, rootPath: string, path: string) {
  if (!path.startsWith(`${rootPath}/`) || path.endsWith("/")) {
    return path;
  }

  const relativePath = path.slice(rootPath.length + 1);
  return tree.entries.some((entry) => entry.kind === "directory" && entry.path === relativePath)
    ? `${path}/`
    : path;
}

function fileTreeContainsPath(tree: FileTree, rootPath: string, path: string): boolean {
  if (path === rootPath) {
    return true;
  }
  if (!path.startsWith(`${rootPath}/`)) {
    return false;
  }

  const relativePath = path.slice(rootPath.length + 1).replace(/\/$/u, "");
  const entry = tree.entries.find((candidate) => candidate.path === relativePath);
  return Boolean(entry && path.endsWith("/") === (entry.kind === "directory"));
}

function isPathWithinRoot(path: string, rootPath: string): boolean {
  return path === rootPath || path.startsWith(`${rootPath}/`);
}

function appendErrors(...errors: Array<string | null>): string | null {
  const messages = errors.filter((error): error is string => Boolean(error));
  return messages.length > 0 ? messages.join(" ") : null;
}
