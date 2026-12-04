import type { BillingAiCost } from "@fragno-dev/backoffice-api/v0/billing";
import { parseStepKey } from "@fragno-dev/workflows/step-identity";
import { SurfacePanel } from "@fragno-private/design-system/layout/surface-panel";
import type { WorkflowHealthStepCosts } from "@fragno-private/design-system/workflow-runs/workflow-health";
import { useEffect, useState, type ReactNode } from "react";

import { AiCostTable, type AiCostRow } from "@/components/backoffice/ai-cost-table";
import { formatNanoUsd } from "@/fragno/billing/nano-usd";
import {
  workflowRunStepSegment,
  workflowStepNameSegment,
} from "@/fragno/billing/workflow-allocation";

import type { WorkflowStepCosts } from "./workflow-costs.server";

/**
 * What a workflow's steps cost, from the Workflows tab's resource route at `path`, read again
 * whenever the path or `progress` changes, such as when a step ends, so costs keep up with what was
 * read without polling; null while first reading, and where there is no path to read.
 */
export function useWorkflowStepCosts(
  path: string | null,
  progress: string,
): WorkflowStepCosts | null {
  const [read, setRead] = useState<{ path: string; costs: WorkflowStepCosts } | null>(null);
  useEffect(() => {
    if (path === null) {
      return () => {};
    }
    const controller = new AbortController();
    async function load(from: string) {
      let costs: WorkflowStepCosts;
      try {
        const response = await fetch(from, {
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        // This application-owned resource route returns what the ledger read, unchanged.
        costs = response.ok
          ? await response.json<WorkflowStepCosts>()
          : { kind: "failed", message: `Reading costs failed with status ${response.status}.` };
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        costs = { kind: "failed", message: error instanceof Error ? error.message : String(error) };
      }
      setRead({ path: from, costs });
    }
    void load(path);
    return () => {
      controller.abort();
    };
  }, [path, progress]);
  return read?.path === path ? read.costs : null;
}

const HEALTH_COST_LABEL = "AI cost this month";

/**
 * What each step of a workflow cost this month, by step name, as its health's steps column shows it:
 * none until read, or where no ledger pays for the scope's work. The ledger names steps as it can
 * hold them, so a step is looked up by that name.
 */
export function healthStepCosts(costs: WorkflowStepCosts | null): WorkflowHealthStepCosts | null {
  if (costs === null || costs.kind === "untracked") {
    return null;
  }
  if (costs.kind === "failed") {
    return { kind: "failed", label: HEALTH_COST_LABEL, message: costs.message };
  }
  const byName = new Map(costs.steps.map(({ step, cost }) => [step, formatNanoUsd(cost.total)]));
  return {
    kind: "read",
    label: HEALTH_COST_LABEL,
    costOf: (name) => byName.get(workflowStepNameSegment(name)) ?? null,
  };
}

/** A step by its key, as people know it: its name, and which of the steps of its name it is. */
export function workflowStepLabel(stepKey: string): string {
  const [{ type, name, occurrence }] = parseStepKey(stepKey).segments;
  const kind = type === "do" ? "" : ` (${type})`;
  return occurrence === 0 ? `${name}${kind}` : `${name}${kind} #${occurrence + 1}`;
}

/** The rows of what each step cost, then what the others did together, and work outside steps. */
function stepRows(costs: Extract<WorkflowStepCosts, { kind: "read" }>): AiCostRow[] {
  const rows: AiCostRow[] = costs.steps.map(({ step, cost }) => ({
    key: step,
    name: workflowStepLabel(step),
    cost,
  }));
  if (costs.otherSteps.count > 0) {
    rows.push({
      key: "other steps",
      name: `${costs.otherSteps.count} other steps`,
      cost: costs.otherSteps.cost,
    });
  }
  if (costs.outsideSteps.total !== "0") {
    rows.push({ key: "outside steps", name: "Outside steps", cost: costs.outsideSteps });
  }
  return rows;
}

/**
 * What a workflow's steps cost, as a panel headed `caption`: nothing where no ledger pays for the
 * scope's work.
 */
export function WorkflowStepCostsPanel({
  caption,
  costs,
}: {
  caption: string;
  costs: WorkflowStepCosts | null;
}) {
  if (costs?.kind === "untracked") {
    return null;
  }
  return (
    <SurfacePanel caption={caption} actions={null}>
      <StepCostsBody costs={costs} />
    </SurfacePanel>
  );
}

function StepCostsBody({ costs }: { costs: WorkflowStepCosts | null }) {
  if (costs === null) {
    return <Note>Reading what its steps cost…</Note>;
  }
  if (costs.kind === "failed") {
    return <Note>What its steps cost could not be read: {costs.message}</Note>;
  }
  if (costs.kind === "untracked") {
    return null;
  }
  // Older runs' usage was recorded before it named their steps, so none may be recorded for a run
  // that did use AI.
  if (costs.total.total === "0") {
    return <Note>No AI cost was recorded for its steps.</Note>;
  }
  return <AiCostTable nameLabel="Step" rows={stepRows(costs)} total={costs.total} />;
}

/**
 * What one step of a run cost, by its key: null until read, where untracked, and for a step beyond
 * the costliest the read named, whose cost is summed with the other steps'.
 */
export function stepCost(costs: WorkflowStepCosts | null, stepKey: string): BillingAiCost | null {
  if (costs?.kind !== "read") {
    return null;
  }
  const segment = workflowRunStepSegment(stepKey);
  const named = costs.steps.find(({ step }) => step === segment);
  if (named !== undefined) {
    return named.cost;
  }
  return costs.otherSteps.count === 0 ? NO_AI_COST : null;
}

const NO_AI_COST: BillingAiCost = {
  total: "0",
  agents: "0",
  models: "0",
  workersAi: "0",
  webSearch: "0",
  uncategorized: "0",
};

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="border-t border-[color:var(--bo-border)] px-space-150 py-space-100 text-sm text-[var(--bo-muted)]">
      {children}
    </p>
  );
}
