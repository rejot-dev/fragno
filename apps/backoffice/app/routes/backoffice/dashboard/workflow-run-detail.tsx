import type { LofiSqliteClient } from "@fragno-dev/lofi/sqlite";
import type { BillingAiCost } from "@leyway/api/v0/billing";
import { PaneSpinner } from "@leyway/design-system/feedback/pane-message";
import { WorkflowRunTimeline } from "@leyway/design-system/workflow-runs/workflow-run-timeline";
import { useMemo, type ReactNode } from "react";

import type { BackofficeRouteScope } from "@/backoffice-runtime/route-scope";
import { formatNanoUsd } from "@/fragno/billing/nano-usd";

import { formatTimestamp } from "../automations/formatting";
import type {
  AutomationWorkflowRun,
  WorkflowRunReference,
  WorkflowRunStep,
} from "../automations/script-view/workflow-run-presentation";
import { useWorkflowRunTimeline } from "../automations/script-view/workflow-run-timeline-presentation";
import { dashboardWorkflowStepCostsPath } from "./path";
import { stepCost, useWorkflowStepCosts, WorkflowStepCostsPanel } from "./workflow-step-costs-view";

/**
 * How the run sits on its page. On its own it draws its own time axis. Embedded in an event trace,
 * the trace's flame graph draws the run's time and owns the replay cursor.
 */
export type WorkflowRunDetailPresentation =
  | { kind: "standalone" }
  | {
      kind: "embedded";
      cursor: number | null;
      onHoverStepRecord: (stepRecordId: string | null) => void;
    };

/**
 * One workflow run as a step timeline, with the selected step's record or the run's outcome. It
 * draws no frame of its own because it fills a dashboard section. The page holds the selection,
 * which it names by step record id, as links and event traces name steps: only recorded steps have
 * one, so selecting a step the run has not reached selects the run.
 */
export function WorkflowRunDetail({
  replica,
  reference,
  selectedStepRecordId,
  onSelectStepRecord,
  presentation,
  costsIn,
}: {
  replica: LofiSqliteClient;
  reference: WorkflowRunReference;
  selectedStepRecordId: string | null;
  onSelectStepRecord: (stepRecordId: string | null) => void;
  presentation: WorkflowRunDetailPresentation;
  /** The scope whose Workflows tab reads what the run's steps cost. */
  costsIn: BackofficeRouteScope;
}) {
  const run = useWorkflowRunTimeline({ replica, reference });
  // Only runs of a workflow file have their steps' costs recorded.
  const program = run.instance?.codemode ?? null;
  // A restarted run starts again, after the instance was created.
  const startedIn =
    run.instance === null
      ? null
      : new Date(run.instance.startedAt ?? run.instance.createdAt).toISOString().slice(0, 7);
  const costs = useWorkflowStepCosts(
    program === null || run.instance === null || startedIn === null
      ? null
      : dashboardWorkflowStepCostsPath(costsIn, program.filename, {
          instanceId: run.instance.instanceId,
          runGeneration: run.instance.runGeneration,
          startedIn,
        }),
    runProgress(run.instance),
  );
  const stepRecordsByStepId = run.timeline?.stepRecordsByStepId;
  const stepIdsByRecordId = useMemo(
    () => new Map([...(stepRecordsByStepId ?? [])].map(([stepId, record]) => [record.id, stepId])),
    [stepRecordsByStepId],
  );

  if (run.error) {
    return <p className="py-space-200 text-sm text-[var(--bo-failed)]">{run.error}</p>;
  }
  if (!run.instance || !run.timeline) {
    if (run.isLoading) {
      return <PaneSpinner label="Synchronizing the workflow run" />;
    }
    return (
      <p className="py-space-200 text-sm text-[var(--bo-muted)]">
        {`There is no run ${reference.instanceId} of ${reference.workflowName} in this scope.`}
      </p>
    );
  }

  const { instance, timeline } = run;
  const selectedStepId =
    selectedStepRecordId === null ? null : (stepIdsByRecordId.get(selectedStepRecordId) ?? null);
  const selectedRecord =
    selectedStepId === null ? null : (timeline.stepRecordsByStepId.get(selectedStepId) ?? null);
  const unmatchedSteps =
    timeline.unmappedStepCount === 0 ? null : (
      <span
        className="text-[var(--bo-waiting)]"
        title="Recorded steps that the run's program does not account for."
      >
        {timeline.unmappedStepCount} unmatched {timeline.unmappedStepCount === 1 ? "step" : "steps"}
      </span>
    );
  const deletedSteps =
    instance.stepsExpiredAt === null ? null : (
      <span
        className="text-[var(--bo-muted)]"
        title="A run's steps are deleted 30 days after it finished; its outcome is kept."
      >
        Steps deleted
      </span>
    );

  return (
    <div className="flex flex-col">
      {presentation.kind === "embedded" && (unmatchedSteps !== null || deletedSteps !== null) ? (
        <p className="flex gap-gutter pt-space-100 text-xs">
          {unmatchedSteps}
          {deletedSteps}
        </p>
      ) : null}
      <WorkflowRunTimeline
        title={timeline.title}
        status={timeline.status}
        trigger={timeline.trigger}
        createdAt={timeline.createdAt}
        startedAt={timeline.startedAt}
        endedAt={timeline.endedAt}
        nodes={timeline.nodes}
        events={timeline.events}
        selectedStepId={selectedStepId}
        onSelectStep={(stepId) => {
          // Steps the run has not recorded yet have nothing to show, so they select the run.
          const recordId = timeline.stepRecordsByStepId.get(stepId)?.id ?? null;
          onSelectStepRecord(recordId === selectedStepRecordId ? null : recordId);
        }}
        presentation={
          presentation.kind === "standalone"
            ? {
                kind: "standalone",
                meta: (
                  <>
                    <span className="font-mono">{instance.instanceId}</span>
                    {unmatchedSteps}
                    {deletedSteps}
                  </>
                ),
                actions: null,
                surface: "flush",
              }
            : {
                kind: "embedded",
                cursor: presentation.cursor,
                onHoverStep: (stepId) => {
                  presentation.onHoverStepRecord(
                    stepId === null ? null : (timeline.stepRecordsByStepId.get(stepId)?.id ?? null),
                  );
                },
              }
        }
      />
      {selectedRecord ? (
        <StepRecordPanel
          step={selectedRecord}
          cost={program === null ? null : stepCost(costs, selectedRecord.stepKey)}
        />
      ) : (
        <>
          <RunOutcomePanel instance={instance} />
          {program === null ? null : (
            <WorkflowStepCostsPanel
              // A ledger read covers twelve months, so an older run's earlier months are not in it.
              caption={
                costs?.kind === "read" && startedIn !== null && costs.from > startedIn
                  ? `AI cost of this run by step · since ${costs.from}`
                  : "AI cost of this run by step"
              }
              costs={costs}
            />
          )}
        </>
      )}
    </div>
  );
}

/**
 * How far a run has come, which changes as it records a step, an attempt of one, or its end: what
 * it cost is read again then, at most once for each, rather than polled.
 */
function runProgress(instance: AutomationWorkflowRun | null): string {
  if (instance === null) {
    return "";
  }
  const attempts = instance.workflowSteps.reduce((sum, step) => sum + step.attempts, 0);
  return `${instance.status}:${instance.workflowSteps.length}:${attempts}`;
}

function StepRecordPanel({
  step,
  cost,
}: {
  step: WorkflowRunStep;
  /** What the step cost in AI, where known. */
  cost: BillingAiCost | null;
}) {
  const error = [step.errorName, step.errorMessage].filter(Boolean).join(": ");
  return (
    <DetailPanel title={step.name} eyebrow={`${step.type} step`}>
      <dl className="grid gap-x-space-200 gap-y-space-100 text-xs sm:grid-cols-4">
        <Fact label="Status" value={step.status} />
        {cost === null ? null : (
          <Fact
            label="AI cost"
            // Older runs' usage was recorded before it named their steps.
            value={cost.total === "0" ? "None recorded" : formatNanoUsd(cost.total)}
          />
        )}
        <Fact label="Attempts" value={`${step.attempts} / ${step.maxAttempts}`} />
        <Fact label="First written" value={formatTimestamp(step.createdAt)} />
        <Fact label="Last updated" value={formatTimestamp(step.updatedAt)} />
        {step.waitEventType ? <Fact label="Waits for" value={step.waitEventType} /> : null}
      </dl>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {step.result == null ? null : <JsonValue value={step.result} />}
    </DetailPanel>
  );
}

function RunOutcomePanel({ instance }: { instance: AutomationWorkflowRun }) {
  const error = [instance.errorName, instance.errorMessage].filter(Boolean).join(": ");
  if (!error && instance.output == null) {
    return null;
  }
  return (
    <DetailPanel title={error ? "Run error" : "Run output"} eyebrow="Outcome">
      {error ? <ErrorText>{error}</ErrorText> : <JsonValue value={instance.output} />}
    </DetailPanel>
  );
}

function DetailPanel({
  title,
  eyebrow,
  children,
}: {
  title: string;
  eyebrow: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-space-100 border-t border-[color:var(--bo-border)] py-space-150">
      <div>
        <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
          {eyebrow}
        </p>
        <h2 className="mt-space-050 text-sm font-semibold break-all text-[var(--bo-fg)]">
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[var(--bo-muted-2)]">{label}</dt>
      <dd className="truncate text-[var(--bo-fg)] tabular-nums">{value}</dd>
    </div>
  );
}

function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p className="bg-[var(--bo-failed-bg)] p-space-100 font-mono text-xs whitespace-pre-wrap text-[var(--bo-failed)]">
      {children}
    </p>
  );
}

function JsonValue({ value }: { value: unknown }) {
  return (
    <pre className="backoffice-scroll max-h-96 overflow-auto bg-[var(--bo-panel-2)] p-space-100 font-mono text-[11px] whitespace-pre-wrap text-[var(--bo-fg)]">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
