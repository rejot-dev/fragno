import {
  backofficeRouteScopePath,
  type BackofficeRouteScope,
} from "@/backoffice-runtime/route-scope";

/** Where the scope's agents' resource routes live, each agent's under its name. */
export function piAgentsPath(scope: BackofficeRouteScope): string {
  return `/backoffice/agents/${backofficeRouteScopePath(scope)}/agents`;
}

/** The agent's page: its conversation, which only the assistant's is writable in, and its config. */
export function piAgentPath(scope: BackofficeRouteScope, agentName: string): string {
  return `${piAgentsPath(scope)}/${encodeURIComponent(agentName)}`;
}
