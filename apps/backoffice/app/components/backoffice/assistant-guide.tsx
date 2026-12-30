import {
  ChatComposer,
  ChatComposerButton,
  ChatComposerToolbar,
  chatComposerInputClassName,
} from "@leyway/design-system/agents/chat-composer";
import { ChatUserMessage } from "@leyway/design-system/agents/chat-message";
import { ChatStreamedReply } from "@leyway/design-system/agents/chat-streamed-reply";
import {
  ChatColumn,
  ChatThread,
  ChatViewport,
  ChatViewportFooter,
} from "@leyway/design-system/agents/chat-thread";
import type { AssistantTint } from "@leyway/design-system/brand/assistant-face";
import { IntegrationsIcon } from "@leyway/design-system/brand/integrations-icon";
import { Button } from "@leyway/design-system/controls/button";
import { Icon } from "@leyway/design-system/icon";
import { firstNameOf } from "@leyway/design-system/layout/first-name";
import { usePostHog } from "@posthog/react/slim";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useFetcher } from "react-router";

import { useAutomationRead, useCurrentAutomationReplica } from "@/fragno/automation/lofi/replica";
import type { OnboardingGuideQuestion, OnboardingGuideStep } from "@/fragno/onboarding/contracts";
import type { IntegrationConnectionRecord } from "@/fragno/runtime-tools/families/integrations/integration-connections";
import { WORKERS_AI_CONNECTION_ID } from "@/fragno/runtime-tools/families/integrations/integration-events";

/** What the assistant asks to finish onboarding, with the name it greets the person by. */
export type OnboardingGuide = { step: OnboardingGuideStep; personName: string };

/** The guide in the drawer, which stays mounted while closed: `inView` says whether it is open. */
export type AssistantGuideFor = OnboardingGuide & { inView: boolean };

// The guide's answers go to the person's real assistant through this action.
const GUIDE_ACTION = "/backoffice/assistant-guide";

/** An entry in the guide's conversation: what the person answered, or the assistant's reply. */
type GuideEntry = { kind: "user"; text: string } | { kind: "assistant"; paragraphs: string[] };

const LEFT_FOR_LATER: string[] = [
  "No problem. Whenever you're ready, ask me here to connect an integration or to automate a task.",
];

/**
 * The guide's conversation so far, and what it adds next. The assistant's replies stream in one
 * at a time, each once the one before it has; the person's answers show at once. The guide waits
 * for an answer only once all of them are in.
 */
function useGuideConversation(first: GuideEntry, onProgress: () => void) {
  // Each entry keeps the place it was added at: the conversation only grows, so that names it.
  const [entries, setEntries] = useState<{ id: number; entry: GuideEntry }[]>([
    { id: 0, entry: first },
  ]);
  // How many entries have arrived; the one after them is arriving.
  const [arrived, setArrived] = useState(0);
  // Called once everything added with it has arrived, such as sending the answer it followed.
  const afterwards = useRef<(() => void) | null>(null);
  const settled = arrived === entries.length;

  const arriveAt = (next: number, all: readonly { entry: GuideEntry }[]) => {
    let at = next;
    while (at < all.length && all[at].entry.kind === "user") {
      at += 1;
    }
    setArrived(at);
    const then = afterwards.current;
    if (at === all.length && then !== null) {
      afterwards.current = null;
      then();
    }
  };

  const add = (added: GuideEntry[], then: (() => void) | null) => {
    const all = [
      ...entries,
      ...added.map((entry, offset) => ({ id: entries.length + offset, entry })),
    ];
    setEntries(all);
    afterwards.current = then;
    arriveAt(arrived, all);
  };

  const view = (tint: AssistantTint) =>
    entries.slice(0, arrived + 1).map(({ id, entry }) =>
      entry.kind === "user" ? (
        <ChatUserMessage key={id} time={null} attachments={null}>
          <p>{entry.text}</p>
        </ChatUserMessage>
      ) : (
        <ChatStreamedReply
          key={id}
          tint={tint}
          paragraphs={entry.paragraphs}
          streaming={id === arrived}
          onProgress={onProgress}
          onStreamed={() => {
            arriveAt(id + 1, entries);
          }}
        />
      ),
    );

  return { settled, add, view };
}

/**
 * Reports the question as shown, as the onboarding page reports its questions, once the person can
 * see it: once only, however often it renders.
 */
function useReportShown(question: OnboardingGuideQuestion, inView: boolean) {
  const posthog = usePostHog();
  const reported = useRef(false);
  useEffect(() => {
    if (!inView || reported.current || !posthog) {
      return;
    }
    reported.current = true;
    posthog.capture("onboarding_question_shown", { question });
  }, [posthog, question, inView]);
}

/**
 * Answers the guide. An answer it takes moves onboarding on, which the layout's data reloads with,
 * so what shows next follows from onboarding rather than from here.
 */
function useGuideAnswer() {
  const fetcher = useFetcher<{ error: string | null }>();
  return {
    sending: fetcher.state !== "idle",
    error: fetcher.state === "idle" ? (fetcher.data?.error ?? null) : null,
    send: (answer: Record<string, string>) => {
      void fetcher.submit(answer, { method: "post", action: GUIDE_ACTION });
    },
  };
}

/**
 * The assistant welcoming someone new before its first turn, in place of its start panel: it says
 * what Leyway does and offers to connect an integration. The one they name goes to the assistant,
 * whose first turn takes over. Skipping or declining finishes onboarding.
 */
export function AssistantGuideWelcome({
  header,
  tint,
  personName,
  inView,
}: {
  header: ReactNode;
  tint: AssistantTint;
  personName: string;
  inView: boolean;
}) {
  useReportShown("connect-integration", inView);
  const viewportRef = useRef<HTMLDivElement>(null);
  const keepNewestInView = () => {
    const viewport = viewportRef.current;
    if (viewport) {
      viewport.scrollTop = viewport.scrollHeight;
    }
  };
  const conversation = useGuideConversation(
    { kind: "assistant", paragraphs: welcome(personName) },
    keepNewestInView,
  );
  // What the guide waits for once its conversation has arrived.
  const [asks, setAsks] = useState<"connection" | "tool" | "nothing">("connection");
  const [tool, setTool] = useState("");
  const answer = useGuideAnswer();
  const waiting = conversation.settled && !answer.sending;

  const leave = (said: string) => {
    setAsks("nothing");
    conversation.add(
      [
        { kind: "user", text: said },
        { kind: "assistant", paragraphs: LEFT_FOR_LATER },
      ],
      () => {
        answer.send({ intent: "skip" });
      },
    );
  };

  return (
    <>
      {header}
      <ChatThread>
        <ChatViewport ref={viewportRef}>
          <ChatColumn>
            {conversation.view(tint)}
            {waiting && asks === "connection" ? (
              <GuideChoices>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setAsks("tool");
                    conversation.add(
                      [
                        { kind: "user", text: "Connect integration" },
                        {
                          kind: "assistant",
                          paragraphs: [
                            "Great! Which integration do you want to connect? Just type its name below.",
                          ],
                        },
                      ],
                      null,
                    );
                  }}
                >
                  <IntegrationsIcon className="size-4" strokeWidth={2} />
                  Connect integration
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    leave("Not now");
                  }}
                >
                  Not now
                </Button>
              </GuideChoices>
            ) : null}
          </ChatColumn>
          <ChatViewportFooter alert={answer.error}>
            <GuideComposer
              label="Message Assistant"
              placeholder={waiting && asks === "tool" ? "For example: Gmail" : "Message Assistant"}
              enabled={waiting && asks === "tool"}
              value={tool}
              onChange={setTool}
              sending={answer.sending}
              onSend={(text) => {
                setAsks("nothing");
                conversation.add([{ kind: "user", text }], () => {
                  answer.send({ intent: "connect", integration: text });
                });
              }}
              onSkip={
                asks === "nothing"
                  ? null
                  : () => {
                      leave("Skip onboarding");
                    }
              }
            />
          </ChatViewportFooter>
        </ChatViewport>
      </ChatThread>
    </>
  );
}

function welcome(personName: string): string[] {
  // An account may have no name, so the welcome goes without one.
  const firstName = firstNameOf(personName);
  return [
    `Welcome to Leyway${firstName === "" ? "" : `, ${firstName}`}. I'm your assistant, and I'll help you set up your workspace.`,
    "Leyway can help automate your work by turning it into workflows. You describe a process, and I build it as a workflow that runs the same way every time, asks for your approval before important actions, and records every step.",
    "Workflows use integrations with the software your business already relies on, so connecting one is the best place to start. Would you like to connect an integration now, such as your email, calendar, or accounting software?",
  ];
}

/**
 * After the person asked their assistant to connect an integration, under its conversation: once a
 * connection is ready and the assistant has answered, the guide offers to build a first workflow
 * with it, which the assistant takes on from there. Until then it only offers to skip.
 */
export function AssistantGuideFollowUp({
  tint,
  step,
  assistantAnswered,
  inView,
}: {
  tint: AssistantTint;
  step: Extract<OnboardingGuideStep, { question: "first-workflow" }>;
  assistantAnswered: boolean;
  inView: boolean;
}) {
  const { replica } = useCurrentAutomationReplica();
  const connections = useAutomationRead(replica, "integrationConnections", undefined);
  const connected =
    assistantAnswered && connections.status === "ready"
      ? askedConnection(connections.data, step)
      : null;
  const answer = useGuideAnswer();
  if (connected === null) {
    return (
      <div className="mb-space-400 flex justify-end">
        <Button
          variant="ghost"
          disabled={answer.sending}
          onClick={() => {
            answer.send({ intent: "skip" });
          }}
          className="text-xs text-[var(--bo-muted)]"
        >
          <Icon name="skip-forward" className="size-3.5" />
          Skip onboarding
        </Button>
      </div>
    );
  }
  // Keyed by the connection, so another one starts the offer over.
  return (
    <WorkflowOffer
      key={connected.connectionId}
      tint={tint}
      connection={connected}
      inView={inView}
    />
  );
}

/**
 * The ready connection the person asked for, the newest when several are: one made since they
 * asked, or an older one named like what they typed, since the assistant only confirms a connection
 * that already exists. Any other they had before is not the one they asked for. Workers AI is
 * Leyway's own, recorded as a workspace's Automations start; it is not what the person connected.
 */
function askedConnection(
  connections: readonly IntegrationConnectionRecord[],
  { integration, askedAt }: { integration: string; askedAt: Date },
): IntegrationConnectionRecord | null {
  const asked = integration.toLowerCase();
  let newest: IntegrationConnectionRecord | null = null;
  for (const connection of connections) {
    // Either name may be the longer one, as "Gmail" and "my gmail" are.
    const name = connection.displayName.toLowerCase();
    if (
      connection.state === "ready" &&
      connection.connectionId !== WORKERS_AI_CONNECTION_ID &&
      (connection.changedAt.getTime() >= askedAt.getTime() ||
        name.includes(asked) ||
        asked.includes(name)) &&
      (newest === null || connection.changedAt.getTime() > newest.changedAt.getTime())
    ) {
      newest = connection;
    }
  }
  return newest;
}

function WorkflowOffer({
  tint,
  connection,
  inView,
}: {
  tint: AssistantTint;
  connection: IntegrationConnectionRecord;
  inView: boolean;
}) {
  useReportShown("first-workflow", inView);
  const conversation = useGuideConversation(
    {
      kind: "assistant",
      paragraphs: [
        `${connection.displayName} is connected. You'll find it under Integrations, and your workflows can use it now.`,
        "Next, let's put it to work. Do you want to create your first workflow automation?",
      ],
    },
    () => undefined,
  );
  const [asks, setAsks] = useState<"workflow" | "nothing">("workflow");
  const answer = useGuideAnswer();
  const waiting = conversation.settled && !answer.sending;

  const leave = (said: string) => {
    setAsks("nothing");
    conversation.add(
      [
        { kind: "user", text: said },
        { kind: "assistant", paragraphs: LEFT_FOR_LATER },
      ],
      () => {
        answer.send({ intent: "skip" });
      },
    );
  };

  return (
    <>
      {conversation.view(tint)}
      {waiting && asks === "workflow" ? (
        <GuideChoices>
          <Button
            variant="secondary"
            onClick={() => {
              setAsks("nothing");
              conversation.add([{ kind: "user", text: "Create workflow" }], () => {
                answer.send({ intent: "workflow", connection: connection.displayName });
              });
            }}
          >
            <Icon name="git-branch" className="size-4" />
            Create workflow
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              leave("Not now");
            }}
          >
            Not now
          </Button>
        </GuideChoices>
      ) : null}
      {answer.error === null ? null : (
        <p role="alert" className="mb-space-400 text-xs text-[var(--bo-danger)]">
          {answer.error}
        </p>
      )}
    </>
  );
}

function GuideChoices({ children }: { children: ReactNode }) {
  return <div className="mb-space-400 flex flex-wrap gap-space-100">{children}</div>;
}

/**
 * Where the person answers the guide in words. Enter sends, as in the assistant's own composer;
 * `onSkip`, while there is something left to skip, ends the guide.
 */
function GuideComposer({
  label,
  placeholder,
  enabled,
  value,
  onChange,
  sending,
  onSend,
  onSkip,
}: {
  label: string;
  placeholder: string;
  enabled: boolean;
  value: string;
  onChange: (value: string) => void;
  sending: boolean;
  onSend: (text: string) => void;
  onSkip: (() => void) | null;
}) {
  const text = value.trim();
  return (
    <ChatComposer
      disabled={!enabled}
      onSubmit={(event) => {
        event.preventDefault();
        if (enabled && text !== "") {
          onChange("");
          onSend(text);
        }
      }}
    >
      <textarea
        aria-label={label}
        rows={1}
        disabled={!enabled}
        value={value}
        placeholder={placeholder}
        onChange={(event) => {
          onChange(event.target.value);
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
          onSkip === null ? null : (
            <ChatComposerButton tone="neutral" joined={false} onClick={onSkip}>
              {/* The button lays out its content in a row without a gap. */}
              <span className="inline-flex items-center gap-space-100">
                <Icon name="skip-forward" className="size-4" />
                Skip onboarding
              </span>
            </ChatComposerButton>
          )
        }
        end={
          <ChatComposerButton
            tone="accent"
            joined={false}
            type="submit"
            disabled={!enabled || text === ""}
          >
            {sending ? "Sending…" : "Send"}
          </ChatComposerButton>
        }
      />
    </ChatComposer>
  );
}
