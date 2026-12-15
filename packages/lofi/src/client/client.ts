import { FRAGNO_OUTBOX_PAGE_SIZE } from "@fragno-dev/db/outbox";
import { parseOutboxStreamFrame, type OutboxStreamEntry } from "@fragno-dev/db/outbox-stream";

import type { OutboxEntry, OutboxMutation, OutboxTruncateNotification } from "@fragno-dev/db";

import { decodeOutboxPayload, resolveOutboxRefs } from "../outbox";
import { assertNoUnresolvedDbNowMutations } from "../query/mutation-values";
import type {
  LofiCatchUpProgress,
  LofiClientOptions,
  LofiEphemeralMutationBatch,
  LofiEphemeralStreamPolicy,
  LofiMutation,
  LofiOutboxTransport,
  LofiOutboxWriter,
  LofiSyncResult,
} from "../types";

type LofiSyncOptions = {
  signal?: AbortSignal;
  /** Builds replay buffers without delivering historical ephemeral mutations to live listeners. */
  deliverEphemeral?: boolean;
};

type OutboxPageResult = {
  entries: OutboxEntry[];
  lastVersionstamp?: string;
};

type AppliedEntry = {
  applied: boolean;
  appliedDurableMutations: number;
  lastVersionstamp: string;
};

/**
 * What the stream parser reports: an entry, or that it reported every entry received so far and
 * the next one waits on the network.
 */
type OutboxStreamEvent =
  | { type: "started"; catchUpTargetVersionstamp: string | null }
  | { type: "entry"; entry: OutboxStreamEntry }
  | { type: "caught-up" }
  | { type: "waiting" };

type OutboxFetchOptions = {
  cursor?: string;
  limit: number;
  signal: AbortSignal;
};

const DEFAULT_POLL_INTERVAL_MS = 1000;
/**
 * Fragno's outbox stream sends a heartbeat whenever it has had nothing to send for a moment, so a
 * stream silent this long is dead, even if its connection never closed.
 */
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 15_000;

const ephemeralTableKey = (schema: string, table: string): string => `${schema}.${table}`;

type BufferedEphemeralMutation = {
  order: number;
  batch: LofiEphemeralMutationBatch;
};

type ActiveEphemeralStream = {
  key: string;
  startedAfterVersionstamp: string | undefined;
  startOrder: number;
  mutations: BufferedEphemeralMutation[];
  mutationVersionstamps: Set<string>;
};

export class LofiClient {
  private readonly adapter: LofiClientOptions["adapter"];
  private readonly outboxUrl: string;
  private readonly outboxStreamUrl: string;
  private readonly endpointName: string;
  private readonly fetcher: typeof fetch;
  private readonly outboxTransport: LofiOutboxTransport;
  private readonly pollIntervalMs: number;
  private readonly streamReconnectIntervalMs: number;
  private readonly streamIdleTimeoutMs: number;
  private readonly limit: number;
  private readonly cursorKey?: string;
  private readonly ephemeralTableKeys: ReadonlySet<string>;
  private readonly ephemeralStreamPolicies: ReadonlyMap<string, LofiEphemeralStreamPolicy>;
  private readonly ephemeralListeners = new Set<(batch: LofiEphemeralMutationBatch) => void>();
  private readonly truncateListeners = new Set<
    (notification: OutboxTruncateNotification) => void | Promise<void>
  >();
  private readonly activeEphemeralStreams = new Map<string, ActiveEphemeralStream>();
  private readonly onSyncApplied?: (result: LofiSyncResult) => void | Promise<void>;
  private readonly onSyncComplete?: (result: LofiSyncResult) => void | Promise<void>;
  private readonly onError?: (error: unknown) => void;
  private readonly onStopped?: (error: unknown) => void;
  private readonly onCatchUp?: (progress: LofiCatchUpProgress) => void;
  private readonly defaultSignal?: AbortSignal;

  private intervalId: ReturnType<typeof setInterval> | undefined;
  private inFlight?: Promise<LofiSyncResult>;
  private inFlightController?: AbortController;
  private streamController?: AbortController;
  private streamPromise?: Promise<void>;
  /** Stream loops `stop()` aborted that have not ended yet, which `close()` waits for. */
  private readonly endingStreams = new Set<Promise<void>>();
  private loopSignal?: AbortSignal;
  private loopSignalListener?: () => void;
  private running = false;
  private readCursor: string | undefined;
  private readCursorInitialized = false;
  private nextEphemeralMutationOrder = 0;
  private readonly pendingDurableMutationCountsByVersionstamp = new Map<string, number>();

  constructor(options: LofiClientOptions) {
    this.adapter = options.adapter;
    this.outboxUrl = options.outboxUrl;
    this.outboxStreamUrl = options.outboxStreamUrl ?? buildOutboxStreamUrl(options.outboxUrl);
    this.endpointName = options.endpointName;
    const defaultFetch = fetch.bind(globalThis);
    this.fetcher = options.fetch ?? defaultFetch;
    this.outboxTransport = options.outboxTransport ?? "poll";
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.streamReconnectIntervalMs = options.streamReconnectIntervalMs ?? this.pollIntervalMs;
    this.streamIdleTimeoutMs = options.streamIdleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS;
    this.limit = options.limit ?? FRAGNO_OUTBOX_PAGE_SIZE;
    this.cursorKey = options.cursorKey;
    this.ephemeralTableKeys = new Set(
      options.ephemeralTables?.map(({ schema, table }) => ephemeralTableKey(schema, table)) ?? [],
    );
    this.ephemeralStreamPolicies = new Map(
      options.ephemeralTables?.flatMap(({ schema, table, stream }) =>
        stream ? [[ephemeralTableKey(schema, table), stream] as const] : [],
      ) ?? [],
    );
    this.onSyncApplied = options.onSyncApplied;
    this.onSyncComplete = options.onSyncComplete;
    this.onError = options.onError;
    this.onStopped = options.onStopped;
    this.onCatchUp = options.onCatchUp;
    this.defaultSignal = options.signal;
  }

  subscribeEphemeral(listener: (batch: LofiEphemeralMutationBatch) => void): () => void {
    this.ephemeralListeners.add(listener);
    return () => {
      this.ephemeralListeners.delete(listener);
    };
  }

  subscribeTruncate(
    listener: (notification: OutboxTruncateNotification) => void | Promise<void>,
  ): () => void {
    this.truncateListeners.add(listener);
    return () => {
      this.truncateListeners.delete(listener);
    };
  }

  /** Replays every currently active ephemeral stream in original mutation order. */
  replayEphemeral(listener: (batch: LofiEphemeralMutationBatch) => void): void {
    const buffered = [...this.activeEphemeralStreams.values()]
      .flatMap((stream) => stream.mutations)
      .sort((left, right) => left.order - right.order);
    for (const item of buffered) {
      listener(item.batch);
    }
  }

  start(options?: { signal?: AbortSignal }): void {
    if (this.running) {
      return;
    }

    this.running = true;
    this.loopSignal = options?.signal ?? this.defaultSignal;

    if (this.loopSignal?.aborted) {
      this.running = false;
      this.loopSignal = undefined;
      return;
    }

    if (this.loopSignal) {
      const abortListener = () => {
        this.stop();
      };
      this.loopSignal.addEventListener("abort", abortListener, { once: true });
      this.loopSignalListener = () => this.loopSignal?.removeEventListener("abort", abortListener);
    }

    if (this.outboxTransport === "stream") {
      this.startStreamLoop();
      return;
    }

    void this.syncOnce({ signal: this.loopSignal }).catch((error: unknown) => {
      if (isAbortError(error)) {
        return;
      }

      this.handleLoopError(error);
    });

    this.intervalId = setInterval(() => {
      if (!this.intervalId) {
        return;
      }

      if (this.inFlight) {
        return;
      }

      void this.syncOnce({ signal: this.loopSignal }).catch((error: unknown) => {
        if (isAbortError(error)) {
          return;
        }

        this.handleLoopError(error);
      });
    }, this.pollIntervalMs);
  }

  stop(): void {
    this.running = false;

    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = undefined;
    }

    if (this.loopSignalListener) {
      this.loopSignalListener();
      this.loopSignalListener = undefined;
    }

    const streamController = this.streamController;
    const streamPromise = this.streamPromise;
    this.streamController = undefined;
    this.streamPromise = undefined;
    if (streamPromise) {
      this.endingStreams.add(streamPromise);
      const ended = () => {
        this.endingStreams.delete(streamPromise);
      };
      void streamPromise.then(ended, ended);
    }

    this.loopSignal = undefined;
    this.inFlightController?.abort();
    streamController?.abort();
  }

  /**
   * Stops syncing, as `stop()` does, and resolves once every sync loop this client ran has ended,
   * including loops an earlier `stop()` aborted.
   */
  async close(): Promise<void> {
    this.stop();
    // A failed `syncOnce()` rejects to its own caller, and the stream loop reports to `onError`;
    // closing waits for them without reporting their failures a second time.
    await Promise.allSettled(
      [...this.endingStreams, this.inFlight].filter((promise) => promise !== undefined),
    );
  }

  async syncOnce(options?: LofiSyncOptions): Promise<LofiSyncResult> {
    if (this.inFlight) {
      return this.inFlight;
    }

    const signal = options?.signal ?? this.defaultSignal;
    if (signal?.aborted) {
      return { appliedEntries: 0, aborted: true };
    }

    const controller = new AbortController();
    this.inFlightController = controller;
    const cleanup = attachAbortSignal(controller, signal);

    const promise = this.runSyncOnce(controller.signal, options?.deliverEphemeral ?? true).finally(
      () => {
        cleanup();
        if (this.inFlight === promise) {
          this.inFlight = undefined;
        }
        if (this.inFlightController === controller) {
          this.inFlightController = undefined;
        }
      },
    );

    this.inFlight = promise;
    return promise;
  }

  private async runSyncOnce(
    signal: AbortSignal,
    deliverEphemeral: boolean,
  ): Promise<LofiSyncResult> {
    if (signal.aborted) {
      return { appliedEntries: 0, aborted: true };
    }

    const cursorKey = this.cursorKey ?? `${this.endpointName}::outbox`;
    const sourceKey = cursorKey;
    let cursor = await this.getReadCursor(cursorKey);

    let appliedEntries = 0;
    let appliedDurableMutations = 0;
    let lastVersionstamp: string | undefined;

    const currentResult = (aborted?: true): LofiSyncResult => ({
      appliedEntries,
      lastVersionstamp,
      ...(this.ephemeralTableKeys.size > 0 ? { appliedDurableMutations } : {}),
      ...(aborted ? { aborted } : {}),
    });
    // Whether a committed page was reported; a sync that commits none reports its end once.
    let reported = false;

    try {
      for await (const page of this.fetchPages({ cursor, limit: this.limit, signal })) {
        if (page.entries.length === 0) {
          break;
        }

        const results = await this.applyBatch({
          entries: page.entries,
          cursorKey,
          sourceKey,
          previousReadCursor: cursor,
          deliverEphemeral,
          signal,
        });
        let pageEntries = 0;
        let pageDurableMutations = 0;
        for (const result of results) {
          lastVersionstamp = result.lastVersionstamp;
          cursor = result.lastVersionstamp;
          if (result.applied) {
            pageEntries += 1;
            pageDurableMutations += result.appliedDurableMutations;
          }
        }
        appliedEntries += pageEntries;
        appliedDurableMutations += pageDurableMutations;
        // Each page commits on its own, so it is reported at once, as the stream reports a batch:
        // a later page that fails, or an abort, must not hide what this one committed.
        const last = results.at(-1);
        if (last) {
          const pageResult: LofiSyncResult = {
            appliedEntries: pageEntries,
            lastVersionstamp: last.lastVersionstamp,
            ...(this.ephemeralTableKeys.size > 0
              ? { appliedDurableMutations: pageDurableMutations }
              : {}),
          };
          if (pageEntries > 0) {
            await this.onSyncApplied?.(pageResult);
          }
          await this.onSyncComplete?.(pageResult);
          reported = true;
        }

        if (signal.aborted) {
          return currentResult(true);
        }

        if (page.entries.length < this.limit) {
          break;
        }
      }
    } catch (error) {
      if (isAbortError(error)) {
        return currentResult(true);
      }
      throw error;
    }

    if (signal.aborted) {
      return currentResult(true);
    }

    const result = currentResult();
    if (!reported) {
      await this.onSyncComplete?.(result);
    }
    return result;
  }

  private startStreamLoop(): void {
    if (this.streamPromise) {
      return;
    }

    const controller = new AbortController();
    this.streamController = controller;
    const cleanup = attachAbortSignal(controller, this.loopSignal);

    const promise = this.runStreamLoop(controller.signal)
      .catch((error: unknown) => {
        if (isAbortError(error)) {
          return;
        }

        this.handleLoopError(error);
      })
      .finally(() => {
        cleanup();
        if (this.streamPromise === promise) {
          this.streamPromise = undefined;
        }
        if (this.streamController === controller) {
          this.streamController = undefined;
        }
      });

    this.streamPromise = promise;
  }

  private async runStreamLoop(signal: AbortSignal): Promise<void> {
    if (signal.aborted) {
      return;
    }

    const cursorKey = this.cursorKey ?? `${this.endpointName}::outbox`;
    const sourceKey = cursorKey;

    while (!signal.aborted) {
      let cursor = await this.getReadCursor(cursorKey);

      try {
        const url = new URL(buildOutboxUrl(this.outboxStreamUrl, cursor, this.limit));
        url.searchParams.set("protocol", "1");
        const response = await this.fetcher(url.toString(), { signal });

        if (!response.ok) {
          throw new Error(
            `Outbox stream request failed: ${response.status} ${response.statusText}`,
          );
        }

        let batch: OutboxStreamEntry[] = [];
        // The versions this stream replays before it reaches the entries that existed at its start.
        let catchUp: { from: bigint; to: bigint } | null = null;
        const applyBatch = async () => {
          const entries = batch;
          batch = [];
          const results = await this.applyBatch({
            entries,
            cursorKey,
            sourceKey,
            previousReadCursor: cursor,
            deliverEphemeral: true,
            signal,
          });
          const last = results.at(-1);
          if (!last) {
            return;
          }
          cursor = last.lastVersionstamp;
          const applied = results.filter((result) => result.applied);
          const syncResult: LofiSyncResult = {
            appliedEntries: applied.length,
            lastVersionstamp: last.lastVersionstamp,
            ...(this.ephemeralTableKeys.size > 0
              ? {
                  appliedDurableMutations: applied.reduce(
                    (count, result) => count + result.appliedDurableMutations,
                    0,
                  ),
                }
              : {}),
          };
          if (applied.length > 0) {
            await this.onSyncApplied?.(syncResult);
          }
          await this.onSyncComplete?.(syncResult);
          if (catchUp) {
            this.onCatchUp?.({
              status: "catching-up",
              fraction: catchUpFraction(catchUp, transactionVersion(last.lastVersionstamp)),
            });
          }
        };

        // Applies what has arrived, up to `limit` entries at a time. During a catch-up the network
        // outpaces the adapter, so batches fill up; a live change is applied as soon as it arrives.
        for await (const event of parseOutboxStream(response, signal, this.streamIdleTimeoutMs)) {
          if (signal.aborted) {
            return;
          }
          if (event.type === "started") {
            const target = event.catchUpTargetVersionstamp;
            if (target !== null && (cursor === undefined || cursor < target)) {
              catchUp = {
                from: cursor === undefined ? -1n : transactionVersion(cursor),
                to: transactionVersion(target),
              };
              this.onCatchUp?.({ status: "catching-up", fraction: 0 });
            }
            continue;
          }
          if (event.type === "caught-up") {
            // The frame can arrive with the last entries, so they are applied before it is reported.
            if (batch.length > 0) {
              await applyBatch();
            }
            catchUp = null;
            this.onCatchUp?.({ status: "caught-up" });
            continue;
          }
          if (event.type === "entry") {
            batch.push(event.entry);
            if (batch.length < this.limit) {
              continue;
            }
          }
          if (batch.length > 0) {
            await applyBatch();
          }
        }
        // The parser completes normally only after a planned lease rotation.
        if (batch.length > 0 && !signal.aborted) {
          await applyBatch();
        }
        continue;
      } catch (error) {
        if (signal.aborted || isAbortError(error)) {
          return;
        }

        if (!isReconnectableStreamError(error)) {
          throw error;
        }

        this.onError?.(error);
      }

      await sleep(this.streamReconnectIntervalMs, signal);
    }
  }

  /**
   * Applies consecutive entries in one adapter batch and returns what each did, stopping early on
   * abort. The cursor is written once per batch. Callers report the results only after the batch
   * commits, so nothing observes entries an adapter has not committed yet.
   */
  private async applyBatch({
    entries,
    cursorKey,
    sourceKey,
    previousReadCursor,
    deliverEphemeral,
    signal,
  }: {
    entries: readonly OutboxStreamEntry[];
    cursorKey: string;
    sourceKey: string;
    previousReadCursor: string | undefined;
    deliverEphemeral: boolean;
    signal: AbortSignal;
  }): Promise<AppliedEntry[]> {
    try {
      return await this.adapter.applyOutboxBatch(async (writer) => {
        const results: AppliedEntry[] = [];
        // Adapters that commit each entry on their own keep the entries before a failure, so the
        // cursor records them; a batch that rolls back takes this write with it.
        const writeCursor = async () => {
          const last = results.at(-1);
          const checkpoint = last && this.getSafeCheckpoint(last.lastVersionstamp);
          if (checkpoint !== undefined) {
            await writer.setMeta(cursorKey, checkpoint);
          }
        };
        try {
          for (const entry of entries) {
            if (signal.aborted) {
              break;
            }
            results.push(
              await this.applyEntry({
                entry,
                writer,
                sourceKey,
                previousReadCursor: results.at(-1)?.lastVersionstamp ?? previousReadCursor,
                deliverEphemeral,
              }),
            );
          }
        } catch (error) {
          await writeCursor().catch(() => {});
          throw error;
        }
        await writeCursor();
        return results;
      });
    } catch (error) {
      // The adapter may have kept none of the batch, so resume from its start; the adapter skips
      // the entries it kept.
      this.readCursor = previousReadCursor;
      throw error;
    }
  }

  private async applyEntry({
    entry,
    writer,
    sourceKey,
    previousReadCursor,
    deliverEphemeral,
  }: {
    entry: OutboxStreamEntry;
    writer: LofiOutboxWriter;
    sourceKey: string;
    previousReadCursor: string | undefined;
    deliverEphemeral: boolean;
  }): Promise<AppliedEntry> {
    const operations = decodeOutboxEntry(entry);
    const resolvedOperations = operations.map((operation) =>
      operation.op === "truncate" || !entry.refMap
        ? operation
        : resolveOutboxRefs(operation, entry.refMap),
    );
    assertNoUnresolvedDbNowMutations(
      resolvedOperations.filter(
        (operation): operation is LofiMutation => operation.op !== "truncate",
      ),
    );

    const durableMutations: LofiMutation[] = [];
    for (const operation of resolvedOperations) {
      const tableKey = ephemeralTableKey(operation.schema, operation.table);
      if (this.ephemeralTableKeys.has(tableKey)) {
        continue;
      }
      if (operation.op === "truncate") {
        durableMutations.push(
          ...operation.externalIds.map(
            (externalId): LofiMutation => ({
              op: "delete",
              schema: operation.schema,
              table: operation.table,
              externalId,
              versionstamp: operation.versionstamp,
            }),
          ),
        );
      } else {
        durableMutations.push(operation);
      }
    }

    const durableResult =
      durableMutations.length > 0
        ? await writer.applyOutboxEntry({
            sourceKey,
            versionstamp: entry.versionstamp,
            uowId: entry.uowId,
            mutations: durableMutations,
          })
        : { applied: true };
    if (durableResult.applied && durableMutations.length > 0) {
      this.pendingDurableMutationCountsByVersionstamp.set(
        entry.versionstamp,
        durableMutations.length,
      );
    }

    let appliedEphemeralOperation = false;
    const applyEphemeralBatch = (mutations: LofiMutation[]): void => {
      if (mutations.length === 0) {
        return;
      }

      appliedEphemeralOperation = true;
      const batch = {
        sourceKey,
        uowId: entry.uowId,
        versionstamp: entry.versionstamp,
        mutations,
      } satisfies LofiEphemeralMutationBatch;

      if (deliverEphemeral) {
        for (const listener of this.ephemeralListeners) {
          listener(batch);
        }
      }

      for (const mutation of mutations) {
        if (mutation.op !== "create") {
          continue;
        }
        const tableKey = ephemeralTableKey(mutation.schema, mutation.table);
        const policy = this.ephemeralStreamPolicies.get(tableKey);
        if (!policy) {
          continue;
        }

        const streamKey = `${tableKey}:${policy.key(mutation.values)}`;
        const boundary = policy.boundary(mutation.values);
        if (boundary === "start") {
          const order = this.nextEphemeralMutationOrder++;
          this.activeEphemeralStreams.set(streamKey, {
            key: streamKey,
            startedAfterVersionstamp: previousReadCursor,
            startOrder: order,
            mutations: [
              {
                order,
                batch: { ...batch, mutations: [mutation] },
              },
            ],
            mutationVersionstamps: new Set([mutation.versionstamp]),
          });
        } else if (boundary === "item") {
          const stream = this.activeEphemeralStreams.get(streamKey);
          if (stream && !stream.mutationVersionstamps.has(mutation.versionstamp)) {
            stream.mutationVersionstamps.add(mutation.versionstamp);
            stream.mutations.push({
              order: this.nextEphemeralMutationOrder++,
              batch: { ...batch, mutations: [mutation] },
            });
          }
        } else {
          this.activeEphemeralStreams.delete(streamKey);
        }
      }
    };

    let pendingEphemeralMutations: LofiMutation[] = [];
    for (const operation of resolvedOperations) {
      if (operation.op !== "truncate") {
        if (this.ephemeralTableKeys.has(ephemeralTableKey(operation.schema, operation.table))) {
          pendingEphemeralMutations.push(operation);
        }
        continue;
      }

      applyEphemeralBatch(pendingEphemeralMutations);
      pendingEphemeralMutations = [];

      appliedEphemeralOperation = true;
      const tableKey = ephemeralTableKey(operation.schema, operation.table);
      const policy = this.ephemeralStreamPolicies.get(tableKey);
      if (policy) {
        const truncatedExternalIds = new Set(operation.externalIds);
        for (const [streamKey, stream] of this.activeEphemeralStreams) {
          const containsTruncatedMutation = stream.mutations.some(({ batch }) =>
            batch.mutations.some(
              (mutation) =>
                mutation.schema === operation.schema &&
                mutation.table === operation.table &&
                truncatedExternalIds.has(mutation.externalId),
            ),
          );
          if (containsTruncatedMutation) {
            this.activeEphemeralStreams.delete(streamKey);
          }
        }
      }
      for (const listener of this.truncateListeners) {
        await listener(operation);
      }
      if (policy) {
        for (const listener of this.ephemeralListeners) {
          this.replayEphemeral(listener);
        }
      }
    }
    applyEphemeralBatch(pendingEphemeralMutations);

    this.readCursor = entry.versionstamp;
    this.readCursorInitialized = true;

    const appliedDurableMutations =
      this.pendingDurableMutationCountsByVersionstamp.get(entry.versionstamp) ?? 0;
    this.pendingDurableMutationCountsByVersionstamp.delete(entry.versionstamp);

    return {
      applied: durableResult.applied || appliedEphemeralOperation,
      appliedDurableMutations,
      lastVersionstamp: entry.versionstamp,
    };
  }

  private async getReadCursor(cursorKey: string): Promise<string | undefined> {
    if (!this.readCursorInitialized) {
      this.readCursor = await this.adapter.getMeta(cursorKey);
      this.readCursorInitialized = true;
    }
    return this.readCursor;
  }

  private getSafeCheckpoint(currentVersionstamp: string): string | undefined {
    let earliest: ActiveEphemeralStream | undefined;
    for (const stream of this.activeEphemeralStreams.values()) {
      if (!earliest || stream.startOrder < earliest.startOrder) {
        earliest = stream;
      }
    }
    return (
      earliest?.startedAfterVersionstamp ??
      (this.activeEphemeralStreams.size === 0 ? currentVersionstamp : undefined)
    );
  }

  private async *fetchPages(options: OutboxFetchOptions): AsyncGenerator<OutboxPageResult> {
    let cursor = options.cursor;

    while (true) {
      if (options.signal.aborted) {
        return;
      }

      const url = buildOutboxUrl(this.outboxUrl, cursor, options.limit);
      const response = await this.fetcher(url, { signal: options.signal });

      if (!response.ok) {
        throw new Error(`Outbox request failed: ${response.status} ${response.statusText}`);
      }

      const data = (await response.json()) as OutboxEntry[];
      if (!Array.isArray(data)) {
        throw new Error("Invalid outbox response payload");
      }

      const lastVersionstamp = data.at(-1)?.versionstamp;
      yield { entries: data, lastVersionstamp };

      if (data.length < options.limit || !lastVersionstamp) {
        return;
      }

      cursor = lastVersionstamp;
    }
  }

  private handleLoopError(error: unknown): void {
    this.stop();
    this.onError?.(error);
    this.onStopped?.(error);
  }
}

function decodeOutboxEntry(
  entry: OutboxStreamEntry,
): Array<LofiMutation | OutboxTruncateNotification> {
  const payload = decodeOutboxPayload(entry.payload);
  return payload.operations.map((operation) =>
    operation.op === "truncate" ? operation : toLofiMutation(operation),
  );
}

function toLofiMutation(mutation: OutboxMutation): LofiMutation {
  if (mutation.op === "create") {
    return {
      op: "create",
      schema: mutation.schema,
      table: mutation.table,
      externalId: mutation.externalId,
      values: mutation.values,
      versionstamp: mutation.versionstamp,
    };
  }

  if (mutation.op === "update") {
    return {
      op: "update",
      schema: mutation.schema,
      table: mutation.table,
      externalId: mutation.externalId,
      set: mutation.set,
      versionstamp: mutation.versionstamp,
    };
  }

  return {
    op: "delete",
    schema: mutation.schema,
    table: mutation.table,
    externalId: mutation.externalId,
    versionstamp: mutation.versionstamp,
  };
}

/**
 * Reads the stream's frames. A read that waits `idleTimeoutMs` on the network fails, so a stream
 * whose connection silently stopped delivering is reconnected instead of waited on forever.
 */
async function* parseOutboxStream(
  response: Response,
  signal: AbortSignal,
  idleTimeoutMs: number,
): AsyncGenerator<OutboxStreamEvent> {
  if (!response.body) {
    throw new Error("Invalid outbox stream response body");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;
  let started = false;
  let rotated = false;
  const cancelReader = () => {
    void reader.cancel(signal.reason).catch(() => {});
  };
  if (signal.aborted) {
    cancelReader();
  } else {
    signal.addEventListener("abort", cancelReader, { once: true });
  }

  try {
    while (!signal.aborted) {
      // A read settles at once when the stream already holds data, so losing this race means the
      // next frame waits on the network. A failed read is rethrown below.
      const read = reader.read();
      const notReceived = Symbol("not received");
      if (
        (await Promise.race([read, Promise.resolve(notReceived)]).catch(() => undefined)) ===
        notReceived
      ) {
        yield { type: "waiting" };
      }
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        // Timed only from here: while the consumer applies a batch, frames wait in the buffer.
        chunk = await settleWithin(
          read,
          idleTimeoutMs,
          `nothing arrived for ${Math.round(idleTimeoutMs / 1000)} s`,
        );
      } catch (error) {
        if (signal.aborted || isAbortError(error)) {
          throw error;
        }
        throw new OutboxStreamReadError(error);
      }

      const { done, value } = chunk;
      if (done) {
        completed = true;
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const frame = parseOutboxStreamFrame(JSON.parse(line));
        if (rotated || (!started && frame.type !== "started")) {
          throw new Error("Invalid Lofi outbox stream frame order.");
        }
        if (frame.type === "started") {
          if (started) {
            throw new Error("Duplicate Lofi outbox started frame.");
          }
          started = true;
          yield { type: "started", catchUpTargetVersionstamp: frame.catchUpTargetVersionstamp };
        } else if (frame.type === "rotate") {
          rotated = true;
        } else if (frame.type === "entry") {
          yield { type: "entry", entry: frame.entry };
        } else if (frame.type === "caught-up") {
          yield { type: "caught-up" };
        }
      }
    }

    if (!signal.aborted && (!rotated || buffer.length > 0)) {
      throw new OutboxStreamReadError(new Error("Lofi outbox stream closed unexpectedly."));
    }
  } finally {
    signal.removeEventListener("abort", cancelReader);
    if (!completed) {
      await reader.cancel();
    }
    reader.releaseLock();
  }
}

/** The transaction version that leads a versionstamp; consecutive transactions count up by one. */
function transactionVersion(versionstamp: string): bigint {
  return BigInt(`0x${versionstamp.slice(0, 20)}`);
}

function catchUpFraction(catchUp: { from: bigint; to: bigint }, applied: bigint): number {
  const fraction = Number(applied - catchUp.from) / Number(catchUp.to - catchUp.from);
  return Math.min(1, Math.max(0, fraction));
}

/** Settles as `promise` does, or rejects with `message` if it has not settled after `ms`. */
function settleWithin<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(message));
      }, ms);
    }),
  ]).finally(() => {
    clearTimeout(timer);
  });
}

class OutboxStreamReadError extends Error {
  readonly originalError: unknown;

  constructor(cause: unknown) {
    // Replicas show the message while they reconnect, so it says what went wrong.
    super(`Outbox stream read failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "OutboxStreamReadError";
    this.originalError = cause;
  }
}

function buildOutboxUrl(outboxUrl: string, afterVersionstamp: string | undefined, limit: number) {
  const url = new URL(outboxUrl, getUrlBase());
  const params = new URLSearchParams(url.search);

  if (afterVersionstamp) {
    params.set("afterVersionstamp", afterVersionstamp);
  } else {
    params.delete("afterVersionstamp");
  }

  params.set("limit", String(limit));
  url.search = params.toString();

  return url.toString();
}

function buildOutboxStreamUrl(outboxUrl: string): string {
  const url = new URL(outboxUrl, getUrlBase());
  const pathname = url.pathname.replace(/\/+$/, "");

  if (pathname.endsWith("/_internal/outbox/stream")) {
    url.pathname = pathname;
    return url.toString();
  }

  url.pathname = `${pathname}/stream`;
  return url.toString();
}

function getUrlBase(): string | undefined {
  if (typeof globalThis.location?.href === "string") {
    return globalThis.location.href;
  }

  return "http://localhost";
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

function attachAbortSignal(controller: AbortController, signal?: AbortSignal) {
  if (!signal) {
    return () => undefined;
  }

  if (signal.aborted) {
    controller.abort(signal.reason);
    return () => undefined;
  }

  const abort = () => {
    controller.abort(signal.reason);
  };
  signal.addEventListener("abort", abort, { once: true });
  return () => {
    signal.removeEventListener("abort", abort);
  };
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  return "name" in error && error.name === "AbortError";
}

function isReconnectableStreamError(error: unknown): boolean {
  return error instanceof OutboxStreamReadError || error instanceof TypeError;
}
