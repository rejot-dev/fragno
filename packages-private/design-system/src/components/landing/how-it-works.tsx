import type { ReactNode } from "react";

import gmailUrl from "../../connection-icons/gmail.svg?url";
import googleDriveUrl from "../../connection-icons/google-drive.svg?url";
import hubspotUrl from "../../connection-icons/hubspot.svg?url";
import slackUrl from "../../connection-icons/slack.svg?url";
import stripeUrl from "../../connection-icons/stripe.svg?url";
import { ChatAssistantMessage, ChatUserMessage } from "../agents/chat-message";
import { Icon } from "../icon";
import { LandingColumn } from "./landing-section";
import { ai, AiCount, ask, code, StepRow, type Step } from "./workflow-steps";

const TOOLS: readonly { name: string; logo: string }[] = [
  { name: "Stripe", logo: stripeUrl },
  { name: "HubSpot", logo: hubspotUrl },
  { name: "Gmail", logo: gmailUrl },
  { name: "Slack", logo: slackUrl },
  { name: "Google Drive", logo: googleDriveUrl },
];

// One process followed through all four panels: the same new customer, from the request that
// describes it to the run that records it.
const REQUEST =
  "When someone becomes a customer in Stripe, add them to HubSpot, write them a welcome email, and tell #sales. Let me check the email before it goes out.";
const REPLY =
  "I wrote welcome-customer. The model only reads which plan they picked; the email waits for you before it goes out.";
const TRIGGER = "Stripe · Customer created";
const STEPS: readonly Step[] = [
  ai("Which plan did they pick?"),
  code("Add the customer to HubSpot"),
  code("Draft the welcome email"),
  ask("Send the welcome email"),
  code("Post the customer in #sales"),
];
const RUN: readonly { text: string; approval: boolean }[] = [
  { text: "Northwind signed up", approval: false },
  { text: "Read the plan: Business", approval: false },
  { text: "Added to HubSpot", approval: false },
  { text: "Welcome email drafted", approval: false },
  { text: "Approved by Noor", approval: true },
  { text: "Email sent", approval: false },
  { text: "Posted in #sales", approval: false },
];

// The rows the panels share with the workflow demo above them: a bordered list, each row a step.
// Rounded like a card, and clipped so the first and last rows' backgrounds follow the corners.
const ROW_CLASS_NAME =
  "flex items-center gap-space-100 border-t border-[color:var(--bo-border)] px-space-150 py-space-100 text-sm first:border-t-0";
const LIST_CLASS_NAME =
  "overflow-hidden rounded-lg border border-[color:var(--bo-border)] bg-[var(--bo-panel)]";
const CAPTION_CLASS_NAME = "mt-space-150 text-xs leading-5 text-[var(--bo-muted)]";

/**
 * What Leyway believes, in four panels that follow one process: agents act through real tools,
 * people say what should happen, the workflow is deterministic, and every run is observable. Built
 * from the same pieces as the workflow demo below it: the chat, the workflow's steps, and their
 * labels.
 */
export function LandingHowItWorks() {
  return (
    // No heading of its own: the four panels' titles carry it, so they are the section's headings
    // and the section is named for assistive technology instead.
    <section aria-label="How Leyway works" className="text-[var(--bo-fg)]">
      <LandingColumn>
        <ol className="grid grid-cols-[minmax(0,1fr)] gap-px bg-[var(--bo-border)] md:grid-cols-[repeat(2,minmax(0,1fr))]">
          <HowItWorksStep
            title="Agents work through real tools"
            body="Connect the apps your business already runs on. Agents act through them, within the access you approve."
          >
            <ConnectVisual />
          </HowItWorksStep>
          <HowItWorksStep
            title="You say what should happen"
            body="Describe the process in your own words. The agent turns it into a workflow."
          >
            <DescribeVisual />
          </HowItWorksStep>
          <HowItWorksStep
            title="Workflows are deterministic"
            body="Plain steps you can read. AI only answers what code can't, so every run takes the same path."
          >
            <WorkflowVisual />
          </HowItWorksStep>
          <HowItWorksStep
            title="Every step is observable"
            body="Each run records what happened, when, and who approved it. Nothing happens out of sight."
          >
            <RunVisual />
          </HowItWorksStep>
        </ol>
      </LandingColumn>
    </section>
  );
}

function HowItWorksStep({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children: ReactNode;
}) {
  return (
    // Padded sideways only towards the separator, so the outer panels' content keeps to the
    // column's edges, in line with the sections around them; each side gives up half of the 1px
    // separator. Stacked, they span the column.
    // The title, text, and visual are rows of the list's grid, so side by side panels share them:
    // their visuals start level however their titles and text wrap.
    <li className="row-span-3 grid grid-rows-subgrid gap-y-0 bg-[var(--bo-panel-2)] py-space-600 md:odd:pr-[calc(var(--spacing-space-500)-0.5px)] md:even:pl-[calc(var(--spacing-space-500)-0.5px)]">
      <h2 className="font-heading text-[clamp(1.5rem,2.2vw,1.875rem)] leading-[1.1] font-medium tracking-[-0.02em] text-balance">
        {title}
      </h2>
      <p className="mt-space-150 max-w-md text-sm leading-6 text-pretty text-[var(--bo-muted)]">
        {body}
      </p>
      {/* The visuals are illustrations of the app, so they stay out of the reading order. */}
      <div aria-hidden="true" className="mt-space-400">
        {children}
      </div>
    </li>
  );
}

/** The tools the agents act through, each connected. */
function ConnectVisual() {
  return (
    <div>
      <ul className={LIST_CLASS_NAME}>
        {TOOLS.map((tool) => (
          <li key={tool.name} className={ROW_CLASS_NAME}>
            <img src={tool.logo} alt="" className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{tool.name}</span>
            <span className="flex shrink-0 items-center gap-space-050 text-xs text-[var(--bo-muted)]">
              <Icon name="check" className="size-3.5 text-[var(--bo-live)]" strokeWidth={2.5} />
              Connected
            </span>
          </li>
        ))}
      </ul>
      <p className={CAPTION_CLASS_NAME}>
        Agents act only through these, with the access you approved.
      </p>
    </div>
  );
}

/** The request, as the person tells the agent, and the agent's answer. */
function DescribeVisual() {
  return (
    <div>
      <ChatUserMessage time={null} attachments={null}>
        <p>{REQUEST}</p>
      </ChatUserMessage>
      <ChatAssistantMessage
        running={false}
        author={{ name: "Sales agent", time: null }}
        footer={null}
      >
        <p>{REPLY}</p>
      </ChatAssistantMessage>
    </div>
  );
}

/** The workflow the agent wrote: its trigger, then its steps, with the one AI question marked. */
function WorkflowVisual() {
  return (
    <div>
      <div className="flex items-center gap-space-100 rounded-t-lg border border-l-2 border-[color:var(--bo-border)] border-l-[var(--bo-fg)] bg-[var(--bo-panel)] px-space-150 py-space-100 text-sm">
        <Icon name="zap" className="size-4 shrink-0 text-[var(--bo-fg)]" />
        {TRIGGER}
      </div>
      <ol className="overflow-hidden rounded-b-lg border-x border-b border-[color:var(--bo-border)] bg-[var(--bo-panel)]">
        {STEPS.map((step, index) => (
          <StepRow key={step.text} step={step} number={index + 1} added={false} />
        ))}
      </ol>
      <p className={CAPTION_CLASS_NAME}>
        <AiCount steps={STEPS} />
      </p>
    </div>
  );
}

/** One run of the workflow, as its record lists it: what happened, and who signed off. */
function RunVisual() {
  return (
    <div>
      <ol className={LIST_CLASS_NAME}>
        {RUN.map((entry) => (
          <li key={entry.text} className={ROW_CLASS_NAME}>
            <Icon
              name={entry.approval ? "user-check" : "check"}
              className={`size-3.5 shrink-0 ${entry.approval ? "text-[var(--bo-fg)]" : "text-[var(--bo-live)]"}`}
              strokeWidth={2.5}
            />
            <span className={`min-w-0 flex-1 truncate ${entry.approval ? "font-semibold" : ""}`}>
              {entry.text}
            </span>
          </li>
        ))}
      </ol>
      <p className={CAPTION_CLASS_NAME}>
        Finished in 2m 28s. Every step, answer, and approval is kept.
      </p>
    </div>
  );
}
