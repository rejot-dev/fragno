import type { WorkflowHealthFilter } from "@leyway/design-system/workflow-runs/workflow-health";

import {
  backofficeRouteScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import {
  backofficeRouteScopePath,
  type BackofficeRouteScope,
} from "@/backoffice-runtime/route-scope";
import { CODEMODE_WORKFLOW } from "@/fragno/automation/engine/codemode-invocation";
import type { WorkflowRunReference } from "@/routes/backoffice/automations/script-view/workflow-run-presentation";

function workflowsScopePath(scope: BackofficeRouteScope): string {
  return `/backoffice/workflows/${backofficeRouteScopePath(scope)}`;
}

/**
 * A run open on Workflows, which the page shows among the runs of the saved workflow it ran,
 * or on its own when it ran none.
 */
export function workflowRunPath(scope: BackofficeResolvedScope, run: WorkflowRunReference): string {
  return workflowsPath(backofficeRouteScopeFromResolvedScope(scope), {
    scriptPath: null,
    filter: { kind: "all" },
    run: { workflowName: run.workflowName, instanceId: run.instanceId, stepRecordId: null },
  });
}

// Workflows keeps the workflow it shows, which of its runs the list shows, and the run open
// with its selected step in the URL. A workflow goes by its script's path.
const WORKFLOW_SCRIPT_PATH_PARAM = "workflow";
const WORKFLOW_FILTER_PARAM = "show";
const WORKFLOW_FILTER_STEP_PARAM = "at";
const WORKFLOW_RUN_PARAM = "run";
// Nearly every run Workflows opens is a Codemode run, so only other runs name their workflow.
const WORKFLOW_RUN_WORKFLOW_PARAM = "runOf";
const WORKFLOW_RUN_STEP_PARAM = "step";

/** A run open on Workflows, on the step record it selects. */
export type WorkflowsRun = WorkflowRunReference & { stepRecordId: string | null };

/**
 * What Workflows shows; null where nothing is picked. A run opened without its workflow
 * shows among the runs of the saved workflow it ran, or on its own.
 */
export type WorkflowsView = {
  scriptPath: string | null;
  filter: WorkflowHealthFilter;
  run: WorkflowsRun | null;
};

export function workflowsPath(
  scope: BackofficeRouteScope,
  { scriptPath, filter, run }: WorkflowsView,
): string {
  const search = new URLSearchParams();
  if (scriptPath !== null) {
    search.set(WORKFLOW_SCRIPT_PATH_PARAM, scriptPath);
  }
  if (filter.kind !== "all") {
    search.set(WORKFLOW_FILTER_PARAM, filter.kind);
  }
  // Failures outside every step go without a step.
  if (filter.kind === "step" && filter.step !== null) {
    search.set(WORKFLOW_FILTER_STEP_PARAM, filter.step);
  }
  if (run !== null) {
    search.set(WORKFLOW_RUN_PARAM, run.instanceId);
    if (run.workflowName !== CODEMODE_WORKFLOW) {
      search.set(WORKFLOW_RUN_WORKFLOW_PARAM, run.workflowName);
    }
    if (run.stepRecordId !== null) {
      search.set(WORKFLOW_RUN_STEP_PARAM, run.stepRecordId);
    }
  }
  const query = search.toString();
  return `${workflowsScopePath(scope)}${query === "" ? "" : `?${query}`}`;
}

/**
 * Where Workflows reads what the workflow at `scriptPath` cost by step: across its runs this
 * month, or in `run`, a generation of its instance, which started in the month `startedIn`.
 */
export function workflowStepCostsPath(
  scope: BackofficeRouteScope,
  scriptPath: string,
  run: { instanceId: string; runGeneration: number; startedIn: string } | null,
): string {
  const search = new URLSearchParams({ file: scriptPath });
  if (run !== null) {
    search.set("run", run.instanceId);
    search.set("generation", String(run.runGeneration));
    search.set("since", run.startedIn);
  }
  return `${workflowsScopePath(scope)}/step-costs?${search}`;
}

export function workflowsView(searchParams: URLSearchParams): WorkflowsView {
  const instanceId = searchParams.get(WORKFLOW_RUN_PARAM);
  const filterKind = searchParams.get(WORKFLOW_FILTER_PARAM);
  return {
    scriptPath: searchParams.get(WORKFLOW_SCRIPT_PATH_PARAM),
    filter:
      filterKind === "failed"
        ? { kind: "failed" }
        : filterKind === "step"
          ? { kind: "step", step: searchParams.get(WORKFLOW_FILTER_STEP_PARAM) }
          : { kind: "all" },
    run:
      instanceId === null
        ? null
        : {
            workflowName: searchParams.get(WORKFLOW_RUN_WORKFLOW_PARAM) ?? CODEMODE_WORKFLOW,
            instanceId,
            stepRecordId: searchParams.get(WORKFLOW_RUN_STEP_PARAM),
          },
  };
}
