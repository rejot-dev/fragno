import { atom, onMount, type ReadableAtom, type WritableAtom } from "nanostores";

import type { LofiSchemaRegistration } from "../types";
import type { LofiSqlitePort, LofiSqliteRequest, LofiSqliteResponse } from "./protocol";
import type { LofiSqliteReplicaStatus } from "./replica";

export type LofiSqliteViewResult<TData> =
  | { status: "loading" }
  | { status: "ready"; data: TData }
  | { status: "error"; message: string };

/**
 * A store of a query's live result. The leading tab's worker maintains the result while the store
 * has listeners, and drops it when the last one leaves.
 */
export type LofiSqliteView<TData> = ReadableAtom<LofiSqliteViewResult<TData>>;

export type LofiSqliteClient = {
  /** The worker replica's `schemas` and `localSchemas`. */
  readonly schemas: readonly LofiSchemaRegistration[];
  /**
   * The replica's status, as the worker last reported it. `getStatus` and `subscribeStatus` need no
   * `this`, so they can go to React's `useSyncExternalStore` directly.
   */
  getStatus: () => LofiSqliteReplicaStatus;
  /** Calls `listener` whenever `getStatus` changes. Returns the unsubscribe function. */
  subscribeStatus: (listener: () => void) => () => void;
  /**
   * A live view that the worker's view engine of `kind` maintains, such as a read view of
   * `lofiSqliteReadViews`. `query` must survive `postMessage`.
   */
  view<TData>(kind: string, query: unknown): LofiSqliteView<TData>;
  /**
   * Resolves once a tab running a newer build of the code opened, for which this tab stepped aside:
   * its views keep their last data, and views without data, and those subscribed later, fail. The
   * page then has to load again to read the replica.
   */
  readonly superseded: Promise<void>;
  /**
   * Closes the worker's side: it stops answering, and if its tab leads, closes the replica and hands
   * the lead to another tab. Resolves once it did, when the worker can be terminated. Views must
   * be unsubscribed first.
   */
  close(): Promise<void>;
};

const SUPERSEDED_MESSAGE =
  "A newer version of this site opened in another tab. Reload this page to see its data.";

/**
 * Connects to the replica through `port`, to a worker serving `serveLofiSqlite`, once a tab has
 * opened the replica or failed to and tries again, whose error the status then holds. Rejects if
 * the backend was replaced since the page loaded. `schemas` are the worker replica's `schemas` and
 * `localSchemas`.
 */
export function connectLofiSqlite(options: {
  port: LofiSqlitePort;
  schemas: LofiSchemaRegistration[];
}): Promise<LofiSqliteClient> {
  const results = new Map<number, WritableAtom<LofiSqliteViewResult<unknown>>>();
  const statusListeners = new Set<() => void>();
  let closed: Promise<void> | null = null;
  let markClosed = () => {};
  let nextId = 0;
  let markSuperseded = () => {};
  const superseded = new Promise<void>((resolve) => {
    markSuperseded = resolve;
  });
  let isSuperseded = false;
  const send = (request: LofiSqliteRequest) => {
    options.port.postMessage(request);
  };

  const view = <TData>(kind: string, query: unknown): LofiSqliteView<TData> => {
    const $result = atom<LofiSqliteViewResult<TData>>({ status: "loading" });
    onMount($result, () => {
      if (isSuperseded) {
        $result.set({ status: "error", message: SUPERSEDED_MESSAGE });
        return () => {
          $result.set({ status: "loading" });
        };
      }
      const id = nextId++;
      results.set(id, $result);
      send({ type: "subscribe", id, kind, query });
      return () => {
        results.delete(id);
        send({ type: "unsubscribe", id });
        $result.set({ status: "loading" });
      };
    });
    return $result;
  };

  return new Promise((resolve, reject) => {
    let status: LofiSqliteReplicaStatus | null = null;
    const client: LofiSqliteClient = {
      schemas: options.schemas,
      // The client is handed out only after the first status arrived.
      getStatus: () => status!,
      subscribeStatus(listener) {
        statusListeners.add(listener);
        return () => {
          statusListeners.delete(listener);
        };
      },
      view,
      superseded,
      close() {
        closed ??= new Promise((resolve) => {
          markClosed = resolve;
          send({ type: "close" });
        });
        return closed;
      },
    };

    const updateStatus = (next: LofiSqliteReplicaStatus) => {
      const opening = status === null;
      status = next;
      if (opening) {
        resolve(client);
      }
      for (const listener of statusListeners) {
        listener();
      }
    };
    options.port.onmessage = (event: MessageEvent<LofiSqliteResponse>) => {
      const response = event.data;
      switch (response.type) {
        case "status":
          updateStatus(response.status);
          break;
        case "failed":
          if (status === null) {
            reject(new Error(response.message));
          } else {
            updateStatus({ ...status, error: response.message });
          }
          break;
        case "unavailable":
          // Until a tab opens the replica, nothing says how far it caught up.
          updateStatus(
            status === null
              ? { phase: "catching-up", fraction: null, error: response.message }
              : { ...status, error: response.message },
          );
          break;
        case "data":
          results.get(response.id)?.set({ status: "ready", data: response.data });
          break;
        case "error":
          results.get(response.id)?.set({ status: "error", message: response.message });
          break;
        case "superseded":
          isSuperseded = true;
          for (const $result of results.values()) {
            if ($result.get().status === "loading") {
              $result.set({ status: "error", message: SUPERSEDED_MESSAGE });
            }
          }
          markSuperseded();
          // It may step aside before any tab opened the replica for it, and connects regardless.
          updateStatus(
            status === null
              ? { phase: "catching-up", fraction: null, error: SUPERSEDED_MESSAGE }
              : { ...status, error: SUPERSEDED_MESSAGE },
          );
          break;
        case "closed":
          markClosed();
          break;
      }
    };
  });
}
