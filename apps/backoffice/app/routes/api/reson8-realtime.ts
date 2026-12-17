import { BACKOFFICE_API_ERROR_STATUS } from "@leyway/api/errors";
import { parseBackofficeScopePathSegment } from "@leyway/api/v0/shared/scope";

import {
  authorizeBackofficeContext,
  isCrossOriginWebSocket,
} from "@/fragno/auth/backoffice-principal.server";
import { openReson8RealtimeStream, systemStreamClock } from "@/fragno/reson8-realtime";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/reson8-realtime";

/**
 * Relays dictation in Backoffice's own pages to Reson8 for the signed-in person, billing its audio
 * to the scope's owner; apps open the API's `reson8.realtime.stream` with a ticket instead.
 */
export async function loader({ request, context, params }: Route.LoaderArgs) {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Realtime transcription is a WebSocket; request an upgrade.", {
      status: 426,
    });
  }
  let scope;
  try {
    scope = parseBackofficeScopePathSegment(params.scopeSegment);
  } catch {
    return new Response("Invalid Reson8 scope", { status: 404 });
  }
  if (isCrossOriginWebSocket(request)) {
    return new Response("Dictation opens only from Backoffice's pages.", { status: 403 });
  }
  const authorization = await authorizeBackofficeContext(request, context, scope);
  if (!authorization.ok) {
    return authorization.response;
  }
  const { runtime, kernel, ctx } = context.get(BackofficeWorkerContext);
  const stream = await openReson8RealtimeStream({
    runtime,
    kernel,
    execution: authorization.execution,
    query: new URL(request.url).searchParams,
    clock: systemStreamClock,
  });
  if (stream.kind === "refused") {
    return new Response(stream.message, { status: BACKOFFICE_API_ERROR_STATUS[stream.code] });
  }
  ctx.waitUntil(stream.finished);
  // A socket travels only with the response that accepted it, so session cookies refreshed while
  // authorizing (`authorization.headers`) are not sent; the page's next request refreshes them.
  return stream.response;
}
