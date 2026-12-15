import type { ReactNode } from "react";

import gmailUrl from "../../connection-icons/gmail.svg?url";
import googleDriveUrl from "../../connection-icons/google-drive.svg?url";
import hubspotUrl from "../../connection-icons/hubspot.svg?url";
import slackUrl from "../../connection-icons/slack.svg?url";
import stripeUrl from "../../connection-icons/stripe.svg?url";
import { ChatAssistantMessage, ChatUserMessage } from "../agents/chat-message";
import { type Locale, useLocale } from "../i18n/locale";
import { Icon } from "../icon";
import { LandingColumn } from "./landing-section";
import { ai, ask, code, StepRow, type Step } from "./workflow-steps";

const TOOLS: readonly { name: string; logo: string }[] = [
  { name: "Stripe", logo: stripeUrl },
  { name: "HubSpot", logo: hubspotUrl },
  { name: "Gmail", logo: gmailUrl },
  { name: "Slack", logo: slackUrl },
  { name: "Google Drive", logo: googleDriveUrl },
];

// The app's own labels, which stay English like the app.
const TRIGGER = "Stripe · Customer created";

type Panel = { title: string; body: string };

const COPY: Record<
  Locale,
  {
    label: string;
    connect: Panel;
    describe: Panel;
    workflow: Panel;
    run: Panel;
    // One process followed through all four panels: the same new customer, from the request that
    // describes it to the run that records it. The request, the reply, and what the workflow does
    // are the person's and the agent's own words, so they are in the page's language.
    request: string;
    reply: string;
    agentName: string;
    steps: readonly Step[];
    runEntries: readonly { text: string; approval: boolean }[];
  }
> = {
  en: {
    label: "How Leyway works",
    connect: {
      title: "Agents use secure building blocks.",
      body: "Connect the apps your business already runs on. Agents act only through tools we build, secure, and curate, within the access you approve.",
    },
    describe: {
      title: "Agents capture your processes.",
      body: "Describe the process in your own words. The agent captures it as a deterministic workflow.",
    },
    workflow: {
      title: "Workflows leave nothing to chance.",
      body: "Plain steps you can read. AI only answers what code can't, so every run takes the same path.",
    },
    run: {
      title: "Every step is auditable.",
      body: "Each run records what happened, when, and who approved it. Agents watch the runs and evolve the workflow as your business changes.",
    },
    request:
      "When someone becomes a customer in Stripe, add them to HubSpot, write them a welcome email, and tell #sales. Let me check the email before it goes out.",
    reply:
      "I wrote welcome-customer. The model only reads which plan they picked; the email waits for you before it goes out.",
    agentName: "Sales agent",
    steps: [
      ai("Which plan did they pick?"),
      code("Add the customer to HubSpot"),
      code("Draft the welcome email"),
      ask("Send the welcome email"),
      code("Post the customer in #sales"),
    ],
    runEntries: [
      { text: "Northwind signed up", approval: false },
      { text: "Read the plan: Business", approval: false },
      { text: "Added to HubSpot", approval: false },
      { text: "Welcome email drafted", approval: false },
      { text: "Approved by Noor", approval: true },
      { text: "Email sent", approval: false },
      { text: "Posted in #sales", approval: false },
    ],
  },
  nl: {
    label: "Hoe Leyway werkt",
    connect: {
      title: "Agents werken met veilige bouwstenen.",
      body: "Koppel de apps waar je bedrijf al op draait. Agents werken alleen via tools die wij bouwen, beveiligen en selecteren, binnen de toegang die jij goedkeurt.",
    },
    describe: {
      title: "Agents leggen je processen vast.",
      body: "Beschrijf het proces in je eigen woorden. De agent legt het vast als een deterministische workflow.",
    },
    workflow: {
      title: "Workflows laten niets aan het toeval over.",
      body: "Gewone stappen die je kunt lezen. AI beantwoordt alleen wat code niet kan, dus elke run volgt hetzelfde pad.",
    },
    run: {
      title: "Elke stap is na te gaan.",
      body: "Elke run legt vast wat er gebeurde, wanneer, en wie het goedkeurde. Agents houden de runs in de gaten en passen de workflow aan als je bedrijf verandert.",
    },
    request:
      "Als iemand klant wordt in Stripe, zet ze dan in HubSpot, schrijf ze een welkomstmail en laat het #sales weten. Ik wil de mail eerst zien voordat hij verstuurd wordt.",
    reply:
      "Ik heb welcome-customer geschreven. Het model leest alleen welk abonnement ze kozen; de mail wacht op jou voordat hij verstuurd wordt.",
    agentName: "Sales-agent",
    steps: [
      ai("Welk abonnement kozen ze?"),
      code("Voeg de klant toe aan HubSpot"),
      code("Stel de welkomstmail op"),
      ask("Verstuur de welkomstmail"),
      code("Meld de klant in #sales"),
    ],
    runEntries: [
      { text: "Northwind heeft zich aangemeld", approval: false },
      { text: "Abonnement gelezen: Business", approval: false },
      { text: "Toegevoegd aan HubSpot", approval: false },
      { text: "Welkomstmail opgesteld", approval: false },
      { text: "Goedgekeurd door Noor", approval: true },
      { text: "Mail verstuurd", approval: false },
      { text: "Gemeld in #sales", approval: false },
    ],
  },
};

// The rows the panels share with the workflow demo above them: a bordered list, each row a step.
// Rounded like a card, and clipped so the first and last rows' backgrounds follow the corners.
const ROW_CLASS_NAME =
  "flex items-center gap-space-100 border-t border-[color:var(--bo-border)] px-space-150 py-space-100 text-sm first:border-t-0";
const LIST_CLASS_NAME =
  "overflow-hidden rounded-lg border border-[color:var(--bo-border)] bg-[var(--bo-panel)]";

/**
 * What Leyway believes, in four panels that follow one process: agents act through real tools,
 * people say what should happen, the workflow is deterministic, and every run is observable. Built
 * from the same pieces as the workflow demo below it: the chat, the workflow's steps, and their
 * labels.
 */
export function LandingHowItWorks() {
  const copy = COPY[useLocale()];
  return (
    // No heading of its own: the four panels' titles carry it, so they are the section's headings
    // and the section is named for assistive technology instead.
    <section aria-label={copy.label} className="text-[var(--bo-fg)]">
      <LandingColumn>
        <ol className="grid grid-cols-[minmax(0,1fr)] gap-px bg-[var(--bo-border)] md:grid-cols-[repeat(2,minmax(0,1fr))]">
          <HowItWorksStep title={copy.connect.title} body={copy.connect.body}>
            <ConnectVisual />
          </HowItWorksStep>
          <HowItWorksStep title={copy.describe.title} body={copy.describe.body}>
            <DescribeVisual />
          </HowItWorksStep>
          <HowItWorksStep title={copy.workflow.title} body={copy.workflow.body}>
            <WorkflowVisual />
          </HowItWorksStep>
          <HowItWorksStep title={copy.run.title} body={copy.run.body}>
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
      <p className="mt-space-150 max-w-md text-base leading-relaxed text-pretty text-[var(--bo-muted)]">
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
    </div>
  );
}

/** The request, as the person tells the agent, and the agent's answer. */
function DescribeVisual() {
  const copy = COPY[useLocale()];
  return (
    <div>
      <ChatUserMessage time={null} attachments={null}>
        <p>{copy.request}</p>
      </ChatUserMessage>
      <ChatAssistantMessage
        running={false}
        author={{ name: copy.agentName, time: null }}
        footer={null}
      >
        <p>{copy.reply}</p>
      </ChatAssistantMessage>
    </div>
  );
}

/** The workflow the agent wrote: its trigger, then its steps, with the one AI question marked. */
function WorkflowVisual() {
  const copy = COPY[useLocale()];
  return (
    <div>
      <div className="flex items-center gap-space-100 rounded-t-lg border border-l-2 border-[color:var(--bo-border)] border-l-[var(--bo-fg)] bg-[var(--bo-panel)] px-space-150 py-space-100 text-sm">
        <Icon name="zap" className="size-4 shrink-0 text-[var(--bo-fg)]" />
        {TRIGGER}
      </div>
      <ol className="overflow-hidden rounded-b-lg border-x border-b border-[color:var(--bo-border)] bg-[var(--bo-panel)]">
        {copy.steps.map((step, index) => (
          <StepRow key={step.text} step={step} number={index + 1} progress="still" added={false} />
        ))}
      </ol>
    </div>
  );
}

/** One run of the workflow, as its record lists it: what happened, and who signed off. */
function RunVisual() {
  const copy = COPY[useLocale()];
  return (
    <div>
      <ol className={LIST_CLASS_NAME}>
        {copy.runEntries.map((entry) => (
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
    </div>
  );
}
