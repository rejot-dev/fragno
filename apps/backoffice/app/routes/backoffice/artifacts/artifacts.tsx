import type { LofiSqliteClient } from "@fragno-dev/lofi/sqlite";
import { workspaceFileKey } from "@leyway/api/v0/shared/file-system";
import { ArtifactsView } from "@leyway/design-system/artifacts/artifacts-view";
import { ClientOnly } from "@leyway/design-system/client-only";
import { formatRelativeTime } from "@leyway/design-system/data/relative-time";
import { BackofficeDownloadState } from "@leyway/design-system/feedback/download-state";
import { BackofficeSystemState } from "@leyway/design-system/feedback/system-state";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import { Suspense, use, useEffect, useMemo, useState } from "react";

import { artifactName } from "@/artifacts/kinds";
import { openPageUpload } from "@/artifacts/pages/page-upload";
import {
  backofficeResolvedScopeId,
  backofficeRouteScopeFromResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { SECTION_ICONS } from "@/components/backoffice/section-icons";
import { useClock } from "@/components/backoffice/use-clock";
import { LofiReplicaGate } from "@/fragno/lofi/replica-gate";
import { useReadyUploadFiles } from "@/fragno/upload/lofi/replica";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { filesExplorerPath } from "../files/scope";
import { FilesErrorBoundary } from "../files/shared";
import { loadPageUploadSource, type PageUploadSource } from "../pages/load.server";
import { pageName, pagePath } from "../pages/path";
import { workflowsPath } from "../workflows/path";
import type { Route } from "./+types/artifacts";
import {
  requestSiteServings,
  SITE_SERVINGS_LIMIT,
  type SiteServings,
} from "./site-servings-request";
import { workspaceArtifacts } from "./workspace-artifacts";

const CLOCK_TICK_MS = 60_000;
const DOWNLOAD_TITLE = "Downloading workspace files…";

export function loader({ request, context, url }: Route.LoaderArgs) {
  const { config } = context.get(BackofficeWorkerContext).runtime;
  return {
    selectedScope: requireScopeSelection(context),
    servesSites: config.sites && config.sitesDomain !== null,
    // Streams, so the page does not wait for the Upload object to answer.
    upload: loadPageUploadSource({ request, context }),
    path: url.pathname,
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Artifacts · ${loaderData?.selectedScope.label ?? "scope"}` }];
}

export function ErrorBoundary({ error, params }: Route.ErrorBoundaryProps) {
  return <FilesErrorBoundary error={error} params={params} />;
}

export default function BackofficeArtifacts({ loaderData }: Route.ComponentProps) {
  const { selectedScope, servesSites, upload, path } = loaderData;
  const loading = <BackofficeDownloadState title={DOWNLOAD_TITLE} fraction={null} error={null} />;

  return (
    <>
      <h1 className="sr-only">Artifacts for {selectedScope.label}</h1>
      <BackofficeTabHeader
        trail={[]}
        items={[
          {
            id: "artifacts",
            label: "Artifacts",
            icon: SECTION_ICONS.artifacts,
            to: path,
            active: true,
          },
        ]}
        ariaLabel="Artifacts"
        trailing={null}
        options={null}
      />
      <div className={backofficePageBodyClassName}>
        <ClientOnly fallback={loading}>
          {/* Without the key, switching scopes would keep the old scope's list until the new
              scope's replica opens. */}
          <Suspense key={backofficeResolvedScopeId(selectedScope)} fallback={loading}>
            <ReplicaArtifacts
              upload={upload}
              selectedScope={selectedScope}
              servingsPath={servesSites ? `${path}/sites` : null}
            />
          </Suspense>
        </ClientOnly>
      </div>
    </>
  );
}

type ArtifactsProps = {
  selectedScope: BackofficeScopeSelection;
  /** Where to ask what sites serve, or null where the deployment serves none. */
  servingsPath: string | null;
};

function ReplicaArtifacts({
  upload,
  ...props
}: ArtifactsProps & { upload: Promise<PageUploadSource> }) {
  const opened = use(openPageUpload(upload));
  if (opened.kind === "unavailable") {
    return <ArtifactsUnavailable description={opened.message} />;
  }
  return (
    <LofiReplicaGate replica={opened.replica} title={DOWNLOAD_TITLE}>
      <WorkspaceArtifactsView {...props} replica={opened.replica} />
    </LofiReplicaGate>
  );
}

function WorkspaceArtifactsView({
  replica,
  selectedScope,
  servingsPath,
}: ArtifactsProps & { replica: LofiSqliteClient }) {
  const files = useReadyUploadFiles(replica);
  const artifacts = useMemo(
    () => (files.status === "ready" ? workspaceArtifacts(files.data) : null),
    [files],
  );
  const servings = useSiteServings(servingsPath, artifacts?.sites ?? []);
  const now = useClock(CLOCK_TICK_MS);

  if (files.status === "error") {
    return <ArtifactsUnavailable description={files.message} />;
  }
  // The replica has caught up, so the view's first result takes milliseconds.
  if (artifacts === null) {
    return null;
  }
  return (
    <ArtifactsView
      pages={artifacts.pages.map(({ path, editedAt }) => {
        const name = pageName(path);
        return {
          path: workspaceFileKey(path),
          name,
          to: pagePath(selectedScope, name),
          filesTo: filesExplorerPath(selectedScope, path),
          edited: formatRelativeTime(new Date(editedAt), now),
        };
      })}
      workflows={artifacts.workflows.map(({ path, editedAt }) => ({
        path: workspaceFileKey(path),
        name: artifactName(workspaceFileKey(path), "workflow"),
        to: workflowsPath(backofficeRouteScopeFromResolvedScope(selectedScope), {
          scriptPath: path,
          filter: { kind: "all" },
          run: null,
        }),
        filesTo: filesExplorerPath(selectedScope, path),
        edited: formatRelativeTime(new Date(editedAt), now),
      }))}
      sites={
        servingsPath === null
          ? null
          : artifacts.sites.map(({ path, editedAt }) => ({
              path: workspaceFileKey(path),
              name: workspaceFileKey(path).slice(0, -".site".length),
              filesTo: filesExplorerPath(selectedScope, path),
              edited: formatRelativeTime(new Date(editedAt), now),
              serving: servings[path] ?? { kind: "loading" },
            }))
      }
    />
  );
}

/**
 * What each site serves, by path. The replica does not say when a site is published, so this asks
 * again when the window regains focus, as well as when the workspace's sites change.
 */
function useSiteServings(
  servingsPath: string | null,
  sites: readonly { path: string }[],
): SiteServings {
  const [servings, setServings] = useState<SiteServings>({});
  // The list is new whenever any file changes; only other sites ask again.
  const sitePathsKey = JSON.stringify(sites.map(({ path }) => path));
  useEffect(() => {
    if (servingsPath === null) {
      return undefined;
    }
    const sitePaths = JSON.parse(sitePathsKey) as string[];
    let controller = new AbortController();
    const ask = () => {
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      for (let start = 0; start < sitePaths.length; start += SITE_SERVINGS_LIMIT) {
        const batch = sitePaths.slice(start, start + SITE_SERVINGS_LIMIT);
        requestSiteServings(servingsPath, batch, signal).then(
          (answered) => {
            if (!signal.aborted) {
              setServings((current) => ({ ...current, ...answered }));
            }
          },
          (error: unknown) => {
            if (signal.aborted) {
              return;
            }
            // The list stands without this, so only sites whose status is not known yet say that
            // it failed.
            const message = error instanceof Error ? error.message : String(error);
            const failed: SiteServings = Object.fromEntries(
              batch.map((path) => [path, { kind: "unreadable", message }]),
            );
            setServings((current) => ({ ...failed, ...current }));
          },
        );
      }
    };
    ask();
    window.addEventListener("focus", ask);
    return () => {
      window.removeEventListener("focus", ask);
      controller.abort();
    };
  }, [servingsPath, sitePathsKey]);
  return servings;
}

function ArtifactsUnavailable({ description }: { description: string }) {
  return (
    <BackofficeSystemState
      tone="error"
      label="Unavailable"
      title="Workspace files could not be read."
      description={description}
    />
  );
}
