import { redirect } from "react-router";

import { backofficeRouteScopeFromResolvedScope } from "@/backoffice-runtime/resolved-scope";
import { backofficeRouteScopePath } from "@/backoffice-runtime/route-scope";
import { getBackofficeShellRequest } from "@/layouts/backoffice-shell-request.server";

import type { Route } from "./+types/index";

export async function loader({ context }: Route.LoaderArgs) {
  const scope = backofficeRouteScopeFromResolvedScope(
    getBackofficeShellRequest(context).personalScope,
  );
  return redirect(`/backoffice/artifacts/${backofficeRouteScopePath(scope)}`);
}

export default function BackofficeArtifactsIndex() {
  return null;
}
