import { Button } from "@leyway/design-system/controls/button";
import { ListRow, ListRowIcon, RowList } from "@leyway/design-system/data/list-row";
import { formatRelativeTime } from "@leyway/design-system/data/relative-time";
import { RunOutcomesCard } from "@leyway/design-system/data/run-outcomes-card";
import { TrendMetric } from "@leyway/design-system/data/trend-metric";
import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";
import { Icon } from "@leyway/design-system/icon";
import { DashboardCard } from "@leyway/design-system/layout/dashboard-card";
import {
  DashboardGreeting,
  type DashboardGreetingScope,
} from "@leyway/design-system/layout/dashboard-greeting";

import {
  backofficeRouteScopeFromResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { useAskAgent } from "@/components/backoffice/ask-agent";
import { useCurrentBackofficeContext } from "@/components/backoffice/current-context";
import { SECTION_ICONS } from "@/components/backoffice/section-icons";
import { WorkflowRunGeneratedInterface } from "@/components/backoffice/workflow-run-generated-interface";

import { integrationConnectionPath } from "../integrations/connection-paths";
import type { PageUploadSource } from "../pages/load.server";
import { workflowRunPath, workflowsPath } from "../workflows/path";
import { DashboardArtifacts } from "./dashboard-artifacts";
import type {
  BackofficeDashboard,
  DashboardAttention,
  DashboardIntegrations,
  DashboardInteractionsOf,
} from "./overview";

export type DashboardLoaderData = {
  selectedScope: BackofficeScopeSelection;
  hasAgents: boolean;
  upload: Promise<PageUploadSource>;
};

/**
 * The scope's overview: a greeting, how runs ended, the figures that need a look, then what needs
 * a person.
 */
export function DashboardSections({
  dashboard,
  now,
  loaderData,
  personName,
}: {
  dashboard: BackofficeDashboard;
  now: number;
  loaderData: DashboardLoaderData;
  /** The name of the person looking, which the greeting calls them by. */
  personName: string;
}) {
  const { selectedScope } = loaderData;

  return (
    // Laid out by the page's own width, which the agent drawer narrows, rather than the window's.
    <div className="@container flex flex-col gap-cards">
      <DashboardGreeting now={now} personName={personName} scope={greetingScope(selectedScope)} />
      <div className="grid gap-cards @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <RunOutcomesCard
          now={now}
          hours={dashboard.runHours}
          days={dashboard.runDays}
          help={runsHelp(selectedScope)}
        />
        {/* Beside the chart, which sizes its bars from its card, the cards share the row's height;
            stacked below it, they keep their own. */}
        <div className="flex flex-col gap-cards @4xl:*:flex-1">
          {loaderData.hasAgents ? (
            <TrendMetric
              icon="agents"
              {...interactionsCopy(dashboard.interactions.of, selectedScope)}
              value={dashboard.interactions.thisWeek}
              growth={{
                kind: "relative",
                previous: dashboard.interactions.lastWeek,
                period: "the 7 days before",
              }}
            />
          ) : null}
          <TrendMetric
            icon={SECTION_ICONS.integrations}
            title="Integrations"
            description={describeIntegrations(dashboard.integrations)}
            help="Connections this workspace's workflows and agents can use. New counts those connected in the last 7 days."
            value={dashboard.integrations.total}
            growth={{
              kind: "added",
              added: dashboard.integrations.connectedThisWeek,
              period: "in the last 7 days",
            }}
          />
          <DashboardArtifacts upload={loaderData.upload} now={now} />
        </div>
      </div>
      <AttentionPanel attention={dashboard.attention} now={now} selectedScope={selectedScope} />
    </div>
  );
}

/** The workspace the figures are of, as the greeting names it. */
function greetingScope(scope: BackofficeScopeSelection): DashboardGreetingScope {
  switch (scope.kind) {
    case "user":
      return { kind: "Personal workspace", name: null };
    case "org":
      return { kind: "Organization", name: scope.label };
    case "project":
      return { kind: "Project", name: scope.label };
    case "app":
      return { kind: "App", name: scope.label };
    case "system":
      return { kind: "System", name: null };
  }
  throw new Error("Unsupported Backoffice scope kind.", { cause: scope satisfies never });
}

/**
 * Which runs the chart counts. Every workspace keeps its own runs, so an organization's chart
 * leaves out its projects', which the person could otherwise expect it to add up.
 */
function runsHelp(scope: BackofficeScopeSelection): string {
  const finished =
    "that succeeded or failed, by when they finished. Stopped runs count as neither.";
  switch (scope.kind) {
    case "user":
      return `Workflow runs in your personal workspace ${finished}`;
    case "org":
      return `Workflow runs in this organization ${finished} Runs in its projects don't count: open a project to see its own.`;
    case "project":
      return `Workflow runs in this project ${finished}`;
    case "app":
      return `Workflow runs in this app's workspace ${finished} Runs in its projects don't count: open a project to see its own.`;
    case "system":
      return `Workflow runs in System ${finished}`;
  }
  throw new Error("Unsupported Backoffice scope kind.", { cause: scope satisfies never });
}

/** What the interactions card calls its figure, by whose turns it counts. */
function interactionsCopy(of: DashboardInteractionsOf, scope: BackofficeScopeSelection) {
  if (of === "assistant") {
    return {
      title: "Assistant interactions",
      description: "Chats with your assistant this week",
      help: "Chats your assistant answered in the last 7 days, against the 7 days before. Other agents answer workflows, so their chats don't count.",
    };
  }
  const workspace =
    scope.kind === "project" ? "project" : scope.kind === "org" ? "organization" : "workspace";
  return {
    title: "Agent interactions",
    description: `Turns this ${workspace}'s agents answered this week`,
    help: `Turns every agent in this ${workspace} answered in the last 7 days, against the 7 days before, the assistant's included.`,
  };
}

/** How many connections are ready, and how many are not, such as "5 ready, 1 unavailable". */
function describeIntegrations({ total, ready }: DashboardIntegrations): string {
  if (total === 0) {
    return "Nothing connected yet";
  }
  return ready === total ? `${ready} ready` : `${ready} ready, ${total - ready} unavailable`;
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
    <DashboardCard
      label="Needs attention"
      icon="alert-triangle"
      help={attentionHelp(selectedScope)}
      actions={null}
      meta={attention.length === 0 ? null : String(attention.length)}
      footer={null}
    >
      {/* The rows stand a little apart from the panel's title. */}
      <div className="mt-space-150">
        <RowList
          empty={
            <span className="flex items-center justify-center gap-space-100 text-xs">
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
      </div>
    </DashboardCard>
  );
}

/**
 * What the panel lists. Like the runs chart, an organization's panel leaves out its projects',
 * which keep their own runs and connections.
 */
function attentionHelp(scope: BackofficeScopeSelection): string {
  const lists =
    "Runs waiting for someone to answer, workflows that failed in the last 24 hours and haven't completed since, and connections that are unavailable.";
  return scope.kind === "org" || scope.kind === "app"
    ? `${lists} What needs attention in its projects doesn't show here: open a project to see it.`
    : lists;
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
  const { resolvedScope } = useCurrentBackofficeContext();
  switch (item.kind) {
    // The run's form shows open right here, so the person answers without leaving the page.
    case "awaiting-input":
      return (
        <ListRow
          to={workflowRunPath(selectedScope, item.run)}
          leading={<ListRowIcon name={SECTION_ICONS.agents} tone="waiting" />}
          title={item.workflow}
          detail={item.generatedUi.step.name}
          trailing={<RowTime time={formatRelativeTime(item.run.updatedAt, now)} />}
          actions={null}
          tag={
            <BackofficeStatusLight tone="waiting" icon={false}>
              Needs your input
            </BackofficeStatusLight>
          }
          expansion={{
            label: "Answer",
            icon: "clipboard",
            initiallyOpen: true,
            content: (
              <WorkflowRunGeneratedInterface
                run={{ ...item.run, steps: item.run.workflowSteps }}
                generatedUi={item.generatedUi}
                resolvedScope={resolvedScope}
                standalone={false}
              />
            ),
          }}
        />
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
          leading={<ListRowIcon name={SECTION_ICONS.workflows} tone="failed" />}
          title={item.workflow}
          detail={item.error ?? "Errored"}
          trailing={<RowTime time={formatRelativeTime(item.latestRun.updatedAt, now)} />}
          actions={
            <InvestigateButton
              request={failingWorkflowInvestigation(item)}
              selectedScope={selectedScope}
            />
          }
          tag={
            <BackofficeStatusLight tone="failed" icon={false}>
              {item.erroredRuns} errored {item.erroredRuns === 1 ? "run" : "runs"}
            </BackofficeStatusLight>
          }
          expansion={null}
        />
      );
    case "connection-unavailable":
      return (
        <ListRow
          to={integrationConnectionPath(selectedScope, item.connection.connectionId)}
          leading={<ListRowIcon name={SECTION_ICONS.integrations} tone="waiting" />}
          title={item.connection.displayName}
          detail={`${item.connection.kindLabel} connection is unavailable`}
          trailing={<RowTime time={formatRelativeTime(item.connection.changedAt, now)} />}
          actions={
            <InvestigateButton
              request={unavailableConnectionInvestigation(item)}
              selectedScope={selectedScope}
            />
          }
          tag={null}
          expansion={null}
        />
      );
  }
  throw new Error("Unsupported dashboard attention item.");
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

function RowTime({ time }: { time: string }) {
  return <span className="text-[var(--bo-muted-2)] tabular-nums">{time}</span>;
}
