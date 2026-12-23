import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

import { requireBackofficeContextScopeFromRouteParams } from "@/backoffice-runtime/scope-codec";
import { authorizeBackofficeContextThroughMembership } from "@/fragno/auth/backoffice-principal.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { uploadRefusal } from "./upload-refusal.server";

const forwardToScopedUpload = async (
  request: Request,
  context: LoaderFunctionArgs["context"],
  params: LoaderFunctionArgs["params"],
  access: "read" | "modify",
) => {
  const runtimeScope = requireBackofficeContextScopeFromRouteParams(params);
  // A tab's Upload replica keeps reading its organization while another tab, or the page the tab
  // went to, has the browser's token act in another.
  const authorization = await authorizeBackofficeContextThroughMembership(
    request,
    context,
    runtimeScope,
  );
  if (!authorization.ok) {
    return authorization.response;
  }

  const { runtime, kernel } = context.get(BackofficeWorkerContext);
  const refusal = await uploadRefusal(kernel, authorization.execution, access);
  if (refusal !== null) {
    return refusal;
  }
  const uploadObject = kernel.scoped("UPLOAD", runtimeScope, runtime.objects.upload);
  const url = new URL(request.url);
  const suffix = params["*"] ? `/${params["*"]}` : "";
  url.pathname = `/api/upload${suffix}`;

  return uploadObject.http.fetch(new Request(url, request));
};

/** Authenticated browser proxy for system, organization, project, and user Upload objects. */
export async function loader({ request, context, params }: LoaderFunctionArgs) {
  return forwardToScopedUpload(request, context, params, "read");
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  return forwardToScopedUpload(request, context, params, "modify");
}
