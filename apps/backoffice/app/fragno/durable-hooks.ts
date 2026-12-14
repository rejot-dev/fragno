import {
  getDurableHooksService,
  type AnyFragnoInstantiatedDatabaseFragment,
  type DurableHookRecord,
  type DurableHookStatus,
} from "@fragno-dev/db/durable-hooks";
import type { FragnoId } from "@fragno-dev/db/schema";

/** A hook as its queue lists it: without its payload, which can be large. */
export type DurableHookSummary = {
  id: string;
  hookName: string;
  status: DurableHookStatus;
  attempts: number;
  maxAttempts: number;
  lastAttemptAt: string | null;
  nextRetryAt: string | null;
  createdAt: string | null;
  error: string | null;
};

export type DurableHookQueueEntry = DurableHookSummary & { payload: DurableHookPayload };

export type DurableHookQueueResponse = {
  configured: boolean;
  hooksEnabled: boolean;
  namespace: string | null;
  items: DurableHookSummary[];
  cursor?: string;
  hasNextPage: boolean;
};

export type DurableHookPayload = Rpc.Serializable<unknown>;

export type DurableHookQueueOptions = {
  cursor?: string;
  pageSize?: number;
  /** Lists only hooks of this status; a cursor continues only the listing it came from. */
  status?: DurableHookStatus;
};

/**
 * What marking a hook failed did: only a pending or processing hook fails. `not_found` also covers
 * a hook of another namespace.
 */
export type DurableHookFailResult = "failed" | "not_active" | "not_found";

/** The reason a hook an administrator stopped shows in its queue. */
export const FAILED_BY_ADMINISTRATOR_ERROR = "Marked failed by an administrator.";

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

const resolvePageSize = (pageSize?: number) => {
  if (typeof pageSize !== "number" || !Number.isFinite(pageSize) || !Number.isInteger(pageSize)) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(MAX_PAGE_SIZE, Math.max(1, pageSize));
};

const summarizeHookRecord = (record: Omit<DurableHookRecord, "payload">): DurableHookSummary => ({
  id: String(record.id),
  hookName: record.hookName,
  status: record.status,
  attempts: record.attempts,
  maxAttempts: record.maxAttempts,
  lastAttemptAt: record.lastAttemptAt ? record.lastAttemptAt.toISOString() : null,
  nextRetryAt: record.nextRetryAt ? record.nextRetryAt.toISOString() : null,
  createdAt: record.createdAt ? record.createdAt.toISOString() : null,
  error: record.error ?? null,
});

/** Reads one cursor page from a configured fragment's durable hook queue. */
export async function loadDurableHookQueue(
  fragment: AnyFragnoInstantiatedDatabaseFragment,
  options: DurableHookQueueOptions = {},
): Promise<DurableHookQueueResponse> {
  const { hookService, hooksEnabled, namespace } = getDurableHooksService(fragment);

  if (!hooksEnabled) {
    return {
      configured: true,
      hooksEnabled: false,
      namespace,
      items: [],
      cursor: undefined,
      hasNextPage: false,
    };
  }

  const pageOptions = { cursor: options.cursor, pageSize: resolvePageSize(options.pageSize) };
  const { status } = options;
  const page = await fragment.inContext(async function () {
    return await this.handlerTx()
      .withServiceCalls(
        () =>
          [
            status
              ? hookService.getHooksByStatusPage(namespace, status, pageOptions)
              : hookService.getHooksByNamespacePage(namespace, pageOptions),
          ] as const,
      )
      .transform(({ serviceResult: [result] }) => result)
      .execute();
  });

  return {
    configured: true,
    hooksEnabled: true,
    namespace,
    items: page.items.map(summarizeHookRecord),
    cursor: page.cursor?.encode(),
    hasNextPage: page.hasNextPage,
  };
}

/** Reads one durable hook only when it belongs to the configured fragment namespace. */
export async function loadDurableHook(
  fragment: AnyFragnoInstantiatedDatabaseFragment,
  hookId: string,
): Promise<DurableHookQueueEntry | null> {
  const { hookService, hooksEnabled, namespace } = getDurableHooksService(fragment);

  if (!hooksEnabled) {
    return null;
  }

  const record = await fragment.inContext(async function () {
    return await this.handlerTx()
      .withServiceCalls(() => [hookService.getHookById(hookId as unknown as FragnoId)] as const)
      .transform(({ serviceResult: [result] }) => result)
      .execute();
  });

  if (!record || record.namespace !== namespace) {
    return null;
  }

  return { ...summarizeHookRecord(record), payload: record.payload as DurableHookPayload };
}

/**
 * Stops a pending or processing hook for good, so it is not claimed again. The hook's own failure
 * handling does not run, and an attempt still running loses its outcome.
 */
export async function failDurableHook(
  fragment: AnyFragnoInstantiatedDatabaseFragment,
  hookId: string,
): Promise<DurableHookFailResult> {
  const { hookService, hooksEnabled, namespace } = getDurableHooksService(fragment);

  if (!hooksEnabled) {
    return "not_found";
  }

  return await fragment.inContext(async function () {
    return await this.handlerTx()
      .withServiceCalls(
        () => [hookService.failHook(namespace, hookId, FAILED_BY_ADMINISTRATOR_ERROR)] as const,
      )
      .transform(({ serviceResult: [result] }) => result)
      .execute();
  });
}

/** Builds the finite durable hook queue response for an unconfigured object. */
export function createUnconfiguredDurableHookQueueResponse(): DurableHookQueueResponse {
  return {
    configured: false,
    hooksEnabled: false,
    namespace: null,
    items: [],
    cursor: undefined,
    hasNextPage: false,
  };
}
