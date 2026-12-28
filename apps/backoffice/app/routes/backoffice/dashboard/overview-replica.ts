import type { LofiSqliteReader } from "@fragno-dev/lofi/sqlite";

import {
  readAutomationRoutes,
  readCurrentIntegrationConnections,
  readIntegrationConnectionChanges,
  readPiAgents,
  readPiAgentTurns,
  readWorkflowRuns,
  readWorkflowRunSummaries,
} from "@/fragno/automation/lofi/reads";
import { currentWorkflowWaits } from "@/fragno/automation/workflow-waits";

/**
 * What the dashboard overview shows, read from the scope's Automations replica: the inputs of
 * `projectBackofficeDashboard`, and the agents with the turns they ended since `since`, in epoch
 * milliseconds. The turns ended since `interactionsSince`, earlier still, count agent interactions
 * week over week.
 */
export function readDashboardOverview(
  reader: LofiSqliteReader,
  { since, interactionsSince }: { since: number; interactionsSince: number },
) {
  const turns = readPiAgentTurns(reader, new Date(Math.min(since, interactionsSince)));
  const waitingRuns = readWorkflowRuns(reader, { type: "waiting" });
  // Waits follow from the waiting runs' current steps, which the overview reads anyway.
  const waits = currentWorkflowWaits(
    waitingRuns.map((run) => ({
      id: run.id,
      output: run.output,
      steps: run.workflowSteps,
      events: run.workflowEvents,
    })),
  );
  return {
    runs: readWorkflowRunSummaries(reader),
    waitingRuns,
    waits,
    connections: readCurrentIntegrationConnections(reader),
    connectionChanges: readIntegrationConnectionChanges(reader),
    agents: readPiAgents(reader),
    agentTurns: turns.filter((turn) => turn.endedAt.getTime() >= since),
    interactionTurns: turns,
    routes: readAutomationRoutes(reader),
  };
}
