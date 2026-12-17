import type { BackofficeApi, BackofficeApiImplementation } from "@leyway/api/api";
import { createOpenApiDocument } from "@leyway/api/openapi";
import { backofficeApiV0 } from "@leyway/api/v0";
import {
  BACKOFFICE_ALLOCATION_HEADER,
  type BackofficeAllocationRequest,
  backofficeAllocationRequestSchema,
} from "@leyway/api/v0/shared/allocation";
import { piAgentNameSchema } from "@leyway/api/v0/shared/pi-agent-name";
import {
  type BackofficeContextScope,
  backofficeContextScopesEqual,
  backofficeScopeContains,
  parseBackofficeScopePathSegment,
} from "@leyway/api/v0/shared/scope";
import { Hono } from "hono";
import { z } from "zod";

import {
  type BackofficeDeferredExecution,
  type BackofficeExecutionContext,
} from "@/backoffice-runtime/context";
import {
  BackofficeKernel,
  isBackofficeForbiddenError,
  type BackofficeKernelAction,
} from "@/backoffice-runtime/kernel";
import { BackofficeOperationError } from "@/backoffice-runtime/operation-error";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import {
  createInstalledAppExecution,
  installedAppEventSource,
  mayReachMemberWorkspace,
} from "@/fragno/app-installations/authority";
import { appInstallationTargetScope } from "@/fragno/app-installations/contracts";
import { createBackofficeExecutionForPrincipal } from "@/fragno/auth/backoffice-principal.server";
import {
  BACKOFFICE_AUTH_ERROR_HEADER,
  BACKOFFICE_TOKEN_EXPIRED_CODE,
} from "@/fragno/auth/contracts";
import {
  LEYWAY_MCP_PATH,
  LEYWAY_MCP_RESOURCE_METADATA_PATH,
  LEYWAY_OAUTH_SERVER_METADATA_PATH,
} from "@/fragno/auth/mcp-oauth";
import {
  ACCESS_TOKEN_AUDIENCE,
  type JwtVerificationResult,
  verifyBackofficeApiCredential,
  verifyPiAgentWatchTicket,
  verifyReson8RealtimeTicket,
} from "@/fragno/auth/token-lifecycle";
import { piAgentViewSocketRequest } from "@/fragno/pi/agent/pi-agent-contract";
import { openReson8RealtimeStream, systemStreamClock } from "@/fragno/reson8-realtime";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";
import type { BackofficeToolContext } from "@/fragno/runtime-tools/runtime-tools";
import { createBackofficeToolContext } from "@/fragno/runtime-tools/tool-context";
import { principalFromBackofficeJwt } from "@/worker-runtime/request-state.server";

import { apiError } from "./api-error";
import { backofficeProvisioningRouter } from "./provisioning-router";
import { backofficePublishingRouter } from "./publishing-router";
import { createRuntimeToolHandlers } from "./runtime-tool-handlers";
import { backofficeApiV0Adapters } from "./v0-adapters";

/**
 * The kernel of one operation, which notes when any of its checks first passes. An operation runs
 * nothing before its first check passes: its tool is checked before it executes, and what it does
 * after is checked again, through this kernel or in the objects it calls.
 */
class OperationKernel extends BackofficeKernel {
  passed = false;

  override async assertAuthorized(action: BackofficeKernelAction): Promise<void> {
    await super.assertAuthorized(action);
    this.passed = true;
  }

  override async assertAuthorizedAll(
    input: Parameters<BackofficeKernel["assertAuthorizedAll"]>[0],
  ): Promise<void> {
    await super.assertAuthorizedAll(input);
    this.passed = true;
  }

  override async assertUnnarrowed(execution: BackofficeExecutionContext): Promise<void> {
    await super.assertUnnarrowed(execution);
    this.passed = true;
  }

  override async invoke<T>(
    action: BackofficeKernelAction & { execute: () => Promise<T> },
  ): Promise<T> {
    return await super.invoke({
      ...action,
      execute: async () => {
        this.passed = true;
        return await action.execute();
      },
    });
  }
}

/** Per-request services; both hosts create them before dispatching here. */
type BackofficeApiBindings = { runtime: BackofficeRuntimeServices; kernel: BackofficeKernel };

/**
 * Turns a bearer credential into an execution for the requested scope. User credentials act with
 * the user's live permissions; installed-app credentials act through the installation, whose
 * activation, grants, and approved resources the kernel checks live on every operation, and emit
 * events only under the app's own source.
 */
async function authorizeApiRequest(
  request: Request,
  scope: BackofficeContextScope,
  runtime: BackofficeRuntimeServices,
): Promise<
  | {
      ok: true;
      execution: BackofficeExecutionContext;
      emittedEventSource: string | undefined;
    }
  | { ok: false; response: Response }
> {
  const authorization = request.headers.get("authorization");
  const bearer = authorization ? /^Bearer\s+([^\s]+)$/iu.exec(authorization.trim()) : null;
  if (!bearer?.[1]) {
    return {
      ok: false,
      response: apiError("authentication_failed", "A bearer credential is required."),
    };
  }
  const verification = await verifyBackofficeApiCredential(
    bearer[1],
    request.url,
    runtime.objects.auth.singleton().http,
  );
  if (!verification.ok) {
    return {
      ok: false,
      response:
        verification.reason === "expired"
          ? apiError("authentication_failed", "The credential has expired.", {
              [BACKOFFICE_AUTH_ERROR_HEADER]: BACKOFFICE_TOKEN_EXPIRED_CODE,
            })
          : apiError("authentication_failed", "The credential is invalid."),
    };
  }

  const credential = verification.payload;
  const allocation = requestAllocation(request);
  if (allocation instanceof Response) {
    return { ok: false, response: allocation };
  }
  if (credential.aud === ACCESS_TOKEN_AUDIENCE) {
    if (allocation !== null) {
      return {
        ok: false,
        response: apiError(
          "invalid_request",
          `Only installed apps allocate their requests' work with ${BACKOFFICE_ALLOCATION_HEADER}.`,
        ),
      };
    }
    try {
      return {
        ok: true,
        execution: await createBackofficeExecutionForPrincipal(
          principalFromBackofficeJwt(credential, "bearer"),
          scope,
          runtime.objects.auth.singleton().commands,
        ),
        emittedEventSource: undefined,
      };
    } catch (error) {
      if (isBackofficeForbiddenError(error)) {
        return { ok: false, response: apiError("forbidden", error.message) };
      }
      throw error;
    }
  }
  const target = appInstallationTargetScope(scope);
  if (!target) {
    return {
      ok: false,
      response: apiError("forbidden", "The credential does not permit this scope."),
    };
  }
  const actors = {
    actor: credential.actor,
    installation: credential.installation,
    allocation,
  };
  if (backofficeScopeContains(credential.scopeRestriction, target)) {
    return {
      ok: true,
      execution: createInstalledAppExecution({ scope: target, ...actors }),
      emittedEventSource: installedAppEventSource(credential.installation.appId),
    };
  }
  // Beyond its credential's scope, an app acting for a member reaches only the member's personal
  // workspace, still restricted to the credential's scope, so the kernel checks every call there.
  const memberWorkspace = {
    ...createInstalledAppExecution({ scope: credential.scopeRestriction, ...actors }),
    scope: target,
  };
  if (!mayReachMemberWorkspace(memberWorkspace, target)) {
    return {
      ok: false,
      response: apiError("forbidden", "The credential does not permit this scope."),
    };
  }
  return {
    ok: true,
    execution: memberWorkspace,
    emittedEventSource: installedAppEventSource(credential.installation.appId),
  };
}

/**
 * Turns a socket's ticket into the execution that asked for it, when it opens this socket and its
 * browser connects from an origin the ticket allows. `misdirected` says why a ticket opens another
 * socket, or null; `issuedBy` names the operation that issues new ones.
 */
function authorizeSocketTicket<
  TPayload extends { execution: BackofficeDeferredExecution; origins: string[] },
>(
  request: Request,
  verification: JwtVerificationResult<TPayload>,
  { issuedBy, misdirected }: { issuedBy: string; misdirected: (ticket: TPayload) => string | null },
): { ok: true; execution: BackofficeExecutionContext } | { ok: false; response: Response } {
  if (!verification.ok) {
    return {
      ok: false,
      response: apiError(
        "authentication_failed",
        verification.reason === "expired"
          ? `The ticket has expired; ask ${issuedBy} for a new one.`
          : "The ticket is invalid.",
      ),
    };
  }
  const refusal = misdirected(verification.payload);
  if (refusal !== null) {
    return { ok: false, response: apiError("forbidden", refusal) };
  }
  // Servers send no origin; a browser elsewhere than the app's own pages is refused.
  const origin = request.headers.get("origin");
  if (origin !== null && !verification.payload.origins.includes(origin)) {
    return {
      ok: false,
      response: apiError("forbidden", `The ticket does not open the socket from ${origin}.`),
    };
  }
  return { ok: true, execution: verification.payload.execution };
}

/** What an installed app allocates its request's work to, if it says. */
function requestAllocation(request: Request): BackofficeAllocationRequest | null | Response {
  const header = request.headers.get(BACKOFFICE_ALLOCATION_HEADER);
  if (header === null) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(header);
  } catch {
    return apiError("invalid_request", `${BACKOFFICE_ALLOCATION_HEADER} must be JSON.`);
  }
  const parsed = backofficeAllocationRequestSchema.safeParse(value);
  return parsed.success
    ? parsed.data
    : apiError(
        "invalid_request",
        `${BACKOFFICE_ALLOCATION_HEADER} is invalid: ${z.prettifyError(parsed.error)}`,
      );
}

/** The scope a `/scopes/<scope>/<name>` request names. */
function requestScope(path: string): BackofficeContextScope | Response {
  try {
    // Hono decodes path parameters, but scope ids are URI-encoded inside the segment.
    return parseBackofficeScopePathSegment(path.split("/").at(-2) ?? "");
  } catch (error) {
    return apiError(
      "invalid_request",
      error instanceof Error ? error.message : "The scope is invalid.",
    );
  }
}

function createVersionRouter<TApi extends BackofficeApi>(
  api: TApi,
  handlers: BackofficeApiImplementation<TApi, BackofficeToolContext>,
) {
  const router = new Hono<{ Bindings: BackofficeApiBindings }>();

  router.get("/openapi.json", (c) =>
    c.json(createOpenApiDocument(api, { serverUrl: new URL(c.req.url).origin })),
  );

  // A WebSocket rather than an operation, which neither operations nor OpenAPI describe. The agent
  // serves it, after its manager checks `pi.read` for the execution of the credential, or of the
  // ticket a browser, which cannot send the credential, opens it with.
  router.get("/scopes/:scope/pi.agent.watch", async (c) => {
    if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
      return apiError("invalid_request", "pi.agent.watch is a WebSocket; request an upgrade.");
    }
    const scope = requestScope(c.req.path);
    if (scope instanceof Response) {
      return scope;
    }
    const agentName = piAgentNameSchema.safeParse(c.req.query("agentName"));
    if (!agentName.success) {
      return apiError("invalid_request", z.prettifyError(agentName.error));
    }
    const { runtime } = c.env;
    const agent = { scope, agentName: agentName.data };
    const ticket = c.req.query("ticket");
    const authorization =
      ticket === undefined
        ? await authorizeApiRequest(c.req.raw, scope, runtime)
        : authorizeSocketTicket(
            c.req.raw,
            await verifyPiAgentWatchTicket(
              ticket,
              c.req.url,
              runtime.objects.auth.singleton().http,
            ),
            {
              issuedBy: "pi.agent.watchTicket",
              misdirected: ({ execution, agentName }) =>
                backofficeContextScopesEqual(execution.scope, agent.scope) &&
                agentName === agent.agentName
                  ? null
                  : "The ticket opens another agent's socket.",
            },
          );
    if (!authorization.ok) {
      return authorization.response;
    }
    return await runtime.objects.piAgent(agent).fetchAuthorized(piAgentViewSocketRequest(agent), {
      execution: authorization.execution,
      propagationContext: null,
    });
  });

  // A WebSocket that relays Reson8's realtime transcription and bills its audio as it streams; see
  // `reson8.realtime.ticket`.
  router.get("/scopes/:scope/reson8.realtime.stream", async (c) => {
    if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
      return apiError(
        "invalid_request",
        "reson8.realtime.stream is a WebSocket; request an upgrade.",
      );
    }
    const scope = requestScope(c.req.path);
    if (scope instanceof Response) {
      return scope;
    }
    const { runtime, kernel } = c.env;
    const url = new URL(c.req.url);
    const ticket = url.searchParams.get("ticket");
    url.searchParams.delete("ticket");
    const authorization =
      ticket === null
        ? await authorizeApiRequest(c.req.raw, scope, runtime)
        : authorizeSocketTicket(
            c.req.raw,
            await verifyReson8RealtimeTicket(
              ticket,
              c.req.url,
              runtime.objects.auth.singleton().http,
            ),
            {
              issuedBy: "reson8.realtime.ticket",
              misdirected: ({ execution }) =>
                backofficeContextScopesEqual(execution.scope, scope)
                  ? null
                  : "The ticket opens a stream in another scope.",
            },
          );
    if (!authorization.ok) {
      return authorization.response;
    }
    const stream = await openReson8RealtimeStream({
      runtime,
      kernel,
      execution: authorization.execution,
      query: url.searchParams,
      clock: systemStreamClock,
    });
    if (stream.kind === "refused") {
      return apiError(stream.code, stream.message);
    }
    c.executionCtx.waitUntil(stream.finished);
    return stream.response;
  });

  router.post("/scopes/:scope/:operationId", async (c) => {
    const operationId = c.req.param("operationId");
    if (!Object.hasOwn(api.operations, operationId)) {
      return apiError("not_found", `Unknown operation '${operationId}'.`);
    }
    const operation = api.operations[operationId];

    const scope = requestScope(c.req.path);
    if (scope instanceof Response) {
      return scope;
    }
    const { runtime } = c.env;
    const authorization = await authorizeApiRequest(c.req.raw, scope, runtime);
    if (!authorization.ok) {
      return authorization.response;
    }

    let input: unknown;
    if (operation.input.def.type !== "void") {
      const body: unknown = await c.req.json().catch(() => undefined);
      const parsed = operation.input.safeParse(body);
      if (!parsed.success) {
        return apiError(
          "invalid_request",
          body === undefined ? "The body must be JSON." : z.prettifyError(parsed.error),
        );
      }
      input = parsed.data;
    }

    // The handler was matched to this operation, and `input` was parsed by its schema.
    const handle = handlers[operationId] as (
      input: unknown,
      context: BackofficeToolContext,
    ) => Promise<unknown>;
    const kernel = new OperationKernel(runtime);
    let output: unknown;
    try {
      output = await handle(
        input,
        createBackofficeToolContext(
          createRouteBackedRuntimeContext({
            emitter: { kind: "caller" },
            runtime,
            kernel,
            execution: authorization.execution,
            emittedEventSource: authorization.emittedEventSource,
          }),
        ),
      );
    } catch (error) {
      // Kernel denials can cross object RPC, which keeps their name but not their class.
      if (isBackofficeForbiddenError(error)) {
        // An installed app's credential from an installation no longer active, denied before any
        // check passed, ran nothing: answered as a rejected credential, so the app renews it and
        // sends the call again. Denied after one passed, as when the app was installed again
        // midway, part of the operation may have run, and sending it again could repeat that.
        return error.reason === "installation-inactive" && !kernel.passed
          ? apiError("authentication_failed", error.message)
          : apiError("forbidden", error.message);
      }
      if (error instanceof BackofficeOperationError) {
        return apiError(error.kind, error.message);
      }
      // Untyped failures still carry user-facing messages, as in Bash and Codemode.
      return apiError(
        "operation_failed",
        error instanceof Error ? error.message : "The operation failed.",
      );
    }
    // Output that breaks the contract is a server bug, not a caller error.
    const response = operation.output.parse(output);
    return operation.output.def.type === "void"
      ? c.body(null, 204, { "cache-control": "no-store" })
      : c.json(response, 200, { "cache-control": "no-store" });
  });

  return router;
}

export const backofficeApiRouter = new Hono<{ Bindings: BackofficeApiBindings }>()
  // Auth's OAuth provider serves both discovery documents.
  .get(LEYWAY_MCP_RESOURCE_METADATA_PATH, (c) =>
    c.env.runtime.objects.auth.singleton().http.fetch(c.req.raw),
  )
  .get(LEYWAY_OAUTH_SERVER_METADATA_PATH, (c) =>
    c.env.runtime.objects.auth.singleton().http.fetch(c.req.raw),
  )
  .all(LEYWAY_MCP_PATH, async (c) => {
    const { serveLeywayMcp } = await import("./leyway-mcp");
    return await serveLeywayMcp(c.req.raw, c.env);
  })
  .route(`/api/${backofficeApiV0.version}/provisioning`, backofficeProvisioningRouter)
  .route(`/api/${backofficeApiV0.version}/publishing`, backofficePublishingRouter)
  .route(
    `/api/${backofficeApiV0.version}`,
    createVersionRouter(
      backofficeApiV0,
      createRuntimeToolHandlers(backofficeApiV0, backofficeApiV0Adapters),
    ),
  )
  .notFound(() => apiError("not_found", "Not found."));
