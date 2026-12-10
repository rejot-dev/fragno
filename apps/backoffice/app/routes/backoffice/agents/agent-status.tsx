import { BackofficeStatusLight } from "@fragno-private/design-system/feedback/status-light";
import type { ReactNode } from "react";

import type { PiAgentRecord } from "@/fragno/pi/agent/pi-agent-records";

import { piAgentQueueStatus } from "./agent-activity";

/** Whether the agent answers or was stopped, and what waits in its queue; null while it idles. */
export function piAgentStatusLights(agent: PiAgentRecord): ReactNode | null {
  const queue = piAgentQueueStatus(agent);
  if (!agent.answering && !agent.paused && queue === null) {
    return null;
  }
  return (
    <>
      {agent.answering ? (
        <BackofficeStatusLight tone="live" role="status">
          Answering
        </BackofficeStatusLight>
      ) : agent.paused ? (
        <BackofficeStatusLight tone="waiting" role="status">
          Stopped
        </BackofficeStatusLight>
      ) : null}
      {queue ? (
        <BackofficeStatusLight tone={queue.tone} dot={false} role="status">
          {queue.label}
        </BackofficeStatusLight>
      ) : null}
    </>
  );
}
