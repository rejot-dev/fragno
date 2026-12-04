import { useMemo } from "react";

import { useClock } from "@/components/backoffice/use-clock";
import { useAutomationRead, useCurrentAutomationReplica } from "@/fragno/automation/lofi/replica";

import { dashboardBucketStarts } from "../dashboard/overview";
import type { PiAgentDirectoryState } from "./agent-types";

const CLOCK_TICK_MS = 60_000;

/** The scope's agents as its synchronized `pi` events record them. */
export function usePiAgentDirectory(): PiAgentDirectoryState {
  const { replica, caughtUp, error } = useCurrentAutomationReplica();
  const now = useClock(CLOCK_TICK_MS);
  // Every moment of an hour has that hour's window, so the read only reopens when one begins.
  const hourStart = dashboardBucketStarts(now).at(-1) ?? now;
  const bucketStarts = useMemo(() => dashboardBucketStarts(hourStart), [hourStart]);
  const directory = useAutomationRead(replica, "piAgentDirectory", { bucketStarts });
  if (error !== null) {
    return { status: "unavailable", message: error };
  }
  if (directory.status === "error") {
    return { status: "unavailable", message: "Agent events could not be read." };
  }
  // Until the replica first catches up, it may lack agents and turns.
  if (directory.status === "loading" || !caughtUp) {
    return { status: "loading" };
  }
  return { status: "ready", agents: directory.data, now };
}
