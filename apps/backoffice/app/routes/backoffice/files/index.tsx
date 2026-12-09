import { redirect } from "react-router";

import { getBackofficeShellRequest } from "@/layouts/backoffice-shell-request.server";

import type { Route } from "./+types/index";
import { filesScopeBasePath } from "./scope";

export async function loader({ context }: Route.LoaderArgs) {
  return redirect(filesScopeBasePath(getBackofficeShellRequest(context).personalScope));
}

export default function BackofficeFilesIndex() {
  return null;
}
