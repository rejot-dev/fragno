import {
  lofiSqliteReadViews,
  type LofiSqliteClient,
  type LofiSqliteReadArgs,
  type LofiSqliteViewResult,
} from "@fragno-dev/lofi/sqlite";
import {
  backofficeScopePathSegment,
  parseBackofficeScopePathSegment,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import {
  backofficeResolvedScopeId,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import { backofficeContextScopeRoutePath } from "@/backoffice-runtime/scope-codec";
import { useCurrentBackofficeContext } from "@/components/backoffice/current-context";
import type { AutomationReplicaSourceState } from "@/components/backoffice/current-context-state";
import { backofficeFetch } from "@/fragno/auth/browser-auth.client";
import { getWorkerReplica, retainWorkerReplica } from "@/fragno/lofi/browser-replica";
import { useLofiView } from "@/fragno/lofi/use-lofi-view";

import type { automationReads } from "./replica-host";
import { AUTOMATION_READ_VIEWS, AUTOMATION_REPLICA_SCHEMAS } from "./replica-schemas";
import { describeAutomationReplicaSource, type AutomationReplicaSource } from "./replica-source";

function automationWorkerReplica(source: AutomationReplicaSource) {
  const description = describeAutomationReplicaSource(source);
  return {
    scope: backofficeResolvedScopeId(source.resolvedScope),
    target: { baseUrl: description.baseUrl, adapterIdentity: source.adapterIdentity },
    schemas: AUTOMATION_REPLICA_SCHEMAS,
    startWorker: (name: string) =>
      new Worker(new URL("./replica.worker.ts", import.meta.url), { type: "module", name }),
  };
}

/**
 * The scope's Automations replica in this tab, served by its replica worker, open while the tab
 * shows the scope. Tabs of one scope share the worker that leads.
 */
export function getAutomationReplica(source: AutomationReplicaSource): Promise<LofiSqliteClient> {
  return getWorkerReplica(automationWorkerReplica(source));
}

/** The current scope's replica, which stays open while the tab shows the scope. */
function keepAutomationReplica(source: AutomationReplicaSource) {
  return { replica: getAutomationReplica(source), release: () => {} };
}

/** Another scope's replica, which closes once nothing in the tab holds it or shows its scope. */
function holdAutomationReplica(source: AutomationReplicaSource) {
  return retainWorkerReplica(automationWorkerReplica(source));
}

type CurrentAutomationReplica = {
  /** Null until the scope's replica opens, and when it cannot. */
  replica: LofiSqliteClient | null;
  /** Whether the replica holds everything its backend had when synchronization started. */
  caughtUp: boolean;
  /** How much of the download a replica catching up holds, while that is known. */
  fraction: number | null;
  /**
   * Why the replica cannot be read: the scope has none, it could not open, or its download fails
   * before it caught up, while it retries.
   */
  error: string | null;
  /**
   * Why synchronization fails now, even after the replica caught up, such as while another tab
   * holds its database. Views that already show data keep it; a view still waiting for its data
   * says why.
   */
  syncError: string | null;
};

const subscribeToNothing = () => () => {};
const noStatus = () => null;

/**
 * The current scope's Automations replica, for views that render before it opens instead of
 * suspending, such as the agent drawer and pages rendered on the server.
 */
export function useCurrentAutomationReplica(): CurrentAutomationReplica {
  const automationReplicaSource = useSettledReplicaSource();
  return useOpenedReplica(
    automationReplicaSource?.status === "ready" ? automationReplicaSource.source : null,
    automationReplicaSource?.status === "unavailable" ? automationReplicaSource.message : null,
    keepAutomationReplica,
  );
}

/** The current scope's replica source once the server has described it, without suspending. */
function useSettledReplicaSource(): AutomationReplicaSourceState | null {
  const { resolvedScope, automationReplicaSource } = useCurrentBackofficeContext();
  const [settled, setSettled] = useState<AutomationReplicaSourceState | null>(null);
  useEffect(() => {
    let cancelled = false;
    // The server reports a backend it cannot describe as unavailable; the promise itself rejects
    // only when its stream breaks or times out, which leaves the scope unavailable just as well.
    void automationReplicaSource.then(
      (state) => {
        if (!cancelled) {
          setSettled(state);
        }
      },
      (error: unknown) => {
        if (!cancelled) {
          setSettled({
            status: "unavailable",
            resolvedScope,
            message:
              error instanceof Error ? error.message : "Workflow synchronization is unavailable.",
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [automationReplicaSource, resolvedScope]);
  // Every revalidation describes the scope again; its last description holds until the new one
  // arrives, so the replica stays open. Another scope's is not this one's.
  const settledScope =
    settled?.status === "ready" ? settled.source.resolvedScope : settled?.resolvedScope;
  return settledScope &&
    backofficeResolvedScopeId(settledScope) === backofficeResolvedScopeId(resolvedScope)
    ? settled
    : null;
}

/**
 * Describes a scope's Automations replica, from the server, for a view that does not get it from
 * its page: the drawer's assistant, or a run its work started elsewhere. Rejects with the server's
 * reason, such as a scope the viewer cannot reach.
 */
export async function requestAutomationReplicaSource(
  scope: BackofficeContextScope,
  signal: AbortSignal | null,
): Promise<AutomationReplicaSource> {
  // Refreshes an expiring token first, as the replica's own requests do.
  const response = await backofficeFetch(
    `/api/automation-replica-source/${backofficeContextScopeRoutePath(scope)}`,
    { headers: { accept: "application/json" }, signal },
  );
  if (!response.ok) {
    throw new Error(
      (await response.text()) || `Workflow synchronization failed (${response.status}).`,
    );
  }
  // The server describes the source it is about to serve.
  return await response.json<AutomationReplicaSource>();
}

/**
 * Another scope's Automations replica, described by the server for this view and held while the
 * calling component is mounted, with the scope as pages name it once described. `error` says why
 * the scope cannot be read, such as a scope the viewer cannot reach.
 */
export function useScopeAutomationReplica(
  scope: BackofficeContextScope,
): CurrentAutomationReplica & { resolvedScope: BackofficeResolvedScope | null } {
  const scopeKey = backofficeScopePathSegment(scope);
  const [described, setDescribed] = useState<{
    scopeKey: string;
    source: AutomationReplicaSource | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    requestAutomationReplicaSource(
      parseBackofficeScopePathSegment(scopeKey),
      controller.signal,
    ).then(
      (source) => {
        if (!controller.signal.aborted) {
          setDescribed({ scopeKey, source, error: null });
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) {
          setDescribed({
            scopeKey,
            source: null,
            error: cause instanceof Error ? cause.message : "Workflow synchronization failed.",
          });
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [scopeKey]);
  // A description of another scope is not this one's.
  const current = described?.scopeKey === scopeKey ? described : null;
  const opened = useAutomationReplica(current?.source ?? null, current?.error ?? null);
  return { ...opened, resolvedScope: current?.source?.resolvedScope ?? null };
}

/**
 * Another scope's Automations replica, such as one of several a view draws at once, held while
 * the calling component is mounted: its worker and stream close soon after nothing holds it.
 * `unavailable` is why the server could not describe it, if it could not.
 */
export function useAutomationReplica(
  source: AutomationReplicaSource | null,
  unavailable: string | null,
): CurrentAutomationReplica {
  return useOpenedReplica(source, unavailable, holdAutomationReplica);
}

function useOpenedReplica(
  source: AutomationReplicaSource | null,
  unavailable: string | null,
  open: (source: AutomationReplicaSource) => {
    replica: Promise<LofiSqliteClient>;
    release(): void;
  },
): CurrentAutomationReplica {
  const sourceKey = source ? describeAutomationReplicaSource(source).resourceKey : null;
  const [opened, setOpened] = useState<{
    sourceKey: string;
    replica: LofiSqliteClient | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!source || !sourceKey) {
      return () => {
        cancelled = true;
      };
    }
    const opening = open(source);
    void opening.replica.then(
      (replica) => {
        if (!cancelled) {
          setOpened({ sourceKey, replica, error: null });
        }
      },
      (cause: unknown) => {
        if (!cancelled) {
          setOpened({
            sourceKey,
            replica: null,
            error: cause instanceof Error ? cause.message : "Automation synchronization failed.",
          });
        }
      },
    );
    return () => {
      cancelled = true;
      opening.release();
    };
  }, [source, sourceKey, open]);

  // A replica opened for another scope is not this one's.
  const current = opened?.sourceKey === sourceKey ? opened : null;
  const replica = current?.replica ?? null;
  const status = useSyncExternalStore(
    replica?.subscribeStatus ?? subscribeToNothing,
    replica?.getStatus ?? noStatus,
    noStatus,
  );
  const caughtUp = status?.phase === "caught-up";
  // A replica that caught up keeps its views through later failures, which the stream retries.
  const downloadError = caughtUp ? null : (status?.error ?? null);
  return {
    replica,
    caughtUp,
    fraction: status?.phase === "catching-up" ? status.fraction : null,
    error: unavailable ?? current?.error ?? downloadError,
    syncError: unavailable ?? current?.error ?? status?.error ?? null,
  };
}

type AutomationReads = typeof automationReads;
export type AutomationReadName = keyof AutomationReads;
export type AutomationReadArgs<TName extends AutomationReadName> = LofiSqliteReadArgs<
  AutomationReads[TName]
>;
export type AutomationReadData<TName extends AutomationReadName> = ReturnType<
  AutomationReads[TName]
>;

/** A live view of one of `automationReads`, which the replica worker maintains while it is used. */
export const automationReadView = lofiSqliteReadViews<AutomationReads>(AUTOMATION_READ_VIEWS);

/**
 * The live result of one of `automationReads`. Without a replica it stays loading, so views that
 * render before the replica opens can call it unconditionally.
 */
export function useAutomationRead<TName extends AutomationReadName>(
  replica: LofiSqliteClient | null,
  read: TName,
  args: AutomationReadArgs<TName>,
): LofiSqliteViewResult<AutomationReadData<TName>> {
  // Arguments are plain data, so a new view opens only when their value changes.
  const argsKey = JSON.stringify(args ?? null);
  const view = useMemo(
    () =>
      replica
        ? automationReadView(replica, read, JSON.parse(argsKey) as AutomationReadArgs<TName>)
        : null,
    [replica, read, argsKey],
  );
  return useLofiView(view);
}
