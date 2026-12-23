import { type ReactNode, useEffect, useState } from "react";

import gmailUrl from "../../connection-icons/gmail.svg?url";
import hubspotUrl from "../../connection-icons/hubspot.svg?url";
import jiraUrl from "../../connection-icons/jira.svg?url";
import slackUrl from "../../connection-icons/slack.svg?url";
import stripeUrl from "../../connection-icons/stripe.svg?url";
import {
  ChatComposer,
  ChatComposerButton,
  chatComposerInputClassName,
  ChatComposerModel,
  ChatComposerToolbar,
} from "../agents/chat-composer";
import { AssistantFace } from "../brand/assistant-face";
import { DEFAULT_ASSISTANT_TINT } from "../brand/assistant-tint";
import { prefersReducedMotion } from "../controls/appearance-preferences";
import { type Locale, useLocale } from "../i18n/locale";
import { Icon, type IconName } from "../icon";
import { Surface } from "../layout/surface";
import { LandingColumn } from "./landing-section";
import { LandingReveal } from "./reveal";
import { ai, ask, code, type RunAt, type Step, stepProgress } from "./workflow-steps";

// The example workflows, a team each. The file name and the nodes' marks are the app's own, so
// they are the same in every language; what the person asks, what the assistant answers, and the
// steps are their words, so they follow the page's language. A node that works in a connected
// service wears that service's logo, the trigger's `logo` and the steps' `stepLogos` in step
// order; the others (null) keep the icon of their kind.
const PROCESSES = [
  {
    id: "support",
    workflow: "triage-support",
    icon: "clipboard",
    logo: null,
    stepLogos: [null, jiraUrl, slackUrl, gmailUrl],
    runs: 1_284,
  },
  {
    id: "sales",
    workflow: "qualify-lead",
    icon: "clipboard",
    logo: null,
    stepLogos: [null, hubspotUrl, slackUrl, null, null, gmailUrl],
    runs: 412,
  },
  {
    id: "finance",
    workflow: "chase-payment",
    icon: "credit-card",
    logo: stripeUrl,
    stepLogos: [stripeUrl, null, null, null, gmailUrl],
    runs: 96,
  },
  {
    id: "operations",
    workflow: "weekly-numbers",
    icon: "clock",
    logo: null,
    stepLogos: [stripeUrl, null, null, null, slackUrl],
    runs: 52,
  },
] as const satisfies readonly {
  id: string;
  workflow: string;
  icon: IconName;
  logo: string | null;
  stepLogos: readonly (string | null)[];
  runs: number;
}[];

type ProcessId = (typeof PROCESSES)[number]["id"];

type ProcessCopy = {
  team: string;
  /** The team's agent, which answers the workflow's question steps. */
  agent: string;
  prompt: string;
  reply: string;
  trigger: string;
  steps: readonly Step[];
};

const COPY: Record<
  Locale,
  {
    /** The title, its middle word drawn in the ring's colors. */
    title: { before: string; word: string; after: string };
    intro: string;
    teams: string;
    /** The timeline's three moments, in order: the request, the build, the run. */
    moments: readonly [string, string, string];
    writing: (file: string) => string;
    notStarted: string;
    stepOf: (step: number, steps: number) => string;
    waits: string;
    approved: string;
    finished: string;
    processes: Record<ProcessId, ProcessCopy>;
  }
> = {
  en: {
    title: { before: "Build ", word: "powerful", after: " workflow automations." },
    intro:
      "Describe a process the way you would explain it to a colleague. The assistant writes it as a workflow, connects your tools, gives your agents their steps, and marks where you sign off. After that, it runs the same way every time.",
    teams: "Teams",
    moments: [
      "You describe it",
      "The assistant builds the workflow",
      "It runs the same way every time",
    ],
    writing: (file) => `Writing ${file}…`,
    notStarted: "Not started yet",
    stepOf: (step, steps) => `Step ${step} of ${steps}`,
    waits: "Waits for you",
    approved: "Approved",
    finished: "Finished",
    processes: {
      support: {
        team: "Support",
        agent: "Support agent",
        prompt:
          "When a customer sends the support form, rate how urgent it is, open a Jira ticket, and post the urgent ones in #support.",
        reply:
          "I wrote triage-support. Your Support agent answers one question, how urgent is this, and the rest runs the same way every time.",
        trigger: "A customer sends the support form",
        steps: [
          ai("How urgent is this?"),
          code("Open a Jira ticket"),
          code("Post urgent ones in #support"),
          code("Email the customer their ticket number"),
        ],
      },
      sales: {
        team: "Sales",
        agent: "Sales agent",
        prompt:
          "When someone fills in our contact form, qualify them, add them to HubSpot, and tell sales on Slack. Show me replies before they go out.",
        reply:
          "I wrote qualify-lead. Your Sales agent only decides whether it’s a real lead. The reply comes from your template, and the run waits for you before sending it.",
        trigger: "Someone answers the contact form",
        steps: [
          ai("Is this a real lead?"),
          code("Add the contact to HubSpot"),
          code("Post the lead in #sales"),
          code("Fill in the reply template"),
          ask("You read the reply"),
          code("Send it by email"),
        ],
      },
      finance: {
        team: "Finance",
        agent: "Finance agent",
        prompt:
          "When Stripe reports a failed payment, look up the customer and draft a friendly reminder. Ask me before it’s sent.",
        reply:
          "I wrote chase-payment. Your Finance agent works out why the payment failed, the reminder comes from your template, and the run waits for you.",
        trigger: "Stripe reports a failed payment",
        steps: [
          code("Look up the customer in Stripe"),
          ai("Why did the payment fail?"),
          code("Fill in the reminder"),
          ask("You read the reminder"),
          code("Email the customer"),
        ],
      },
      operations: {
        team: "Operations",
        agent: "Operations agent",
        prompt:
          "Every Monday at 9, post last week’s new customers, cancellations, and revenue in #ops.",
        reply:
          "I wrote weekly-numbers. The numbers are arithmetic, and your Operations agent picks out what stands out.",
        trigger: "Every Monday at 09:00",
        steps: [
          code("Fetch last week’s subscriptions from Stripe"),
          code("Total what changed"),
          code("Compare with the week before"),
          ai("What stands out this week?"),
          code("Post in #ops"),
        ],
      },
    },
  },
  nl: {
    title: { before: "Bouw ", word: "krachtige", after: " workflow-automatiseringen." },
    intro:
      "Beschrijf een proces zoals je het een collega zou uitleggen. De assistent schrijft het als workflow, koppelt je tools, geeft je agents hun stappen en geeft aan waar jij akkoord geeft. Daarna loopt het elke keer op dezelfde manier.",
    teams: "Teams",
    moments: [
      "Jij beschrijft het",
      "De assistent bouwt de workflow",
      "Het loopt elke keer op dezelfde manier",
    ],
    writing: (file) => `Schrijft ${file}…`,
    notStarted: "Nog niet gestart",
    stepOf: (step, steps) => `Stap ${step} van ${steps}`,
    waits: "Wacht op jou",
    approved: "Goedgekeurd",
    finished: "Klaar",
    processes: {
      support: {
        team: "Support",
        agent: "Support-agent",
        prompt:
          "Als een klant het supportformulier instuurt, schat in hoe dringend het is, maak een Jira-ticket aan en meld de dringende in #support.",
        reply:
          "Ik heb triage-support geschreven. Je Support-agent beantwoordt één vraag, hoe dringend dit is, en de rest loopt elke keer op dezelfde manier.",
        trigger: "Een klant stuurt het supportformulier in",
        steps: [
          ai("Hoe dringend is dit?"),
          code("Maak een Jira-ticket aan"),
          code("Meld dringende tickets in #support"),
          code("Mail de klant het ticketnummer"),
        ],
      },
      sales: {
        team: "Sales",
        agent: "Sales-agent",
        prompt:
          "Als iemand ons contactformulier invult, kwalificeer de lead, voeg die toe aan HubSpot en meld het aan sales in Slack. Laat me antwoorden zien voordat ze de deur uit gaan.",
        reply:
          "Ik heb qualify-lead geschreven. Je Sales-agent beslist alleen of het een echte lead is. Het antwoord komt uit je sjabloon, en de run wacht op jou voordat het wordt verstuurd.",
        trigger: "Iemand vult het contactformulier in",
        steps: [
          ai("Is dit een echte lead?"),
          code("Voeg het contact toe aan HubSpot"),
          code("Meld de lead in #sales"),
          code("Vul het antwoordsjabloon in"),
          ask("Jij leest het antwoord"),
          code("Verstuur het per e-mail"),
        ],
      },
      finance: {
        team: "Finance",
        agent: "Finance-agent",
        prompt:
          "Als Stripe een mislukte betaling meldt, zoek de klant op en stel een vriendelijke herinnering op. Vraag het me voordat die wordt verstuurd.",
        reply:
          "Ik heb chase-payment geschreven. Je Finance-agent zoekt uit waarom de betaling mislukte, de herinnering komt uit je sjabloon, en de run wacht op jou.",
        trigger: "Stripe meldt een mislukte betaling",
        steps: [
          code("Zoek de klant op in Stripe"),
          ai("Waarom mislukte de betaling?"),
          code("Vul de herinnering in"),
          ask("Jij leest de herinnering"),
          code("Mail de klant"),
        ],
      },
      operations: {
        team: "Operations",
        agent: "Operations-agent",
        prompt:
          "Meld elke maandag om 9 uur de nieuwe klanten, opzeggingen en omzet van vorige week in #ops.",
        reply:
          "Ik heb weekly-numbers geschreven. De cijfers zijn rekenwerk, en je Operations-agent haalt eruit wat opvalt.",
        trigger: "Elke maandag om 09:00",
        steps: [
          code("Haal de abonnementen van vorige week op uit Stripe"),
          code("Tel op wat er veranderde"),
          code("Vergelijk met de week ervoor"),
          ai("Wat valt deze week op?"),
          code("Meld het in #ops"),
        ],
      },
    },
  },
};

/**
 * Where a team's story is: its request just sent, the assistant placing the workflow's nodes one by
 * one (`placed` counts them, the trigger first), a run walking the finished workflow, or all of it
 * done.
 */
type Stage =
  | { kind: "sent" }
  | { kind: "building"; placed: number }
  | { kind: "running"; at: Exclude<RunAt, { kind: "finished" }> }
  | { kind: "done" };

type Story = { team: number; stage: Stage; played: number };

// How long the story dwells on each stage, so the request can be read, the nodes arrive at a
// steady pace, and a run's model and approval steps visibly take longer than plain code.
// The request's dwell includes the second its timeline takes to fade in after the one before.
const SENT_MS = 2800;
const THINK_MS = 900;
const PLACE_MS = 550;
const BUILT_MS = 1300;
const TRIGGER_MS = 800;
const STEP_MS = { code: 650, ai: 1400, ask: 2400 } satisfies Record<Step["kind"], number>;
const DONE_MS = 2600;

function stageDwell(stage: Stage, steps: readonly Step[]): number {
  switch (stage.kind) {
    case "sent":
      return SENT_MS;
    case "building":
      return stage.placed === 0 ? THINK_MS : stage.placed > steps.length ? BUILT_MS : PLACE_MS;
    case "running":
      return stage.at.kind === "trigger" ? TRIGGER_MS : STEP_MS[steps[stage.at.index].kind];
    case "done":
      return DONE_MS;
    default:
      throw new Error("Unsupported stage.", { cause: stage satisfies never });
  }
}

function nextStage(stage: Stage, stepCount: number): Stage {
  switch (stage.kind) {
    case "sent":
      return { kind: "building", placed: 0 };
    case "building":
      // The trigger and every step are nodes, so the workflow is whole at one more than its steps.
      return stage.placed > stepCount
        ? { kind: "running", at: { kind: "trigger" } }
        : { kind: "building", placed: stage.placed + 1 };
    case "running":
      if (stage.at.kind === "trigger") {
        return { kind: "running", at: { kind: "step", index: 0 } };
      }
      return stage.at.index + 1 < stepCount
        ? { kind: "running", at: { kind: "step", index: stage.at.index + 1 } }
        : { kind: "done" };
    case "done":
      return { kind: "sent" };
    default:
      throw new Error("Unsupported stage.", { cause: stage satisfies never });
  }
}

/** Which of the timeline's three moments a stage is at; 3 once all of them are behind it. */
function stageMoment(stage: Stage): number {
  switch (stage.kind) {
    case "sent":
      return 0;
    case "building":
      return 1;
    case "running":
      return 2;
    case "done":
      return 3;
    default:
      throw new Error("Unsupported stage.", { cause: stage satisfies never });
  }
}

/**
 * Building workflow automations, a section of its own, told as a timeline: a team's request is
 * sent, the assistant puts the workflow together node by node, and a run walks it. On its own the story moves to the next team each time it ends; once someone
 * picks a team, it replays that one. The page renders the first team's story finished, and with
 * reduced motion it stays that way for whichever team is picked.
 */
export function LandingWorkflows() {
  const copy = COPY[useLocale()];
  const [story, setStory] = useState<Story>({ team: 0, stage: { kind: "done" }, played: 0 });
  const [touring, setTouring] = useState(true);
  const steps = copy.processes[PROCESSES[story.team].id].steps;
  useEffect(() => {
    if (prefersReducedMotion()) {
      return undefined;
    }
    const timeout = window.setTimeout(
      () => {
        setStory((current) => {
          if (current.stage.kind !== "done") {
            return { ...current, stage: nextStage(current.stage, steps.length) };
          }
          // The page opens on the first team finished, so the tour first plays that team's story
          // from its start, and moves on from there.
          const moveOn = touring && current.played > 0;
          return {
            team: moveOn ? (current.team + 1) % PROCESSES.length : current.team,
            stage: { kind: "sent" },
            played: current.played + 1,
          };
        });
      },
      stageDwell(story.stage, steps),
    );
    return () => {
      window.clearTimeout(timeout);
    };
  }, [story, steps, touring]);

  return (
    // A full-width white band, opened by a hairline across the page above it. It clips
    // the dots below, which span the viewport's width.
    <section
      aria-labelledby="landing-workflows"
      className="isolate overflow-hidden bg-(--bo-panel) py-section text-(--bo-fg)"
    >
      <LandingColumn>
        {/* The heading stands still; the teams pop in one by one, and the workflow rises in from
            below, one after another as the section is first scrolled to. */}
        <div className="mx-auto max-w-3xl text-center">
          <h2
            id="landing-workflows"
            className="font-heading text-[clamp(2rem,3.6vw,3.25rem)] leading-[1.05] font-semibold tracking-[-0.03em] text-balance text-[var(--bo-ink)]"
          >
            {copy.title.before}
            <span className="bo-ring-ink">{copy.title.word}</span>
            {copy.title.after}
          </h2>
          <p className="mt-stack text-base leading-relaxed text-pretty text-(--bo-muted) sm:text-lg">
            {copy.intro}
          </p>
        </div>

        {/* Under the teams and the workflow, not the heading, lies a grid of faint dots drifting
            slowly, as wide as the viewport and down to the band's foot, fading in from its top. */}
        <div className="relative mt-heading">
          <div
            aria-hidden="true"
            className="bo-landing-drifting-dots pointer-events-none absolute -top-space-400 -bottom-section left-1/2 -z-10 w-screen -translate-x-1/2"
          />
          {/* Wrapped and centered at every width, like the integrations' categories. */}
          <div
            role="group"
            aria-label={copy.teams}
            className="flex flex-wrap justify-center gap-space-100"
          >
            {PROCESSES.map((process, index) => (
              <LandingReveal
                key={process.id}
                from="pop"
                delay={80 + index * 60}
                className="shrink-0"
              >
                <button
                  type="button"
                  aria-pressed={index === story.team}
                  onClick={() => {
                    setTouring(false);
                    // The picked team's story starts over, from its request.
                    setStory((current) => ({
                      team: index,
                      stage: prefersReducedMotion() ? { kind: "done" } : { kind: "sent" },
                      played: current.played,
                    }));
                  }}
                  className="shrink-0 cursor-pointer rounded-full border border-(--bo-border) bg-(--bo-panel) px-space-150 py-space-050 text-xs whitespace-nowrap text-(--bo-muted) transition-colors hover:text-(--bo-fg) aria-pressed:border-(--bo-fg) aria-pressed:bg-(--bo-fg) aria-pressed:text-(--bo-panel)"
                >
                  {copy.processes[process.id].team}
                </button>
              </LandingReveal>
            ))}
          </div>
          <LandingReveal from="below" delay={160} className="">
            {/* Every team's timeline lies in the one cell, only the shown one visible, so the card, a
            screen surface like the feature cards, is as tall as the tallest and the page below does not move as the teams change. */}
            <Surface
              variant="screen"
              element="div"
              className="mt-space-300 grid p-space-200 sm:p-space-400"
            >
              {PROCESSES.map((process, index) => (
                <Timeline
                  key={process.id}
                  process={process}
                  copy={copy.processes[process.id]}
                  labels={copy}
                  // A hidden team's story lies finished.
                  stage={index === story.team ? story.stage : { kind: "done" }}
                  run={process.runs + story.played}
                  shown={index === story.team}
                />
              ))}
            </Surface>
          </LandingReveal>
        </div>
      </LandingColumn>
    </section>
  );
}

const runFormatter = new Intl.NumberFormat("en-US");

/**
 * A team's story down a timeline: the request it sent, the workflow the assistant builds from it on
 * a canvas, and a run of that workflow. Everything is laid out from the start and only shown as the
 * story reaches it, so the timeline keeps its size throughout.
 */
function Timeline({
  process,
  copy,
  labels,
  stage,
  run,
  shown,
}: {
  process: (typeof PROCESSES)[number];
  copy: ProcessCopy;
  labels: (typeof COPY)[Locale];
  stage: Stage;
  run: number;
  shown: boolean;
}) {
  const moment = stageMoment(stage);
  // The trigger and the steps are the canvas's nodes; while the assistant builds, only the first
  // `placed` of them are there.
  const placed = stage.kind === "sent" ? 0 : stage.kind === "building" ? stage.placed : Infinity;
  const built = placed > copy.steps.length;
  const at: RunAt | null =
    stage.kind === "running" ? stage.at : stage.kind === "done" ? { kind: "finished" } : null;
  // How far the run is, of its trigger and steps.
  const progress =
    at === null
      ? 0
      : at.kind === "trigger"
        ? 0
        : at.kind === "step"
          ? (at.index + 1) / (copy.steps.length + 1)
          : 1;
  const waiting = at?.kind === "step" && copy.steps[at.index].kind === "ask";

  return (
    <ol
      // Hidden timelines keep their size but leave the reading order. One fades out before the next
      // fades in: visibility is part of the transition, so the leaving one stays until its fade
      // ends, and the arriving one waits that long before its own starts.
      className={`col-start-1 row-start-1 transition-[opacity,visibility] duration-500 ease-in-out motion-reduce:transition-none ${shown ? "opacity-100 delay-500" : "invisible opacity-0"}`}
    >
      <Moment number={1} title={labels.moments[0]} moment={moment} last={false}>
        {/* The request, written in the app's own composer. It is a picture of the app, so it takes
            no focus or input; the request itself is read out from the text beside it. */}
        <p className="sr-only">{copy.prompt}</p>
        <div inert className="max-w-2xl">
          <ChatComposer disabled={false}>
            {/* The composer's input class on plain text, which grows with the request as the app's
                textarea does. */}
            <div className={chatComposerInputClassName}>{copy.prompt}</div>
            <ChatComposerToolbar
              start={<ChatComposerModel>Claude Opus 5.5</ChatComposerModel>}
              end={
                <ChatComposerButton tone="accent" joined={false}>
                  Send
                </ChatComposerButton>
              }
            />
          </ChatComposer>
        </div>
      </Moment>

      <Moment number={2} title={labels.moments[1]} moment={moment} last={false}>
        <div className="flex items-center gap-space-100">
          <AssistantFace
            tint={DEFAULT_ASSISTANT_TINT}
            size="message"
            motion={moment === 1 && !built ? "thinking" : "lively"}
          />
          {/* The assistant builds every workflow; the app's own name for it, English like the app. */}
          <span className="text-sm font-semibold">Assistant</span>
          <span className="truncate font-mono text-[11px] text-(--bo-muted-2)">
            {moment === 1 && !built
              ? labels.writing(`${process.workflow}.workflow.js`)
              : `${process.workflow}.workflow.js`}
          </span>
        </div>
        {/* The canvas, dotted like the feature cards' stages: the workflow's nodes joined by lines,
            in a row from lg and down the page below it. */}
        <div className="mt-space-150 rounded-[6px] border border-(--bo-border) bg-[color-mix(in_srgb,var(--bo-panel-2)_50%,var(--bo-panel))] [background-image:radial-gradient(color-mix(in_srgb,var(--bo-fg)_7%,transparent)_1px,transparent_1px)] [background-size:12px_12px] px-space-200 py-space-300 lg:px-space-100 lg:py-space-400">
          <ol className="flex flex-col max-lg:gap-space-200 lg:grid lg:auto-cols-fr lg:grid-flow-col">
            <FlowNode
              icon={process.icon}
              logo={process.logo}
              shape="trigger"
              label={copy.trigger}
              tag={null}
              placed={placed > 0}
              progress={at === null ? "still" : at.kind === "trigger" ? "running" : "done"}
            />
            {copy.steps.map((step, index) => (
              <FlowNode
                key={step.text}
                icon={STEP_ICON[step.kind]}
                logo={process.stepLogos[index]}
                shape="step"
                label={step.text}
                tag={
                  step.kind === "ai"
                    ? // A question step is the team's own agent at work, so the node names it.
                      { text: copy.agent, tone: "quiet" }
                    : step.kind === "ask"
                      ? at !== null && stepProgress(at, index) === "done"
                        ? { text: labels.approved, tone: "quiet" }
                        : // The one filled tag, so the stop for a person stands out without a color.
                          { text: labels.waits, tone: "strong" }
                      : null
                }
                placed={placed > index + 1}
                progress={at === null ? "still" : stepProgress(at, index)}
              />
            ))}
          </ol>
        </div>
        {/* The assistant's account of what it wrote, once the workflow is whole. */}
        <p
          className={`mt-space-150 max-w-2xl text-sm leading-relaxed text-(--bo-muted) transition-opacity duration-300 ${built ? "opacity-100" : "opacity-0"}`}
        >
          {copy.reply}
        </p>
      </Moment>

      <Moment number={3} title={labels.moments[2]} moment={moment} last>
        <div className="flex flex-wrap items-center gap-x-space-200 gap-y-space-100 rounded-lg border border-(--bo-border) px-space-200 py-space-150 text-sm">
          {/* The app's own label, English like the app. */}
          <span className="font-mono text-xs text-(--bo-muted) tabular-nums">
            Run #{runFormatter.format(run)}
          </span>
          <span className="font-medium">
            {at === null
              ? labels.notStarted
              : at.kind === "trigger"
                ? copy.trigger
                : at.kind === "finished"
                  ? labels.finished
                  : waiting
                    ? labels.waits
                    : labels.stepOf(at.index + 1, copy.steps.length)}
          </span>
          <span className="h-1 min-w-24 flex-1 overflow-hidden rounded-full bg-(--bo-panel-2)">
            <span
              className="block h-full origin-left rounded-full bg-(--bo-ink) transition-transform duration-500 ease-out"
              style={{ transform: `scaleX(${progress})` }}
            />
          </span>
        </div>
      </Moment>
    </ol>
  );
}

/**
 * One of the timeline's moments: its number on the rail, its title, and what happens at it. Dimmed
 * until the story reaches it; once the story is past it, its number gives way to a check.
 */
function Moment({
  number,
  title,
  moment,
  last,
  children,
}: {
  number: number;
  title: string;
  /** The moment the story is at, counted from 0. */
  moment: number;
  last: boolean;
  children: ReactNode;
}) {
  const index = number - 1;
  const reached = moment >= index;
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-space-200">
      {/* The rail: the number, and under it the line to the next moment. */}
      <div className="flex flex-col items-center">
        <span
          className={`grid size-7 shrink-0 place-items-center rounded-full border text-xs font-semibold tabular-nums transition-colors duration-300 ${
            moment > index
              ? "border-(--bo-ink) text-(--bo-ink)"
              : moment === index
                ? "border-(--bo-ink) bg-(--bo-ink) text-white"
                : "border-(--bo-border) text-(--bo-muted-2)"
          }`}
        >
          {moment > index ? <Icon name="check" className="size-3.5" strokeWidth={2.5} /> : number}
        </span>
        {last ? null : (
          <span
            className={`mt-space-050 w-px flex-1 transition-colors duration-300 ${moment > index ? "bg-(--bo-ink)" : "bg-(--bo-border)"}`}
          />
        )}
      </div>
      <div
        className={`min-w-0 transition-opacity duration-300 ${last ? "" : "pb-space-400"} ${reached ? "opacity-100" : "opacity-35"}`}
      >
        {/* Level with the number beside it. */}
        <h3 className="flex min-h-7 items-center text-sm font-semibold text-[var(--bo-ink)]">
          {title}
        </h3>
        <div className="mt-space-150">{children}</div>
      </div>
    </li>
  );
}

const STEP_ICON = { code: "code", ai: "cpu", ask: "user-check" } satisfies Record<
  Step["kind"],
  IconName
>;

/**
 * A node on the workflow's canvas: a tile with its icon, joined by a line to the node before it,
 * and its text beside it, or under it where the nodes run in a row. It appears when the assistant
 * places it, lights up while a run is at it, and carries a check once the run is past.
 */
function FlowNode({
  icon,
  logo,
  shape,
  label,
  tag,
  placed,
  progress,
}: {
  icon: IconName;
  /** The connected service the node works in, by its logo's URL, shown in place of the icon. */
  logo: string | null;
  /** A trigger's tile is rounded at its open end, where nothing leads into it. */
  shape: "trigger" | "step";
  label: string;
  tag: { text: string; tone: "quiet" | "strong" } | null;
  placed: boolean;
  progress: "still" | "pending" | "running" | "done";
}) {
  return (
    <li
      // The line to the node before spans only the space between the two tiles: up through the gap
      // between rows, and from lg from that tile's right edge to this one's left. Each tile is 14
      // spacing units wide and centered in its column, so the edges lie 7 units off the columns'
      // middles. It must not reach under a tile: each node is its own stacking context, so a line
      // would paint over the tile before it.
      className={`relative flex items-start transition-[opacity,scale] duration-300 ease-out not-first:before:absolute not-first:before:bottom-full not-first:before:left-7 not-first:before:h-space-200 not-first:before:w-px not-first:before:bg-(--bo-border) max-lg:gap-space-150 lg:flex-col lg:items-center lg:gap-space-100 lg:not-first:before:top-7 lg:not-first:before:right-[calc(50%+var(--spacing)*7)] lg:not-first:before:bottom-auto lg:not-first:before:left-[calc(-50%+var(--spacing)*7)] lg:not-first:before:h-px lg:not-first:before:w-auto ${placed ? "scale-100 opacity-100" : "scale-90 opacity-0"}`}
    >
      <span
        className={`relative z-10 grid size-14 shrink-0 place-items-center border bg-(--bo-panel) transition-[border-color,box-shadow] duration-200 ${shape === "trigger" ? "rounded-l-[1.4rem] rounded-r-lg" : "rounded-lg"} ${
          progress === "running"
            ? "border-(--bo-ink) shadow-[0_0_0_3px_color-mix(in_srgb,var(--bo-ink)_12%,transparent)]"
            : "border-(--bo-border) shadow-[0_1px_2px_rgb(0_0_0/0.05)]"
        }`}
      >
        {logo === null ? (
          <Icon name={icon} className="size-5" />
        ) : (
          <img src={logo} alt="" className="size-6 object-contain" />
        )}
        {/* Centered on the tile's rounded corner, a quarter of itself past the tile's edges, so it
            sits on the corner's curve rather than off it; the ring in the tile's white cuts it
            clear of the border it crosses. */}
        <span
          className={`absolute top-0 right-0 grid size-4 translate-x-1/4 -translate-y-1/4 place-items-center rounded-full bg-(--bo-ink) text-white ring-2 ring-(--bo-panel) transition-[opacity,scale] duration-200 ${progress === "done" ? "scale-100 opacity-100" : "scale-50 opacity-0"}`}
        >
          <Icon name="check" className="size-2.5" strokeWidth={3.5} />
        </span>
      </span>
      {/* Beside the tile the text is level with the tile's middle; under it, it is centered. */}
      <span className="flex min-w-0 flex-col items-start gap-space-050 text-sm max-lg:pt-space-150 lg:items-center lg:px-space-050 lg:text-center lg:text-xs lg:leading-snug">
        <span className="text-pretty">{label}</span>
        {/* A soft-cornered label in the node's own type, a tint of the ink or the ink itself: quieter
            than the app's uppercase pills, which crowd text this small. */}
        {tag === null ? null : (
          <span
            className={`rounded-md px-space-100 py-space-025 text-[11px] leading-4 font-medium transition-colors duration-200 ${tag.tone === "strong" ? "bg-(--bo-ink) text-white" : "bg-[color-mix(in_srgb,var(--bo-ink)_7%,transparent)] text-(--bo-muted)"}`}
          >
            {tag.text}
          </span>
        )}
      </span>
    </li>
  );
}
