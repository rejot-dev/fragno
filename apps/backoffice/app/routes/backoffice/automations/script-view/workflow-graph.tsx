import { parseBackofficeUiResult } from "@fragno-private/backoffice-ui/result";
import { Icon } from "@fragno-private/design-system/icon";

import type {
  BranchNode,
  CaughtThrowNode,
  ConditionNode,
  LoopNode,
  ParallelNode,
  SourceRange,
  StepNode,
  TerminalNode,
  TryNode,
  WorkflowChildNode,
  WorkflowVisualizationSnapshot,
} from "@fragno-dev/workflow-visualizer-tokens";

import type { BackofficeRoutableResolvedScope } from "@/backoffice-runtime/resolved-scope";
import type { ResolvedWorkflowRuntimeToolCall } from "@/fragno/runtime-tools/workflow-catalog";

import { GraphBadge } from "./graph-badge";
import type { LinkedScrollViewport } from "./linked-scroll";
import { SourceLocationButton } from "./source-location-button";
import { WorkflowGeneratedUi, type WorkflowEventSender } from "./workflow-generated-ui";
import {
  createWorkflowGraphPresentation,
  workflowTerminalDetails,
  type WorkflowGraphDetailMode,
} from "./workflow-graph-presentation";
import { hasVisibleWorkflowOutput } from "./workflow-output";
import { WorkflowOutputDisclosure } from "./workflow-output-data";
import type {
  ScriptWorkflowRun,
  WorkflowRunEvent,
  WorkflowStepRunState,
} from "./workflow-run-presentation";
import { WorkflowStepCard } from "./workflow-step-card";
import {
  createWorkflowUiWaitPairings,
  workflowUiWaitRunState,
  type WorkflowUiWaitPairings,
} from "./workflow-ui-wait-pairing";

export function ScriptWorkflowGraph({
  visualization,
  detailMode,
  runtimeToolCallsByStepId,
  selectedRun,
  sourceCode,
  scrollViewport,
  fillHeight = false,
  currentScope,
  workflowEventSender,
  onSourceSelect,
}: {
  visualization: WorkflowVisualizationSnapshot;
  detailMode: WorkflowGraphDetailMode;
  runtimeToolCallsByStepId: ReadonlyMap<string, readonly ResolvedWorkflowRuntimeToolCall[]>;
  selectedRun: ScriptWorkflowRun | null;
  sourceCode?: string;
  scrollViewport?: LinkedScrollViewport;
  fillHeight?: boolean;
  currentScope?: BackofficeRoutableResolvedScope;
  workflowEventSender?: WorkflowEventSender;
  onSourceSelect?: (source: SourceRange) => void;
}) {
  const workflows = visualization.graph.nodes.filter((node) => node.kind === "workflow");
  const presentation = createWorkflowGraphPresentation(visualization);

  return (
    <div
      {...scrollViewport}
      tabIndex={0}
      aria-label="Workflow graph"
      className={`backoffice-scroll overflow-auto overscroll-contain bg-[var(--bo-panel-2)] p-space-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--bo-accent)] ${fillHeight ? "h-full min-h-0" : "max-h-[calc(100vh-10rem)] min-h-[36rem]"}`}
    >
      {workflows.length === 0 ? (
        <NonWorkflowMessage />
      ) : (
        <div className="space-y-space-200">
          {workflows.map((workflow) => {
            const workflowRun =
              selectedRun?.workflowName === workflow.name ? selectedRun : undefined;
            const uiWaitPairings = createWorkflowUiWaitPairings({
              childrenByParent: presentation.childrenByParent,
              stepStatesByNodeId: workflowRun?.stepStatesByNodeId,
            });
            return (
              <section key={workflow.id} aria-labelledby={`${workflow.id}-title`}>
                <h3
                  id={`${workflow.id}-title`}
                  className="mb-space-100 truncate px-space-050 text-[10px] font-semibold tracking-[0.16em] text-[var(--bo-muted-2)] uppercase"
                  title={workflow.name}
                >
                  {workflow.name}
                </h3>
                <RuntimeMismatchNotice
                  run={workflowRun}
                  sourceCode={sourceCode}
                  sourcePath={workflow.source.path}
                />

                {detailMode === "ui" ? (
                  <WorkflowUiResults
                    workflowId={workflow.id}
                    childrenByParent={presentation.childrenByParent}
                    run={workflowRun}
                    uiWaitPairings={uiWaitPairings}
                    currentScope={currentScope}
                    workflowEventSender={workflowEventSender}
                    onSourceSelect={onSourceSelect}
                  />
                ) : (
                  <>
                    <WorkflowChildTree
                      parentId={workflow.id}
                      childrenByParent={presentation.childrenByParent}
                      detailMode={detailMode}
                      runtimeToolCallsByStepId={runtimeToolCallsByStepId}
                      stepStatesByNodeId={workflowRun?.stepStatesByNodeId}
                      uiWaitPairings={uiWaitPairings}
                      workflowEvents={workflowRun?.workflowEvents}
                      workflowRunRecordId={workflowRun?.id}
                      currentScope={currentScope}
                      workflowEventSender={workflowEventSender}
                      workflowEventWorkflowName={workflowRun?.instanceWorkflowName}
                      workflowInstanceId={workflowRun?.instanceId}
                      waitingEventTypes={workflowRun?.waitingEventTypes}
                      workflowRun={workflowRun}
                      onSourceSelect={onSourceSelect}
                    />
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}

      <WorkflowDiagnostics visualization={visualization} />
    </div>
  );
}

function WorkflowUiResults({
  workflowId,
  childrenByParent,
  run,
  uiWaitPairings,
  currentScope,
  workflowEventSender,
  onSourceSelect,
}: {
  workflowId: string;
  childrenByParent: Map<string, WorkflowChildNode[]>;
  run?: ScriptWorkflowRun;
  uiWaitPairings: WorkflowUiWaitPairings;
  currentScope?: BackofficeRoutableResolvedScope;
  workflowEventSender?: WorkflowEventSender;
  onSourceSelect?: (source: SourceRange) => void;
}) {
  const uiSteps = collectWorkflowUiSteps(workflowId, childrenByParent, run?.stepStatesByNodeId);
  const finalOutputIsRenderedByStep = workflowFinalOutputSourceNodeIds(
    workflowId,
    childrenByParent,
  ).some((nodeId) => uiSteps.some((step) => step.id === nodeId));
  const hasFinalOutput = workflowRunHasGeneratedUiOutput(run) && !finalOutputIsRenderedByStep;

  if (uiSteps.length === 0 && !hasFinalOutput) {
    return (
      <p className="mt-space-100 border border-dashed border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-100 text-xs text-[var(--bo-muted)]">
        No generated UI results yet.
      </p>
    );
  }

  return (
    <div className="mt-space-100 space-y-space-100">
      {uiSteps.map((step) => {
        const pair = uiWaitPairings.byUiStepId.get(step.id);
        return (
          <WorkflowStepCard
            key={step.id}
            step={step}
            continuationStep={pair?.waitStep}
            detailMode="ui"
            generatedUiState={pair?.uiState}
            runState={pair ? workflowUiWaitRunState(pair) : run?.stepStatesByNodeId.get(step.id)}
            workflowEvents={run?.workflowEvents}
            workflowRunRecordId={run?.id}
            currentScope={currentScope}
            workflowEventSender={workflowEventSender}
            workflowEventWorkflowName={run?.instanceWorkflowName}
            workflowInstanceId={run?.instanceId}
            waitingEventTypes={run?.waitingEventTypes}
            onSourceSelect={onSourceSelect}
          />
        );
      })}
      {hasFinalOutput ? <WorkflowFinalOutput run={run} /> : null}
    </div>
  );
}

function collectWorkflowUiSteps(
  parentId: string,
  childrenByParent: Map<string, WorkflowChildNode[]>,
  stepStatesByNodeId?: ReadonlyMap<string, WorkflowStepRunState>,
): StepNode[] {
  return (childrenByParent.get(parentId) ?? []).flatMap((child) => {
    const nestedUiSteps = collectWorkflowUiSteps(child.id, childrenByParent, stepStatesByNodeId);
    if (child.kind !== "step") {
      return nestedUiSteps;
    }

    const runState = stepStatesByNodeId?.get(child.id);
    return runState?.status === "completed" &&
      parseBackofficeUiResult(runState.result).kind !== "ordinary"
      ? [child, ...nestedUiSteps]
      : nestedUiSteps;
  });
}

function workflowFinalOutputSourceNodeIds(
  parentId: string,
  childrenByParent: Map<string, WorkflowChildNode[]>,
): string[] {
  return (childrenByParent.get(parentId) ?? []).flatMap((child) => {
    const nestedSourceNodeIds = workflowFinalOutputSourceNodeIds(child.id, childrenByParent);
    if (
      child.kind === "terminal" &&
      child.terminalType === "final-return" &&
      child.value.kind === "workflow-child"
    ) {
      return [child.value.nodeId, ...nestedSourceNodeIds];
    }
    return nestedSourceNodeIds;
  });
}

function WorkflowFinalOutput({ run }: { run?: ScriptWorkflowRun }) {
  if (!workflowRunHasGeneratedUiOutput(run)) {
    return null;
  }

  return (
    <div
      data-workflow-final-output
      className="mt-space-100 border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-100"
    >
      <p className="text-[9px] font-semibold tracking-[0.2em] text-[var(--bo-muted-2)] uppercase">
        Final output
      </p>
      <div className="mt-space-100 border-t border-[color:var(--bo-border)] pt-space-100">
        <WorkflowGeneratedUi value={run.output} />
      </div>
    </div>
  );
}

function workflowRunHasGeneratedUiOutput(
  run: ScriptWorkflowRun | undefined,
): run is ScriptWorkflowRun {
  return run?.status === "complete" && parseBackofficeUiResult(run.output).kind !== "ordinary";
}

function WorkflowChildTree({
  parentId,
  childrenByParent,
  detailMode,
  runtimeToolCallsByStepId,
  stepStatesByNodeId,
  uiWaitPairings,
  workflowEvents,
  workflowRunRecordId,
  currentScope,
  workflowEventSender,
  workflowEventWorkflowName,
  workflowInstanceId,
  waitingEventTypes,
  workflowRun,
  onSourceSelect,
}: {
  parentId: string;
  childrenByParent: Map<string, WorkflowChildNode[]>;
  detailMode: WorkflowGraphDetailMode;
  runtimeToolCallsByStepId: ReadonlyMap<string, readonly ResolvedWorkflowRuntimeToolCall[]>;
  stepStatesByNodeId?: ReadonlyMap<string, WorkflowStepRunState>;
  uiWaitPairings: WorkflowUiWaitPairings;
  workflowEvents?: readonly WorkflowRunEvent[];
  workflowRunRecordId?: string;
  currentScope?: BackofficeRoutableResolvedScope;
  workflowEventSender?: WorkflowEventSender;
  workflowEventWorkflowName?: string;
  workflowInstanceId?: string;
  waitingEventTypes?: readonly string[];
  workflowRun?: ScriptWorkflowRun;
  onSourceSelect?: (source: SourceRange) => void;
}) {
  const children = (childrenByParent.get(parentId) ?? []).filter(
    (child) => !uiWaitPairings.uiStepIdByWaitStepId.has(child.id),
  );
  if (children.length === 0) {
    return null;
  }

  return (
    <ol className="ml-space-150 border-l border-[color:var(--bo-border-strong)] pl-space-200">
      {children.map((child) => {
        const pair = uiWaitPairings.byUiStepId.get(child.id);
        return (
          <li key={child.id} className="relative pt-space-100 first:pt-space-150">
            <span className="absolute top-7 -left-[1.65rem] flex h-5 w-5 items-center justify-center border border-[color:var(--bo-border-strong)] bg-[var(--bo-panel-2)] font-mono text-[9px] font-semibold text-[var(--bo-muted)] tabular-nums">
              {child.kind === "branch" ? child.index + 1 : child.order}
            </span>
            <WorkflowChildCard
              child={child}
              detailMode={detailMode}
              runtimeToolCalls={runtimeToolCallsByStepId.get(child.id)}
              continuationStep={pair?.waitStep}
              generatedUiState={pair?.uiState}
              runState={pair ? workflowUiWaitRunState(pair) : stepStatesByNodeId?.get(child.id)}
              workflowEvents={workflowEvents}
              workflowRunRecordId={workflowRunRecordId}
              currentScope={currentScope}
              workflowEventSender={workflowEventSender}
              workflowEventWorkflowName={workflowEventWorkflowName}
              workflowInstanceId={workflowInstanceId}
              waitingEventTypes={waitingEventTypes}
              workflowRun={workflowRun}
              onSourceSelect={onSourceSelect}
            />
            <WorkflowChildTree
              parentId={child.id}
              childrenByParent={childrenByParent}
              detailMode={detailMode}
              runtimeToolCallsByStepId={runtimeToolCallsByStepId}
              stepStatesByNodeId={stepStatesByNodeId}
              uiWaitPairings={uiWaitPairings}
              workflowEvents={workflowEvents}
              workflowRunRecordId={workflowRunRecordId}
              currentScope={currentScope}
              workflowEventSender={workflowEventSender}
              workflowEventWorkflowName={workflowEventWorkflowName}
              workflowInstanceId={workflowInstanceId}
              waitingEventTypes={waitingEventTypes}
              workflowRun={workflowRun}
              onSourceSelect={onSourceSelect}
            />
          </li>
        );
      })}
    </ol>
  );
}

function WorkflowChildCard({
  child,
  detailMode,
  runtimeToolCalls,
  continuationStep,
  generatedUiState,
  runState,
  workflowEvents,
  workflowRunRecordId,
  currentScope,
  workflowEventSender,
  workflowEventWorkflowName,
  workflowInstanceId,
  waitingEventTypes,
  workflowRun,
  onSourceSelect,
}: {
  child: WorkflowChildNode;
  detailMode: WorkflowGraphDetailMode;
  runtimeToolCalls?: readonly ResolvedWorkflowRuntimeToolCall[];
  continuationStep?: StepNode;
  generatedUiState?: WorkflowStepRunState;
  runState?: WorkflowStepRunState;
  workflowEvents?: readonly WorkflowRunEvent[];
  workflowRunRecordId?: string;
  currentScope?: BackofficeRoutableResolvedScope;
  workflowEventSender?: WorkflowEventSender;
  workflowEventWorkflowName?: string;
  workflowInstanceId?: string;
  waitingEventTypes?: readonly string[];
  workflowRun?: ScriptWorkflowRun;
  onSourceSelect?: (source: SourceRange) => void;
}) {
  switch (child.kind) {
    case "caught-throw":
      return <CaughtThrowCard caughtThrow={child} onSourceSelect={onSourceSelect} />;
    case "step":
      return (
        <WorkflowStepCard
          step={child}
          runtimeToolCalls={detailMode === "verbose" ? runtimeToolCalls : undefined}
          continuationStep={continuationStep}
          detailMode={detailMode}
          generatedUiState={generatedUiState}
          runState={runState}
          workflowEvents={workflowEvents}
          workflowRunRecordId={workflowRunRecordId}
          currentScope={currentScope}
          workflowEventSender={workflowEventSender}
          workflowEventWorkflowName={workflowEventWorkflowName}
          workflowInstanceId={workflowInstanceId}
          waitingEventTypes={waitingEventTypes}
          onSourceSelect={onSourceSelect}
        />
      );
    case "condition":
      return <ConditionCard condition={child} onSourceSelect={onSourceSelect} />;
    case "loop":
      return <LoopCard loop={child} onSourceSelect={onSourceSelect} />;
    case "parallel":
      return <ParallelCard parallel={child} onSourceSelect={onSourceSelect} />;
    case "try":
      return <TryCatchCard tryNode={child} onSourceSelect={onSourceSelect} />;
    case "branch":
      return <BranchCard branch={child} onSourceSelect={onSourceSelect} />;
    case "terminal":
      return (
        <TerminalCard
          terminal={child}
          detailMode={detailMode}
          workflowRun={workflowRun}
          onSourceSelect={onSourceSelect}
        />
      );
  }
  return null;
}

function ConditionCard({
  condition,
  onSourceSelect,
}: {
  condition: ConditionNode;
  onSourceSelect?: (source: SourceRange) => void;
}) {
  return (
    <div className="border border-[color:var(--bo-accent)]/40 bg-[var(--bo-accent-bg)] p-space-100">
      <div className="flex items-start justify-between gap-space-100">
        <div className="min-w-0">
          <div className="flex items-center gap-space-100 text-[9px] font-semibold tracking-[0.2em] text-[var(--bo-accent-fg)] uppercase">
            <Icon name="git-branch" className="h-3.5 w-3.5" />
            If
          </div>
          <code className="mt-space-100 block font-mono text-xs leading-5 break-all text-[var(--bo-fg)]">
            {condition.condition || "Condition still being written"}
          </code>
        </div>
        <div className="flex items-center gap-space-100">
          <SourceLocationButton source={condition.source} onSelect={onSourceSelect} />
          {condition.construction.status === "partial" ? (
            <GraphBadge label={condition.construction.phase} tone="warning" />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function LoopCard({
  loop,
  onSourceSelect,
}: {
  loop: LoopNode;
  onSourceSelect?: (source: SourceRange) => void;
}) {
  return (
    <div className="border border-violet-500/35 bg-violet-500/8 p-space-100">
      <div className="flex items-start justify-between gap-space-100">
        <div className="min-w-0">
          <div className="flex items-center gap-space-100 text-[9px] font-semibold tracking-[0.2em] text-violet-800 uppercase dark:text-violet-200">
            <Icon name="repeat" className="h-3.5 w-3.5" />
            {loop.loopType} loop
          </div>
          <code className="mt-space-100 block font-mono text-xs leading-5 break-all text-[var(--bo-fg)]">
            {loop.expression || "Loop header still being written"}
          </code>
        </div>
        <div className="flex items-center gap-space-100">
          <SourceLocationButton source={loop.source} onSelect={onSourceSelect} />
          {loop.construction.status === "partial" ? (
            <GraphBadge label={loop.construction.phase} tone="warning" />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ParallelCard({
  parallel,
  onSourceSelect,
}: {
  parallel: ParallelNode;
  onSourceSelect?: (source: SourceRange) => void;
}) {
  return (
    <div className="border border-sky-500/35 bg-sky-500/8 p-space-100">
      <div className="flex items-start justify-between gap-space-100">
        <div className="min-w-0">
          <div className="flex items-center gap-space-100 text-[9px] font-semibold tracking-[0.2em] text-sky-800 uppercase dark:text-sky-200">
            <Icon name="layers" className="h-3.5 w-3.5" />
            Parallel · {parallel.strategy}
          </div>
          <p className="mt-space-050 font-mono text-xs text-[var(--bo-fg)]">{parallel.label}</p>
        </div>
        <div className="flex items-center gap-space-100">
          <SourceLocationButton source={parallel.source} onSelect={onSourceSelect} />
          {parallel.construction.status === "partial" ? (
            <GraphBadge label={parallel.construction.phase} tone="warning" />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function CaughtThrowCard({
  caughtThrow,
  onSourceSelect,
}: {
  caughtThrow: CaughtThrowNode;
  onSourceSelect?: (source: SourceRange) => void;
}) {
  return (
    <div className="border border-amber-500/35 bg-amber-500/8 p-space-100">
      <div className="flex items-start justify-between gap-space-100">
        <div className="min-w-0">
          <div className="flex items-center gap-space-100 text-[9px] font-semibold tracking-[0.2em] text-amber-800 uppercase dark:text-amber-200">
            <Icon name="log-out" className="h-3.5 w-3.5" />
            Throw to catch
          </div>
          {caughtThrow.value ? (
            <code className="mt-space-050 block font-mono text-[11px] text-[var(--bo-muted)]">
              {caughtThrow.value}
            </code>
          ) : null}
        </div>
        <div className="flex items-center gap-space-100">
          <SourceLocationButton source={caughtThrow.source} onSelect={onSourceSelect} />
          {caughtThrow.construction.status === "partial" ? (
            <GraphBadge label={caughtThrow.construction.phase} tone="warning" />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function TryCatchCard({
  tryNode,
  onSourceSelect,
}: {
  tryNode: TryNode;
  onSourceSelect?: (source: SourceRange) => void;
}) {
  return (
    <div className="border border-[color-mix(in_srgb,var(--bo-blue-2)_35%,transparent)] bg-[color-mix(in_srgb,var(--bo-blue-2)_8%,transparent)] p-space-100">
      <div className="flex items-start justify-between gap-space-100">
        <div className="min-w-0">
          <div className="flex items-center gap-space-100 text-[9px] font-semibold tracking-[0.2em] text-[var(--bo-blue-1)] uppercase">
            <Icon name="git-branch" className="h-3.5 w-3.5" />
            Error boundary
          </div>
          <p className="mt-space-050 text-xs text-[var(--bo-muted)]">
            {tryNode.hasCatch && tryNode.hasFinally
              ? "The catch path handles failures, then the finally path always runs."
              : tryNode.hasCatch
                ? "The catch path runs only when the try path fails."
                : tryNode.hasFinally
                  ? "The finally path always runs after the try path."
                  : "The handler path is not parsed yet."}
          </p>
        </div>
        <div className="flex items-center gap-space-100">
          <SourceLocationButton source={tryNode.source} onSelect={onSourceSelect} />
          {tryNode.construction.status === "partial" ? (
            <GraphBadge label={tryNode.construction.phase} tone="warning" />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function TerminalCard({
  terminal,
  detailMode,
  workflowRun,
  onSourceSelect,
}: {
  terminal: TerminalNode;
  detailMode: WorkflowGraphDetailMode;
  workflowRun?: ScriptWorkflowRun;
  onSourceSelect?: (source: SourceRange) => void;
}) {
  const presentation = terminalPresentation(terminal);
  const runtimeOutput =
    terminal.terminalType === "final-return" && workflowRun?.status === "complete"
      ? workflowRun.output
      : undefined;
  const showsRuntimeOutput =
    terminal.terminalType === "final-return" &&
    workflowRun?.status === "complete" &&
    hasVisibleWorkflowOutput(runtimeOutput);
  const terminalDetails = workflowTerminalDetails(terminal, detailMode);
  const details = showsRuntimeOutput ? { ...terminalDetails, value: undefined } : terminalDetails;
  const icon = presentation.icon;

  return (
    <div className={`border p-space-100 ${presentation.surfaceClass}`}>
      <div className="flex items-start justify-between gap-space-100">
        <div className="min-w-0">
          <div
            className={`flex items-center gap-space-100 text-[9px] font-semibold tracking-[0.2em] uppercase ${presentation.labelClass}`}
          >
            <Icon name={icon} className="h-3.5 w-3.5" />
            {presentation.label}
          </div>
          {details.label ? (
            <p className="mt-space-050 text-sm font-medium text-[var(--bo-fg)]">{details.label}</p>
          ) : null}
          {details.value ? (
            <code className="mt-space-100 block font-mono text-[11px] leading-5 break-all text-[var(--bo-muted)]">
              {details.value}
            </code>
          ) : null}
        </div>
        <div className="flex items-center gap-space-100">
          <SourceLocationButton source={terminal.source} onSelect={onSourceSelect} />
          {terminal.construction.status === "partial" ? (
            <GraphBadge label={terminal.construction.phase} tone="warning" />
          ) : null}
        </div>
      </div>
      {showsRuntimeOutput ? (
        <div data-workflow-final-return-output>
          <WorkflowOutputDisclosure value={runtimeOutput} />
        </div>
      ) : null}
    </div>
  );
}

function terminalPresentation(terminal: TerminalNode) {
  switch (terminal.terminalType) {
    case "early-return":
      return {
        label: "Early exit",
        icon: "log-out" as const,
        surfaceClass: "border-amber-500/35 bg-amber-500/8",
        labelClass: "text-amber-800 dark:text-amber-200",
      };
    case "final-return":
      return {
        label: "Final return",
        icon: "check-circle" as const,
        surfaceClass: "border-emerald-500/35 bg-emerald-500/8",
        labelClass: "text-emerald-800 dark:text-emerald-200",
      };
    case "error":
      return {
        label: "Error",
        icon: "x-octagon" as const,
        surfaceClass: "border-red-500/35 bg-red-500/8",
        labelClass: "text-red-800 dark:text-red-200",
      };
  }
  throw new Error("Unsupported terminal type.");
}

function BranchCard({
  branch,
  onSourceSelect,
}: {
  branch: BranchNode;
  onSourceSelect?: (source: SourceRange) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-space-100 border border-dashed border-[color:var(--bo-border-strong)] bg-[var(--bo-panel)] px-space-100 py-space-100">
      <p className="text-[9px] font-semibold tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
        {branchLabel(branch)}
      </p>
      <SourceLocationButton source={branch.source} onSelect={onSourceSelect} />
    </div>
  );
}

function branchLabel(branch: BranchNode): string {
  switch (branch.branchType) {
    case "parallel":
      return `Parallel branch ${branch.index + 1}`;
    case "try":
      return "Try path";
    case "catch":
      return "Catch error";
    case "finally":
      return "Finally · always runs";
    case "then":
    case "else":
      return branch.label;
  }

  throw new Error("Unsupported workflow branch type.");
}

function buildRuntimeMismatchReport(
  run: ScriptWorkflowRun,
  sourcePath: string,
  sourceCode?: string,
): string {
  const longestBacktickRun = Math.max(
    0,
    ...(sourceCode?.match(/`+/g)?.map((run) => run.length) ?? []),
  );
  const codeFence = "`".repeat(Math.max(3, longestBacktickRun + 1));
  const steps = run.unmappedRuntimeSteps
    .map(
      (step, index) =>
        `${index + 1}. **${step.name ?? "Unnamed step"}**\n` +
        `   - Key: \`${step.stepKey}\`\n` +
        `   - Type: \`${step.type ?? "unknown"}\`\n` +
        `   - Status: \`${step.status}\`${step.current ? " (current)" : ""}\n` +
        `   - Record ID: \`${step.stepRecordId ?? "unknown"}\``,
    )
    .join("\n");

  return `# Runtime mismatch report

## Run

- Instance ID: \`${run.instanceId}\`
- Run record ID: \`${run.id}\`
- Workflow: \`${run.workflowName}\`
- Runtime workflow: \`${run.instanceWorkflowName}\`
- Status: \`${run.status}\`
- Updated: \`${String(run.updatedAt)}\`
- Matched steps: ${run.stepStatesByNodeId.size}
- Unmatched steps: ${run.unmappedRuntimeSteps.length}
- Waiting events: ${run.waitingEventTypes.length > 0 ? run.waitingEventTypes.map((event) => `\`${event}\``).join(", ") : "None"}

## Unmatched runtime steps

${steps}

## Source

Path: \`${sourcePath}\`

${codeFence}typescript
${sourceCode ?? "// Source code unavailable"}
${codeFence}
`;
}

function RuntimeMismatchNotice({
  run,
  sourceCode,
  sourcePath,
}: {
  run?: ScriptWorkflowRun;
  sourceCode?: string;
  sourcePath: string;
}) {
  if (!run?.unmappedRuntimeSteps.length) {
    return null;
  }

  const count = run.unmappedRuntimeSteps.length;
  const matchedStepCount = run.stepStatesByNodeId.size;

  return (
    <details className="group/mismatch mb-space-100 border border-amber-500/35 bg-amber-500/8 text-amber-900 dark:text-amber-100">
      <summary className="flex min-h-6 cursor-pointer list-none items-center gap-space-050 px-space-100 text-[9px] font-semibold tracking-[0.12em] uppercase outline-none marker:hidden hover:border-amber-500/60 focus-visible:ring-2 focus-visible:ring-amber-500/35">
        <Icon name="alert-triangle" className="size-3 shrink-0" />
        <span>Runtime mismatch</span>
        <span className="tabular-nums opacity-70">{count}</span>
        <span className="ml-auto opacity-70 group-open/mismatch:hidden">Show</span>
        <span className="ml-auto hidden opacity-70 group-open/mismatch:inline">Hide</span>
      </summary>
      <div className="space-y-space-100 border-t border-amber-500/25 px-space-100 py-space-100 text-xs leading-5 normal-case">
        <p className="text-pretty">
          {count} runtime {count === 1 ? "step could" : "steps could"} not be matched to the
          currently displayed source. Results, generated UI, and controls for these steps are hidden
          to avoid attaching them to the wrong source step.
        </p>

        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-space-100 gap-y-space-050 font-mono text-[10px]">
          <dt className="text-amber-900/65 dark:text-amber-100/60">Instance</dt>
          <dd className="truncate select-all" title={run.instanceId}>
            {run.instanceId}
          </dd>
          <dt className="text-amber-900/65 dark:text-amber-100/60">Run record</dt>
          <dd className="truncate select-all" title={run.id}>
            {run.id}
          </dd>
          <dt className="text-amber-900/65 dark:text-amber-100/60">Workflow</dt>
          <dd className="truncate select-all" title={run.workflowName}>
            {run.workflowName}
          </dd>
          <dt className="text-amber-900/65 dark:text-amber-100/60">Runtime workflow</dt>
          <dd className="truncate select-all" title={run.instanceWorkflowName}>
            {run.instanceWorkflowName}
          </dd>
          <dt className="text-amber-900/65 dark:text-amber-100/60">Run status</dt>
          <dd>{run.status}</dd>
          <dt className="text-amber-900/65 dark:text-amber-100/60">Matched steps</dt>
          <dd className="tabular-nums">{matchedStepCount}</dd>
          <dt className="text-amber-900/65 dark:text-amber-100/60">Unmatched steps</dt>
          <dd className="tabular-nums">{count}</dd>
          <dt className="text-amber-900/65 dark:text-amber-100/60">Waiting events</dt>
          <dd className="break-all">
            {run.waitingEventTypes.length > 0 ? run.waitingEventTypes.join(", ") : "None"}
          </dd>
          <dt className="text-amber-900/65 dark:text-amber-100/60">Updated</dt>
          <dd className="break-all">{String(run.updatedAt)}</dd>
        </dl>

        <div>
          <p className="mb-space-050 text-[9px] font-semibold tracking-[0.14em] uppercase opacity-70">
            Unmatched runtime steps
          </p>
          <div className="overflow-x-auto border border-amber-500/25 bg-[var(--bo-panel)]">
            <table className="min-w-full border-collapse text-left font-mono text-[10px]">
              <thead className="text-amber-900/65 dark:text-amber-100/60">
                <tr className="border-b border-amber-500/25">
                  <th className="px-space-100 py-space-050 font-medium">Name</th>
                  <th className="px-space-100 py-space-050 font-medium">Key</th>
                  <th className="px-space-100 py-space-050 font-medium">Type</th>
                  <th className="px-space-100 py-space-050 font-medium">Status</th>
                  <th className="px-space-100 py-space-050 font-medium">Record</th>
                </tr>
              </thead>
              <tbody>
                {run.unmappedRuntimeSteps.map((step) => (
                  <tr
                    key={`${step.stepKey}:${step.stepRecordId ?? "unknown"}`}
                    className="border-b border-amber-500/15 last:border-b-0"
                  >
                    <td className="max-w-48 truncate px-space-100 py-space-050" title={step.name}>
                      {step.name ?? "—"}
                    </td>
                    <td
                      className="max-w-64 truncate px-space-100 py-space-050 select-all"
                      title={step.stepKey}
                    >
                      {step.stepKey}
                    </td>
                    <td className="px-space-100 py-space-050">{step.type ?? "—"}</td>
                    <td className="px-space-100 py-space-050">
                      {step.status}
                      {step.current ? " · current" : ""}
                    </td>
                    <td
                      className="max-w-64 truncate px-space-100 py-space-050 select-all"
                      title={step.stepRecordId}
                    >
                      {step.stepRecordId ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(
              buildRuntimeMismatchReport(run, sourcePath, sourceCode),
            );
          }}
          className="inline-flex min-h-7 items-center gap-space-050 border border-amber-500/35 bg-[var(--bo-panel)] px-space-100 text-[9px] font-semibold tracking-[0.12em] uppercase transition-colors hover:border-amber-500/60 hover:bg-amber-500/10 focus-visible:ring-2 focus-visible:ring-amber-500/35"
        >
          <Icon name="copy" className="size-3" />
          Copy report
        </button>
      </div>
    </details>
  );
}

function NonWorkflowMessage() {
  return (
    <div className="flex min-h-[32rem] items-center justify-center">
      <div className="max-w-sm border border-dashed border-[color:var(--bo-border-strong)] bg-[var(--bo-panel)] p-space-200 text-center">
        <Icon name="code" className="mx-auto h-5 w-5 text-[var(--bo-muted-2)]" />
        <p className="mt-space-100 text-sm font-semibold text-[var(--bo-fg)]">
          This is a Codemode script
        </p>
        <p className="mt-space-100 text-xs leading-5 text-[var(--bo-muted)]">
          No direct <code className="font-mono">defineWorkflow()</code> call was found, so there is
          no durable workflow graph to display.
        </p>
      </div>
    </div>
  );
}

function WorkflowDiagnostics({ visualization }: { visualization: WorkflowVisualizationSnapshot }) {
  if (visualization.graph.diagnostics.length === 0) {
    return null;
  }

  return (
    <div className="mt-space-200 border border-amber-500/30 bg-amber-500/8 p-space-100">
      <div className="flex items-center gap-space-100 text-[10px] font-semibold tracking-[0.18em] text-amber-800 uppercase dark:text-amber-200">
        <Icon name="alert-triangle" className="h-3.5 w-3.5" />
        Parser notes
      </div>
      <ul className="mt-space-100 space-y-space-050 text-xs text-[var(--bo-muted)]">
        {visualization.graph.diagnostics.map((diagnostic) => (
          <li
            key={`${diagnostic.code}:${diagnostic.source.start.line}:${diagnostic.source.start.column}:${diagnostic.message}`}
          >
            <span className="font-mono text-[10px] text-[var(--bo-muted-2)] tabular-nums">
              {diagnostic.source.start.line}:{diagnostic.source.start.column + 1}
            </span>{" "}
            {diagnostic.message}
          </li>
        ))}
      </ul>
    </div>
  );
}
