import { z } from "zod";

import { backofficeApiErrorSchema, type BackofficeApiErrorCode } from "../errors";
import { backofficeApiV0 } from "./api";
import {
  backofficeProvisioningOperations,
  type BackofficeProvisioningOperationId,
} from "./provisioning";
import { backofficePublishingOperations, type BackofficePublishingOperationId } from "./publishing";
import {
  BACKOFFICE_ALLOCATION_HEADER,
  type BackofficeAllocationRequest,
} from "./shared/allocation";
import { backofficeScopePathSegment, type BackofficeContextScope } from "./shared/scope";

type Operations = typeof backofficeApiV0.operations;
type OperationId = keyof Operations;

/** Operations whose input is `z.void()` are called without an input argument. */
type OperationInputArgs<TId extends OperationId> = Operations[TId]["input"] extends z.ZodVoid
  ? []
  : [input: z.input<Operations[TId]["input"]>];

export type BackofficeApiClient = {
  /** Runs one operation in `scope`, returning its output parsed by the operation's schema. */
  call<TId extends OperationId>(
    scope: BackofficeContextScope,
    operationId: TId,
    ...input: OperationInputArgs<TId>
  ): Promise<z.output<Operations[TId]["output"]>>;
  /**
   * A client whose calls allocate their work to `allocation`: everything they start, and its usage,
   * is for that customer and task. Only installed apps allocate.
   */
  allocate(allocation: BackofficeAllocationRequest): BackofficeApiClient;
};

/**
 * Backoffice answered with an error. `code` is null when the response was not an API error, e.g.
 * a server failure or an intermediary's response, so the operation's outcome is unknown.
 */
export class BackofficeApiRequestError extends Error {
  readonly status: number;
  readonly code: BackofficeApiErrorCode | null;

  constructor(status: number, code: BackofficeApiErrorCode | null, message: string) {
    super(message);
    this.name = "BackofficeApiRequestError";
    this.status = status;
    this.code = code;
  }
}

/** The request never got a response, e.g. a network failure, so the operation's outcome is unknown. */
export class BackofficeApiUnreachableError extends Error {
  constructor(cause: unknown) {
    super("Backoffice could not be reached.", { cause });
    this.name = "BackofficeApiUnreachableError";
  }
}

async function requestErrorFromResponse(response: Response): Promise<BackofficeApiRequestError> {
  const body = backofficeApiErrorSchema.safeParse(await response.json().catch(() => null));
  return body.success
    ? new BackofficeApiRequestError(response.status, body.data.error.code, body.data.error.message)
    : new BackofficeApiRequestError(
        response.status,
        null,
        `Backoffice responded with HTTP ${response.status}.`,
      );
}

/**
 * Calls the v0 API at `origin` with one bearer credential. Network failures reject with
 * `BackofficeApiUnreachableError`, and error responses with `BackofficeApiRequestError`. Anything
 * else, such as a success body that does not match this contract, is a bug and rejects as is.
 */
export function createBackofficeApiClient({
  origin,
  accessToken,
  fetch,
}: {
  origin: string;
  accessToken: string;
  fetch: typeof globalThis.fetch;
}): BackofficeApiClient {
  return allocatedBackofficeApiClient({ origin, accessToken, fetch }, null);
}

function allocatedBackofficeApiClient(
  connection: { origin: string; accessToken: string; fetch: typeof globalThis.fetch },
  allocation: BackofficeAllocationRequest | null,
): BackofficeApiClient {
  const { origin, accessToken, fetch } = connection;
  const headers: Record<string, string> = {
    authorization: `Bearer ${accessToken}`,
    ...(allocation === null ? {} : { [BACKOFFICE_ALLOCATION_HEADER]: JSON.stringify(allocation) }),
  };
  return {
    allocate: (next) => allocatedBackofficeApiClient(connection, next),
    async call(scope, operationId, ...input) {
      const url = new URL(
        `/api/${backofficeApiV0.version}/scopes/${backofficeScopePathSegment(scope)}/${operationId}`,
        origin,
      );
      let response: Response;
      try {
        response = await fetch(
          url,
          input.length === 0
            ? { method: "POST", headers }
            : {
                method: "POST",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify(input[0]),
              },
        );
      } catch (error) {
        throw new BackofficeApiUnreachableError(error);
      }
      if (!response.ok) {
        throw await requestErrorFromResponse(response);
      }
      // TypeScript cannot relate an indexed schema's result to `TId`; it is that operation's output.
      return backofficeApiV0.operations[operationId].output.parse(
        response.status === 204 ? undefined : await response.json(),
      ) as z.output<Operations[typeof operationId]["output"]>;
    },
  };
}
type ProvisioningOperations = typeof backofficeProvisioningOperations;

export type BackofficeProvisioningClient = {
  /** Runs one provisioning operation, returning its output parsed by the operation's schema. */
  call<TId extends BackofficeProvisioningOperationId>(
    operationId: TId,
    input: z.input<ProvisioningOperations[TId]["input"]>,
  ): Promise<z.output<ProvisioningOperations[TId]["output"]>>;
};

/**
 * Calls the provisioning API at `origin` with a first-party app's client-credentials token. Fails
 * like `createBackofficeApiClient`; every operation is idempotent, so a call whose outcome is
 * unknown can be repeated.
 */
export function createBackofficeProvisioningClient({
  origin,
  accessToken,
  fetch,
}: {
  origin: string;
  accessToken: string;
  fetch: typeof globalThis.fetch;
}): BackofficeProvisioningClient {
  return {
    async call(operationId, input) {
      const url = new URL(`/api/${backofficeApiV0.version}/provisioning/${operationId}`, origin);
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
          body: JSON.stringify(input),
        });
      } catch (error) {
        throw new BackofficeApiUnreachableError(error);
      }
      if (!response.ok) {
        throw await requestErrorFromResponse(response);
      }
      // TypeScript cannot relate an indexed schema's result to `TId`; it is that operation's output.
      return backofficeProvisioningOperations[operationId].output.parse(
        await response.json(),
      ) as z.output<ProvisioningOperations[typeof operationId]["output"]>;
    },
  };
}

type PublishingOperations = typeof backofficePublishingOperations;

export type BackofficePublishingClient = {
  /** Runs one publishing operation, returning its output parsed by the operation's schema. */
  call<TId extends BackofficePublishingOperationId>(
    operationId: TId,
    input: z.input<PublishingOperations[TId]["input"]>,
  ): Promise<z.output<PublishingOperations[TId]["output"]>>;
};

/**
 * Calls the publishing API at `origin` for the app `appSlug`, as one of its trusted publishers.
 * `credential` returns the identity token to send, asked for again on every call, since CI identity
 * tokens expire within minutes. Fails like `createBackofficeApiClient`; every operation is
 * idempotent, so a call whose outcome is unknown can be repeated.
 */
export function createBackofficePublishingClient({
  origin,
  appSlug,
  credential,
  fetch,
}: {
  origin: string;
  appSlug: string;
  credential: () => Promise<string>;
  fetch: typeof globalThis.fetch;
}): BackofficePublishingClient {
  return {
    async call(operationId, input) {
      const url = new URL(
        `/api/${backofficeApiV0.version}/publishing/${encodeURIComponent(appSlug)}/${operationId}`,
        origin,
      );
      const token = await credential();
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(input),
        });
      } catch (error) {
        throw new BackofficeApiUnreachableError(error);
      }
      if (!response.ok) {
        throw await requestErrorFromResponse(response);
      }
      // TypeScript cannot relate an indexed schema's result to `TId`; it is that operation's output.
      return backofficePublishingOperations[operationId].output.parse(
        await response.json(),
      ) as z.output<PublishingOperations[typeof operationId]["output"]>;
    },
  };
}

/**
 * A publishing credential for a GitHub Actions job granted `id-token: write`: each call asks GitHub
 * for a new identity token whose audience is the origin of `audience`, a Leyway URL, as Leyway
 * verifies it. Pass the job's `ACTIONS_ID_TOKEN_REQUEST_URL` and `ACTIONS_ID_TOKEN_REQUEST_TOKEN`.
 */
export function githubActionsIdTokenCredential({
  audience,
  requestUrl,
  requestToken,
  fetch,
}: {
  audience: string;
  requestUrl: string;
  requestToken: string;
  fetch: typeof globalThis.fetch;
}): () => Promise<string> {
  return async () => {
    const url = new URL(requestUrl);
    url.searchParams.set("audience", new URL(audience).origin);
    const response = await fetch(url, { headers: { authorization: `Bearer ${requestToken}` } });
    if (!response.ok) {
      throw new Error(`GitHub Actions refused an identity token with HTTP ${response.status}.`);
    }
    return z.object({ value: z.string().min(1) }).parse(await response.json()).value;
  };
}
