import { BILLING_ALLOCATION_NODE_MAX_CHILDREN, type BillingAiCost } from "@leyway/api/v0/billing";
import { backofficeScopeRootOwner, type BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";

import type { BillingAllocationBranch } from "@/fragno/billing";
import {
  workflowRunAllocationNode,
  workflowsAllocationNode,
  workflowStepsAllocationNode,
} from "@/fragno/billing/workflow-allocation";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

/**
 * What AI cost each workflow of a scope this UTC month, in nano-USD, by the path of its file: the
 * costliest only, as a ledger reads them, and how many other files cost something, which are not
 * listed. Untracked where no ledger pays for the scope's work, as in System scope; failed when its
 * ledger could not be read.
 */
export type WorkflowCosts =
  | { kind: "read"; period: string; byScriptPath: Record<string, string>; unlisted: number }
  | { kind: "untracked" }
  | { kind: "failed"; message: string };

/**
 * What AI cost a workflow's steps, by kind of work, over the UTC months read, from `from` to this
 * one: in total, outside any step, and in each of the costliest steps over them, the rest summed.
 * A run's steps are by key, and a workflow's across its runs by name.
 */
export type WorkflowStepCosts =
  | {
      kind: "read";
      from: string;
      total: BillingAiCost;
      outsideSteps: BillingAiCost;
      steps: { step: string; cost: BillingAiCost }[];
      otherSteps: { count: number; cost: BillingAiCost };
    }
  | { kind: "untracked" }
  | { kind: "failed"; message: string };

/** How many steps a breakdown names; a workflow with more names its steps after their items. */
const STEPS_SHOWN = 50;

const AI_COST_FIELDS = [
  "total",
  "agents",
  "models",
  "workersAi",
  "webSearch",
  "uncategorized",
] as const satisfies readonly (keyof BillingAiCost)[];

function sumAiCosts(costs: readonly BillingAiCost[]): BillingAiCost {
  const sum = (amount: (cost: BillingAiCost) => string) =>
    costs.reduce((total, cost) => total + BigInt(amount(cost)), 0n).toString();
  return {
    ...(Object.fromEntries(
      AI_COST_FIELDS.map((field) => [field, sum((cost) => cost[field])]),
    ) as Omit<BillingAiCost, "transcription">),
    transcription: {
      audioMs: sum((cost) => cost.transcription.audioMs),
      nanoEur: sum((cost) => cost.transcription.nanoEur),
    },
  };
}

/** The ledger `scope`'s work is paid from, or null where none is. */
function ledgerOf(context: Readonly<RouterContextProvider>, scope: BackofficeContextScope) {
  const { runtime } = context.get(BackofficeWorkerContext);
  const owner = backofficeScopeRootOwner(scope);
  return owner === null || !runtime.config.bindings.billing
    ? null
    : runtime.objects.billing.for(owner).commands;
}

function failure(error: unknown) {
  return {
    kind: "failed" as const,
    message: error instanceof Error ? error.message : String(error),
  };
}

/** Reads `scope`'s workflow costs in the ledger of its root owner, in one read. */
export async function readWorkflowCosts(
  context: Readonly<RouterContextProvider>,
  scope: BackofficeContextScope,
): Promise<WorkflowCosts> {
  const ledger = ledgerOf(context, scope);
  if (ledger === null) {
    return { kind: "untracked" };
  }
  const period = new Date().toISOString().slice(0, 7);
  try {
    const node = await ledger.getAllocationBranch({
      ...workflowsAllocationNode(scope),
      periods: [period],
      children: { periods: [period], limit: BILLING_ALLOCATION_NODE_MAX_CHILDREN },
    });
    return {
      kind: "read",
      period,
      byScriptPath: Object.fromEntries(
        node.children.map(({ segment, periods: [{ cost }] }) => [segment, cost.total]),
      ),
      unlisted: node.otherChildren.count,
    };
  } catch (error) {
    // The page shows its workflows without what they cost.
    return failure(error);
  }
}

/** A node's costs over every period it was read for. */
function stepCosts(node: BillingAllocationBranch): WorkflowStepCosts {
  return {
    kind: "read",
    from: node.periods[0].period,
    total: sumAiCosts(node.periods.map(({ cost }) => cost)),
    outsideSteps: sumAiCosts(node.own.map(({ cost }) => cost)),
    steps: node.children.map(({ segment, periods }) => ({
      step: segment,
      cost: sumAiCosts(periods.map(({ cost }) => cost)),
    })),
    otherSteps: {
      count: node.otherChildren.count,
      cost: sumAiCosts(node.otherChildren.periods.map(({ cost }) => cost)),
    },
  };
}

/** What each step of the workflow at `scriptPath` cost this UTC month, across its runs. */
export async function readWorkflowStepCosts(
  context: Readonly<RouterContextProvider>,
  scope: BackofficeContextScope,
  scriptPath: string,
): Promise<WorkflowStepCosts> {
  const ledger = ledgerOf(context, scope);
  if (ledger === null) {
    return { kind: "untracked" };
  }
  const period = new Date().toISOString().slice(0, 7);
  try {
    return stepCosts(
      await ledger.getAllocationBranch({
        ...workflowStepsAllocationNode(scope, scriptPath),
        periods: [period],
        children: { periods: [period], limit: STEPS_SHOWN },
      }),
    );
  } catch (error) {
    return failure(error);
  }
}

/**
 * What each step of one run cost, by step key, over the UTC months from the one it started in to
 * this one, at most the last twelve: a run's usage is charged in the months it worked, and a ledger
 * read covers at most twelve. A run is one generation of its instance, as a route that restarts the
 * instance starts another.
 */
export async function readWorkflowRunCosts(
  context: Readonly<RouterContextProvider>,
  scope: BackofficeContextScope,
  run: { scriptPath: string; instanceId: string; runGeneration: number; startedIn: string },
): Promise<WorkflowStepCosts> {
  const ledger = ledgerOf(context, scope);
  if (ledger === null) {
    return { kind: "untracked" };
  }
  const periods = monthsSince(run.startedIn, new Date().toISOString().slice(0, 7));
  try {
    return stepCosts(
      await ledger.getAllocationBranch({
        ...workflowRunAllocationNode({ scope, ...run }),
        periods,
        children: { periods: periods, limit: STEPS_SHOWN },
      }),
    );
  } catch (error) {
    return failure(error);
  }
}

/** The months from `first` to `last`, both `YYYY-MM`, oldest first: the last twelve at most. */
function monthsSince(first: string, last: string): string[] {
  const index = (month: string) => {
    const [year, number] = month.split("-").map(Number);
    return year * 12 + number - 1;
  };
  const end = index(last);
  const start = Math.max(Math.min(index(first), end), end - 11);
  return Array.from({ length: end - start + 1 }, (_, offset) => {
    const month = start + offset;
    return `${String(Math.floor(month / 12)).padStart(4, "0")}-${String((month % 12) + 1).padStart(2, "0")}`;
  });
}
