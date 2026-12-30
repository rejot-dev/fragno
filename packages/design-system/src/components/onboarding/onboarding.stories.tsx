import { useEffect, useState, type SubmitEvent } from "react";

import { ChatActivity, ChatActivityStep } from "../agents/chat-activity";
import {
  ChatComposer,
  ChatComposerButton,
  ChatComposerToolbar,
  chatComposerInputClassName,
} from "../agents/chat-composer";
import { ChatUserMessage } from "../agents/chat-message";
import { ChatStreamedReply } from "../agents/chat-streamed-reply";
import {
  APP_PREVIEW_NEW_DASHBOARD_TABS,
  appPreviewOrganizationTopBar,
  appPreviewPersonalTopBar,
} from "../app-preview/app-preview-chrome";
import type { AppPreviewAgentWork } from "../app-preview/app-preview-conversation";
import { AppPreviewAddPageMenu, AppPreviewNewDashboard } from "../app-preview/app-preview-pages";
import { AppPreviewShell } from "../app-preview/app-preview-shell";
import { AppSetupPage } from "../app-preview/app-setup-page";
import { DEFAULT_ASSISTANT_TINT } from "../brand/assistant-face";
import { IntegrationsIcon } from "../brand/integrations-icon";
import { Button } from "../controls/button";
import { firstNameOf } from "../layout/first-name";
import { StandalonePageAccount } from "../layout/standalone-page";
import { OnboardingStep, type OnboardingStepView } from "./onboarding-step";

export default { title: "Flows/Onboarding", parameters: { frame: "page" } };

// How long an answer takes to save, and the workflow to ask its next question, so each in-between
// state shows as it does in the app.
const SAVING_MS = 500;
const SETTING_UP_MS = 700;
const PERSON = "Ada Lovelace";

/** Who signs up, which decides what onboarding asks them. */
type Situation = {
  /** Organizations whose owners and admins may act in the person's personal workspace. */
  administrations: Extract<OnboardingStepView, { kind: "administration" }>["administrations"];
  /** Whether an organization created the account, which fixed where its data is kept. */
  workspaceSetUp: boolean;
};

/**
 * Asks what Backoffice's onboarding workflow asks, in its order: each yield shows a step and
 * resumes with the form that answered it. Creating organizations and fixing the jurisdiction are
 * left out; only the questions they lead to matter here. It returns the organization the app opens
 * in, the first the person belongs to, or null for their own workspace.
 */
function* onboardingQuestions(
  situation: Situation,
): Generator<OnboardingStepView, string | null, FormData> {
  let memberOf = situation.administrations.map(({ name }) => name);
  if (situation.administrations.length > 0) {
    const answer = yield {
      kind: "administration",
      administrations: situation.administrations,
      workspaceSetUp: situation.workspaceSetUp,
    };
    const leave = answer.getAll("leave");
    memberOf = situation.administrations
      .filter(({ organizationId }) => !leave.includes(organizationId))
      .map(({ name }) => name);
  }
  // Someone who belongs to an organization sets none up.
  const usage = memberOf.length > 0 ? "personal" : (yield { kind: "usage" }).get("usage");
  if (!situation.workspaceSetUp) {
    yield { kind: "jurisdiction", memberOf };
  }
  if (usage === "organization") {
    return String((yield { kind: "organization-name" }).get("name"));
  }
  if (usage === "agency") {
    const agency = String((yield { kind: "agency-name" }).get("name"));
    const clients: string[] = [];
    for (let client = 1; ; client += 1) {
      clients.push(String((yield { kind: "client-name", client }).get("name")));
      if ((yield { kind: "more-clients", clients: [...clients] }).get("more") !== "true") {
        return agency;
      }
    }
  }
  return memberOf[0] ?? null;
}

/** Onboarding from the first question to the app opening, answered in the story. */
function OnboardingFlow({ situation }: { situation: Situation }) {
  const [run, setRun] = useState(0);
  return (
    <OnboardingRun
      key={run}
      situation={situation}
      restart={() => {
        setRun(run + 1);
      }}
    />
  );
}

function OnboardingRun({ situation, restart }: { situation: Situation; restart: () => void }) {
  // React may call an initializer twice; each call starts its own questions, so neither skips one.
  const [questions] = useState(() => {
    const generator = onboardingQuestions(situation);
    return { generator, first: generator.next() };
  });
  const [step, setStep] = useState<OnboardingStepView | Opened>(stepAfter(questions.first));
  const [submission, setSubmission] = useState<FormData | null>(null);
  const [answered, setAnswered] = useState(false);

  // Cleared only with the next step shown: clearing it sooner would rerun this effect, whose
  // cleanup cancels the step.
  useEffect(() => {
    if (submission === null) {
      return undefined;
    }
    const saved = setTimeout(() => {
      setAnswered(true);
      setStep({ kind: "setting-up" });
    }, SAVING_MS);
    const next = setTimeout(() => {
      const result = questions.generator.next(submission);
      setSubmission(null);
      setStep(stepAfter(result));
    }, SAVING_MS + SETTING_UP_MS);
    return () => {
      clearTimeout(saved);
      clearTimeout(next);
    };
  }, [submission, questions]);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmission(new FormData(event.currentTarget, event.nativeEvent.submitter));
  };

  if (step.kind === "opened") {
    return <OpenedApp organization={step.organization} />;
  }
  return (
    <AppSetupPage
      personName={PERSON}
      account={
        <StandalonePageAccount
          email="ada@example.com"
          signOut={
            <button
              type="button"
              onClick={restart}
              className="cursor-pointer text-[var(--bo-muted)] underline underline-offset-2 transition-colors duration-150 hover:text-[var(--bo-fg)]"
            >
              Sign out
            </button>
          }
        />
      }
    >
      <OnboardingStep
        step={step}
        error={null}
        // Asked alongside whichever question comes first.
        askAnalytics={!answered}
        form={(fields) => <form onSubmit={submit}>{fields}</form>}
        submission={submission}
      />
    </AppSetupPage>
  );
}

/** Onboarding is complete, so the app opens, in `organization` or, when null, the person's own. */
type Opened = { kind: "opened"; organization: string | null };

function stepAfter(
  result: IteratorResult<OnboardingStepView, string | null>,
): OnboardingStepView | Opened {
  return result.done ? { kind: "opened", organization: result.value } : result.value;
}

/**
 * The app as onboarding opens it: the empty dashboard the setup card stood in front of, now in the
 * workspace it set up, with the person's assistant beside it, which starts onboarding them.
 */
function OpenedApp({ organization }: { organization: string | null }) {
  const [now] = useState(() => Date.now());
  const guide = useAssistantOnboarding(PERSON);
  return (
    <div className="h-screen">
      <AppPreviewShell
        topBar={
          organization === null
            ? appPreviewPersonalTopBar()
            : appPreviewOrganizationTopBar(organization)
        }
        destination="Dashboard"
        tabs={APP_PREVIEW_NEW_DASHBOARD_TABS}
        tabsTrailing={<AppPreviewAddPageMenu />}
        drawer={{
          open: true,
          draft: "",
          conversation: guide.conversation,
          composer: guide.composer,
        }}
        focus="none"
        overlay={null}
      >
        <AppPreviewNewDashboard
          now={now}
          personName={PERSON}
          organization={organization}
          connections={guide.connections}
        />
      </AppPreviewShell>
    </div>
  );
}

// How long each step of the assistant's work takes to come in.
const STEP_MS = 900;

/** One entry in the conversation: the person's message, the assistant's work, or its reply. */
type GuideEntry =
  | { kind: "user"; text: string }
  | {
      kind: "work";
      work: AppPreviewAgentWork;
      /** The tool the work connects, which counts on the dashboard once it is done; or null. */
      connects: string | null;
    }
  | { kind: "assistant"; paragraphs: readonly string[] };

/** What the assistant waits for once its turn is in. */
type GuideStage =
  | { kind: "offer-connection" }
  | { kind: "name-tool" }
  | { kind: "offer-workflow"; tool: string }
  | { kind: "describe-workflow"; tool: string }
  | { kind: "finished" };

/** The person's answer: one of the offered choices, what they typed, or skipping onboarding. */
type GuideAnswer =
  | { kind: "choice"; yes: boolean }
  | { kind: "text"; text: string }
  | { kind: "skip" };

function welcome(personName: string): GuideEntry {
  const firstName = firstNameOf(personName);
  return {
    kind: "assistant",
    paragraphs: [
      `Welcome to Leyway, ${firstName}. I'm your assistant, and I'll help you set up your workspace.`,
      "Leyway can help automate your work by turning it into workflows. You describe a process, and I build it as a workflow that runs the same way every time, asks for your approval before important actions, and records every step.",
      "Workflows use integrations with the software your business already relies on, so connecting one is the best place to start. Would you like to connect an integration now, such as your email, calendar, or accounting software?",
    ],
  };
}

const LEFT_FOR_LATER: GuideEntry = {
  kind: "assistant",
  paragraphs: [
    "No problem. Whenever you're ready, ask me here to connect an integration or to automate a task.",
  ],
};

/**
 * What the assistant does with an answer: the entries that follow it, and what it waits for next.
 * Declining or skipping ends onboarding at any point.
 */
function respond(
  stage: GuideStage,
  answer: GuideAnswer,
): { entries: GuideEntry[]; stage: GuideStage } {
  if (answer.kind === "skip") {
    return {
      entries: [{ kind: "user", text: "Skip onboarding" }, LEFT_FOR_LATER],
      stage: { kind: "finished" },
    };
  }
  if (answer.kind === "choice" && !answer.yes) {
    return {
      entries: [{ kind: "user", text: "Not now" }, LEFT_FOR_LATER],
      stage: { kind: "finished" },
    };
  }
  switch (stage.kind) {
    case "offer-connection":
      return {
        entries: [
          { kind: "user", text: "Connect integration" },
          {
            kind: "assistant",
            paragraphs: [
              "Great! Which integration do you want to connect? Just type its name below.",
            ],
          },
        ],
        stage: { kind: "name-tool" },
      };
    case "name-tool": {
      const tool = answer.kind === "text" ? answer.text : "";
      return {
        entries: [
          { kind: "user", text: tool },
          {
            kind: "work",
            work: {
              headline: `Connecting ${tool}`,
              steps: [
                {
                  icon: "search",
                  title: `Find ${tool} among the integrations`,
                  detail: null,
                  durationMs: 400,
                },
                {
                  icon: "key",
                  title: `Sign in to ${tool}`,
                  detail: "Signed in as you",
                  durationMs: 2100,
                },
                {
                  icon: "check-circle",
                  title: "Test the connection",
                  detail: null,
                  durationMs: 600,
                },
              ],
            },
            connects: tool,
          },
          {
            kind: "assistant",
            paragraphs: [
              `${tool} is connected. You'll find it under Integrations, and your workflows can use it now.`,
              "Next, let's put it to work. Do you want to create your first workflow automation?",
            ],
          },
        ],
        stage: { kind: "offer-workflow", tool },
      };
    }
    case "offer-workflow":
      return {
        entries: [
          { kind: "user", text: "Yes, create a workflow" },
          {
            kind: "assistant",
            paragraphs: [
              `What should it do? Describe it in a sentence, for example: "When an invoice arrives in ${stage.tool}, save it and ask me to approve it."`,
            ],
          },
        ],
        stage: { kind: "describe-workflow", tool: stage.tool },
      };
    case "describe-workflow": {
      const description = answer.kind === "text" ? answer.text : "";
      const name = workflowName(description);
      return {
        entries: [
          { kind: "user", text: description },
          {
            kind: "work",
            work: {
              headline: "Writing your workflow",
              steps: [
                {
                  icon: "link",
                  title: `Read what ${stage.tool} offers`,
                  detail: null,
                  durationMs: 500,
                },
                {
                  icon: "file-text",
                  title: `Write ${name}`,
                  detail: `workflows/${name}.ts`,
                  durationMs: 3200,
                },
                { icon: "play", title: "Try it on sample data", detail: null, durationMs: 1400 },
              ],
            },
            connects: null,
          },
          {
            kind: "assistant",
            paragraphs: [
              `Done! I wrote ${name}. It asks you before it acts, and every run shows up on your dashboard.`,
              "That's the basics. Whenever you want to automate something else, just tell me here.",
            ],
          },
        ],
        stage: { kind: "finished" },
      };
    }
    case "finished":
      return { entries: [], stage };
    default:
      throw new Error("Unsupported onboarding stage.", { cause: stage satisfies never });
  }
}

// Words that say little about what a workflow does, left out of its name.
const FILLER_WORDS = new Set([
  "a",
  "an",
  "the",
  "when",
  "every",
  "it",
  "me",
  "my",
  "i",
  "and",
  "to",
  "in",
  "of",
]);

/** A workflow's file name from what it should do: "When an invoice arrives…" is invoice-arrives-save. */
function workflowName(description: string): string {
  const words = description
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "" && !FILLER_WORDS.has(word));
  return words.slice(0, 3).join("-") || "first-workflow";
}

/**
 * The assistant onboarding the person in its drawer, from its welcome on: the conversation, the
 * composer that answers it, and how many tools it has connected. Entries come in one at a time,
 * each once the one before it has.
 */
function useAssistantOnboarding(personName: string) {
  // Each entry keeps the place it was added at: entries are only dropped from the end, so that
  // names it.
  const [entries, setEntries] = useState<{ id: number; entry: GuideEntry }[]>(() => [
    { id: 0, entry: welcome(personName) },
  ]);
  // How many entries have come in completely; the next one is coming in.
  const [settled, setSettled] = useState(0);
  const [stage, setStage] = useState<GuideStage>({ kind: "offer-connection" });
  // Bumped as a reply streams, so the drawer keeps its newest words in view.
  const [, setProgress] = useState(0);
  const [typed, setTyped] = useState("");

  const waiting = settled === entries.length;
  const answer = (given: GuideAnswer) => {
    const next = respond(stage, given);
    // Skipping drops what had not started coming in yet; what is coming in finishes first.
    const kept = entries.slice(0, Math.min(entries.length, settled + 1));
    setEntries([
      ...kept,
      ...next.entries.map((entry, offset) => ({ id: kept.length + offset, entry })),
    ]);
    setStage(next.stage);
    setTyped("");
  };
  const asksText = waiting && (stage.kind === "name-tool" || stage.kind === "describe-workflow");
  const offers = waiting && (stage.kind === "offer-connection" || stage.kind === "offer-workflow");

  const conversation = (
    <>
      {entries.slice(0, settled + 1).map(({ id, entry }) => (
        <GuideEntryView
          key={id}
          entry={entry}
          arriving={id === settled}
          onProgress={() => {
            setProgress((count) => count + 1);
          }}
          onSettled={() => {
            setSettled(id + 1);
          }}
        />
      ))}
      {offers ? (
        <div className="mb-space-400 flex flex-wrap gap-space-100">
          <Button
            variant="secondary"
            onClick={() => {
              answer({ kind: "choice", yes: true });
            }}
          >
            {stage.kind === "offer-connection" ? (
              <>
                <IntegrationsIcon className="size-4" strokeWidth={2} />
                Connect integration
              </>
            ) : (
              "Yes, create a workflow"
            )}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              answer({ kind: "choice", yes: false });
            }}
          >
            Not now
          </Button>
        </div>
      ) : null}
    </>
  );

  const composer = (
    <ChatComposer
      disabled={!asksText}
      onSubmit={(event) => {
        event.preventDefault();
        if (asksText && typed.trim() !== "") {
          answer({ kind: "text", text: typed.trim() });
        }
      }}
    >
      <textarea
        aria-label="Message Assistant"
        rows={1}
        disabled={!asksText}
        value={typed}
        placeholder={
          stage.kind === "name-tool" && asksText
            ? "For example: Gmail"
            : stage.kind === "describe-workflow" && asksText
              ? "Describe what it should do"
              : "Message Assistant"
        }
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        className={`${chatComposerInputClassName} field-sizing-content`}
      />
      <ChatComposerToolbar
        start={
          stage.kind === "finished" ? null : (
            <ChatComposerButton
              tone="neutral"
              joined={false}
              onClick={() => {
                answer({ kind: "skip" });
              }}
            >
              Skip onboarding
            </ChatComposerButton>
          )
        }
        end={
          <ChatComposerButton
            tone="accent"
            joined={false}
            type="submit"
            disabled={!asksText || typed.trim() === ""}
          >
            Send
          </ChatComposerButton>
        }
      />
    </ChatComposer>
  );

  const connections = entries
    .slice(0, settled)
    .filter(({ entry }) => entry.kind === "work" && entry.connects !== null).length;
  return { conversation, composer, connections };
}

/** One entry, coming in when `arriving`, or as it came in. */
function GuideEntryView({
  entry,
  arriving,
  onProgress,
  onSettled,
}: {
  entry: GuideEntry;
  arriving: boolean;
  onProgress: () => void;
  onSettled: () => void;
}) {
  switch (entry.kind) {
    case "user":
      return <UserEntry text={entry.text} arriving={arriving} onSettled={onSettled} />;
    case "work":
      return (
        <WorkEntry
          work={entry.work}
          arriving={arriving}
          onProgress={onProgress}
          onSettled={onSettled}
        />
      );
    case "assistant":
      return (
        <ChatStreamedReply
          tint={DEFAULT_ASSISTANT_TINT}
          paragraphs={entry.paragraphs}
          streaming={arriving}
          onProgress={onProgress}
          onStreamed={onSettled}
        />
      );
    default:
      throw new Error("Unsupported conversation entry.", { cause: entry satisfies never });
  }
}

function UserEntry({
  text,
  arriving,
  onSettled,
}: {
  text: string;
  arriving: boolean;
  onSettled: () => void;
}) {
  useEffect(() => {
    if (arriving) {
      onSettled();
    }
    // Only arriving starts it: the callbacks are new each render, and it comes in once.
  }, [arriving]);
  return (
    <ChatUserMessage time={null} attachments={null}>
      <p>{text}</p>
    </ChatUserMessage>
  );
}

/** The assistant's work, each step running in turn, then the whole of it settled. */
function WorkEntry({
  work,
  arriving,
  onProgress,
  onSettled,
}: {
  work: AppPreviewAgentWork;
  arriving: boolean;
  onProgress: () => void;
  onSettled: () => void;
}) {
  // The step under way, or null once the work is done.
  const [running, setRunning] = useState<number | null>(arriving ? 0 : null);
  const [startedAt] = useState(() => new Date());

  useEffect(() => {
    if (!arriving) {
      return undefined;
    }
    const timers = work.steps.map((_, index) =>
      setTimeout(
        () => {
          const next = index + 1;
          setRunning(next < work.steps.length ? next : null);
          onProgress();
          if (next === work.steps.length) {
            onSettled();
          }
        },
        (index + 1) * STEP_MS,
      ),
    );
    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
    };
    // Only arriving starts it: the callbacks are new each render, and it comes in once.
  }, [arriving]);

  const shown = running === null ? work.steps : work.steps.slice(0, running + 1);
  return (
    <div className="mb-space-150">
      <ChatActivity
        status={
          running === null
            ? {
                kind: "settled",
                outcome: "done",
                durationMs: work.steps.reduce((sum, step) => sum + step.durationMs, 0),
                note: `${work.steps.length} tools`,
                failedSteps: 0,
              }
            : { kind: "running", headline: work.headline, startedAt }
        }
      >
        {shown.map((step, index) => (
          <ChatActivityStep
            key={step.title}
            icon={step.icon}
            state={index === running ? "running" : "done"}
            title={step.title}
            detail={step.detail}
            durationMs={index === running ? null : step.durationMs}
          >
            {null}
          </ChatActivityStep>
        ))}
      </ChatActivity>
    </div>
  );
}

/** The assistant onboarding someone in a new workspace, without the questions before it. */
export function AssistantOnboarding() {
  return <OpenedApp organization={null} />;
}

/** Someone who signed up on their own: how they use Leyway, where data is kept, and its names. */
export function SignedUp() {
  return <OnboardingFlow situation={{ administrations: [], workspaceSetUp: false }} />;
}

/** Someone invited to an organization, whose owners and admins may act in their workspace. */
export function Invited() {
  return (
    <OnboardingFlow
      situation={{
        administrations: [
          {
            organizationId: "acme",
            name: "Acme",
            managingOrganizationName: null,
            leavable: true,
          },
        ],
        workspaceSetUp: false,
      }}
    />
  );
}

/** Someone whose account an agency's client created, which also fixed where data is kept. */
export function CreatedByOrganization() {
  return (
    <OnboardingFlow
      situation={{
        administrations: [
          {
            organizationId: "acme",
            name: "Acme",
            managingOrganizationName: "Northwind Agency",
            leavable: false,
          },
        ],
        workspaceSetUp: true,
      }}
    />
  );
}

export function Failed() {
  return (
    <AppSetupPage
      personName={PERSON}
      account={<StandalonePageAccount email="ada@example.com" signOut={null} />}
    >
      <OnboardingStep
        step={{ kind: "failed", message: "The organization could not be created." }}
        error={null}
        askAnalytics={false}
        form={(fields) => <form>{fields}</form>}
        submission={null}
      />
    </AppSetupPage>
  );
}
