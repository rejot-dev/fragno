import { connectLofiSqlite, type LofiSqliteClient } from "@fragno-dev/lofi/sqlite";
import { atom } from "nanostores";

import type { LofiSchemaRegistration } from "@fragno-dev/lofi";

import { workerReplicaName, type WorkerReplicaTarget } from "./worker-replica-target";

// A replica nothing needs closes this long after, so a view that closes and opens again, as React
// does in development and as navigating back and forth does, keeps its worker. A scope left behind
// has its views unmounted long before.
const RELEASE_DELAY_MS = 10_000;
// A worker that does not confirm closing in time is terminated anyway, holding its lead or not.
const CLOSE_TIMEOUT_MS = 5_000;

type WorkerReplicaOptions = {
  /** The scope whose data it holds, as `backofficeScopePathSegment` names it. */
  scope: string;
  target: WorkerReplicaTarget;
  schemas: LofiSchemaRegistration[];
  /** Starts the worker with the name `readWorkerReplicaName` reads. */
  startWorker(name: string): Worker;
};

type WorkerReplica = {
  scope: string;
  replica: Promise<LofiSqliteClient>;
  worker: Worker;
  holders: number;
  /** Whether a suspended view may wait for it to open, which it would forever once it closed. */
  awaited: boolean;
  closing: ReturnType<typeof setTimeout> | null;
};

const workerReplicas = new Map<string, WorkerReplica>();

/** How many views show each scope, such as the page and the agent drawer. */
const shownScopes = new Map<string, number>();

/**
 * Whether one of the tab's replica workers stepped aside for a tab running a newer build: the page's
 * views stopped updating, and new ones get no data, until the page loads again.
 */
export const $supersededByNewerBuild = atom(false);

// The build a hidden page last reloaded from to catch up with a newer one. A page that loads that
// build again, as when the newer tab runs a deploy rolled back since, asks rather than reloading
// over and over.
const RELOADED_BUILD_KEY = "leyway:reloaded-for-newer-build";

/** Reloads a page nobody looks at, which loses nobody's work; asks a page somebody looks at. */
function catchUpWithNewerBuild(): void {
  const build = String(import.meta.env.BACKOFFICE_BUILT_AT);
  if (
    document.visibilityState === "hidden" &&
    sessionStorage.getItem(RELOADED_BUILD_KEY) !== build
  ) {
    sessionStorage.setItem(RELOADED_BUILD_KEY, build);
    window.location.reload();
    return;
  }
  $supersededByNewerBuild.set(true);
}

/** Whether the tab watches for its page going away. */
let watchingPageHide = false;

/**
 * Ends the tab's replica workers as the page goes away, unloaded or frozen into the back/forward
 * cache, and reloads the page if it comes back from the cache. A frozen worker keeps its replica's
 * database, its OPFS access handles and Web Locks, and never runs again to hand them over, so every
 * other tab of the site would wait for the database until the browser discards it. WebKit leaves
 * such workers behind: a page in its back/forward cache, such as after a full navigation when the
 * dev server restarts, and a page unloaded in a WebKit view that is kept after its tab closes, as
 * some browsers built on WebKit do. The page's replica clients are bound to the ended workers, so it
 * reloads rather than reopening them.
 */
function releaseReplicasWhenPageHides(): void {
  if (watchingPageHide) {
    return;
  }
  watchingPageHide = true;
  let ended = false;
  window.addEventListener("pagehide", (event) => {
    if (workerReplicas.size === 0) {
      return;
    }
    // Ended at once: the page freezes as soon as this returns, so a closing that waits for the
    // worker would never finish. Another tab finds the lead free, or takes it once its leader falls
    // silent.
    for (const opened of workerReplicas.values()) {
      opened.worker.terminate();
    }
    workerReplicas.clear();
    ended = event.persisted;
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && ended) {
      window.location.reload();
    }
  });
}

/**
 * Whether the page came over HTTP/1.1, where the browser opens only six connections per origin and
 * every outbox stream holds one. HTTP/2 and HTTP/3 carry every request over one connection.
 */
function connectionsAreScarce(): boolean {
  const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  return navigation?.nextHopProtocol === "http/1.1";
}

/**
 * The tab's replica of `options.target`, opened if it has none. Where connections are scarce, a
 * replica opened with `polls` polls once caught up; an open one keeps the worker it has.
 */
function openWorkerReplica(options: WorkerReplicaOptions, polls: boolean): WorkerReplica {
  const key = backendKey(options.target);
  const existing = workerReplicas.get(key);
  if (existing) {
    return existing;
  }
  releaseReplicasWhenPageHides();
  const worker = options.startWorker(
    workerReplicaName(options.target, { pollsOnceCaughtUp: polls && connectionsAreScarce() }),
  );
  // It rejects only for a backend replaced since the page loaded, and stays cached: Suspense needs
  // the same promise on every render, and the error boundary offers the reload.
  const opened: WorkerReplica = {
    scope: options.scope,
    replica: connectLofiSqlite({ port: worker, schemas: options.schemas }),
    worker,
    holders: 0,
    awaited: false,
    closing: null,
  };
  workerReplicas.set(key, opened);
  opened.replica.then(
    (client) => client.superseded.then(catchUpWithNewerBuild),
    () => {
      // Suspense shows why it did not open.
    },
  );
  return opened;
}

function backendKey(target: WorkerReplicaTarget): string {
  return JSON.stringify([target.baseUrl, target.adapterIdentity]);
}

/** Closes the replica after the delay, unless something comes to need it by then. */
function closeOnceUnneeded(key: string, opened: WorkerReplica): void {
  if (opened.closing !== null) {
    clearTimeout(opened.closing);
    opened.closing = null;
  }
  if (opened.holders === 0 && !opened.awaited && !shownScopes.has(opened.scope)) {
    opened.closing = setTimeout(() => {
      void closeWorkerReplica(key, opened);
    }, RELEASE_DELAY_MS);
  }
}

/** Closes the replica's worker, which hands its lead to another tab first if it has it. */
async function closeWorkerReplica(key: string, opened: WorkerReplica): Promise<void> {
  workerReplicas.delete(key);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      opened.replica.then((client) => client.close()),
      new Promise((resolve) => {
        timeout = setTimeout(resolve, CLOSE_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // A replica that never opened has nothing to close.
  } finally {
    clearTimeout(timeout);
    opened.worker.terminate();
  }
}

/**
 * This tab's connection to the SQLite replica of `target`, opened once per backend instance, so a
 * replaced backend opens a new replica. The replica lives in the worker `startWorker` starts with
 * `name`, which serves it with `serveLofiSqliteWorker` and reads its backend with
 * `readWorkerReplicaName`.
 *
 * Suspending views call this while rendering, so it holds nothing: the replica stays open while
 * `showScopeReplicas` says its scope is shown. A view can say so only once it has rendered, so the
 * replica waits for it: until it has opened, and the closing delay after that. One whose view never
 * renders, as when the tab went elsewhere, closes then.
 */
export function getWorkerReplica(options: WorkerReplicaOptions): Promise<LofiSqliteClient> {
  const key = backendKey(options.target);
  const opened = openWorkerReplica(options, false);
  const setAwaited = (awaited: boolean) => {
    opened.awaited = awaited;
    closeOnceUnneeded(key, opened);
  };
  setAwaited(true);
  const settle = () => {
    setAwaited(false);
  };
  opened.replica.then(settle, settle);
  return opened.replica;
}

/**
 * Keeps a scope's replicas open, those opened later too, until the returned function is called.
 * They then close with their streams, unless another view shows the scope or something holds them.
 * `scope` is as `backofficeScopePathSegment` names it.
 */
export function showScopeReplicas(scope: string): () => void {
  const show = (change: 1 | -1) => {
    const views = (shownScopes.get(scope) ?? 0) + change;
    if (views === 0) {
      shownScopes.delete(scope);
    } else {
      shownScopes.set(scope, views);
    }
    for (const [key, opened] of workerReplicas) {
      if (opened.scope === scope) {
        closeOnceUnneeded(key, opened);
      }
    }
  };
  show(1);
  return () => {
    show(-1);
  };
}

/**
 * Like `getWorkerReplica`, but held until `release`: once nothing holds it and no view shows its
 * scope, the replica's worker closes, and with it the replica's stream. Where connections are
 * scarce, a replica opened this way takes turns to catch up and polls from then on.
 */
export function retainWorkerReplica(options: WorkerReplicaOptions): {
  replica: Promise<LofiSqliteClient>;
  release(): void;
} {
  const key = backendKey(options.target);
  const opened = openWorkerReplica(options, true);
  opened.holders += 1;
  closeOnceUnneeded(key, opened);
  let released = false;
  return {
    replica: opened.replica,
    release() {
      if (released) {
        return;
      }
      released = true;
      opened.holders -= 1;
      closeOnceUnneeded(key, opened);
    },
  };
}
