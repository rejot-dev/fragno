import { parseBackofficeScopePathSegment } from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import { removeBackofficeInternalContextHeader } from "@/backoffice-runtime/internal-object-request";
import {
  appendBackofficeScopeQuery,
  PROJECT_CONNECTOR_INTERNAL_PREFIX,
} from "@/fragno/scoped-public-fragment-routes";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/connector-webhook";

/**
 * OOMOL has one webhook per project, so every person's deliveries arrive here. The unverified body
 * only chooses the object: `externalUserId` is the account owner's scope segment. The object's
 * Fragment checks the signature over the body passed on unchanged, so a forged owner reaches a
 * scope that refuses it.
 */
export async function action({ request, context }: Route.ActionArgs) {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }
  const body = await request.text();
  const scope = deliveryScope(body);
  // Retrying cannot fix a delivery naming no person, so it is acknowledged and dropped.
  if (!scope) {
    console.warn("Connector webhook delivery names no user scope");
    return Response.json({ recorded: false });
  }
  const url = new URL(request.url);
  url.pathname = `${PROJECT_CONNECTOR_INTERNAL_PREFIX}/trigger-events`;
  url.search = "";
  appendBackofficeScopeQuery(url, scope);
  const forwarded = removeBackofficeInternalContextHeader(
    new Request(url.toString(), { method: "POST", headers: request.headers, body }),
  );
  const response = await context
    .get(BackofficeWorkerContext)
    .runtime.objects.projectConnector.for(scope)
    .http.fetch(forwarded);
  return new Response(response.body, response);
}

function deliveryScope(body: string) {
  try {
    const envelope = z
      .object({ data: z.object({ externalUserId: z.string().min(1) }) })
      .safeParse(JSON.parse(body));
    if (!envelope.success) {
      return null;
    }
    const scope = parseBackofficeScopePathSegment(envelope.data.data.externalUserId);
    return scope.kind === "user" ? scope : null;
  } catch {
    return null;
  }
}
