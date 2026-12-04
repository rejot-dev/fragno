import type { BackofficeContextScope } from "@fragno-dev/backoffice-api/v0/shared/scope";
import type { LofiSqliteClient } from "@fragno-dev/lofi/sqlite";
import { PaneSpinner } from "@fragno-private/design-system/feedback/pane-message";
import { BackofficeSystemState } from "@fragno-private/design-system/feedback/system-state";
import { OrchestrationUniverseGraph } from "@fragno-private/design-system/orchestration/orchestration-universe";
import type { OrchestrationUniverseScopeStatus } from "@fragno-private/design-system/orchestration/orchestration-universe-model";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  backofficeRuntimeScopeFromResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { useClock } from "@/components/backoffice/use-clock";
import { scopeIdentity } from "@/fragno/automation/forward-accepts";
import { useAutomationRead, useAutomationReplica } from "@/fragno/automation/lofi/replica";
import type { AutomationReplicaSource } from "@/fragno/automation/lofi/replica-source";

import type { ScopeConnections } from "./orchestration-outside-systems";
import { projectOrchestrationUniverse, type UniverseReadScope } from "./orchestration-universe";
import { dashboardBucketStarts } from "./overview";
import { useScopeOrchestrationGraph } from "./scope-orchestration-graph";

const CLOCK_TICK_MS = 60_000;
// A scope whose reader has not reported yet is opening its replica.
const OPENING: ScopeRead = { kind: "loading", fraction: null };

/** A scope the universe reads from its own replica, and where that replica is served. */
type UniverseScopeSource = { label: string; source: AutomationReplicaSource };

/** The scopes the loader describes for an organization's universe besides the organization. */
export type OrchestrationUniverseScopes = {
  /** The organization's projects, which tell it how they are wired. */
  projects: readonly { id: string; label: string }[];
  /** The person looking, whose personal scope they can read; null before they have one. */
  viewer: UniverseScopeSource | null;
  /** The names of the organization's members, by user ID, for the members who forward into it. */
  memberNames: Readonly<Record<string, string>>;
  /** What could not be described, such as a project whose backend did not answer. */
  problems: readonly string[];
};

/**
 * How far reading a scope got: what it holds once its replica caught up, with the records that
 * could not be read, if any, or why it could not be read at all.
 */
type ScopeRead =
  | (NonNullable<UniverseReadScope["read"]> & { unreadRecords: string | null })
  | OrchestrationUniverseScopeStatus;

/** Names as a sentence lists them: "A", "A and B", "A, B and C". */
function listed(names: readonly string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join("");
}

/** The records a graph was drawn without, as one phrase; null when none were missed. */
function unreadRecords(recordErrors: readonly string[]): string | null {
  return recordErrors.length > 0 ? recordErrors.join(", ") : null;
}

// Shared, so a failed read keeps the connections the same from one render to the next.
const NO_CONNECTIONS: ScopeConnections = [];

/**
 * A scope's connections, which name the connections its routes grant: null until read, and none,
 * with the error, when they could not be read, so they go by their addresses.
 */
function useScopeConnections(replica: LofiSqliteClient | null) {
  const connections = useAutomationRead(replica, "integrationConnections", undefined);
  return {
    connections:
      connections.status === "ready"
        ? connections.data
        : connections.status === "error"
          ? NO_CONNECTIONS
          : null,
    recordErrors: connections.status === "error" ? ["integration connections"] : [],
  };
}

/**
 * Reads one scope's graph, routes, and deliveries from its own replica and hands them up; it draws
 * nothing itself, so the universe can draw every planet together. The replica stays open while
 * this is mounted.
 */
function ScopeGraphReader({
  scopeId,
  scope,
  label,
  source,
  since,
  onRead,
}: {
  scopeId: string;
  scope: BackofficeContextScope;
  label: string;
  source: AutomationReplicaSource;
  since: number;
  onRead: (scopeId: string, read: ScopeRead) => void;
}) {
  const opened = useAutomationReplica(source, null);
  const read = useScopeOrchestrationGraph(opened.replica, { scope, scopeLabel: label, since });
  const deliveries = useAutomationRead(opened.replica, "recentForwardDeliveries", { since });
  const kept = useScopeConnections(opened.replica);
  const error =
    opened.error ??
    (read.status === "error" ? read.message : null) ??
    (deliveries.status === "error" ? deliveries.message : null);
  // A replica still catching up would redraw the planet with every batch, so it shows once caught up.
  const caughtUp =
    opened.caughtUp &&
    read.status === "ready" &&
    deliveries.status === "ready" &&
    kept.connections !== null;
  const graph = caughtUp ? read.graph : null;
  const routes = caughtUp ? read.inputs.routes : null;
  const delivered = caughtUp ? deliveries.data : null;
  const connections = caughtUp ? kept.connections : null;
  // A phrase rather than the list, which is a new array every render.
  const unread = caughtUp ? unreadRecords([...read.recordErrors, ...kept.recordErrors]) : null;
  const fraction = opened.fraction;
  useEffect(() => {
    onRead(
      scopeId,
      error !== null
        ? { kind: "failed", message: error }
        : graph && routes && delivered && connections
          ? { graph, routes, deliveries: delivered, connections, unreadRecords: unread }
          : { kind: "loading", fraction },
    );
  }, [scopeId, graph, routes, delivered, connections, unread, error, fraction, onRead]);
  return null;
}

type OrganizationUniverseProps = {
  replica: LofiSqliteClient;
  selectedScope: Extract<BackofficeScopeSelection, { kind: "org" }>;
  scopes: OrchestrationUniverseScopes;
};

/**
 * The organization as one planet among its projects, the members who forward into it, and the
 * person looking, with the forwards between them. Projects are drawn from how they told the
 * organization they are wired, so its replica holds them. The person's own scope opens with the
 * universe, which shows at once: their planet rings while its replica downloads, and draws its
 * graph once caught up; the replica closes once the universe is left. Other members' planets are
 * what the organization knows of them.
 */
export function OrganizationUniverse(props: OrganizationUniverseProps) {
  return <OrganizationUniverseAt {...props} now={useClock(CLOCK_TICK_MS)} />;
}

/**
 * `OrganizationUniverse` as it stood at `now`, which decides the day of forwards and activity it
 * shows: a recording replays as it was captured, however long ago that was.
 */
export function OrganizationUniverseAt({
  replica,
  selectedScope,
  scopes,
  now,
}: OrganizationUniverseProps & { now: number }) {
  // The window start only moves when a new bucket begins, so the reads restart rarely.
  const since = dashboardBucketStarts(now)[0] ?? now;
  const organizationScope = useMemo(
    () => backofficeRuntimeScopeFromResolvedScope(selectedScope),
    [selectedScope],
  );
  const organization = useScopeOrchestrationGraph(replica, {
    scope: organizationScope,
    scopeLabel: selectedScope.label,
    since,
  });
  const deliveries = useAutomationRead(replica, "recentForwardDeliveries", { since });
  const kept = useScopeConnections(replica);
  const organizationConnections = kept.connections;
  const wirings = useAutomationRead(replica, "projectWirings", undefined);
  const wiringsData = wirings.status === "ready" ? wirings.data : null;
  const viewer = useMemo(() => {
    if (!scopes.viewer) {
      return null;
    }
    // The loader describes the person's own scope, never System.
    const scope: BackofficeContextScope = backofficeRuntimeScopeFromResolvedScope(
      scopes.viewer.source.resolvedScope,
    );
    return { ...scopes.viewer, scope, scopeId: scopeIdentity(scope) };
  }, [scopes.viewer]);
  const [scopeReads, setScopeReads] = useState<ReadonlyMap<string, ScopeRead>>(new Map());
  const onScopeRead = useCallback((scopeId: string, read: ScopeRead) => {
    setScopeReads((current) => new Map(current).set(scopeId, read));
  }, []);

  // Laying the universe out is costly, so it is projected again only when what it shows changes.
  const organizationGraph = organization.status === "ready" ? organization.graph : null;
  const organizationInputs = organization.status === "ready" ? organization.inputs : null;
  const deliveriesData = deliveries.status === "ready" ? deliveries.data : null;
  const universe = useMemo(() => {
    if (
      !organizationGraph ||
      !organizationInputs ||
      !deliveriesData ||
      !organizationConnections ||
      !wiringsData
    ) {
      return null;
    }
    const wiringOf = new Map(wiringsData.map((wiring) => [wiring.projectId, wiring]));
    const readViewer = (): UniverseReadScope | null => {
      if (!viewer) {
        return null;
      }
      const { scope, scopeId, label } = viewer;
      const read = scopeReads.get(scopeId) ?? OPENING;
      return "graph" in read ? { scope, label, read } : { scope, label, read: null, status: read };
    };
    return projectOrchestrationUniverse({
      organization: {
        scope: organizationScope,
        graph: organizationGraph,
        routes: organizationInputs.routes,
        deliveries: deliveriesData,
        connections: organizationConnections,
      },
      projects: scopes.projects.map(({ id, label }) => ({
        scope: { kind: "project", owner: organizationScope, projectId: id },
        label,
        wiring: wiringOf.get(id) ?? null,
      })),
      viewer: readViewer(),
      recentForwards: organizationInputs.recentForwards,
      memberNames: scopes.memberNames,
    });
  }, [
    organizationScope,
    organizationGraph,
    organizationInputs,
    deliveriesData,
    organizationConnections,
    wiringsData,
    viewer,
    scopeReads,
    scopes.projects,
    scopes.memberNames,
  ]);

  // The person's scope starts reading with the universe, before the organization's graph is drawn.
  const readers = viewer ? (
    <ScopeGraphReader
      key={viewer.scopeId}
      scopeId={viewer.scopeId}
      scope={viewer.scope}
      label={viewer.label}
      source={viewer.source}
      since={since}
      onRead={onScopeRead}
    />
  ) : null;
  // The organization's routes, deliveries, and projects are what the universe is drawn around.
  const readError =
    organization.status === "error"
      ? organization.message
      : deliveries.status === "error"
        ? deliveries.message
        : wirings.status === "error"
          ? wirings.message
          : null;
  if (readError !== null) {
    return (
      <BackofficeSystemState
        tone="error"
        title="The universe could not be read."
        description={readError}
      />
    );
  }
  // A planet drawn without some of its records is drawn with what was read, and named here.
  const missedBy = new Map<string, string[]>();
  const missed = (unread: string | null, label: string) => {
    if (unread !== null) {
      missedBy.set(unread, [...(missedBy.get(unread) ?? []), label]);
    }
  };
  if (organization.status === "ready") {
    missed(
      unreadRecords([...organization.recordErrors, ...kept.recordErrors]),
      selectedScope.label,
    );
  }
  const viewerRead = viewer && scopeReads.get(viewer.scopeId);
  if (viewer && viewerRead && "graph" in viewerRead) {
    missed(viewerRead.unreadRecords, viewer.label);
  }
  // Scopes that missed the same records are named together.
  const incomplete = [...missedBy].map(([unread, labels]) => `${unread} of ${listed(labels)}`);
  if (universe === null) {
    return (
      <>
        {readers}
        <PaneSpinner label="Reading the organization's routes and events" />
      </>
    );
  }
  return (
    <div className="flex flex-col gap-space-100 pt-space-100">
      {readers}
      {scopes.problems.length > 0 ? (
        <p className="text-xs text-[var(--bo-muted)]">{scopes.problems.join(" ")}</p>
      ) : null}
      {incomplete.length > 0 ? (
        <p className="text-xs text-[var(--bo-failed)]">
          {incomplete.join("; ")} could not be read, so the universe may be incomplete.
        </p>
      ) : null}
      <div className="h-[min(78vh,820px)] min-h-[420px]">
        <OrchestrationUniverseGraph universe={universe} />
      </div>
    </div>
  );
}
