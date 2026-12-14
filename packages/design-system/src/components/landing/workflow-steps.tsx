import { useEffect, useState } from "react";

import { cn } from "../../cn";
import { type Locale, useLocale } from "../i18n/locale";
import { Icon } from "../icon";

// The step rows' tags. They illustrate the landing page's story rather than show the app, so they
// follow the page's language, beside step text that does too.
const TAG_COPY: Record<Locale, { added: string; waits: string; approved: string }> = {
  en: { added: "Added", waits: "Waits for you", approved: "Approved" },
  nl: { added: "Nieuw", waits: "Wacht op jou", approved: "Goedgekeurd" },
};

/**
 * What a step costs the reader's trust: plain code, a question for a model, or a stop for a
 * person. Workflows can only ask models to classify or extract, so an `ai` step is a question.
 */
export type Step = { kind: "code" | "ai" | "ask"; text: string };

export function code(text: string): Step {
  return { kind: "code", text };
}

export function ai(text: string): Step {
  return { kind: "ai", text };
}

export function ask(text: string): Step {
  return { kind: "ask", text };
}

/**
 * Where a played run is: at its trigger, at a step, or finished. Each run starts at the trigger and
 * walks the steps; a finished run waits a moment before the next one starts.
 */
export type RunAt = { kind: "trigger" } | { kind: "step"; index: number } | { kind: "finished" };

// How long a played run dwells on each part of a workflow, so the steps that hand off to a model or
// a person visibly take longer than plain code.
const TRIGGER_MS = 700;
const STEP_MS = { code: 550, ai: 1300, ask: 2600 } satisfies Record<Step["kind"], number>;
// How long into its dwell a step that waits for a person is approved, leaving the approval in view
// for the rest of it before the run moves on.
const ASK_APPROVE_MS = 1500;
const FINISHED_MS = 1800;

/**
 * Plays runs of a workflow over and over while `playing`. The page renders a finished run, so the
 * server, a visitor who prefers less motion, and one who paused it see every step done;
 * `finishedRuns` counts the runs played since, and `startNextRun` ends the current run early, as
 * when the workflow it follows changes.
 */
export function useRunPlayback(
  steps: readonly Step[],
  playing: boolean,
): {
  at: RunAt;
  finishedRuns: number;
  startNextRun: () => void;
} {
  const [run, setRun] = useState<{ at: RunAt; finishedRuns: number }>({
    at: { kind: "finished" },
    finishedRuns: 0,
  });
  const dwell =
    run.at.kind === "trigger"
      ? TRIGGER_MS
      : run.at.kind === "step"
        ? STEP_MS[steps[run.at.index].kind]
        : FINISHED_MS;
  useEffect(() => {
    if (!playing || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return undefined;
    }
    const timeout = window.setTimeout(() => {
      setRun({
        at: nextRunAt(run.at, steps.length),
        finishedRuns: run.at.kind === "finished" ? run.finishedRuns + 1 : run.finishedRuns,
      });
    }, dwell);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [run, dwell, steps.length, playing]);
  function startNextRun() {
    setRun((current) => ({ at: { kind: "trigger" }, finishedRuns: current.finishedRuns + 1 }));
  }
  return {
    at: playing ? run.at : { kind: "finished" },
    finishedRuns: run.finishedRuns,
    startNextRun,
  };
}

function nextRunAt(at: RunAt, stepCount: number): RunAt {
  switch (at.kind) {
    case "trigger":
      return { kind: "step", index: 0 };
    case "step":
      return at.index + 1 < stepCount
        ? { kind: "step", index: at.index + 1 }
        : { kind: "finished" };
    case "finished":
      return { kind: "trigger" };
    default:
      throw new Error("Unsupported run position.", { cause: at satisfies never });
  }
}

/** A step as a list shows it: still, or where a played run has got to. */
export type StepProgress = "still" | "pending" | "running" | "done";

export function stepProgress(at: RunAt, index: number): StepProgress {
  switch (at.kind) {
    case "trigger":
      return "pending";
    case "step":
      return index < at.index ? "done" : index === at.index ? "running" : "pending";
    case "finished":
      return "done";
    default:
      throw new Error("Unsupported run position.", { cause: at satisfies never });
  }
}

export function StepRow({
  step,
  number,
  progress,
  added,
}: {
  step: Step;
  number: number;
  progress: StepProgress;
  added: boolean;
}) {
  const tags = TAG_COPY[useLocale()];
  return (
    <li
      className={cn(
        "flex items-baseline gap-space-100 border-t border-l-2 border-t-[color:var(--bo-border)] px-space-150 py-space-100 text-sm transition-colors duration-200 first:border-t-0",
        progress === "running"
          ? "border-l-[var(--bo-accent)] bg-[var(--bo-panel-2)]"
          : added
            ? "border-l-[var(--bo-live)] bg-[var(--bo-live-bg)]"
            : "border-l-transparent",
        progress === "pending" ? "text-[var(--bo-muted)]" : null,
      )}
    >
      {/* On the row's baseline, like the number it replaces, so a check or the running dot sits on
          the step's first line however many lines it takes. */}
      <span className="w-4 shrink-0 text-center font-mono text-[11px] text-[var(--bo-muted-2)] tabular-nums">
        {progress === "done" ? (
          <Icon
            name="check"
            className="inline-block size-3.5 align-middle text-[var(--bo-live)]"
            strokeWidth={2.5}
          />
        ) : progress === "running" ? (
          <span className="inline-block size-2 animate-pulse rounded-full bg-[var(--bo-accent)] align-middle" />
        ) : (
          number
        )}
      </span>
      <span className="min-w-0 flex-1">{step.text}</span>
      {added ? <StepTag className="text-[var(--bo-live)]">{tags.added}</StepTag> : null}
      {step.kind === "ai" ? (
        <StepTag className="bg-[var(--bo-violet-bg)] text-[var(--bo-violet)]">AI</StepTag>
      ) : null}
      {step.kind === "ask" ? <AskTag progress={progress} /> : null}
    </li>
  );
}

/**
 * A step that waits for a person: dark while it lies ahead, glowing in the waiting color while a run
 * is at it until the person's approval replaces it, and approved once the run is past.
 */
function AskTag({ progress }: { progress: StepProgress }) {
  const tags = TAG_COPY[useLocale()];
  switch (progress) {
    case "still":
    case "pending":
      return <StepTag className="bg-[var(--bo-fg)] text-[var(--bo-bg)]">{tags.waits}</StepTag>;
    case "running":
      // The two share one cell, so the row keeps its place as one gives way to the other.
      return (
        <span className="grid shrink-0 justify-items-end">
          <span
            className="landing-ask-waiting col-start-1 row-start-1 inline-flex rounded-full"
            style={{ animationDelay: `0ms, ${ASK_APPROVE_MS}ms` }}
          >
            <StepTag className="bg-[var(--bo-waiting-bg)] text-[var(--bo-waiting)]">
              {tags.waits}
            </StepTag>
          </span>
          <span
            className="landing-ask-approved col-start-1 row-start-1"
            style={{ animationDelay: `${ASK_APPROVE_MS}ms` }}
          >
            <Approval />
          </span>
        </span>
      );
    case "done":
      return <Approval />;
    default:
      throw new Error("Unsupported step progress.", { cause: progress satisfies never });
  }
}

function Approval() {
  const tags = TAG_COPY[useLocale()];
  return (
    <span className="flex shrink-0 items-center gap-space-050">
      <Icon name="user-check" className="size-3.5 text-[var(--bo-live)]" strokeWidth={2.5} />
      <StepTag className="bg-[var(--bo-live-bg)] text-[var(--bo-live)]">{tags.approved}</StepTag>
    </span>
  );
}

export function StepTag({ className, children }: { className: string; children: string }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-space-100 py-space-025 text-[10px] font-semibold tracking-[0.08em] uppercase",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function AiCount({ steps }: { steps: readonly Step[] }) {
  const questions = steps.filter((step) => step.kind === "ai").length;
  if (questions === 0) {
    return <>This workflow never calls a model.</>;
  }
  return (
    <>
      A model answers {questions} of {steps.length} steps. The rest is code you can read.
    </>
  );
}

export function PanelLabel({ children }: { children: string | string[] }) {
  return (
    <p className="text-[9px] font-semibold tracking-[0.18em] text-[var(--bo-muted-2)] uppercase">
      {children}
    </p>
  );
}
