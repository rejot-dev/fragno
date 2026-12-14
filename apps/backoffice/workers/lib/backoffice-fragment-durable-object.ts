import type { DurableHooksLostAlarm } from "@fragno-dev/db/dispatchers/cloudflare-do";
import {
  createFragmentDurableObjectHost,
  type FragmentDurableObjectHost,
  type FragmentDurableObjectHostContext,
  type FragmentDurableObjectHostOperations,
  type FragmentDurableObjectInitializationInstrumentation,
  type FragmentDurableObjectMount,
  type FragmentDurableObjectRuntimeHostContext,
} from "@fragno-dev/db/dispatchers/cloudflare-do/fragment-durable-object";
import type { AnyFragnoInstantiatedDatabaseFragment } from "@fragno-dev/db/durable-hooks";
import type { DurableHooksInstrumentation } from "@fragno-dev/db/hooks";
import {
  type BackofficeContextScope,
  backofficeContextScopeSchema,
  backofficeContextScopesEqual,
  parseBackofficeScopePathSegment,
} from "@leyway/api/v0/shared/scope";

import type { FragnoRequestLifecycleContext } from "@fragno-dev/core";

import type { BackofficeHostTelemetry } from "@/backoffice-runtime/backoffice-telemetry";
import {
  createUnconfiguredDurableHookQueueResponse,
  failDurableHook,
  loadDurableHook,
  loadDurableHookQueue,
  type DurableHookFailResult,
  type DurableHookQueueEntry,
  type DurableHookQueueOptions,
  type DurableHookQueueResponse,
} from "@/fragno/durable-hooks";

/**
 * Current in-memory state for a config-backed Fragment Durable Object.
 *
 * Terms used by this helper:
 * - `stored`: the full admin/config record persisted in Durable Object storage.
 *   This can include UI-only or setup-only fields such as `createdAt`, `updatedAt`,
 *   webhook base URLs, masked-secret metadata, etc.
 * - `source`: the subset/shape of `stored` that is actually used to create the Fragno
 *   runtime. Changes to `stored` that do not change `source` should not force a
 *   fragment rebuild or migration.
 * - `runtime`: the migrated hosted fragment or multi-fragment runtime returned by
 *   `createRuntime(source, ...)`.
 */
export type BackofficeFragmentRuntimeState<TStored, TSource, TRuntime> =
  | {
      /** The Durable Object has no usable fragment runtime. `stored` may still contain partial config. */
      configured: false;
      /** Last loaded persisted config, or `null` when no config is stored. */
      stored: TStored | null;
    }
  | {
      /** The Durable Object has a migrated runtime ready for RPC/fetch/alarm handling. */
      configured: true;
      /** Full persisted config record. */
      stored: TStored;
      /** Runtime input derived from `stored`; see `toSource` on the options type. */
      source: TSource;
      /** Hosted runtime returned by the core fragment Durable Object host. */
      runtime: TRuntime;
      /** Stable identifier for the current `source`, used to skip redundant rebuilds. */
      fingerprint: string;
    };

type ConfiguredRuntimeState<TStored, TSource, TRuntime> = Extract<
  BackofficeFragmentRuntimeState<TStored, TSource, TRuntime>,
  { configured: true }
>;

/**
 * Backoffice-specific layer on top of the generic Fragno Cloudflare DO host.
 *
 * This helper assumes a common pattern used by backoffice fragment DOs:
 *
 * 1. Load an admin/config record from Durable Object storage.
 * 2. Decide whether that record is complete enough to run the fragment.
 * 3. Derive the runtime input (`source`) from the stored record.
 * 4. Create/migrate a Fragno runtime with the generic `createFragmentDurableObjectHost`.
 * 5. Reuse the runtime while the derived `source` fingerprint is unchanged.
 *
 * Stored configs expose a Backoffice owner scope. When a request includes an internal `?scope=`
 * guard, `fetch(...)` rejects mismatches before forwarding to the hosted fragment.
 */
export type BackofficeDurableHookDependencies = {
  loadDurableHookQueue: typeof loadDurableHookQueue;
  loadDurableHook: typeof loadDurableHook;
  failDurableHook: typeof failDurableHook;
  createUnconfiguredDurableHookQueueResponse: typeof createUnconfiguredDurableHookQueueResponse;
};

const defaultDurableHookDependencies: BackofficeDurableHookDependencies = {
  loadDurableHookQueue,
  loadDurableHook,
  failDurableHook,
  createUnconfiguredDurableHookQueueResponse,
};

export type BackofficeOutboxItem = {
  id: string;
  type: string;
  createdAt: string;
  dispatchedAt?: string;
  attempts?: number;
  lastError?: string;
};

export type BackofficeObjectState = Pick<
  DurableObjectState,
  "id" | "storage" | "blockConcurrencyWhile"
>;

export type BackofficeFragmentDurableObjectCreateRuntimeContext<TEnv = CloudflareEnv> =
  FragmentDurableObjectHostContext<TEnv> & {
    scope: BackofficeContextScope;
  };

export type BackofficeConfiguredObjectLifecycle = {
  registerRefresh: (refresh: () => Promise<void>) => void;
  clearDurableHooks: () => Promise<void>;
};

export const noOpBackofficeConfiguredObjectLifecycle: BackofficeConfiguredObjectLifecycle = {
  registerRefresh() {},
  async clearDurableHooks() {},
};

/** Config-backed Fragment behavior without runtime-specific infrastructure. */
export type BackofficeFragmentDurableObjectDefinition<
  TStored,
  TSource,
  TRuntime,
  TOutbox extends BackofficeOutboxItem = BackofficeOutboxItem,
  TEnv = CloudflareEnv,
> = {
  /** Human-readable fragment/DO name used in logs, errors, and default messages. */
  name: string;
  /** Storage key for the persisted config. Defaults to `${name.toLowerCase()}-config`. */
  configKey?: string;
  /** Storage key for the persisted outbox. Defaults to `${name.toLowerCase()}-outbox`. */
  outboxKey?: string;
  /** Parse/validate raw storage data. Defaults to a plain cast from unknown to `TStored`. */
  parseStored?: (raw: unknown) => TStored;
  /**
   * Returns whether the stored config can produce a runtime.
   *
   * Defaults to `stored !== null`. Override for fragments that allow partial/incomplete stored
   * config, like Pi requiring both an API key and at least one harness.
   */
  isConfigured?: (stored: TStored | null) => stored is TStored;
  /**
   * Derives the runtime input from the full stored config.
   *
   * `source` is intentionally narrower than `stored`: it should contain only values that affect
   * fragment runtime construction/migration. Example: Telegram stores `scope`, `createdAt`, and
   * `updatedAt`, but only `botToken`, `webhookSecretToken`, `botUsername`, and `apiBaseUrl` are
   * needed to create the Telegram fragment. Keeping those storage-only fields out of `source` avoids
   * unnecessary rebuilds/migrations when they change.
   *
   * Defaults to identity, so `TSource` can be omitted when the whole stored config is the runtime
   * input.
   */
  toSource?: (stored: TStored) => TSource;
  /**
   * Stable fingerprint for the derived runtime input.
   *
   * If the fingerprint is unchanged, `initializeFromStored` updates `stored` but reuses the current
   * migrated runtime. Defaults to `JSON.stringify(source)`.
   */
  fingerprint?: (source: TSource, stored: TStored) => string;
  /** Builds the raw fragment or multi-fragment runtime from the derived `source`. */
  createRuntime: (
    source: TSource,
    context: BackofficeFragmentDurableObjectCreateRuntimeContext<TEnv>,
  ) => TRuntime | Promise<TRuntime>;
  /** Single-fragment runtimes can omit this; multi-fragment runtimes should provide it. */
  getMigrationFragments?: (runtime: TRuntime) => readonly AnyFragnoInstantiatedDatabaseFragment[];
  /** Override durable hook reads. Intended for tests that use lightweight fragment doubles. */
  durableHooks?: BackofficeDurableHookDependencies;
  /** Override which migrated fragments participate in durable-hook alarm processing. */
  getHookFragments?: (
    runtime: TRuntime,
    migrationFragments: readonly AnyFragnoInstantiatedDatabaseFragment[],
  ) => readonly AnyFragnoInstantiatedDatabaseFragment[];
  /** Wrap fragments inside a multi-fragment runtime so direct `callRoute`/`callServices` notify hooks. */
  hostRuntime?: (runtime: TRuntime, context: FragmentDurableObjectRuntimeHostContext) => TRuntime;
  /** Override how the persisted config's owner scope is read. Defaults to top-level `stored.scope`. */
  getStoredScope?: (stored: TStored) => BackofficeContextScope | null;
  /** Request routing table for multi-fragment runtimes. Omit for a single fragment with `handler`. */
  mounts?: readonly FragmentDurableObjectMount<TRuntime>[];
  /**
   * Minimal persisted outbox support. Items are stored separately from config and outlive it, so
   * an item written while clearing still dispatches; `stored` is null once config is cleared.
   */
  outbox?: {
    dispatch: (item: TOutbox, context: { env: TEnv; stored: TStored | null }) => Promise<void>;
    retryDelayMs?: number;
  };
};

export type BackofficeFragmentDurableObjectOptions<
  TStored,
  TSource,
  TRuntime,
  TOutbox extends BackofficeOutboxItem = BackofficeOutboxItem,
  TEnv = CloudflareEnv,
> = BackofficeFragmentDurableObjectDefinition<TStored, TSource, TRuntime, TOutbox, TEnv> & {
  /** The object state used by the fragment host. */
  state: BackofficeObjectState;
  /** Runtime-specific environment passed through to hosted fragments. */
  env: TEnv;
  configuredObjectLifecycle: BackofficeConfiguredObjectLifecycle;
  /** Receives the failures the host would otherwise only log. */
  telemetry: BackofficeHostTelemetry;
  durableHooksInstrumentation?: DurableHooksInstrumentation;
  initializationInstrumentation?: FragmentDurableObjectInitializationInstrumentation;
  /** Replaces Cloudflare alarm dispatch with a runtime-specific Fragno hook dispatcher. */
  fragmentHostOperations?: FragmentDurableObjectHostOperations<TEnv>;
};

/** Runtime controller returned to an individual backoffice Durable Object class. */
export type BackofficeFragmentDurableObject<
  TStored,
  TSource,
  TRuntime,
  TOutbox extends BackofficeOutboxItem = BackofficeOutboxItem,
> = {
  /** Load and parse the stored config from DO storage. Does not initialize the runtime. */
  loadStored: () => Promise<TStored | null>;
  /**
   * Initialize or refresh the hosted runtime from a stored config record.
   *
   * Call this inside the DO constructor's `state.blockConcurrencyWhile(...)` callback and after
   * admin config updates. The helper skips rebuild/migration when the derived source fingerprint is
   * unchanged.
   */
  initializeFromStored: (
    stored: TStored | null,
  ) => Promise<BackofficeFragmentRuntimeState<TStored, TSource, TRuntime>>;
  /** Persist a new config record, then initialize/refresh the runtime from it. */
  storeAndInitialize: (
    stored: TStored,
  ) => Promise<BackofficeFragmentRuntimeState<TStored, TSource, TRuntime>>;
  /**
   * Delete the persisted config and mark the runtime unconfigured. `finalItem` is enqueued in the
   * same storage write, so a report of the removal cannot be lost or outlive a failed clear.
   */
  clearConfig: (
    finalItem: TOutbox | null,
  ) => Promise<BackofficeFragmentRuntimeState<TStored, TSource, TRuntime>>;
  /** Return the current cached runtime state without doing storage I/O. */
  getState: () => BackofficeFragmentRuntimeState<TStored, TSource, TRuntime>;
  /** Return the configured runtime state, or `null` if this DO is not currently configured. */
  getConfigured: () => ConfiguredRuntimeState<TStored, TSource, TRuntime> | null;
  /** Return the configured runtime state, or throw when this DO is not currently configured. */
  requireConfigured: (message?: string) => ConfiguredRuntimeState<TStored, TSource, TRuntime>;
  /** Resolve the stored owner scope. */
  getStoredScope: (stored: TStored | null) => BackofficeContextScope | null;
  /** Throw if an admin update attempts to bind this DO to a different scope. */
  assertSameScope: (stored: TStored | null, scope: BackofficeContextScope) => void;
  /** Persist an outbox item and schedule alarm processing. */
  dispatch: (item: TOutbox) => Promise<void>;
  /** Process outbox first, then forward the Durable Object alarm to the current durable-hooks dispatcher. */
  alarm: () => Promise<void>;
  /** Fires the Durable Object alarm now; see `FragmentDurableObjectHost.wake`. */
  wake: () => Promise<void>;
  /** Fetch through the configured runtime/mounts, including not-configured and scope-bound checks. */
  fetch: (request: Request, context?: FragnoRequestLifecycleContext<unknown>) => Promise<Response>;
  /** Read one page of durable hooks from a selected hosted fragment. */
  getDurableHookQueue: (
    selectFragment: (
      state: ConfiguredRuntimeState<TStored, TSource, TRuntime>,
    ) => AnyFragnoInstantiatedDatabaseFragment,
    options?: DurableHookQueueOptions,
    parseOptions?: (
      options: DurableHookQueueOptions | undefined,
    ) => DurableHookQueueOptions | undefined,
  ) => Promise<DurableHookQueueResponse>;
  /** Read one durable hook from a selected hosted fragment. */
  getDurableHook: (
    selectFragment: (
      state: ConfiguredRuntimeState<TStored, TSource, TRuntime>,
    ) => AnyFragnoInstantiatedDatabaseFragment,
    hookId: string,
  ) => Promise<DurableHookQueueEntry | null>;
  /** Mark one pending or processing durable hook of a selected hosted fragment failed. */
  failDurableHook: (
    selectFragment: (
      state: ConfiguredRuntimeState<TStored, TSource, TRuntime>,
    ) => AnyFragnoInstantiatedDatabaseFragment,
    hookId: string,
  ) => Promise<DurableHookFailResult>;
};

const defaultConfigKey = (name: string) => `${name.toLowerCase()}-config`;

const defaultNotConfiguredResponse = (name: string) =>
  Response.json(
    {
      message: `${name} is not configured for this scope.`,
      code: "NOT_CONFIGURED",
    },
    { status: 400 },
  );

const defaultScopeMismatchResponse = (
  name: string,
  expectedScope: BackofficeContextScope,
  scope: BackofficeContextScope,
) =>
  Response.json(
    {
      message: `${name} Durable Object is bound to a different scope.`,
      code: "SCOPE_MISMATCH",
      expectedScope,
      scope,
    },
    { status: 409 },
  );

const invalidScopeGuardResponse = (message: string) =>
  Response.json({ message, code: "INVALID_SCOPE_GUARD" }, { status: 400 });

const readDefaultScope = (stored: unknown): BackofficeContextScope | null => {
  if (!stored || typeof stored !== "object" || !("scope" in stored)) {
    return null;
  }

  const scope = (stored as { scope?: unknown }).scope;
  return scope && typeof scope === "object" && "kind" in scope
    ? (scope as BackofficeContextScope)
    : null;
};

const scopeFromRequestGuard = (request: Request) => {
  const encodedScope = new URL(request.url).searchParams.get("scope")?.trim();
  if (!encodedScope) {
    return { ok: true as const, scope: null };
  }

  try {
    return { ok: true as const, scope: parseBackofficeScopePathSegment(encodedScope) };
  } catch {
    return { ok: false as const, response: invalidScopeGuardResponse("Invalid scope guard.") };
  }
};

export function createBackofficeFragmentDurableObject<
  TStored,
  TSource = TStored,
  TRuntime = never,
  TOutbox extends BackofficeOutboxItem = BackofficeOutboxItem,
  TEnv = CloudflareEnv,
>(
  options: BackofficeFragmentDurableObjectOptions<TStored, TSource, TRuntime, TOutbox, TEnv>,
): BackofficeFragmentDurableObject<TStored, TSource, TRuntime, TOutbox> {
  const configKey = options.configKey ?? defaultConfigKey(options.name);
  const outboxKey = options.outboxKey ?? `${options.name.toLowerCase()}-outbox`;
  const isConfigured =
    options.isConfigured ?? ((stored: TStored | null): stored is TStored => stored !== null);
  const toSource = options.toSource ?? ((stored: TStored) => stored as unknown as TSource);
  const fingerprint =
    options.fingerprint ??
    ((source: TSource) => {
      try {
        return JSON.stringify(source);
      } catch {
        return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      }
    });
  const durableHooks = options.durableHooks ?? defaultDurableHookDependencies;

  const scheduleOutboxAlarm = async (delayMs: number = 0) => {
    const now = Date.now();
    const alarmAt = now + delayMs;
    const existingAlarm = await options.state.storage.getAlarm?.();
    if (existingAlarm === undefined || existingAlarm === null || existingAlarm > alarmAt) {
      await options.state.storage.setAlarm(alarmAt);
    }
  };

  let initializingScope: BackofficeContextScope | null = null;
  const fragmentHost = createFragmentDurableObjectHost({
    name: options.name,
    state: options.state as DurableObjectState,
    env: options.env,
    createRuntime: (source: TSource, context: FragmentDurableObjectHostContext<TEnv>) => {
      if (!initializingScope) {
        throw new Error(`${options.name} runtime initialization requires a scope.`);
      }
      return options.createRuntime(source, { ...context, scope: initializingScope });
    },
    getMigrationFragments: options.getMigrationFragments,
    getHookFragments: options.getHookFragments,
    hostRuntime: options.hostRuntime,
    mounts: options.mounts,
    durableHooksInstrumentation: options.durableHooksInstrumentation,
    initializationInstrumentation: options.initializationInstrumentation,
    operations: options.fragmentHostOperations,
    onProcessError: (error: unknown) => {
      console.error(`${options.name} hook processor error`, error);
      options.telemetry.record({ kind: "host-error", stage: "hook-processor", error });
    },
    onDispatcherError: (error: unknown) => {
      console.warn(`${options.name} hook dispatcher initialization failed`, error);
      options.telemetry.record({ kind: "host-error", stage: "dispatcher", error });
    },
    onMigrationError: (error: unknown) => {
      options.telemetry.record({ kind: "host-error", stage: "migration", error });
    },
    onLostAlarm: (alarm: DurableHooksLostAlarm) => {
      options.telemetry.record({ kind: "durable-hooks-lost-alarm", alarm });
    },
  } as never) as unknown as FragmentDurableObjectHost<TSource, TRuntime>;

  let current: BackofficeFragmentRuntimeState<TStored, TSource, TRuntime> = {
    configured: false,
    stored: null,
  };
  let initializing: Promise<BackofficeFragmentRuntimeState<TStored, TSource, TRuntime>> | null =
    null;
  let initializingFingerprint: string | null = null;

  const getStoredScope = (stored: TStored | null) => {
    if (!stored) {
      return null;
    }

    return options.getStoredScope ? options.getStoredScope(stored) : readDefaultScope(stored);
  };

  const requireStoredScope = (stored: TStored) => {
    const scope = getStoredScope(stored);
    if (!scope) {
      throw new Error(`Stored ${options.name} config is missing a scope.`);
    }
    return scope;
  };

  const assertSameScope = (stored: TStored | null, scope: BackofficeContextScope) => {
    const expectedScope = getStoredScope(stored);
    if (!expectedScope || backofficeContextScopesEqual(expectedScope, scope)) {
      return;
    }

    throw new Error(`${options.name} Durable Object is already bound to a different scope.`);
  };

  const loadStored = async () => {
    const raw = await options.state.storage.get(configKey);
    if (raw === undefined || raw === null) {
      return null;
    }

    if (options.parseStored) {
      return options.parseStored(raw);
    }
    // A config stored before jurisdictions existed holds a scope without one, which named none.
    return (
      readDefaultScope(raw)
        ? { ...raw, scope: backofficeContextScopeSchema.parse((raw as { scope: unknown }).scope) }
        : raw
    ) as TStored;
  };

  const initializeFromStored = async (stored: TStored | null) => {
    if (!isConfigured(stored)) {
      current = { configured: false, stored };
      await options.configuredObjectLifecycle.clearDurableHooks();
      await ensurePendingOutboxAlarm();
      return current;
    }

    const scope = requireStoredScope(stored);

    const source = toSource(stored);
    const nextFingerprint = fingerprint(source, stored);

    if (current.configured && current.fingerprint === nextFingerprint) {
      current = { ...current, stored, source };
      await ensurePendingOutboxAlarm();
      return current;
    }

    if (initializing && initializingFingerprint === nextFingerprint) {
      return initializing;
    }

    initializingFingerprint = nextFingerprint;
    initializingScope = scope;
    initializing = fragmentHost
      .initialize(source)
      .then(async (runtime) => {
        current = {
          configured: true,
          stored,
          source,
          runtime,
          fingerprint: nextFingerprint,
        };
        await ensurePendingOutboxAlarm();
        return current;
      })
      .catch((error: unknown) => {
        console.log(`${options.name} migration failed`, { error });
        throw error;
      })
      .finally(() => {
        initializing = null;
        initializingFingerprint = null;
        initializingScope = null;
      });

    return initializing;
  };

  const getDurableHookQueue = async (
    selectFragment: (
      state: ConfiguredRuntimeState<TStored, TSource, TRuntime>,
    ) => AnyFragnoInstantiatedDatabaseFragment,
    options?: DurableHookQueueOptions,
    parseOptions?: (
      options: DurableHookQueueOptions | undefined,
    ) => DurableHookQueueOptions | undefined,
  ): Promise<DurableHookQueueResponse> => {
    if (!current.configured) {
      return durableHooks.createUnconfiguredDurableHookQueueResponse();
    }

    const queueOptions = parseOptions?.(options) ?? options;
    return await durableHooks.loadDurableHookQueue(selectFragment(current), queueOptions);
  };

  const getDurableHook = async (
    selectFragment: (
      state: ConfiguredRuntimeState<TStored, TSource, TRuntime>,
    ) => AnyFragnoInstantiatedDatabaseFragment,
    hookId: string,
  ): Promise<DurableHookQueueEntry | null> => {
    if (!current.configured) {
      return null;
    }

    return await durableHooks.loadDurableHook(selectFragment(current), hookId);
  };

  const failDurableHookOfFragment = async (
    selectFragment: (
      state: ConfiguredRuntimeState<TStored, TSource, TRuntime>,
    ) => AnyFragnoInstantiatedDatabaseFragment,
    hookId: string,
  ): Promise<DurableHookFailResult> => {
    if (!current.configured) {
      return "not_found";
    }

    return await durableHooks.failDurableHook(selectFragment(current), hookId);
  };

  const outboxItemKeyPrefix = `${outboxKey}:`;
  const getOutboxItemKey = (id: string) => `${outboxItemKeyPrefix}${id}`;

  const loadOutboxItems = async (): Promise<TOutbox[]> => {
    if (typeof options.state.storage.list !== "function") {
      return [];
    }

    return [
      ...(await options.state.storage.list<TOutbox>({ prefix: outboxItemKeyPrefix })).values(),
    ];
  };

  const ensurePendingOutboxAlarm = async () => {
    if (!options.outbox) {
      return;
    }

    const items = await loadOutboxItems();
    if (items.some((item) => !item.dispatchedAt)) {
      await scheduleOutboxAlarm(0);
    }
  };

  const processOutbox = async () => {
    if (!options.outbox) {
      return;
    }

    const stored = await loadStored();
    const items = await loadOutboxItems();
    const pending = items.filter((item) => !item.dispatchedAt);
    if (!pending.length) {
      return;
    }

    let shouldRetry = false;

    for (const item of pending) {
      try {
        await options.outbox.dispatch(item, { env: options.env, stored });
        await options.state.storage.put(getOutboxItemKey(item.id), {
          ...item,
          dispatchedAt: new Date().toISOString(),
          lastError: undefined,
        });
      } catch (error) {
        const lastError = error instanceof Error ? error.message : String(error);
        await options.state.storage.put(getOutboxItemKey(item.id), {
          ...item,
          attempts: (item.attempts ?? 0) + 1,
          lastError,
        });
        shouldRetry = true;
      }
    }

    if (shouldRetry) {
      await scheduleOutboxAlarm(options.outbox?.retryDelayMs ?? 30_000);
    }
  };

  const assertRequestScopeMatches = (request: Request) => {
    if (!current.configured) {
      return null;
    }

    const requestScope = scopeFromRequestGuard(request);
    if (!requestScope.ok) {
      return requestScope.response;
    }
    if (!requestScope.scope) {
      return null;
    }

    const expectedScope = getStoredScope(current.stored);
    if (!expectedScope || backofficeContextScopesEqual(expectedScope, requestScope.scope)) {
      return null;
    }

    return defaultScopeMismatchResponse(options.name, expectedScope, requestScope.scope);
  };

  // Node processes keep derived runtimes, not authoritative config caches. Reload at event and
  // processor-discovery boundaries; only a changed source needs serialized initialization.
  options.configuredObjectLifecycle.registerRefresh(async () => {
    const stored = await loadStored();
    if (isConfigured(stored) && current.configured) {
      const source = toSource(stored);
      if (current.fingerprint === fingerprint(source, stored)) {
        current = { ...current, stored, source };
        return;
      }
    } else if (!isConfigured(stored) && !current.configured) {
      current = { configured: false, stored };
      return;
    }
    await options.state.blockConcurrencyWhile(async () => {
      await initializeFromStored(await loadStored());
    });
  });

  return {
    loadStored,
    initializeFromStored,
    async storeAndInitialize(stored) {
      // Callers must invoke this from inside state.blockConcurrencyWhile(...), so the storage write
      // and runtime replacement are observed as one initialization/update boundary by the DO.
      await options.state.storage.put(configKey, stored);
      return await initializeFromStored(stored);
    },
    async clearConfig(finalItem) {
      // A null config reads as unconfigured; one multi-entry put is atomic in every storage backend.
      await options.state.storage.put({
        [configKey]: null,
        ...(finalItem ? { [getOutboxItemKey(finalItem.id)]: finalItem } : {}),
      });
      // Dispatched items are history; pending ones still report changes made before the clear.
      const dispatchedKeys = [
        ...(await options.state.storage.list<TOutbox>({ prefix: outboxItemKeyPrefix })),
      ].flatMap(([key, item]) => (item.dispatchedAt ? [key] : []));
      await options.state.storage.delete(dispatchedKeys);
      return await initializeFromStored(null);
    },
    getState: () => current,
    getConfigured: () => (current.configured ? current : null),
    requireConfigured(message = `${options.name} is unavailable.`) {
      if (!current.configured) {
        throw new Error(message);
      }
      return current;
    },
    getStoredScope,
    assertSameScope,
    async dispatch(item) {
      if (!options.outbox) {
        throw new Error(`${options.name} outbox is not configured.`);
      }
      const key = getOutboxItemKey(item.id);
      const existing = await options.state.storage.get<TOutbox>(key);
      if (existing) {
        if (!existing.dispatchedAt) {
          await scheduleOutboxAlarm(0);
        }
        return;
      }
      await options.state.storage.put(key, item);
      await scheduleOutboxAlarm(0);
    },
    alarm: async () => {
      await processOutbox();

      let fragmentAlarmError: unknown;

      if (current.configured) {
        try {
          await fragmentHost.alarm();
        } catch (error) {
          fragmentAlarmError = error;
        }
      }

      if (fragmentAlarmError) {
        throw fragmentAlarmError instanceof Error
          ? fragmentAlarmError
          : new Error(String(fragmentAlarmError));
      }
    },
    wake: async () => {
      await fragmentHost.wake();
    },
    async fetch(request, context) {
      if (!current.configured) {
        return defaultNotConfiguredResponse(options.name);
      }

      const scopeMismatchResponse = assertRequestScopeMatches(request);
      if (scopeMismatchResponse) {
        return scopeMismatchResponse;
      }

      return await fragmentHost.fetch(current.runtime, request, context);
    },
    getDurableHookQueue,
    getDurableHook,
    failDurableHook: failDurableHookOfFragment,
  };
}
