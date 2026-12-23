import { Button, ButtonLink, IconButton } from "@leyway/design-system/controls/button";
import { ListRow, ListRowIcon, RowList } from "@leyway/design-system/data/list-row";
import { formatRelativeTime } from "@leyway/design-system/data/relative-time";
import { SparkBars } from "@leyway/design-system/data/spark-bars";
import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";
import type { BackofficeStatusTone } from "@leyway/design-system/feedback/status-tone";
import { Icon } from "@leyway/design-system/icon";
import { Panel, PanelFooter } from "@leyway/design-system/layout/panel";
import { Link } from "react-router";

import {
  backofficeRouteScopeFromResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { useAskAgent } from "@/components/backoffice/ask-agent";
import {
  useIsPersonalScope,
  useOpenScopeAssistant,
} from "@/components/backoffice/open-agent-drawer";
import { isPiAssistant } from "@/fragno/pi/agent/agent-definitions";
import { piAgentDisplayName } from "@/fragno/pi/agent/pi-agent-name";

import {
  describePiAgentActivity,
  piAgentQueueStatus,
  type PiAgentListing,
} from "../agents/agent-activity";
import { piAgentPath } from "../agents/path";
import { WorkflowRunCard } from "../agents/session-detail/session-workflow";
import type { AutomationWorkflowRun } from "../automations/script-view/workflow-run-presentation";
import { integrationConnectionPath } from "../integrations/connection-paths";
import { workflowRunPath, workflowsPath } from "../workflows/path";
import {
  RepeatsOutcome,
  TraceOutcome,
  describeTraceEffects,
  describeTraceTrigger,
  traceEffectsIcon,
} from "./activity-parts";
import type { EventTraceListEntry, EventTraceSummary } from "./event-traces";
import type { BackofficeDashboard, DashboardAttention } from "./overview";
import { dashboardActivityPath, dashboardSelectionPath } from "./path";

const WINDOW_LABEL = "24 hours";

export type DashboardLoaderData = { selectedScope: BackofficeScopeSelection; hasAgents: boolean };

/**
 * The scope's overview: what needs a person, what is coming up, what agents are doing, and what
 * automations did lately. How it is wired lives on the Map, and everything it did on Activity.
 */
export function DashboardSections({
  dashboard,
  now,
  loaderData,
  recentActivity,
  agents,
}: {
  dashboard: BackofficeDashboard;
  now: number;
  loaderData: DashboardLoaderData;
  /** The latest traces that set something in motion, in list order. */
  recentActivity: readonly EventTraceListEntry[];
  agents: readonly PiAgentListing[];
}) {
  const { selectedScope } = loaderData;

  return (
    <>
      <AttentionPanel attention={dashboard.attention} now={now} selectedScope={selectedScope} />
      <div className="grid items-start gap-x-space-500 gap-y-space-400 lg:grid-cols-2">
        <ComingUpPanel dashboard={dashboard} now={now} selectedScope={selectedScope} />
        {loaderData.hasAgents ? (
          <AgentsPanel agents={agents} now={now} selectedScope={selectedScope} />
        ) : null}
      </div>
      <RecentActivityPanel entries={recentActivity} now={now} selectedScope={selectedScope} />
    </>
  );
}

/** The panel's last row, which leads to the page that shows everything the panel summarizes. */
function ShowMoreFooter({ to, page }: { to: string; page: string }) {
  return (
    <PanelFooter>
      <Link to={to} className="font-semibold text-[var(--bo-accent-fg)] hover:underline">
        Show more on the {page} page
      </Link>
    </PanelFooter>
  );
}

function AttentionPanel({
  attention,
  now,
  selectedScope,
}: {
  attention: readonly DashboardAttention[];
  now: number;
  selectedScope: BackofficeScopeSelection;
}) {
  return (
    <Panel title="Needs attention" leading={null} footer={null}>
      <RowList
        empty={
          <span className="flex items-center gap-space-100">
            <Icon name="check" className="size-4 text-[var(--bo-live)]" />
            Nothing needs attention. Runs are healthy and every connection is ready.
          </span>
        }
      >
        {attention.map((item) => (
          <AttentionRow
            key={attentionKey(item)}
            item={item}
            now={now}
            selectedScope={selectedScope}
          />
        ))}
      </RowList>
    </Panel>
  );
}

function attentionKey(item: DashboardAttention) {
  switch (item.kind) {
    case "awaiting-input":
      return `input:${item.run.id}`;
    case "failing-workflow":
      return `failing:${item.workflow}`;
    case "connection-unavailable":
      return `connection:${item.connection.connectionId}`;
  }
  throw new Error("Unsupported dashboard attention item.");
}

function AttentionRow({
  item,
  now,
  selectedScope,
}: {
  item: DashboardAttention;
  now: number;
  selectedScope: BackofficeScopeSelection;
}) {
  switch (item.kind) {
    // The run shows what it asks right here, as its card in a conversation does.
    case "awaiting-input":
      return (
        <li className="py-space-100">
          <WorkflowRunCard
            run={item.run}
            nameTo={workflowRunPath(selectedScope, item.run)}
            actions={<ConversationButton run={item.run} selectedScope={selectedScope} />}
          />
        </li>
      );
    case "failing-workflow":
      return (
        <ListRow
          to={workflowsPath(backofficeRouteScopeFromResolvedScope(selectedScope), {
            scriptPath: null,
            filter: { kind: "failed" },
            run: {
              workflowName: item.latestRun.workflowName,
              instanceId: item.latestRun.instanceId,
              stepRecordId: null,
            },
          })}
          leading={<ListRowIcon name="alert-triangle" tone="failed" />}
          title={item.workflow}
          detail={item.error ?? "Errored"}
          trailing={
            <>
              <BackofficeStatusLight tone="failed" icon={false}>
                {item.erroredRuns} errored {item.erroredRuns === 1 ? "run" : "runs"}
              </BackofficeStatusLight>
              <RowTime time={formatRelativeTime(item.latestRun.updatedAt, now)} />
            </>
          }
          actions={
            <InvestigateButton
              request={failingWorkflowInvestigation(item)}
              selectedScope={selectedScope}
            />
          }
          expansion={null}
        />
      );
    case "connection-unavailable":
      return (
        <ListRow
          to={integrationConnectionPath(selectedScope, item.connection.connectionId)}
          leading={<ListRowIcon name="link" tone="waiting" />}
          title={item.connection.displayName}
          detail={`${item.connection.kindLabel} connection is unavailable`}
          trailing={<RowTime time={formatRelativeTime(item.connection.changedAt, now)} />}
          actions={
            <InvestigateButton
              request={unavailableConnectionInvestigation(item)}
              selectedScope={selectedScope}
            />
          }
          expansion={null}
        />
      );
  }
  throw new Error("Unsupported dashboard attention item.");
}

/**
 * Opens the conversation whose agent started a run waiting for input, when an agent did: the
 * assistant's in the drawer, another agent's on its page.
 */
function ConversationButton({
  run,
  selectedScope,
}: {
  run: AutomationWorkflowRun;
  selectedScope: BackofficeScopeSelection;
}) {
  const openAssistant = useOpenScopeAssistant(selectedScope);
  const agentName = run.codemode?.agentName ?? null;
  if (agentName === null) {
    return null;
  }
  const className = "min-h-8 px-space-100 text-xs text-[var(--bo-muted)]";
  const label = (
    <>
      <Icon name="message-square" className="size-3.5" />
      Conversation
    </>
  );
  // The drawer holds only the person's own assistant; another scope's is on its page.
  return isPiAssistant({ agentName }) && openAssistant !== null ? (
    <Button variant="ghost" onClick={openAssistant} className={className}>
      {label}
    </Button>
  ) : (
    <ButtonLink
      variant="ghost"
      to={piAgentPath(backofficeRouteScopeFromResolvedScope(selectedScope), agentName)}
      className={className}
    >
      {label}
    </ButtonLink>
  );
}

function failingWorkflowInvestigation(
  item: Extract<DashboardAttention, { kind: "failing-workflow" }>,
) {
  const runs = item.erroredRuns === 1 ? "once" : `${item.erroredRuns} times`;
  const error = item.error === null ? "" : ` It failed with "${item.error}".`;
  return `The workflow ${item.workflow} failed ${runs} since it last completed. Its latest failed run is ${item.latestRun.instanceId}.${error}

Investigate why it fails: look at its failed runs, the steps they failed at, and the workflow's source. Tell me the cause and how to fix it.`;
}

function unavailableConnectionInvestigation(
  item: Extract<DashboardAttention, { kind: "connection-unavailable" }>,
) {
  const { connection } = item;
  return `The ${connection.kindLabel} connection ${connection.displayName} (${connection.connectionId}, service ${connection.service}) is unavailable.

Investigate why: check the connection's state and recent events, and what fails when it is used. Tell me the cause and how to fix it.`;
}

/**
 * Opens the assistant with a request to investigate an attention item, ready for the person to
 * add what they know and send. It names the item's scope, where its names and IDs mean something.
 */
function InvestigateButton({
  request,
  selectedScope,
}: {
  request: string;
  selectedScope: BackofficeScopeSelection;
}) {
  const askAgent = useAskAgent();
  if (askAgent === null) {
    return null;
  }
  return (
    <Button
      variant="ghost"
      onClick={() => {
        askAgent(request, selectedScope);
      }}
      // The agent drawer only opens from the sm breakpoint up.
      className="hidden min-h-8 px-space-100 text-xs text-[var(--bo-muted)] sm:inline-flex"
    >
      <Icon name="search" className="size-3.5" />
      Investigate
    </Button>
  );
}

/** Schedules that fire next, then runs that wait for an event without asking anyone. */
function ComingUpPanel({
  dashboard,
  now,
  selectedScope,
}: {
  dashboard: BackofficeDashboard;
  now: number;
  selectedScope: BackofficeScopeSelection;
}) {
  return (
    <Panel title="Coming up" leading={null} footer={null}>
      <RowList empty="Nothing is scheduled. Ask an agent to run something on a schedule, such as a summary every morning.">
        {dashboard.schedules.map((schedule) => (
          <ListRow
            key={`schedule:${schedule.routeId}`}
            to={dashboardSelectionPath(selectedScope, { kind: "route", id: schedule.routeId })}
            leading={<ListRowIcon name="calendar" tone={null} />}
            title={schedule.name}
            detail={schedule.cadence}
            trailing={<RowTime time={formatRelativeTime(schedule.at, now)} />}
            actions={null}
            expansion={null}
          />
        ))}
        {dashboard.waiting.map((entry) => (
          <ListRow
            key={`waiting:${entry.workflow}`}
            to={workflowRunPath(selectedScope, entry.latestRun)}
            leading={<ListRowIcon name="pause-circle" tone={null} />}
            title={entry.workflow}
            detail={describeWaiting(entry.runCount, entry.waitingFor)}
            trailing={<RowTime time={formatRelativeTime(entry.latestRun.updatedAt, now)} />}
            actions={null}
            expansion={null}
          />
        ))}
      </RowList>
    </Panel>
  );
}

function describeWaiting(runCount: number, waitingFor: readonly string[]): string {
  const runs = runCount === 1 ? "Waiting" : `${runCount} runs waiting`;
  return waitingFor.length === 0 ? runs : `${runs} for ${waitingFor.join(", ")}`;
}

const RECENT_ACTIVITY_ROWS = 6;

/** Every row's icon sits in a toned box, so titles line up whether or not the row needs a look. */
function outcomeTone(summaries: readonly EventTraceSummary[]): BackofficeStatusTone {
  const outcomes = summaries.map((summary) => summary.outcome);
  if (outcomes.some((outcome) => outcome.kind !== "unhandled" && outcome.failedCount > 0)) {
    return "failed";
  }
  if (outcomes.some((outcome) => outcome.kind === "in_progress")) {
    return outcomes.some((outcome) => outcome.kind === "in_progress" && outcome.state === "running")
      ? "live"
      : "waiting";
  }
  return "muted";
}

/** What automations did lately, each led by what it did and followed by what set it off. */
function RecentActivityPanel({
  entries,
  now,
  selectedScope,
}: {
  entries: readonly EventTraceListEntry[];
  now: number;
  selectedScope: BackofficeScopeSelection;
}) {
  const scope = backofficeRouteScopeFromResolvedScope(selectedScope);
  return (
    <Panel
      title="Recent activity"
      leading={null}
      footer={
        <ShowMoreFooter
          to={dashboardActivityPath(scope, { trace: null, filter: "all" })}
          page="Activity"
        />
      }
    >
      <RowList empty="Nothing has happened yet. When a schedule fires, or an event starts a workflow or reaches an agent, it shows here.">
        {entries.slice(0, RECENT_ACTIVITY_ROWS).map((entry) => {
          const traces = entry.kind === "trace" ? [entry.trace] : entry.traces;
          const newest = traces[0];
          if (newest === undefined) {
            return null;
          }
          const effects = traces.flatMap((trace) => trace.effects);
          const repeated = traces.length > 1 ? ` ×${traces.length}` : "";
          return (
            <ListRow
              key={newest.rootEventId}
              to={dashboardActivityPath(scope, { trace: newest.rootEventId, filter: "all" })}
              leading={<ListRowIcon name={traceEffectsIcon(effects)} tone={outcomeTone(traces)} />}
              title={`${describeTraceEffects(newest.effects)}${repeated}`}
              detail={describeTraceTrigger(newest)}
              trailing={
                <>
                  {traces.length > 1 ? (
                    <RepeatsOutcome traces={traces} />
                  ) : (
                    <TraceOutcome summary={newest} />
                  )}
                  <RowTime time={formatRelativeTime(newest.occurredAt, now)} />
                </>
              }
              actions={null}
              expansion={null}
            />
          );
        })}
      </RowList>
    </Panel>
  );
}

function RowTime({ time }: { time: string }) {
  return <span className="text-[var(--bo-muted-2)] tabular-nums">{time}</span>;
}

/** The assistant opens in the drawer; every other agent on its page. */
function AgentsPanel({
  agents,
  now,
  selectedScope,
}: {
  agents: readonly PiAgentListing[];
  now: number;
  selectedScope: BackofficeScopeSelection;
}) {
  const openAssistant = useOpenScopeAssistant(selectedScope);
  const personalScope = useIsPersonalScope(selectedScope);
  const routeScope = backofficeRouteScopeFromResolvedScope(selectedScope);
  return (
    <Panel title="Agents" leading={null} footer={null}>
      <RowList empty={null}>
        {agents.map((agent) => {
          const queue = piAgentQueueStatus(agent);
          const turns = agent.turnsPerBucket.reduce((total, count) => total + count, 0);
          const displayName = piAgentDisplayName(agent.agentName, personalScope);
          return (
            <ListRow
              key={agent.agentName}
              // The drawer holds only the person's own assistant; another scope's is on its page.
              to={
                isPiAssistant(agent) && openAssistant !== null
                  ? null
                  : piAgentPath(routeScope, agent.agentName)
              }
              leading={<ListRowIcon name="message-square" tone={null} />}
              title={displayName}
              detail={
                <span className={agent.answering ? "text-[var(--bo-live)]" : undefined}>
                  {describePiAgentActivity(agent, now)}
                </span>
              }
              trailing={
                <>
                  {queue ? (
                    <BackofficeStatusLight tone={queue.tone} icon={false} role="status">
                      {queue.label}
                    </BackofficeStatusLight>
                  ) : null}
                  {agent.latestAt !== null ? (
                    <span className="flex shrink-0 items-center gap-space-100">
                      <SparkBars
                        values={agent.turnsPerBucket}
                        ariaLabel={`${displayName} turns over the last ${WINDOW_LABEL}`}
                      />
                      <span className="w-6 text-right text-xs text-[var(--bo-muted)] tabular-nums">
                        {turns}
                      </span>
                    </span>
                  ) : null}
                </>
              }
              actions={
                isPiAssistant(agent) && openAssistant !== null ? (
                  <IconButton label={`Open ${displayName}`} onClick={openAssistant}>
                    <Icon name="message-square" className="size-4" />
                  </IconButton>
                ) : null
              }
              expansion={null}
            />
          );
        })}
      </RowList>
    </Panel>
  );
}
