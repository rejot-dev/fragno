import { redirect } from "react-router";

import { getBackofficeShellRequest } from "@/layouts/backoffice-shell-request.server";

import type { Route } from "./+types/index";
import { workflowsPath } from "./path";

export async function loader({ context }: Route.LoaderArgs) {
  const { me } = getBackofficeShellRequest(context);
  return redirect(
    workflowsPath(
      { kind: "user", userId: me.user.id },
      { scriptPath: null, filter: { kind: "all" }, run: null },
    ),
  );
}

export default function BackofficeWorkflowsIndex() {
  return null;
}
