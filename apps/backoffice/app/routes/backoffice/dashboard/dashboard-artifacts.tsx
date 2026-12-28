import type { LofiSqliteClient } from "@fragno-dev/lofi/sqlite";
import { ClientOnly } from "@leyway/design-system/client-only";
import { TrendMetric } from "@leyway/design-system/data/trend-metric";
import { Suspense, use, useMemo, type ReactNode } from "react";

import { openPageUpload } from "@/artifacts/pages/page-upload";
import { SECTION_ICONS } from "@/components/backoffice/section-icons";
import { useLofiReplicaStatus } from "@/fragno/lofi/replica-gate";
import { useReadyUploadFiles } from "@/fragno/upload/lofi/replica";

import { workspaceArtifacts } from "../artifacts/workspace-artifacts";
import type { PageUploadSource } from "../pages/load.server";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How many pages and sites the workspace holds, counted from its files as the Artifacts page lists
 * them. The files live in their own replica, so the card counts once that one catches up and the
 * rest of the dashboard never waits for it.
 */
export function DashboardArtifacts({
  upload,
  now,
}: {
  upload: Promise<PageUploadSource>;
  now: number;
}) {
  const counting = (
    <ArtifactsMetric value={null} description="Counting pages and sites" added={0} />
  );
  return (
    <ClientOnly fallback={counting}>
      <Suspense fallback={counting}>
        <OpenedArtifacts upload={upload} now={now} counting={counting} />
      </Suspense>
    </ClientOnly>
  );
}

function OpenedArtifacts({
  upload,
  now,
  counting,
}: {
  upload: Promise<PageUploadSource>;
  now: number;
  counting: ReactNode;
}) {
  const opened = use(openPageUpload(upload));
  if (opened.kind === "unavailable") {
    return <ArtifactsMetric value={null} description="Workspace files are unavailable" added={0} />;
  }
  return <CountedArtifacts replica={opened.replica} now={now} counting={counting} />;
}

function CountedArtifacts({
  replica,
  now,
  counting,
}: {
  replica: LofiSqliteClient;
  now: number;
  counting: ReactNode;
}) {
  // Counting before the replica catches up would show a partial history as the total.
  const status = useLofiReplicaStatus(replica);
  const files = useReadyUploadFiles(replica);
  const artifacts = useMemo(
    () => (files.status === "ready" ? workspaceArtifacts(files.data) : null),
    [files],
  );
  if (files.status === "error") {
    return (
      <ArtifactsMetric value={null} description="Workspace files could not be read" added={0} />
    );
  }
  if (status.phase !== "caught-up" || artifacts === null) {
    return counting;
  }
  const { pages, sites } = artifacts;
  const weekAgo = now - WEEK_MS;
  return (
    <ArtifactsMetric
      value={pages.length + sites.length}
      description={`${count(pages.length, "page")}, ${count(sites.length, "site")}`}
      added={[...pages, ...sites].filter((artifact) => artifact.createdAt >= weekAgo).length}
    />
  );
}

function count(amount: number, noun: string) {
  return `${amount} ${noun}${amount === 1 ? "" : "s"}`;
}

function ArtifactsMetric({
  value,
  description,
  added,
}: {
  value: number | null;
  description: string;
  /** How many of them were created in the last seven days. */
  added: number;
}) {
  return (
    <TrendMetric
      icon={SECTION_ICONS.artifacts}
      title="Artifacts"
      description={description}
      help="Pages and sites in this workspace, as the Artifacts page lists them."
      value={value}
      growth={{ kind: "added", added, period: "in the last 7 days" }}
    />
  );
}
