import { BILLING_ALLOCATION_NODE_MAX_CHILDREN } from "@fragno-dev/backoffice-api/v0/billing";
import {
  backofficeScopeRootOwner,
  type BackofficeContextScope,
} from "@fragno-dev/backoffice-api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";

import { workflowsAllocationNode } from "@/fragno/billing/workflow-allocation";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

/**
 * What AI cost each workflow of a scope this UTC month, in nano-USD, by the path of its file: the
 * costliest only, as a ledger reads them. Untracked where no ledger pays for the scope's work, as
 * in System scope; failed when its ledger could not be read.
 */
export type WorkflowCosts =
  | { kind: "read"; period: string; byScriptPath: Record<string, string> }
  | { kind: "untracked" }
  | { kind: "failed"; message: string };

/** Reads `scope`'s workflow costs in the ledger of its root owner, in one read. */
export async function readWorkflowCosts(
  context: Readonly<RouterContextProvider>,
  scope: BackofficeContextScope,
): Promise<WorkflowCosts> {
  const { runtime } = context.get(BackofficeWorkerContext);
  const owner = backofficeScopeRootOwner(scope);
  if (owner === null || !runtime.config.bindings.billing) {
    return { kind: "untracked" };
  }
  const period = new Date().toISOString().slice(0, 7);
  try {
    const node = await runtime.objects.billing.for(owner).commands.getAllocationNode({
      ...workflowsAllocationNode(scope),
      periods: [period],
      children: { rankedBy: [period], limit: BILLING_ALLOCATION_NODE_MAX_CHILDREN },
    });
    return {
      kind: "read",
      period,
      byScriptPath: Object.fromEntries(
        node.children.map(({ segment, periods: [{ cost }] }) => [segment, cost.total]),
      ),
    };
  } catch (error) {
    // The page shows its workflows without what they cost.
    return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
  }
}
