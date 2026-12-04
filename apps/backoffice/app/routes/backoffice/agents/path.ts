import {
  backofficeRouteScopePath,
  type BackofficeRouteScope,
} from "@/backoffice-runtime/route-scope";

/** Where the scope's agents' resource routes live, each agent's under its name. */
export function piAgentsPath(scope: BackofficeRouteScope): string {
  return `/backoffice/agents/${backofficeRouteScopePath(scope)}/agents`;
}
