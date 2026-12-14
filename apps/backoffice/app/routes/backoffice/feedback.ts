import { backofficeApiV0 } from "@leyway/api/v0";
import { parseBackofficeScopePathSegment } from "@leyway/api/v0/shared/scope";
import { data } from "react-router";

import { authorizeBackofficeContext } from "@/fragno/auth/backoffice-principal.server";
import { reportFeedbackTool } from "@/fragno/runtime-tools/families/feedback";
import { createRouteBackedRuntimeContext } from "@/fragno/runtime-tools/route-backed-runtime-context";
import { executeBackofficeRuntimeTool } from "@/fragno/runtime-tools/runtime-tools";
import { createBackofficeToolContext } from "@/fragno/runtime-tools/tool-context";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/feedback";

/**
 * Sends what a person writes in the sidebar's feedback dialog as their feedback, reported in the
 * scope they were in. Mounted outside the Backoffice layout: sending feedback is not opening a
 * page of that scope.
 */
export async function action({ request, context, params }: Route.ActionArgs) {
  let scope;
  try {
    scope = parseBackofficeScopePathSegment(params.scopeSegment);
  } catch {
    return new Response(null, { status: 404 });
  }
  const authorization = await authorizeBackofficeContext(request, context, scope);
  if (!authorization.ok) {
    return authorization.response;
  }
  // The tool's own input schema, so a message it would refuse is the caller's error, not ours.
  const input = backofficeApiV0.operations["feedback.report"].input.safeParse({
    message: (await request.formData()).get("message"),
    tags: [],
  });
  if (!input.success) {
    return data({ sent: false }, { status: 400, headers: authorization.headers });
  }
  const { runtime, kernel } = context.get(BackofficeWorkerContext);
  const toolContext = createBackofficeToolContext(
    createRouteBackedRuntimeContext({
      emitter: { kind: "caller" },
      runtime,
      kernel,
      execution: authorization.execution,
    }),
  );
  try {
    await executeBackofficeRuntimeTool(reportFeedbackTool, input.data, toolContext);
  } catch (error) {
    // A thrown action error would replace the page the dialog is over with its error boundary.
    console.error("Feedback could not be sent.", error);
    return data({ sent: false }, { status: 500, headers: authorization.headers });
  }
  return data({ sent: true }, { headers: authorization.headers });
}
