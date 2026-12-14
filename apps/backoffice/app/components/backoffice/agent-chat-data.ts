import { MAIN_PI_AGENT_NAME } from "@/fragno/pi/agent/pi-agent-name";
import type { loader as agentDrawerLoader } from "@/routes/backoffice/agents/agent-drawer-data";

/** What the agent's chat shows before its conversation: the agent, and what its composer offers. */
export type AgentChatData = Awaited<ReturnType<typeof agentDrawerLoader>>;

// A read started when the user reached for the drawer serves its opening only this long after.
const PREFETCH_FRESH_MS = 30_000;

/** Reads started before the chat mounted, by agent path; each serves one first load. */
const prefetched = new Map<string, { startedAt: number; data: Promise<AgentChatData> }>();

/** The path of the scope's assistant, which the agent drawer talks to, under `agentsPath`. */
export function assistantAgentPath(agentsPath: string) {
  return `${agentsPath}/${encodeURIComponent(MAIN_PI_AGENT_NAME)}`;
}

/**
 * Read outside the router, like the agents' other resource routes: a fetcher's first load that a
 * navigation interrupts is not retried until the router has discovered the route, which left the
 * drawer loading forever.
 */
export async function fetchAgentChatData(
  agentPath: string,
  signal: AbortSignal | null,
): Promise<AgentChatData> {
  const response = await fetch(`${agentPath}/drawer`, {
    headers: { accept: "application/json" },
    signal,
  });
  if (!response.ok) {
    throw new Error(`The agent could not be loaded (status ${response.status}).`);
  }
  // This application-owned resource route returns its loader data unchanged.
  return await response.json<AgentChatData>();
}

/**
 * Starts reading the agent's chat data as the user reaches for the drawer, alongside its code,
 * so the chat need not read it only once that code runs. A read already fresh is not repeated.
 */
export function prefetchAgentChatData(agentPath: string, nowEpochMs: number) {
  const current = prefetched.get(agentPath);
  if (current && nowEpochMs - current.startedAt < PREFETCH_FRESH_MS) {
    return;
  }
  const data = fetchAgentChatData(agentPath, null);
  // A read nobody takes must not report its failure as unhandled; one taken reads again instead.
  data.catch(() => {});
  prefetched.set(agentPath, { startedAt: nowEpochMs, data });
}

/**
 * The agent's chat data a prefetch started, if still fresh and not started before
 * `activityAtEpochMs`, the agent's latest work, which it would miss; taken so later loads read
 * anew. A failed prefetch reads again. Null when none was started.
 */
export function takePrefetchedAgentChatData(
  agentPath: string,
  nowEpochMs: number,
  activityAtEpochMs: number | null,
  signal: AbortSignal,
): Promise<AgentChatData> | null {
  const current = prefetched.get(agentPath);
  prefetched.delete(agentPath);
  if (
    !current ||
    nowEpochMs - current.startedAt >= PREFETCH_FRESH_MS ||
    (activityAtEpochMs !== null && current.startedAt < activityAtEpochMs)
  ) {
    return null;
  }
  return current.data.catch(() => fetchAgentChatData(agentPath, signal));
}
