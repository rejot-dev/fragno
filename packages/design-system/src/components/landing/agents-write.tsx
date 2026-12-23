import { Tabs } from "@base-ui/react/tabs";
import { useState } from "react";

import { cn } from "../../cn";
import { ChatAssistantMessage, ChatUserMessage } from "../agents/chat-message";
import { DEFAULT_ASSISTANT_TINT } from "../brand/assistant-face";
import { Icon, type IconName } from "../icon";
import { BackofficeTabHeader } from "../navigation/tab-header";
import { LandingSection } from "./landing-section";
import {
  ai,
  AiCount,
  ask,
  code,
  PanelLabel,
  type Step,
  StepRow,
  stepProgress,
  useRunPlayback,
} from "./workflow-steps";

type Change = { request: string; reply: string; at: number; step: Step };

type Process = {
  id: string;
  team: string;
  prompt: string;
  reply: string;
  workflow: string;
  trigger: { icon: IconName; text: string };
  steps: readonly Step[];
  change: Change;
  /** How many times the workflow has run, where the demo's counter starts. */
  runs: number;
};

const PROCESSES: readonly Process[] = [
  {
    id: "support",
    team: "Support",
    prompt:
      "When a customer sends the support form, rate how urgent it is, open a Jira ticket, and post the urgent ones in #support.",
    reply:
      "I wrote triage-support. The model answers one question, how urgent is this, and the rest runs the same way every time.",
    workflow: "triage-support",
    trigger: { icon: "clipboard", text: "A customer sends the support form" },
    steps: [
      ai("How urgent is this?"),
      code("Open a Jira ticket"),
      code("Post urgent ones in #support"),
    ],
    change: {
      request: "Also send the customer their ticket number.",
      reply: "Added a last step that emails them the Jira key. No model involved.",
      at: 3,
      step: code("Email the customer their ticket number"),
    },
    runs: 1_284,
  },
  {
    id: "sales",
    team: "Sales",
    prompt:
      "When someone fills in our contact form, qualify them, add them to HubSpot, and tell sales on Slack. Show me replies before they go out.",
    reply:
      "I wrote qualify-lead. The model only decides whether it’s a real lead. The reply comes from your template, and the run waits for you before sending it.",
    workflow: "qualify-lead",
    trigger: { icon: "clipboard", text: "Someone answers the contact form" },
    steps: [
      ai("Is this a real lead?"),
      code("Add the contact to HubSpot"),
      code("Post the lead in #sales"),
      code("Fill in the reply template"),
      ask("You read the reply"),
      code("Send it by email"),
    ],
    change: {
      request: "Skip leads from free email addresses.",
      reply: "Added a check before HubSpot. It’s a list of domains, so no model is involved.",
      at: 1,
      step: code("Stop if the address is Gmail, Outlook, or Yahoo"),
    },
    runs: 412,
  },
  {
    id: "finance",
    team: "Finance",
    prompt:
      "When Stripe reports a failed payment, look up the customer and draft a friendly reminder. Ask me before it’s sent.",
    reply:
      "I wrote chase-payment. It doesn’t need a model at all: it looks the customer up, fills in a reminder, and waits for you.",
    workflow: "chase-payment",
    trigger: { icon: "credit-card", text: "Stripe reports a failed payment" },
    steps: [
      code("Look up the customer in Stripe"),
      code("Fill in the reminder"),
      ask("You read the reminder"),
      code("Email the customer"),
    ],
    change: {
      request: "Don’t chase anyone twice in one week.",
      reply: "Added a check that skips anyone reminded in the last seven days.",
      at: 1,
      step: code("Stop if they were reminded this week"),
    },
    runs: 96,
  },
  {
    id: "operations",
    team: "Operations",
    prompt:
      "Every Monday at 9, post last week’s new customers, cancellations, and revenue in #ops.",
    reply: "I wrote weekly-numbers. It’s arithmetic, so there’s no model in it.",
    workflow: "weekly-numbers",
    trigger: { icon: "clock", text: "Every Monday at 09:00" },
    steps: [
      code("Fetch last week’s subscriptions from Stripe"),
      code("Total what changed"),
      code("Post in #ops"),
    ],
    change: {
      request: "Compare it with the week before.",
      reply: "Added a step that fetches the week before and shows the difference.",
      at: 2,
      step: code("Compare with the week before"),
    },
    runs: 52,
  },
  {
    id: "engineering",
    team: "Engineering",
    prompt:
      "When a GitHub issue is opened, label it as a bug, feature, or question, and post bugs in #engineering.",
    reply:
      "I wrote sort-issues. The model picks bug, feature, or question, and the workflow does the labeling and posting.",
    workflow: "sort-issues",
    trigger: { icon: "github", text: "An issue is opened on GitHub" },
    steps: [
      ai("Bug, feature, or question?"),
      code("Label it on GitHub"),
      code("Post bugs in #engineering"),
    ],
    change: {
      request: "Ignore issues opened by bots.",
      reply: "Added a check on the author before anything else runs.",
      at: 0,
      step: code("Stop if a bot opened it"),
    },
    runs: 2_731,
  },
];

const runsFormatter = new Intl.NumberFormat("en-US");

/**
 * Shows the split the product rests on: the team's agent writes a workflow from a sentence, and
 * the workflow, not the agent, runs every time after. The two sit on either side of a seam at the
 * wordmark's angle, with the workflow running over and over on its side.
 */
export function LandingAgentsWrite() {
  const [process, setProcess] = useState(PROCESSES[0]);

  return (
    <LandingSection
      id="landing-agents-write"
      title="Agents write it. Workflows run it."
      visual={
        <Tabs.Root value={process.id}>
          <BackofficeTabHeader
            trail={[]}
            items={PROCESSES.map((candidate) => ({
              id: candidate.id,
              icon: null,
              label: candidate.team,
              active: candidate.id === process.id,
              onSelect: () => {
                setProcess(candidate);
              },
            }))}
            ariaLabel="Teams"
            trailing={null}
            options={null}
          />
          {PROCESSES.map((candidate) => (
            <Tabs.Panel key={candidate.id} value={candidate.id}>
              <ProcessPanel process={candidate} />
            </Tabs.Panel>
          ))}
        </Tabs.Root>
      }
    >
      Tell your team’s agent how the work goes. It writes the workflow, connects the tools, and
      marks where you sign off. Every run after that follows the workflow, and AI only answers the
      questions the workflow asks it.
    </LandingSection>
  );
}

function ProcessPanel({ process }: { process: Process }) {
  const [changed, setChanged] = useState(false);
  const steps = changed
    ? [
        ...process.steps.slice(0, process.change.at),
        process.change.step,
        ...process.steps.slice(process.change.at),
      ]
    : process.steps;

  const run = useRunPlayback(steps, true);

  return (
    // From xl, the agent's side is cut from the workflow's along a slant at the wordmark's angle.
    // The stage has a fixed height, so the slant's run can be computed from it.
    <div className="relative isolate mt-space-200 grid border border-[color:var(--bo-border)] bg-[var(--bo-panel)] [--seam-height:36rem] [--seam:calc(var(--seam-height)*tan(24.83deg))] xl:h-[var(--seam-height)] xl:grid-cols-2">
      {/* The seam: the agent's side over a copy of itself 1px wider, in the border color. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 hidden bg-[var(--bo-border)] [clip-path:polygon(0_0,calc(50%+var(--seam)/2+1px)_0,calc(50%-var(--seam)/2+1px)_100%,0_100%)] xl:block"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 hidden bg-[var(--bo-panel-2)] [clip-path:polygon(0_0,calc(50%+var(--seam)/2)_0,calc(50%-var(--seam)/2)_100%,0_100%)] xl:block"
      />

      {/* The agent's side narrows towards the bottom, so its chat keeps clear of the seam. */}
      <div className="flex min-w-0 flex-col border-b border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-200 sm:p-space-300 xl:border-b-0 xl:bg-transparent">
        <PanelLabel>Agents write it</PanelLabel>
        <div className="mt-space-200 xl:max-w-[26rem]">
          <ChatUserMessage time={null} attachments={null}>
            <p>{process.prompt}</p>
          </ChatUserMessage>
          <ChatAssistantMessage
            tint={DEFAULT_ASSISTANT_TINT}
            running={false}
            author={{ name: `${process.team} agent`, time: null }}
            footer={null}
          >
            <p>{process.reply}</p>
          </ChatAssistantMessage>
          {changed ? (
            <>
              <ChatUserMessage time={null} attachments={null}>
                <p>{process.change.request}</p>
              </ChatUserMessage>
              <ChatAssistantMessage
                tint={DEFAULT_ASSISTANT_TINT}
                running={false}
                author={{ name: `${process.team} agent`, time: null }}
                footer={null}
              >
                <p>{process.change.reply}</p>
              </ChatAssistantMessage>
            </>
          ) : null}
        </div>
        {changed ? null : (
          <div className="mt-auto pt-space-100">
            <p className="text-xs text-[var(--bo-muted-2)]">Later, you ask</p>
            {/* Round like the page's calls to action, in their light gray. */}
            <button
              type="button"
              className="mt-space-100 inline-flex min-h-12 cursor-pointer items-center gap-space-100 rounded-full bg-[var(--bo-stone-button)] px-space-200 py-space-100 text-left text-sm transition-colors duration-150 outline-none hover:bg-[var(--bo-stone-button-hover)] focus-visible:bg-[var(--bo-stone-button-hover)]"
              onClick={() => {
                setChanged(true);
                // The next run already follows the changed workflow.
                run.startNextRun();
              }}
            >
              <span className="[text-box:trim-both_cap_alphabetic]">
                “{process.change.request}”
              </span>
              <Icon name="corner-down-left" className="size-3.5 shrink-0" />
            </button>
          </div>
        )}
      </div>

      {/* The workflow's side widens towards the bottom, so its steps sit there, clear of the seam,
          under the count of runs that followed them. */}
      <div className="flex min-w-0 flex-col p-space-200 sm:p-space-300 xl:pl-[calc(var(--seam)*0.15+2rem)]">
        {/* Right-aligned, where the seam leaves this side narrowest. */}
        <div className="xl:text-right">
          <PanelLabel>Workflows run it</PanelLabel>
          <div className="mt-space-200">
            <p className="font-heading text-[clamp(2.25rem,3.6vw,3.25rem)] leading-none font-medium tracking-[-0.025em] tabular-nums">
              {runsFormatter.format(process.runs + run.finishedRuns)}
            </p>
            <p className="mt-space-100 text-xs text-[var(--bo-muted)]">
              runs, every one the same steps
            </p>
          </div>
        </div>

        <div className="mt-space-300 xl:mt-auto">
          <p className="truncate font-mono text-[11px] text-[var(--bo-muted-2)]">
            {process.workflow}.workflow.js
          </p>
          <div
            className={cn(
              "mt-space-100 flex items-center gap-space-100 border border-l-2 border-[color:var(--bo-border)] px-space-150 py-space-100 text-sm transition-colors duration-200",
              run.at.kind === "trigger"
                ? "border-l-[var(--bo-accent)] bg-[var(--bo-panel-2)]"
                : "border-l-[color:var(--bo-border)]",
            )}
          >
            <Icon
              name={process.trigger.icon}
              className="size-4 shrink-0 text-[var(--bo-accent-strong)]"
            />
            {process.trigger.text}
          </div>
          <ol className="border-x border-b border-[color:var(--bo-border)]">
            {steps.map((step, index) => (
              <StepRow
                key={step.text}
                step={step}
                number={index + 1}
                progress={stepProgress(run.at, index)}
                added={changed && step === process.change.step}
              />
            ))}
          </ol>
          <p className="mt-space-150 text-xs leading-5 text-[var(--bo-muted)]">
            <AiCount steps={steps} />
          </p>
        </div>
      </div>
    </div>
  );
}
