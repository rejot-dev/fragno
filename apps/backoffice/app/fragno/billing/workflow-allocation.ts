import type { BackofficeAllocation } from "@fragno-dev/backoffice-api/v0/shared/allocation";
import {
  backofficeScopePathSegment,
  type BackofficeContextScope,
} from "@fragno-dev/backoffice-api/v0/shared/scope";

import type { BillingAllocationNodeInput } from "./contracts";

/**
 * Backoffice's axis of what each workflow cost: the scope a workflow file is in, then the file.
 * Its runs are not nodes of their own: a workflow on a schedule runs thousands of times a month,
 * each of which would add a row per month and kind of cost that every read of the file ranks.
 */
const WORKFLOW_AXIS = "workflow";

/**
 * `allocation`, with its usage also allocated to the workflow file at `scriptPath` in `scope`, which
 * a run of it does: whatever started the run, and whatever workflow that ran in. A run another
 * workflow started is its own file's, not the other's, so no usage counts for two files.
 */
export function allocateToWorkflow(
  allocation: BackofficeAllocation,
  scope: BackofficeContextScope,
  scriptPath: string,
): BackofficeAllocation {
  return {
    ...allocation,
    backoffice: {
      ...allocation.backoffice,
      [WORKFLOW_AXIS]: [backofficeScopePathSegment(scope), scriptPath],
    },
  };
}

/** The node of `scope` on the workflow axis, whose children are its workflow files. */
export function workflowsAllocationNode(
  scope: BackofficeContextScope,
): Pick<BillingAllocationNodeInput, "owner" | "axis" | "path"> {
  return { owner: "backoffice", axis: WORKFLOW_AXIS, path: [backofficeScopePathSegment(scope)] };
}
