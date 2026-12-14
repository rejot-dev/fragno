import type { FragmentDurableObjectHost } from "@fragno-dev/db/dispatchers/cloudflare-do/fragment-durable-object";
import { backofficeScopeJurisdiction } from "@leyway/api/v0/shared/scope";

import {
  assertBackofficeObjectAddressAllowed,
  decodeBackofficeObjectScope,
  objectScopeToContextScope,
  type BlobsCommands,
} from "@/backoffice-runtime/object-registry";
import type { BlobsR2Access } from "@/fragno/blobs-r2-buckets";
import {
  createBlobsRouteCaller,
  createBlobsServer,
  scopeStorageKeyPrefix,
  type BlobsFragment,
} from "@/fragno/blobs-server";
import {
  createUnconfiguredDurableHookQueueResponse,
  failDurableHook,
  loadDurableHook,
  loadDurableHookQueue,
  type DurableHookQueueOptions,
} from "@/fragno/durable-hooks";
import { isSuccessStatus } from "@/fragno/runtime-tools/runtime-errors";

import type { BackofficeObjectState } from "./lib/backoffice-fragment-durable-object";
import type { BackofficeObjectImplementation } from "./lib/backoffice-object-implementation";

const BLOBS_NOT_CONFIGURED = "Blobs are not configured: this deployment has no R2 bucket for them.";

/**
 * Records one scope's blobs. Their bytes live under the scope's prefix in the R2 bucket of the
 * scope's jurisdiction, which other scopes share; callers move them through presigned URLs rather
 * than through this object. Only bytes Backoffice itself produces, such as agent transcripts, pass
 * through it, with `storeBlob`.
 */
export class BlobsObject implements BlobsCommands {
  readonly #host: FragmentDurableObjectHost<void, BlobsFragment> | null;
  readonly #initialization: Promise<void>;
  // Sends `storeBlob`'s bytes to storage; null when the deployment has no buckets.
  readonly #storageFetch: typeof fetch | null;
  #fragment: BlobsFragment | null = null;

  constructor({
    state,
    implementation,
    storage,
  }: {
    state: BackofficeObjectState & Pick<DurableObjectState, "id">;
    implementation: BackofficeObjectImplementation;
    /** Null when the deployment has no R2 buckets for blobs. */
    storage: BlobsR2Access | null;
  }) {
    const objectName = state.id.name;
    const scope = objectName ? decodeBackofficeObjectScope(objectName) : null;
    if (!objectName || !scope || scope.kind === "singleton") {
      throw new Error("Blobs Durable Object requires a named, non-singleton identity.");
    }
    assertBackofficeObjectAddressAllowed({ binding: "BLOBS", scope });
    const scopeStorage = storage && {
      bucket:
        storage.buckets[backofficeScopeJurisdiction(objectScopeToContextScope(scope)) ?? "none"],
      fetch: storage.fetch,
    };
    this.#storageFetch = storage?.fetch ?? null;

    this.#host = scopeStorage
      ? implementation.createFragmentHost({
          name: "Blobs",
          createRuntime: () =>
            createBlobsServer({
              storage: scopeStorage,
              storageKeyPrefix: scopeStorageKeyPrefix(scope, objectName),
              runtime: implementation.fragmentDatabase,
            }),
          onProcessError: (error) => {
            console.error("Blobs hook processor error", error);
          },
          onDispatcherError: (error) => {
            console.warn("Blobs hook dispatcher initialization failed", error);
          },
        })
      : null;
    const host = this.#host;
    this.#initialization = host
      ? state.blockConcurrencyWhile(async () => {
          this.#fragment = await host.initialize(undefined);
        })
      : Promise.resolve();
  }

  async warm(): Promise<void> {
    await this.#initialization;
  }

  // Without buckets, Blobs queues no hooks: its queue reads as an unconfigured object's.
  async getDurableHookQueue(options?: DurableHookQueueOptions) {
    await this.#initialization;
    return this.#fragment
      ? await loadDurableHookQueue(this.#fragment, options)
      : createUnconfiguredDurableHookQueueResponse();
  }

  async getDurableHook(hookId: string) {
    await this.#initialization;
    return this.#fragment ? await loadDurableHook(this.#fragment, hookId) : null;
  }

  async failDurableHook(hookId: string) {
    await this.#initialization;
    return this.#fragment ? await failDurableHook(this.#fragment, hookId) : "not_found";
  }

  async wakeDurableHooks() {
    await this.#host?.wake();
  }

  async alarm(): Promise<void> {
    await this.#initialization;
    await this.#host?.alarm();
  }

  async storeBlob({
    key,
    contentType,
    bytes,
  }: {
    key: string;
    contentType: string;
    bytes: Uint8Array<ArrayBuffer>;
  }): Promise<"stored" | "unconfigured"> {
    await this.#initialization;
    const storageFetch = this.#storageFetch;
    if (!this.#fragment || !storageFetch) {
      return "unconfigured";
    }
    const routes = createBlobsRouteCaller(this);
    const upload = await routes("POST", "/uploads", { body: { key, contentType } });
    if (upload.type !== "json" || !isSuccessStatus(upload.status)) {
      throw new Error(`Blob ${key} could not be uploaded: ${JSON.stringify(upload)}`);
    }
    const put = await storageFetch(upload.data.url, {
      method: "PUT",
      headers: upload.data.headers,
      body: bytes,
    });
    if (!put.ok) {
      throw new Error(`Blob ${key} could not be stored: storage answered ${put.status}.`);
    }
    const completed = await routes("POST", "/uploads/:uploadId/complete", {
      pathParams: { uploadId: upload.data.uploadId },
    });
    if (completed.type !== "json" || !isSuccessStatus(completed.status)) {
      throw new Error(`Blob ${key} could not be completed: ${JSON.stringify(completed)}`);
    }
    return "stored";
  }

  async fetch(request: Request): Promise<Response> {
    await this.#initialization;
    if (!this.#host || !this.#fragment) {
      return Response.json(
        { message: BLOBS_NOT_CONFIGURED, code: "NOT_CONFIGURED" },
        { status: 400 },
      );
    }
    return await this.#host.fetch(this.#fragment, request);
  }
}
