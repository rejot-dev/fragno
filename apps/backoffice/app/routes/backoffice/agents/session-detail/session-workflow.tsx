import type { LofiSqliteClient } from "@fragno-dev/lofi/sqlite";
import { pendingWaitEventTypes } from "@fragno-dev/workflows/pending-waits";
import { parseBackofficeUiResult } from "@fragno-private/backoffice-ui/result";
import {
  backofficeScopePathSegment,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";
import { ChatEventLink } from "@leyway/design-system/agents/chat-divider";
import {
  ChatWorkflow,
  ChatWorkflowInputRequest,
  type ChatWorkflowElement,
  type ChatWorkflowStatus,
} from "@leyway/design-system/agents/chat-workflow";
import { WorkflowRunTimeline } from "@leyway/design-system/workflow-runs/workflow-run-timeline";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  backofficeRuntimeScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";
import { terminateBackofficeWorkflowRun } from "@/backoffice-ui/workflow-events.client";
import { useCurrentBackofficeContext } from "@/components/backoffice/current-context";
import { WorkflowRunGeneratedInterface } from "@/components/backoffice/workflow-run-generated-interface";
import { useScopeAutomationReplica } from "@/fragno/automation/lofi/replica";
import { useWorkflowRunRecords } from "@/routes/backoffice/automations/script-view/use-script-workflow-runs";
import {
  latestWorkflowRunGeneratedUi,
  workflowRunTime,
  type AutomationWorkflowRun,
  type WorkflowRunGeneratedUi,
  type WorkflowRunReference,
  type WorkflowRunStep,
} from "@/routes/backoffice/automations/script-view/workflow-run-presentation";
import {
  useWorkflowRunTimelineProjection,
  type WorkflowRunTimelineProjection,
} from "@/routes/backoffice/automations/script-view/workflow-run-timeline-presentation";

// The workflows an agent starts or shows appear in the conversation as cards in the turn that
// started or showed them. A run shown again lives on in its newest card; the older ones lead to
// it. The rest of the thread points at that card: a run waiting for the reader out of view asks
// for them above the composer, and the run's completion event leads back to it.

/** A run's card in the thread. */
type SessionRun = {
  /** Stays with the card while its element changes, such as when it turns into a link. */
  cardId: string;
  /** The run's scope and instance: runs in different scopes may share an instance ID. */
  runKey: string;
  name: string;
  /** The step whose interface waits for the reader; null while the run does not ask. */
  inputStep: string | null;
  visible: boolean;
  card: HTMLElement;
  /** Brings the reader to the card, showing what the run is on now. */
  show: () => void;
};

type SessionWorkflows = {
  /** The scope the runs are in. */
  resolvedScope: BackofficeResolvedScope;
  /** The scope's Automations replica, which runs are read from; null until it opens. */
  replica: LofiSqliteClient | null;
  /** Why the replica's synchronization fails now, which explains a run that has not arrived. */
  replicaError: string | null;
  /** Each run's newest card in the thread, whichever scope it ran in, keyed by `sessionRunKey`. */
  runs: ReadonlyMap<string, SessionRun>;
  /** Puts a card in the thread, or takes it out with null. */
  setCard: (cardId: string, run: SessionRun | null) => void;
};

const SessionWorkflowsContext = createContext<SessionWorkflows | null>(null);

/** Names a run in the thread: its scope, then its instance. */
function sessionRunKey(scope: BackofficeContextScope, instanceId: string) {
  return JSON.stringify([backofficeScopePathSegment(scope), instanceId]);
}

/**
 * The runs of one scope that a thread shows: the agent's own, or, inside it, those of a run its work
 * started in another scope, which that scope's replica serves. The thread's cards are one list, so
 * a run in another scope also leads to its newest card.
 */
export function SessionWorkflowsProvider({
  resolvedScope,
  automation: { replica, syncError },
  children,
}: {
  resolvedScope: BackofficeResolvedScope;
  automation: { replica: LofiSqliteClient | null; syncError: string | null };
  children: ReactNode;
}) {
  const [cards, setCards] = useState<ReadonlyMap<string, SessionRun>>(() => new Map());
  const setCard = useCallback((cardId: string, run: SessionRun | null) => {
    setCards((current) => {
      if (run === null && !current.has(cardId)) {
        return current;
      }
      const next = new Map(current);
      if (run === null) {
        next.delete(cardId);
      } else {
        next.set(cardId, run);
      }
      return next;
    });
  }, []);
  const ownRuns = useMemo(() => newestCards(cards), [cards]);
  const thread = useContext(SessionWorkflowsContext);
  const runs = thread?.runs ?? ownRuns;
  const putCard = thread?.setCard ?? setCard;
  const value = useMemo(
    () => ({ resolvedScope, replica, replicaError: syncError, runs, setCard: putCard }),
    [resolvedScope, replica, syncError, runs, putCard],
  );
  return (
    <SessionWorkflowsContext.Provider value={value}>{children}</SessionWorkflowsContext.Provider>
  );
}

/** Each run's card furthest down the thread. */
function newestCards(cards: ReadonlyMap<string, SessionRun>) {
  const newest = new Map<string, SessionRun>();
  for (const run of cards.values()) {
    const current = newest.get(run.runKey);
    if (
      current === undefined ||
      current.card.compareDocumentPosition(run.card) & Node.DOCUMENT_POSITION_FOLLOWING
    ) {
      newest.set(run.runKey, run);
    }
  }
  return newest;
}

function useSessionWorkflows() {
  const workflows = useContext(SessionWorkflowsContext);
  if (workflows === null) {
    throw new Error("Session workflows render inside a SessionWorkflowsProvider.");
  }
  return workflows;
}

/** The run's card when it is in the thread; null while it is not, such as in unloaded history. */
export function useSessionRun(
  run: { scope: BackofficeContextScope; instanceId: string } | null,
): SessionRun | null {
  const { runs } = useSessionWorkflows();
  return run === null ? null : (runs.get(sessionRunKey(run.scope, run.instanceId)) ?? null);
}

/**
 * A run the agent started or showed: where it is in its steps, drawn as the dashboard draws them,
 * every interface its steps produced, and the output it ended with. Once the run is shown again
 * further down, this card leads there instead.
 */
export function SessionWorkflow({
  run: reference,
  absent,
  inThread,
  finished,
  onFinished,
}: {
  run: WorkflowRunReference;
  /** What stands in for a run the replica does not have. */
  absent: ReactNode;
  /**
   * Whether the rest of the thread leads to this card. A completion's own card does not: the
   * completion leads to a card elsewhere when there is one, and would otherwise find its own.
   */
  inThread: boolean;
  /** The run as it finished, read before its replica was released; null to read it live. */
  finished: AutomationWorkflowRun | null;
  /** Called once the live run can change no more; null where no one asks. */
  onFinished: ((run: AutomationWorkflowRun) => void) | null;
}) {
  const cardId = useId();
  const { resolvedScope, replica, replicaError, runs, setCard: putCard } = useSessionWorkflows();
  const runtimeScope = backofficeRuntimeScopeFromResolvedScope(resolvedScope);
  const runKey = sessionRunKey(runtimeScope, reference.instanceId);
  const records = useWorkflowRunRecords({
    replica,
    selector: finished === null ? { type: "instance", ...reference } : null,
  });
  const run = finished ?? records.instances[0] ?? null;
  const finishedLive = finished === null && run !== null && changesNoMore(run) ? run : null;
  useEffect(() => {
    if (finishedLive !== null && onFinished !== null) {
      onFinished(finishedLive);
    }
  }, [finishedLive, onFinished]);
  const steps = useMemo(() => (run === null ? [] : orderedSteps(run)), [run]);
  const timeline = useWorkflowRunTimelineProjection(run);
  // A replica can open, or have caught up, and still serve nothing, as while a frozen page holds its
  // database, so its error explains a run that has not arrived; a run it already shows stays.
  const syncError = records.error ?? (run === null ? replicaError : null);
  const status: ChatWorkflowStatus =
    syncError !== null
      ? { kind: "synchronization-failed", error: `Workflow synchronization failed: ${syncError}` }
      : run === null
        ? { kind: "synchronizing" }
        : workflowStatus(run, steps);
  const name = run === null ? "Workflow" : (run.remoteWorkflowName ?? run.workflowName);
  const elements =
    run === null
      ? []
      : workflowElements(run, steps, (generatedUi) => (
          <WorkflowRunGeneratedInterface
            run={{ ...run, steps }}
            generatedUi={generatedUi}
            resolvedScope={resolvedScope}
            standalone
          />
        ));

  // A new element moves the card on to it, whichever one the reader was looking at.
  const newestId = elements.at(-1)?.id ?? null;
  const [selection, setSelection] = useState<{ id: string; newestId: string | null } | null>(null);
  const selectedId = selection?.newestId === newestId ? selection.id : null;

  const [card, setCard] = useState<HTMLElement | null>(null);
  const visible = useVisible(card);
  const inputStep = status.kind === "waiting-for-input" ? status.step : null;
  useEffect(() => {
    if (card === null || !inThread) {
      return undefined;
    }
    putCard(cardId, {
      cardId,
      runKey,
      name,
      inputStep,
      visible,
      card,
      show: () => {
        setSelection(null);
        card.scrollIntoView({ behavior: "smooth", block: "nearest" });
        card.focus({ preventScroll: true });
      },
    });
    return () => {
      putCard(cardId, null);
    };
  }, [card, cardId, inThread, inputStep, name, putCard, runKey, visible]);

  // The run's row arrives after the tool call returns; until then, what stands in for it shows.
  if (run === null && syncError === null && !records.isLoading && replica !== null) {
    return absent;
  }

  // Which card is newest goes by the card rather than its element: turning into a link or back
  // replaces the element before the card registers the new one.
  const newest = runs.get(runKey);
  if (newest !== undefined && newest.cardId !== cardId) {
    return (
      <ChatEventLink
        ref={setCard}
        marker="accent"
        title={name}
        note="Shown again further down"
        time={null}
        action="View run"
        onShow={newest.show}
      />
    );
  }

  return (
    <ChatWorkflow
      nameTo={null}
      actions={null}
      ref={setCard}
      name={name}
      status={status}
      elements={elements}
      steps={timeline === null ? null : <SessionWorkflowSteps timeline={timeline} />}
      selectedId={selectedId}
      onSelect={(id) => {
        setSelection(id === null ? null : { id, newestId });
      }}
      onStop={
        run !== null && stoppable(run)
          ? () =>
              terminateBackofficeWorkflowRun({
                scope: runtimeScope,
                workflowName: run.workflowName,
                instanceId: run.instanceId,
              })
          : null
      }
    />
  );
}

/**
 * A run outside a conversation, such as one waiting for input on the dashboard, as its card in a
 * conversation shows it: every interface its steps produced, where it is in its steps, and a
 * control that stops it.
 */
export function WorkflowRunCard({
  run,
  nameTo,
  actions,
}: {
  run: AutomationWorkflowRun;
  nameTo: string | null;
  actions: ReactNode;
}) {
  const { resolvedScope } = useCurrentBackofficeContext();
  const steps = useMemo(() => orderedSteps(run), [run]);
  const timeline = useWorkflowRunTimelineProjection(run);
  const elements = workflowElements(run, steps, (generatedUi) => (
    <WorkflowRunGeneratedInterface
      run={{ ...run, steps }}
      generatedUi={generatedUi}
      resolvedScope={resolvedScope}
      standalone
    />
  ));
  // A new element moves the card on to it, whichever one the reader was looking at.
  const newestId = elements.at(-1)?.id ?? null;
  const [selection, setSelection] = useState<{ id: string; newestId: string | null } | null>(null);
  const runtimeScope = backofficeRuntimeScopeFromResolvedScope(resolvedScope);
  return (
    <ChatWorkflow
      nameTo={nameTo}
      actions={actions}
      name={run.remoteWorkflowName ?? run.workflowName}
      status={workflowStatus(run, steps)}
      elements={elements}
      steps={timeline === null ? null : <SessionWorkflowSteps timeline={timeline} />}
      selectedId={selection?.newestId === newestId ? selection.id : null}
      onSelect={(id) => {
        setSelection(id === null ? null : { id, newestId });
      }}
      onStop={
        stoppable(run)
          ? () =>
              terminateBackofficeWorkflowRun({
                scope: runtimeScope,
                workflowName: run.workflowName,
                instanceId: run.instanceId,
              })
          : null
      }
    />
  );
}

/** A run's steps in the order it recorded them. */
function orderedSteps(run: AutomationWorkflowRun): WorkflowRunStep[] {
  return [...run.workflowSteps].sort(
    (left, right) =>
      workflowRunTime(left.createdAt) - workflowRunTime(right.createdAt) ||
      left.id.localeCompare(right.id),
  );
}

function SessionWorkflowSteps({ timeline }: { timeline: WorkflowRunTimelineProjection }) {
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  return (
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
        setSelectedStepId((current) => (current === stepId ? null : stepId));
      }}
      presentation={{ kind: "compact" }}
    />
  );
}

/**
 * The interfaces the run's steps returned, oldest first, then its output. An output that returns
 * the last step's interface as it is would repeat it, so that step stands as the output instead.
 */
function workflowElements(
  run: AutomationWorkflowRun,
  steps: readonly WorkflowRunStep[],
  render: (generatedUi: WorkflowRunGeneratedUi<WorkflowRunStep>) => ReactNode,
): ChatWorkflowElement[] {
  const interfaceSteps = steps.filter(
    (step) =>
      step.status === "completed" && parseBackofficeUiResult(step.result).kind !== "ordinary",
  );
  const output = parseBackofficeUiResult(run.output);
  const lastStep = interfaceSteps.at(-1);
  const outputRepeatsLastStep =
    output.kind !== "ordinary" &&
    lastStep !== undefined &&
    JSON.stringify(lastStep.result) === JSON.stringify(run.output);

  const elements = interfaceSteps.map(
    (step): ChatWorkflowElement => ({
      id: step.id,
      label: step.name,
      kind: outputRepeatsLastStep && step === lastStep ? "output" : "step",
      content: render({ type: "step", step }),
    }),
  );
  return output.kind === "ordinary" || outputRepeatsLastStep
    ? elements
    : [
        ...elements,
        {
          id: "output",
          label: "Result",
          kind: "output",
          content: render({ type: "output", parsed: output }),
        },
      ];
}

/**
 * Where the run stands. It waits for the reader when its newest interface is a step's, as the
 * dashboard's runs waiting for input do.
 */
function workflowStatus(
  run: AutomationWorkflowRun,
  steps: readonly WorkflowRunStep[],
): ChatWorkflowStatus {
  switch (run.status) {
    case "active":
      return { kind: "running" };
    case "waiting": {
      const generatedUi = latestWorkflowRunGeneratedUi({ output: run.output, steps });
      const waits = pendingWaitEventTypes({ steps, events: run.workflowEvents });
      if (waits.length > 0 && generatedUi?.type === "step") {
        return { kind: "waiting-for-input", step: generatedUi.step.name };
      }
      return { kind: "waiting" };
    }
    case "paused":
      return { kind: "paused" };
    case "complete":
      return { kind: "complete" };
    case "errored":
      return {
        kind: "failed",
        step: latestStepName(steps, "errored"),
        error: run.errorMessage ?? run.errorName ?? "The run failed.",
      };
    case "terminated":
      return { kind: "stopped" };
  }
  throw new Error("Unsupported workflow run status.", { cause: run.status satisfies never });
}

/**
 * Whether the run can change no more: complete or stopped. An errored run can still change, as
 * retrying its failed step resumes the same instance.
 */
function changesNoMore(run: AutomationWorkflowRun) {
  return run.status === "complete" || run.status === "terminated";
}

function stoppable(run: AutomationWorkflowRun) {
  return run.status === "active" || run.status === "waiting" || run.status === "paused";
}

function latestStepName(steps: readonly WorkflowRunStep[], status: WorkflowRunStep["status"]) {
  return [...steps].reverse().find((step) => step.status === status)?.name ?? null;
}

// The composer covers the bottom of the thread, so a card behind it does not count as seen.
const COMPOSER_HEIGHT_PX = 200;

function useVisible(element: HTMLElement | null) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (element === null) {
      return undefined;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        setVisible(entry?.isIntersecting ?? true);
      },
      { rootMargin: `0px 0px -${COMPOSER_HEIGHT_PX}px 0px` },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return visible;
}

/** Above the composer: the runs waiting for the reader whose cards are out of view. */
export function SessionWorkflowInputRequests() {
  const { runs } = useSessionWorkflows();
  const waiting = [...runs]
    .flatMap(([runKey, run]) =>
      run.inputStep !== null && !run.visible ? [{ runKey, run, step: run.inputStep }] : [],
    )
    .sort((left, right) =>
      left.run.card.compareDocumentPosition(right.run.card) & Node.DOCUMENT_POSITION_FOLLOWING
        ? -1
        : 1,
    );
  return (
    <ChatWorkflowInputRequest
      requests={waiting.map(({ runKey, run, step }) => ({
        id: runKey,
        name: run.name,
        step,
      }))}
      onShow={(runKey) => {
        runs.get(runKey)?.show();
      }}
    />
  );
}

/**
 * The card of a run in another scope than the agent's, such as an organization's project the person
 * can reach, read from that scope's replica. `unavailable` stands in while the scope is described,
 * when the person cannot read it, and when its replica lacks the run.
 */
export function OtherScopeRun({
  scope,
  run,
  unavailable,
  inThread,
}: {
  scope: BackofficeContextScope;
  run: WorkflowRunReference;
  unavailable: ReactNode;
  /** See `SessionWorkflow`. */
  inThread: boolean;
}) {
  // A complete or stopped run changes no more, so its card shows it as it ended and lets go of its
  // scope's replica, whose stream then closes, rather than keep a stream per scope open for the tab.
  // An errored run stays read live: retrying its failed step resumes it.
  const [finished, setFinished] = useState<{
    resolvedScope: BackofficeResolvedScope;
    run: AutomationWorkflowRun;
  } | null>(null);
  if (finished !== null) {
    return (
      <SessionWorkflowsProvider
        resolvedScope={finished.resolvedScope}
        automation={{ replica: null, syncError: null }}
      >
        <SessionWorkflow
          run={run}
          absent={unavailable}
          inThread={inThread}
          finished={finished.run}
          onFinished={null}
        />
      </SessionWorkflowsProvider>
    );
  }
  return (
    <LiveOtherScopeRun
      scope={scope}
      run={run}
      unavailable={unavailable}
      inThread={inThread}
      onFinished={setFinished}
    />
  );
}

/** Another scope's run while it goes on, read live from that scope's replica, which it holds. */
function LiveOtherScopeRun({
  scope,
  run,
  unavailable,
  inThread,
  onFinished,
}: {
  scope: BackofficeContextScope;
  run: WorkflowRunReference;
  unavailable: ReactNode;
  inThread: boolean;
  onFinished: (finished: {
    resolvedScope: BackofficeResolvedScope;
    run: AutomationWorkflowRun;
  }) => void;
}) {
  const { resolvedScope, replica, syncError } = useScopeAutomationReplica(scope);
  const finish = useCallback(
    (finishedRun: AutomationWorkflowRun) => {
      if (resolvedScope !== null) {
        onFinished({ resolvedScope, run: finishedRun });
      }
    },
    [resolvedScope, onFinished],
  );
  if (resolvedScope === null) {
    return unavailable;
  }
  return (
    <SessionWorkflowsProvider resolvedScope={resolvedScope} automation={{ replica, syncError }}>
      <SessionWorkflow
        run={run}
        absent={unavailable}
        inThread={inThread}
        finished={null}
        onFinished={finish}
      />
    </SessionWorkflowsProvider>
  );
}
