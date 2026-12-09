import type { BackofficeAllocation } from "@fragno-dev/backoffice-api/v0/shared/allocation";
import {
  backofficeScopePathSegment,
  type BackofficeContextScope,
} from "@fragno-dev/backoffice-api/v0/shared/scope";
import { buildStepKey, parseStepKey } from "@fragno-dev/workflows/step-identity";

import type { BillingAllocationBranchInput } from "./contracts";

/**
 * Backoffice's axis of what each workflow run cost: the scope a workflow file is in, the file, the
 * run's instance, which of its runs it is, and the step, by its key. An instance a route restarts
 * runs again from scratch, so each run's steps are its own. A scope's node holds its files, so
 * listing them never reads runs; only reading a file's node would rank its runs.
 */
const WORKFLOW_AXIS = "workflow";

/**
 * Backoffice's axis of what each step of a workflow cost across its runs: the scope, the file, and
 * the step, by its name, so the occurrences of a step in a loop add up, as do steps of one name and
 * different types, which a workflow's health counts as one step. A step named after the item it
 * handles, such as `save ${id}`, is a step of its own per item.
 */
const STEPS_AXIS = "steps";

/** A run of a workflow file: its instance, and which run of the instance it is. */
type WorkflowRun = {
  scope: BackofficeContextScope;
  scriptPath: string;
  instanceId: string;
  runGeneration: number;
};

/** A run's path on the workflow axis. */
function runPath({ scope, scriptPath, instanceId, runGeneration }: WorkflowRun): string[] {
  return [
    backofficeScopePathSegment(scope),
    segment(scriptPath),
    segment(instanceId),
    String(runGeneration),
  ];
}

/**
 * A segment of what its workflow's author named, such as a file, run, or step: allocation segments
 * hold no control characters, and at most 1,024 others. Unlike apps' opaque identifiers, these are
 * names, which a ledger keeps after the workflow is gone, so names that differ only past the limit
 * or in control characters share a node.
 */
function segment(value: string): string {
  return value.replaceAll(/\p{Cc}/gu, " ").slice(0, 1024);
}

// Short enough that the step's type and occurrence fit beside it in a segment.
const STEP_NAME_LENGTH = 960;

/**
 * A step's key as a run's node names its child: the key, with its name shortened so the key still
 * parses. Codemode workflows nest no steps, so a step's key is the key of one step.
 */
export function workflowRunStepSegment(stepKey: string): string {
  const [{ type, name, occurrence }] = parseStepKey(stepKey).segments;
  return buildStepKey(type, segment(name).slice(0, STEP_NAME_LENGTH), occurrence);
}

/** A step's name as a file's node on the steps axis names its child. */
export function workflowStepNameSegment(name: string): string {
  return segment(name);
}

/**
 * `allocation`, with its usage also allocated to a run of the workflow file at `scriptPath`, as
 * everything the run does outside its steps is: whatever started the run, and whatever workflow
 * that ran in. A run another workflow started is its own file's, so no usage counts for two files.
 */
export function allocateToWorkflowRun(
  allocation: BackofficeAllocation,
  run: WorkflowRun,
): BackofficeAllocation {
  const file = [backofficeScopePathSegment(run.scope), segment(run.scriptPath)];
  return {
    ...allocation,
    backoffice: {
      ...allocation.backoffice,
      [WORKFLOW_AXIS]: runPath(run),
      [STEPS_AXIS]: file,
    },
  };
}

/** `allocation`, with its usage also allocated to the step `stepKey` of a workflow run. */
export function allocateToWorkflowStep(
  allocation: BackofficeAllocation,
  run: WorkflowRun,
  stepKey: string,
): BackofficeAllocation {
  const file = [backofficeScopePathSegment(run.scope), segment(run.scriptPath)];
  const [{ name }] = parseStepKey(stepKey).segments;
  return {
    ...allocation,
    backoffice: {
      ...allocation.backoffice,
      [WORKFLOW_AXIS]: [...runPath(run), workflowRunStepSegment(stepKey)],
      [STEPS_AXIS]: [...file, workflowStepNameSegment(name)],
    },
  };
}

type NodeAddress = Pick<BillingAllocationBranchInput, "owner" | "axis" | "path">;

/**
 * Whether `node` is a workflow file's on the workflow axis, whose children are every run of the
 * file in the periods read: a ledger ranks them all, thousands a month for a scheduled workflow.
 */
export function ranksWorkflowRuns(node: NodeAddress): boolean {
  return node.owner === "backoffice" && node.axis === WORKFLOW_AXIS && node.path.length === 2;
}

/** The node of `scope` on the workflow axis, whose children are its workflow files. */
export function workflowsAllocationNode(scope: BackofficeContextScope): NodeAddress {
  return { owner: "backoffice", axis: WORKFLOW_AXIS, path: [backofficeScopePathSegment(scope)] };
}

/** A run's node, whose children are its steps by key, and whose own usage was outside them. */
export function workflowRunAllocationNode(run: WorkflowRun): NodeAddress {
  return {
    owner: "backoffice",
    axis: WORKFLOW_AXIS,
    path: runPath(run),
  };
}

/**
 * A workflow file's node on the steps axis, whose children are its steps by name across its runs,
 * and whose own usage was outside them.
 */
export function workflowStepsAllocationNode(
  scope: BackofficeContextScope,
  scriptPath: string,
): NodeAddress {
  return {
    owner: "backoffice",
    axis: STEPS_AXIS,
    path: [backofficeScopePathSegment(scope), segment(scriptPath)],
  };
}
