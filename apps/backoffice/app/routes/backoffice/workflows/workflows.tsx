import type { LofiSqliteClient } from "@fragno-dev/lofi/sqlite";
import { ClientOnly } from "@leyway/design-system/client-only";
import {
  IntegrationCatalog,
  type IntegrationCatalogItem,
} from "@leyway/design-system/controls/integration-catalog";
import { formatRelativeTime } from "@leyway/design-system/data/relative-time";
import { EmptyState } from "@leyway/design-system/feedback/empty-state";
import { PaneSpinner } from "@leyway/design-system/feedback/pane-message";
import { BackofficeSystemState } from "@leyway/design-system/feedback/system-state";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import {
  WorkflowHealth,
  type WorkflowHealthFilter,
  type WorkflowHealthPaths,
} from "@leyway/design-system/workflow-runs/workflow-health";
import { Suspense, use, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";

import { openPageUpload } from "@/artifacts/pages/page-upload";
import {
  backofficeRouteScopeFromResolvedScope,
  backofficeRuntimeScopeFromResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import type { BackofficeRouteScope } from "@/backoffice-runtime/route-scope";
import {
  backofficePageBleedClassName,
  backofficePageBodyClassName,
} from "@/components/backoffice/page-body";
import { SECTION_ICONS } from "@/components/backoffice/section-icons";
import { useClock } from "@/components/backoffice/use-clock";
import { CODEMODE_WORKFLOW } from "@/fragno/automation/engine/codemode-invocation";
import { useAutomationRead } from "@/fragno/automation/lofi/replica";
import { formatNanoUsd } from "@/fragno/billing/nano-usd";
import { useReadyUploadFiles } from "@/fragno/upload/lofi/replica";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";

import { DashboardReplica } from "../dashboard/dashboard-replica";
import { EventActivity } from "../dashboard/event-activity";
import { withOpenedTrace } from "../dashboard/path";
import { retryRouteAction } from "../dashboard/route-retry.server";
import { loadPageUploadSource, type PageUploadSource } from "../pages/load.server";
import { shouldRevalidateWithinScope } from "../scope-revalidation";
import type { Route } from "./+types/workflows";
import {
  workflowStepCostsPath,
  workflowsPath,
  workflowsView,
  type WorkflowsRun,
  type WorkflowsView,
} from "./path";
import { readWorkflowCosts, type WorkflowCosts } from "./workflow-costs.server";
import {
  projectWorkflowHealthRuns,
  projectWorkflowList,
  savedWorkflowScripts,
  scriptName,
  type WorkflowListEntry,
  type WorkflowStart,
} from "./workflow-health";
import { WorkflowRunDetail } from "./workflow-run-detail";
import { healthStepCosts, useWorkflowStepCosts } from "./workflow-step-costs-view";

// Enough runs to see how a workflow on a five-minute schedule did over most of a day.
const RUN_LIMIT = 200;
const CLOCK_TICK_MS = 60_000;
// The groups the overview lists workflows in, in this order.
const START_GROUPS: Record<WorkflowStart, { id: WorkflowStart; label: string }> = {
  schedule: { id: "schedule", label: "Scheduled" },
  event: { id: "event", label: "Started by events" },
  request: { id: "request", label: "Run on request" },
};
const START_GROUP_ORDER: WorkflowStart[] = ["schedule", "event", "request"];

/**
 * Workflows come from the scope's Automations replica; the loader selects scope, and streams what
 * each workflow cost this month, so the list does not wait for the ledger.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const selectedScope = requireScopeSelection(context);
  return {
    selectedScope,
    costs: readWorkflowCosts(context, backofficeRuntimeScopeFromResolvedScope(selectedScope)),
    // Streams, so the page does not wait for the Upload object to answer.
    upload: loadPageUploadSource({ request, context }),
  };
}

/** Picking a workflow, filtering its runs, or opening one only changes the URL. */
/** A trace in the workflow's activity can retry a route that failed for good. */
export async function action({ request, context }: Route.ActionArgs) {
  return await retryRouteAction({ request, context });
}

export const shouldRevalidate = shouldRevalidateWithinScope;

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Workflows · ${loaderData?.selectedScope.label ?? "scope"}` }];
}

export default function BackofficeWorkflows({ loaderData }: Route.ComponentProps) {
  const { selectedScope, costs, upload } = loaderData;
  // Saved scripts that have not run yet live only among the workspace's files, in a replica of
  // their own, so the list shows what ran first and adds them once the files are read.
  const [savedScripts, setSavedScripts] = useState<readonly string[]>([]);
  const [searchParams] = useSearchParams();
  const view = workflowsView(searchParams);
  // The overview fills the window and its catalog scrolls inside it, as Integrations does; a
  // workflow's page scrolls the window.
  const overview = view.scriptPath === null && view.run === null;
  const scope = backofficeRouteScopeFromResolvedScope(selectedScope);
  return (
    <div
      className={
        overview ? "flex h-[var(--bo-page-height)] min-h-0 flex-col overflow-hidden" : undefined
      }
    >
      {/* A workflow opens in a tab below Workflows, as a package does below the Marketplace. Named
        by its script, since the header shows before the replica is read. */}
      <BackofficeTabHeader
        trail={
          overview
            ? []
            : [
                {
                  label: "Workflows",
                  to: workflowsPath(scope, {
                    scriptPath: null,
                    filter: { kind: "all" },
                    run: null,
                  }),
                  icon: SECTION_ICONS.workflows,
                },
              ]
        }
        items={[
          overview
            ? {
                id: "workflows",
                label: "Workflows",
                icon: SECTION_ICONS.workflows,
                siblings: null,
              }
            : {
                id: view.scriptPath ?? view.run?.instanceId ?? "workflow",
                label: view.scriptPath === null ? "Workflow run" : scriptName(view.scriptPath),
                icon: null,
                siblings: null,
              },
        ]}
        ariaLabel="Workflows"
        trailing={null}
        options={null}
      />
      <div
        className={`${backofficePageBodyClassName} flex flex-col gap-space-150 ${
          overview ? "min-h-0 flex-1" : ""
        }`}
      >
        <h1 className="sr-only">Workflows in {selectedScope.label}</h1>
        <ClientOnly fallback={null}>
          <Suspense fallback={null}>
            <SavedWorkflowScripts upload={upload} onRead={setSavedScripts} />
          </Suspense>
        </ClientOnly>
        <DashboardReplica>
          {(replica) => (
            <WorkflowsWorkspace
              selectedScope={selectedScope}
              view={view}
              replica={replica}
              costs={costs}
              savedScripts={savedScripts}
            />
          )}
        </DashboardReplica>
      </div>
    </div>
  );
}

/** Reads the workflow scripts saved in the workspace, and passes them on as they change. */
function SavedWorkflowScripts({
  upload,
  onRead,
}: {
  upload: Promise<PageUploadSource>;
  onRead: (scripts: readonly string[]) => void;
}) {
  const opened = use(openPageUpload(upload));
  return opened.kind === "unavailable" ? null : (
    <ReadSavedWorkflowScripts replica={opened.replica} onRead={onRead} />
  );
}

function ReadSavedWorkflowScripts({
  replica,
  onRead,
}: {
  replica: LofiSqliteClient;
  onRead: (scripts: readonly string[]) => void;
}) {
  const files = useReadyUploadFiles(replica);
  useEffect(() => {
    if (files.status === "ready") {
      onRead(savedWorkflowScripts(files.data));
    }
  }, [files, onRead]);
  return null;
}

function WorkflowsWorkspace({
  selectedScope,
  view,
  replica,
  costs,
  savedScripts,
}: {
  selectedScope: BackofficeScopeSelection;
  view: WorkflowsView;
  replica: LofiSqliteClient;
  costs: Promise<WorkflowCosts>;
  savedScripts: readonly string[];
}) {
  const scope = backofficeRouteScopeFromResolvedScope(selectedScope);
  const now = useClock(CLOCK_TICK_MS);
  const listRead = useAutomationRead(replica, "workflowList", undefined);
  const workflows = useMemo(
    () => (listRead.status === "ready" ? projectWorkflowList(listRead.data, savedScripts) : null),
    [listRead, savedScripts],
  );
  // Links from elsewhere, such as the overview, name only the run. A Codemode run may have run a
  // saved workflow, which the page shows it among.
  const linkedRun = view.scriptPath === null ? view.run : null;
  const codemodeRun = linkedRun?.workflowName === CODEMODE_WORKFLOW ? linkedRun : null;
  const runScriptRead = useAutomationRead(
    codemodeRun === null ? null : replica,
    "workflowRunScript",
    { instanceId: codemodeRun?.instanceId ?? "" },
  );

  const readError =
    listRead.status === "error"
      ? listRead.message
      : codemodeRun !== null && runScriptRead.status === "error"
        ? runScriptRead.message
        : null;
  if (readError !== null) {
    return (
      <BackofficeSystemState
        tone="error"
        title="Workflows could not be read."
        description={readError}
      />
    );
  }
  if (workflows === null || (codemodeRun !== null && runScriptRead.status !== "ready")) {
    return <PaneSpinner label="Reading workflows" />;
  }
  const runScript =
    codemodeRun !== null && runScriptRead.status === "ready" ? runScriptRead.data : null;
  // A run of no saved workflow, such as an agent's inline workflow or a system workflow, has no
  // other runs to show it among.
  const ownRun = linkedRun !== null && runScript === null ? linkedRun : null;
  // The workflow someone opened, by its script or a run of it.
  const chosen = view.scriptPath ?? runScript;
  if (chosen === null && ownRun === null) {
    return <WorkflowCatalog workflows={workflows} scope={scope} now={now} costs={costs} />;
  }
  const shown: ShownWorkflow | null =
    chosen === null
      ? null
      : (workflows.find((workflow) => workflow.scriptPath === chosen) ?? {
          // A linked script that has neither run nor a route to start it.
          scriptPath: chosen,
          name: chosen,
          startedBy: [],
        });
  return (
    <div className="flex min-w-0 flex-col gap-space-150">
      {ownRun !== null ? (
        <OwnRun run={ownRun} filter={view.filter} scope={scope} replica={replica} />
      ) : shown === null ? null : (
        <WorkflowView
          // Another workflow starts the view over, with its runs folded again.
          key={shown.scriptPath}
          selectedScope={selectedScope}
          workflow={shown}
          view={view}
          scope={scope}
          replica={replica}
          now={now}
        />
      )}
    </div>
  );
}

/** A run of no saved workflow, which shows on its own. */
function OwnRun({
  run,
  filter,
  scope,
  replica,
}: {
  run: WorkflowsRun;
  filter: WorkflowHealthFilter;
  scope: BackofficeRouteScope;
  replica: LofiSqliteClient;
}) {
  const navigate = useNavigate();
  return (
    <section aria-label="Workflow run" className="flex min-w-0 flex-col gap-space-100">
      <p className="text-sm text-[var(--bo-muted)]">
        This run belongs to no saved workflow, so it shows on its own.
      </p>
      <WorkflowRunDetail
        key={`${run.workflowName}/${run.instanceId}`}
        replica={replica}
        reference={{ workflowName: run.workflowName, instanceId: run.instanceId }}
        selectedStepRecordId={run.stepRecordId}
        costsIn={scope}
        // Selecting a step inside the run keeps the run's place in history.
        onSelectStepRecord={(stepRecordId) => {
          void navigate(
            workflowsPath(scope, {
              scriptPath: null,
              filter,
              run: { ...run, stepRecordId },
            }),
            { replace: true, preventScrollReset: true },
          );
        }}
        presentation={{ kind: "standalone" }}
      />
    </section>
  );
}

/** What heads the workflow the page shows. */
type ShownWorkflow = Pick<WorkflowListEntry, "scriptPath" | "name" | "startedBy">;

/**
 * The scope's workflows as Integrations lists its sources: cards grouped by how each starts, which
 * open the workflow's page. A workflow whose latest run failed is marked as an integration that
 * needs attention is.
 */
function WorkflowCatalog({
  workflows,
  scope,
  now,
  costs,
}: {
  workflows: readonly WorkflowListEntry[];
  scope: BackofficeRouteScope;
  now: number;
  costs: Promise<WorkflowCosts>;
}) {
  const costRead = useWorkflowCosts(costs);
  const items = workflows.map(
    (workflow): IntegrationCatalogItem => ({
      id: workflow.scriptPath,
      label: workflow.name,
      description: describeWorkflow(workflow, now, costRead),
      icon: { kind: "symbol", name: SECTION_ICONS.workflows },
      categories: [START_GROUPS[workflow.starts]],
      attention: workflow.latestRun?.status === "errored" ? "Latest run failed" : null,
      to: workflowsPath(scope, {
        scriptPath: workflow.scriptPath,
        filter: { kind: "all" },
        run: null,
      }),
    }),
  );
  return (
    <IntegrationCatalog
      label="Workflows"
      itemNoun={{ one: "workflow", other: "workflows" }}
      searchExamples="like a weekly digest"
      items={items}
      leadingCategoryIds={START_GROUP_ORDER}
      setApartCategoryId={null}
      toolbarBleed={backofficePageBleedClassName}
      complete
      expanded={null}
      scrollsToExpanded={false}
      footer={null}
      empty={
        <EmptyState
          title="No workflows yet"
          description="Saved workflows appear here once they run or a route starts them, with how each of their runs went."
          action={null}
        />
      }
    />
  );
}

/**
 * What starts a workflow and how its runs went, for its card: when it last ran, how many runs
 * failed, and what they cost in AI this month once the ledger was read.
 */
function describeWorkflow(
  workflow: WorkflowListEntry,
  now: number,
  costs: WorkflowCosts | null,
): string {
  const latest = workflow.latestRun;
  const runs =
    latest === null
      ? "Has not run yet"
      : `${workflow.runCount} ${workflow.runCount === 1 ? "run" : "runs"}${
          workflow.erroredCount === 0 ? "" : `, ${workflow.erroredCount} failed`
        }, latest ${formatRelativeTime(latest.at, now)}`;
  const cost = costs === null ? null : describeWorkflowCost(costs, workflow.scriptPath);
  return [...workflow.startedBy, runs, ...(cost === null ? [] : [cost])].join(" · ");
}

/**
 * What a workflow's runs cost in AI this month, saying so when they cost nothing, so a workflow
 * without model calls or agents reads as free rather than untracked. Null where no ledger was read.
 */
function describeWorkflowCost(costs: WorkflowCosts, scriptPath: string): string | null {
  if (costs.kind !== "read") {
    return null;
  }
  const total = costs.byScriptPath[scriptPath] ?? null;
  // A file the read did not list may be one of the files it left out, of unknown cost.
  if (total === null && costs.unlisted > 0) {
    return null;
  }
  // Usage recorded before it named its workflow is in no file's cost, so "recorded".
  return `${total === null || total === "0" ? "no AI cost recorded" : formatNanoUsd(total)} this month`;
}

/** The workflows' costs once read, so the cards show without waiting on the ledger; null until. */
function useWorkflowCosts(costs: Promise<WorkflowCosts>): WorkflowCosts | null {
  const [read, setRead] = useState<WorkflowCosts | null>(null);
  useEffect(() => {
    let current = true;
    void costs.then((resolved) => {
      if (current) {
        setRead(resolved);
      }
    });
    return () => {
      current = false;
    };
  }, [costs]);
  return read;
}

/** One workflow's runs, with the opened run beside or above them. */
function WorkflowView({
  selectedScope,
  workflow,
  view,
  scope,
  replica,
  now,
}: {
  selectedScope: BackofficeScopeSelection;
  workflow: ShownWorkflow;
  view: WorkflowsView;
  scope: BackofficeRouteScope;
  replica: LofiSqliteClient;
  now: number;
}) {
  const navigate = useNavigate();
  const runsRead = useAutomationRead(replica, "workflowScriptRuns", {
    scriptPath: workflow.scriptPath,
    limit: RUN_LIMIT,
  });
  const runs = useMemo(
    () => (runsRead.status === "ready" ? projectWorkflowHealthRuns(runsRead.data) : null),
    [runsRead],
  );
  const stepCosts = useWorkflowStepCosts(
    workflowStepCostsPath(scope, workflow.scriptPath, null),
    // Read again as runs start and end.
    runs === null ? "" : runs.map((run) => run.status).join(),
  );

  if (runsRead.status === "error") {
    return (
      <BackofficeSystemState
        tone="error"
        title={`The runs of ${workflow.name} could not be read.`}
        description={runsRead.message}
      />
    );
  }
  if (runs === null) {
    return <PaneSpinner label={`Reading the runs of ${workflow.name}`} />;
  }

  // Links pin the workflow, because without it the page shows its first workflow.
  const at = (next: Pick<WorkflowsView, "filter" | "run">) =>
    workflowsPath(scope, { scriptPath: workflow.scriptPath, ...next });
  const paths: WorkflowHealthPaths = {
    filter: (filter) => at({ filter, run: view.run }),
    run: (instanceId, stepRecordId) =>
      at({
        filter: view.filter,
        run: { workflowName: CODEMODE_WORKFLOW, instanceId, stepRecordId },
      }),
    close: at({ filter: view.filter, run: null }),
  };
  const opened = view.run;
  return (
    <WorkflowHealth
      activity={
        <EventActivity
          selectedScope={selectedScope}
          replica={replica}
          workflowScript={workflow.scriptPath}
          filters={null}
          // A trace opens with the workflow's runs as they were, so the page stays in place.
          tracePath={(trace) => withOpenedTrace(at({ filter: view.filter, run: view.run }), trace)}
          empty={{
            title: "No event has reached it yet",
            description:
              "Events from schedules and integrations that start or reach its runs appear here. Runs started by hand or by an agent do not.",
          }}
        />
      }
      name={workflow.name}
      startedBy={workflow.startedBy}
      path={workflow.scriptPath}
      runs={runs}
      filter={view.filter}
      openedRun={
        opened === null
          ? null
          : {
              id: opened.instanceId,
              view: (
                <WorkflowRunDetail
                  key={opened.instanceId}
                  replica={replica}
                  reference={{ workflowName: opened.workflowName, instanceId: opened.instanceId }}
                  selectedStepRecordId={opened.stepRecordId}
                  // Selecting a step inside the run keeps the run's place in history.
                  onSelectStepRecord={(stepRecordId) => {
                    void navigate(
                      at({
                        filter: view.filter,
                        run: { ...opened, stepRecordId },
                      }),
                      { replace: true, preventScrollReset: true },
                    );
                  }}
                  presentation={{ kind: "standalone" }}
                  costsIn={scope}
                />
              ),
            }
      }
      paths={paths}
      now={now}
      stepCosts={healthStepCosts(stepCosts)}
    />
  );
}
