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
import { firstNameOf } from "@leyway/design-system/layout/dashboard-greeting";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useFetcher } from "react-router";

import { useAutomationRead, useCurrentAutomationReplica } from "@/fragno/automation/lofi/replica";
import type { AssistantGuide } from "@/fragno/onboarding/contracts";
import type { IntegrationConnectionRecord } from "@/fragno/runtime-tools/families/integrations/integration-connections";
import { WORKERS_AI_CONNECTION_ID } from "@/fragno/runtime-tools/families/integrations/integration-events";

/** The guide as the person's account records it, with the name the assistant greets them by. */
export type AssistantGuideFor = { guide: AssistantGuide; personName: string };

// The guide's answers go to the person's real assistant through this action.
const GUIDE_ACTION = "/backoffice/assistant-guide";

/** An entry in the guide's conversation: what the person answered, or the assistant's reply. */
type GuideEntry = { kind: "user"; text: string } | { kind: "assistant"; paragraphs: string[] };

const LEFT_FOR_LATER: string[] = [
  "No problem. Whenever you're ready, ask me here to connect an integration or to automate a task.",
];

/**
 * The guide's conversation so far, and what it adds next. Its entries arrive one at a time, each
 * once the one before it has, so the guide waits for an answer only once all of them are in.
 */
function useGuideConversation(first: GuideEntry, onProgress: () => void) {
  const [entries, setEntries] = useState<GuideEntry[]>([first]);
  // How many entries have arrived; the one after them is arriving.
  const [arrived, setArrived] = useState(0);
  // Called once everything added with it has arrived, such as sending the answer it followed.
  const [afterwards, setAfterwards] = useState<(() => void) | null>(null);
  const settled = arrived === entries.length;

  useEffect(() => {
    if (settled && afterwards !== null) {
      setAfterwards(null);
      afterwards();
    }
  }, [settled, afterwards]);

  const add = (added: GuideEntry[], then: (() => void) | null) => {
    setEntries((current) => [...current, ...added]);
    setAfterwards(() => then);
  };

  const view = (tint: AssistantTint) =>
    entries.slice(0, arrived + 1).map((entry, index) =>
      entry.kind === "user" ? (
        <UserEntry
          key={index}
          text={entry.text}
          arriving={index === arrived}
          onArrived={() => {
            setArrived(index + 1);
          }}
        />
      ) : (
        <ChatStreamedReply
          key={index}
          tint={tint}
          paragraphs={entry.paragraphs}
          streaming={index === arrived}
          onProgress={onProgress}
          onStreamed={() => {
            setArrived(index + 1);
          }}
        />
      ),
    );

  return { settled, add, view };
}

function UserEntry({
  text,
  arriving,
  onArrived,
}: {
  text: string;
  arriving: boolean;
  onArrived: () => void;
}) {
  const arrivedRef = useRef(onArrived);
  arrivedRef.current = onArrived;
  useEffect(() => {
    if (arriving) {
      arrivedRef.current();
    }
  }, [arriving]);
  return (
    <ChatUserMessage time={null} attachments={null}>
      <p>{text}</p>
    </ChatUserMessage>
  );
}

/**
 * Answers the guide. An answer it takes moves the guide on, which the layout's data reloads with,
 * so what shows next follows from the stage rather than from here.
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
 * what Leyway does and offers to connect a tool. The tool they name goes to the assistant, whose
 * first turn takes over. Skipping or declining finishes the guide.
 */
export function AssistantGuideWelcome({
  header,
  tint,
  personName,
}: {
  header: ReactNode;
  tint: AssistantTint;
  personName: string;
}) {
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
                  answer.send({ intent: "connect", tool: text });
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
 * After the person asked their assistant to connect a tool, under its conversation: once a
 * connection made `since` then is ready, the guide offers to build a first workflow with it, and
 * sends what it should do to the assistant. Until then it only offers to skip.
 */
export function AssistantGuideFollowUp({ tint, since }: { tint: AssistantTint; since: Date }) {
  const { replica } = useCurrentAutomationReplica();
  const connections = useAutomationRead(replica, "integrationConnections", undefined);
  const connected = connections.status === "ready" ? madeSince(connections.data, since) : null;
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
          Skip onboarding
        </Button>
      </div>
    );
  }
  // Keyed by the connection, so another one starts the offer over.
  return <WorkflowOffer key={connected.connectionId} tint={tint} connection={connected} />;
}

/**
 * The first connection that became ready after the guide asked for one. Workers AI is Leyway's
 * own, recorded as a workspace's Automations start, which for someone new can come after they
 * asked; it is not what they connected.
 */
function madeSince(
  connections: readonly IntegrationConnectionRecord[],
  since: Date,
): IntegrationConnectionRecord | null {
  return (
    connections.find(
      (connection) =>
        connection.state === "ready" &&
        connection.connectionId !== WORKERS_AI_CONNECTION_ID &&
        connection.changedAt.getTime() >= since.getTime(),
    ) ?? null
  );
}

function WorkflowOffer({
  tint,
  connection,
}: {
  tint: AssistantTint;
  connection: IntegrationConnectionRecord;
}) {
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
  const [asks, setAsks] = useState<"workflow" | "description" | "nothing">("workflow");
  const [description, setDescription] = useState("");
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
              setAsks("description");
              conversation.add(
                [
                  { kind: "user", text: "Create workflow" },
                  {
                    kind: "assistant",
                    paragraphs: [
                      `What should it do? Describe it in a sentence, for example: "When an invoice arrives in ${connection.displayName}, save it and ask me to approve it."`,
                    ],
                  },
                ],
                null,
              );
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
      {asks === "description" ? (
        <div className="mb-space-400">
          <GuideComposer
            label="Describe your workflow"
            placeholder="Describe what it should do"
            enabled={waiting}
            value={description}
            onChange={setDescription}
            sending={answer.sending}
            onSend={(text) => {
              setAsks("nothing");
              conversation.add([{ kind: "user", text }], () => {
                answer.send({
                  intent: "workflow",
                  description: text,
                  connectionId: connection.connectionId,
                  connectionName: connection.displayName,
                });
              });
            }}
            onSkip={() => {
              leave("Skip onboarding");
            }}
          />
          {answer.error === null ? null : (
            <p role="alert" className="mt-space-100 text-xs text-[var(--bo-danger)]">
              {answer.error}
            </p>
          )}
        </div>
      ) : null}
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
              Skip onboarding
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
