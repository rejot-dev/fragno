// Agents: define, prompt, stop, and read conversations. Read to work with an agent, including your own definition.
type PiCodemodeProvider = {
  /**
   * List the built-in agents and the agents defined in the current scope.
   * Requires `pi.read`.
   * @remarks Read-only.
   */
  listAgents(input: PiListAgentsInput): Promise<PiListAgentsOutput>;
  /**
   * Get one defined agent, and whether its conversation is provisioned: its first prompt provisions it, and `pi.agent.watch` opens only then.
   * Requires `pi.read`.
   * @remarks Read-only.
   */
  getAgent(input: PiGetAgentInput): Promise<PiGetAgentOutput>;
  /**
   * Read the most recent messages of a started agent's conversation, oldest first, by the agent's name; call `pi.listAgents` to find the agent a request means rather than assuming it is you: what users said and the agent answered, without thinking, tool calls, or tool results. Like the chat, it reads from the agent's newest compaction or clear on, with the compaction's summary where it was made. Pass the returned `before` to read further back; it is null at the newest compaction or clear, or the conversation's start. To read a prompt's answer, use `pi.getPrompt`. Pass `subagent` to read one of the agent's subagents instead.
   * Requires `pi.read`.
   * @remarks Read-only.
   */
  listMessages(input: PiListMessagesInput): Promise<PiListMessagesOutput>;
  /**
   * Read a page of a started agent's whole conversation, compactions and clears included, as Pi Durable's entries with thinking, tool calls, and tool results: an entry ID range in one order, newest first by default. `pi.agent.watch`'s view holds only the newest entries; a chat loads the rest with this, as Pi Durable's `ConversationTranscript` asks its loader. Read further from the last entry's ID while `more` is true. To read what was said since the newest compaction, use `pi.agent.messages`. Pass `subagent` to read one of the agent's subagents instead.
   * Requires `pi.read`.
   * @remarks Read-only.
   */
  listHistory(input: PiListHistoryInput): Promise<PiListHistoryOutput>;
  /**
   * What a started agent's conversation, or one of its subagents', does with its tools, by the agent's name: each tool it ran, oldest first, including those still running, and for each codemode run the calls it made, such as the skills it loaded, the files it read, and the integration actions it ran. Like the chat, it reads from the agent's newest compaction or clear on. Pass `subagent` to read a subagent, by the request ID that started it.
   * Requires `pi.read`.
   * @remarks Read-only.
   */
  getActivity(input: PiGetActivityInput): Promise<PiGetActivityOutput>;
  /**
   * A ticket that opens the `pi.agent.watch` WebSocket for one agent, with your permissions, as the `ticket` query parameter instead of a bearer credential: for an app's browser, which cannot send WebSocket headers. Connect within a minute; the socket stays open after the ticket expires, and reconnecting needs a new one. An app's ticket opens the socket only from its registered origins.
   * Requires `pi.read`.
   * @remarks Writes without overwriting or deleting.
   */
  getWatchTicket(input: PiGetWatchTicketInput): Promise<PiGetWatchTicketOutput>;
  /**
   * Write a started agent's conversation to a JSONL file, by the agent's name; call `pi.listAgents` to find the agent a request means rather than assuming it is you. The file holds a header line, then the durable entries oldest first, including thinking, tool calls, and tool results. Like the chat, it holds the entries from the agent's newest compaction or clear on, with that compaction or clear; pass `history` for every entry.
   * Requires `pi.read` and `upload.modify`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  exportConversation(input: PiExportConversationInput): Promise<PiExportConversationOutput>;
  /**
   * Transcribe each of an agent's subagents that ended, by the agent's name: for subagents that ended before the agent transcribed its subagents itself, which it does for each one that ends from then on. Each subagent's prose is written to /workspace/agents/<agent>/subagents/<requestId>.md, by the request ID that started it, continuing in <requestId>.2.md and on past 1.9 MB: what it was asked and answered, with the input of each tool it called and what failed, after frontmatter naming its request ID, who asked, and how it ended. A file that exists is left as it is, so edits are kept. Its durable entries, including thinking, tool calls, and tool results, are stored as JSONL blobs at agents/<agent>/subagents/<requestId>.jsonl, continuing in <requestId>.2.jsonl and on past 8 MiB, after a header line with the same; a rerun stores the same bytes again. Subagents a stop ended before their prompt said nothing and are left out. Returns each subagent it transcribed with its files' paths and its blobs' keys.
   * Requires `pi.read` and `upload.modify`.
   * @remarks Writes without overwriting or deleting; idempotent.
   */
  archiveSubagents(input: PiArchiveSubagentsInput): Promise<PiArchiveSubagentsOutput>;
  /**
   * Define an agent in the current scope. Use permissions ["*"] unless the agent should be limited: each turn already runs with the prompter's permissions, and the grants only narrow them.
   * Requires `pi.manage`.
   * @remarks Writes without overwriting or deleting.
   */
  createAgent(input: PiCreateAgentInput): Promise<PiCreateAgentOutput>;
  /**
   * Replace an agent's whole definition, including its permissions (["*"] narrows nothing). The agent keeps its conversation; the new definition applies from its next turn. Only agents whose `steward` is members change this way: a package's agents change when it is installed again, and built-in agents never.
   * Requires `pi.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  updateAgent(input: PiUpdateAgentInput): Promise<PiUpdateAgentOutput>;
  /**
   * Idempotently delete an agent's definition, if members are its steward; uninstalling a package deletes its agents. Its stored conversation is kept and resumes if the name is defined again.
   * Requires `pi.manage`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  deleteAgent(input: PiDeleteAgentInput): Promise<PiDeleteAgentOutput>;
  /**
   * Reload the skills an agent is offered, by the agent's name: read the frontmatter of every SKILL.md under /static/skills, the skills folders of /workspace, and the folders its definition names, and offer those from its next turn. Until then a new or edited skill is not offered, though an edited one's body is read as it is now. Returns the skills it offers and the files it could not read.
   * Requires `pi.read` and `pi.modify`.
   * @remarks Writes without overwriting or deleting; idempotent.
   */
  reloadAgent(input: PiReloadAgentInput): Promise<PiReloadAgentOutput>;
  /**
   * List the skills an agent finds as the files are now, by the agent's name: every SKILL.md under /static/skills, the skills folders of /workspace, and the folders its definition names, each with where it was found and whether it is offered, disabled by the definition's `disabledSkills`, hidden, or replaced by a skill of the same name. The agent sees changes from its next reload. Lists only for a caller who may read files.
   * Requires `pi.read` and `upload.read`.
   * @remarks Read-only.
   */
  listAgentSkills(input: PiListAgentSkillsInput): Promise<PiListAgentSkillsOutput>;
  /**
   * Durably queue a prompt for an agent, or steer its running turn, and return a receipt saying which. A request ID still queued is not queued twice. The prompt's outcome is recorded as a pi turn.completed, turn.failed, turn.aborted, or queue.dropped event, each with the request ID in its subject. With `subagent`, the prompt runs in a new conversation of the agent instead of its own, and ends with it. With `notifyWhenDone`, that event is also delivered to the calling agent as a notification; read the answer with `pi.getPrompt` in the prompted agent's scope. The turn runs with the caller's current permissions, narrowed by the agent's definition. Usage belongs to the agent scope's root owner, independently of the caller or their active organization.
   * Requires `pi.modify`.
   * @remarks Can overwrite, delete, or stop things; reaches outside systems.
   */
  submitPrompt(input: PiSubmitPromptInput): Promise<PiSubmitPromptOutput>;
  /**
   * Where a prompt submitted with a request ID stands: queued, running, completed with the answer's text, or failed with the reason it will not be answered. Null when the agent never received the request. A subagent's prompt is found by its request ID too.
   * Requires `pi.read`.
   * @remarks Read-only.
   */
  getPrompt(input: PiGetPromptInput): Promise<PiGetPromptOutput>;
  /**
   * Stop an agent: abort its running turn and background work, and pause its queue. Queued and new prompts wait until `pi.agent.resume`, or a prompt submitted with `whenPaused: "resume"`, resumes it.
   * Requires `pi.modify`.
   * @remarks Can overwrite, delete, or stop things; idempotent.
   */
  stopAgent(input: PiStopAgentInput): Promise<PiStopAgentOutput>;
  /**
   * Resume an agent someone stopped: its paused queue starts again with its oldest prompt, and its waiting subagents start.
   * Requires `pi.modify`.
   * @remarks Can overwrite, delete, or stop things; idempotent; reaches outside systems.
   */
  resumeAgent(input: PiResumeAgentInput): Promise<PiResumeAgentOutput>;
  /**
   * Record the scope's defined agents as pi agent.* events, for agents defined before those events were recorded, so views and routes built on the events see every agent. For each agent the events record missing, deleted, or with a different definition, it records agent.created or agent.updated with the current definition, and for each agent they record that is no longer defined, agent.deleted. Routes on those events run for each new event. A rerun records nothing new. Built-in agents are left out: they are defined in every scope. Returns the events it recorded.
   * Requires `pi.manage`.
   * @remarks Writes without overwriting or deleting; idempotent.
   */
  backfillAgentEvents(input: PiBackfillAgentEventsInput): Promise<PiBackfillAgentEventsOutput>;
};
declare const pi: PiCodemodeProvider;

type PiAgentSteward =
  | AutomationSteward
  | {
      kind: "backoffice";
    };
type AutomationSteward =
  | {
      kind: "members";
    }
  | {
      kind: "package";
      listingId: string;
    };
type PiListAgentsInput = Record<string, unknown>;
type PiListAgentsOutput = {
  agents: {
    description: string;
    model: string | null;
    thinkingLevel: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
    permissions: string[];
    instructions: string;
    /** Folders, such as /shared/<name>/skills, whose SKILL.md files the agent is offered from its next turn, and after each `pi.agent.reload`, besides /static/skills and the skills folders of /workspace. Naming a folder trusts everyone who can write to it. */
    skills: string[];
    /** Locations of /static/skills SKILL.md files the agent is not offered, such as /static/skills/<name>/SKILL.md, from its next turn. It can still read them. */
    disabledSkills: string[];
    /** The group the agent is listed under, such as Finance; null lists it without one. People write only to the built-in `assistant` in Leyway; they reach every other agent through agents and workflows, with `pi.submitPrompt`. */
    category: string | null;
    agentName: string;
    steward: PiAgentSteward;
  }[];
};
type PiGetAgentInput = {
  agentName: string;
};
type PiGetAgentOutput = {
  description: string;
  model: string | null;
  thinkingLevel: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  permissions: string[];
  instructions: string;
  /** Folders, such as /shared/<name>/skills, whose SKILL.md files the agent is offered from its next turn, and after each `pi.agent.reload`, besides /static/skills and the skills folders of /workspace. Naming a folder trusts everyone who can write to it. */
  skills: string[];
  /** Locations of /static/skills SKILL.md files the agent is not offered, such as /static/skills/<name>/SKILL.md, from its next turn. It can still read them. */
  disabledSkills: string[];
  /** The group the agent is listed under, such as Finance; null lists it without one. People write only to the built-in `assistant` in Leyway; they reach every other agent through agents and workflows, with `pi.submitPrompt`. */
  category: string | null;
  agentName: string;
  steward: PiAgentSteward;
  provisioned: boolean;
};
type PiListMessagesInput = {
  /** The agent whose conversation to read, by its name from `pi.listAgents`; it is yours only when you pass your own name. */
  agentName: string;
  /** How many of the most recent messages to return. */
  last?: number;
  /** A previous page's `before`, to read the messages preceding it. */
  before?: number | null;
  /** The request ID that started a subagent of the agent, to read that subagent's conversation instead of the agent's. */
  subagent?: string | null;
};
type PiListMessagesOutput = {
  messages: (
    | {
        entryId: number;
        role: "user" | "assistant" | "compaction";
        text: string;
        sentAt: string;
      }
    | {
        entryId: number;
        role: "notification";
        notifications: {
          routeId: string | null;
          eventId: string;
        }[];
        sentAt: string;
      }
  )[];
  before: number | null;
};
type PiListHistoryInput = {
  /** The agent whose conversation to read, by its name from `pi.listAgents`; it is yours only when you pass your own name. */
  agentName: string;
  /** The oldest entry ID the page may hold; null for none. */
  minEntryId?: number | null;
  /** The newest entry ID the page may hold; null for none. */
  maxEntryId?: number | null;
  /** `descending` reads newest first, `ascending` oldest first. */
  order?: "descending" | "ascending";
  /** How many entries the page holds at most. */
  pageSize?: number;
  /** The request ID that started a subagent of the agent, to read that subagent's conversation instead of the agent's. */
  subagent?: string | null;
};
type PiListHistoryOutput = {
  /** Pi Durable's `EntryRecord`s, in the order asked for. */
  entries: unknown[];
  /** Whether the range holds entries past the page: read on from the last entry's ID. */
  more: boolean;
};
type PiGetActivityInput = {
  /** The agent whose conversation to read, by its name from `pi.listAgents`; it is yours only when you pass your own name. */
  agentName: string;
  /** The request ID that started a subagent of the agent, to read that subagent's work instead of the agent's. */
  subagent?: string | null;
};
type PiGetActivityOutput = {
  tools: {
    toolCallId: string;
    name: string;
    status: "running" | "succeeded" | "failed";
    calls: {
      startedAt: number;
      items: (
        | {
            subject:
              | {
                  kind: "skill";
                  name: string;
                }
              | {
                  kind: "read";
                  path: string;
                }
              | {
                  kind: "list";
                  pattern: string;
                }
              | {
                  kind: "search";
                  keywords: string[];
                  pattern: string;
                }
              | {
                  kind: "action";
                  connectionId: string;
                  actionId: string;
                  scope: string | null;
                  input: string;
                }
              | {
                  kind: "tool";
                  name: string;
                  scope: string | null;
                  label: string;
                  target: string | null;
                }
              | {
                  kind: "call";
                  name: string;
                  scope: string | null;
                  input: string;
                };
            offsetMs: number;
            status: "running";
          }
        | {
            subject:
              | {
                  kind: "skill";
                  name: string;
                }
              | {
                  kind: "read";
                  path: string;
                }
              | {
                  kind: "list";
                  pattern: string;
                }
              | {
                  kind: "search";
                  keywords: string[];
                  pattern: string;
                }
              | {
                  kind: "action";
                  connectionId: string;
                  actionId: string;
                  scope: string | null;
                  input: string;
                }
              | {
                  kind: "tool";
                  name: string;
                  scope: string | null;
                  label: string;
                  target: string | null;
                }
              | {
                  kind: "call";
                  name: string;
                  scope: string | null;
                  input: string;
                };
            offsetMs: number;
            status: "succeeded";
            durationMs: number;
          }
        | {
            subject:
              | {
                  kind: "skill";
                  name: string;
                }
              | {
                  kind: "read";
                  path: string;
                }
              | {
                  kind: "list";
                  pattern: string;
                }
              | {
                  kind: "search";
                  keywords: string[];
                  pattern: string;
                }
              | {
                  kind: "action";
                  connectionId: string;
                  actionId: string;
                  scope: string | null;
                  input: string;
                }
              | {
                  kind: "tool";
                  name: string;
                  scope: string | null;
                  label: string;
                  target: string | null;
                }
              | {
                  kind: "call";
                  name: string;
                  scope: string | null;
                  input: string;
                };
            offsetMs: number;
            status: "failed";
            durationMs: number;
            error: string;
          }
      )[];
      omitted: number;
    } | null;
  }[];
  omitted: number;
};
type PiGetWatchTicketInput = {
  agentName: string;
};
type PiGetWatchTicketOutput = {
  ticket: string;
  /** ISO 8601 datetime string. */
  expiresAt: string;
};
type PiExportConversationInput = {
  /** The agent whose conversation to read, by its name from `pi.listAgents`; it is yours only when you pass your own name. */
  agentName: string;
  /** Absolute path of the .jsonl file to write under /workspace. */
  out: string;
  /** Also write what came before the agent's newest compaction or clear, which are left out by default, as in the chat. */
  history?: boolean;
};
type PiExportConversationOutput = {
  path: string;
  entryCount: number;
};
type PiArchiveSubagentsInput = {
  agentName: string;
};
type PiArchiveSubagentsOutput = {
  archived: {
    requestId: string;
    transcript: string[];
    archive: string[];
  }[];
};
type PiCreateAgentInput = {
  description: string;
  model: string | null;
  thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  permissions: string[];
  instructions: string;
  /** Folders, such as /shared/<name>/skills, whose SKILL.md files the agent is offered from its next turn, and after each `pi.agent.reload`, besides /static/skills and the skills folders of /workspace. Naming a folder trusts everyone who can write to it. */
  skills?: string[];
  /** Locations of /static/skills SKILL.md files the agent is not offered, such as /static/skills/<name>/SKILL.md, from its next turn. It can still read them. */
  disabledSkills?: string[];
  /** The group the agent is listed under, such as Finance; null lists it without one. People write only to the built-in `assistant` in Leyway; they reach every other agent through agents and workflows, with `pi.submitPrompt`. */
  category?: string | null;
  agentName: string;
};
type PiCreateAgentOutput = {
  description: string;
  model: string | null;
  thinkingLevel: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  permissions: string[];
  instructions: string;
  /** Folders, such as /shared/<name>/skills, whose SKILL.md files the agent is offered from its next turn, and after each `pi.agent.reload`, besides /static/skills and the skills folders of /workspace. Naming a folder trusts everyone who can write to it. */
  skills: string[];
  /** Locations of /static/skills SKILL.md files the agent is not offered, such as /static/skills/<name>/SKILL.md, from its next turn. It can still read them. */
  disabledSkills: string[];
  /** The group the agent is listed under, such as Finance; null lists it without one. People write only to the built-in `assistant` in Leyway; they reach every other agent through agents and workflows, with `pi.submitPrompt`. */
  category: string | null;
  agentName: string;
  steward: PiAgentSteward;
  /** The model the agent runs, as provider/modelId: its `model`, or the preferred available model when `model` is null. Null when that model is not available. */
  resolvedModel: string | null;
};
type PiUpdateAgentInput = {
  description: string;
  model: string | null;
  thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  permissions: string[];
  instructions: string;
  /** Folders, such as /shared/<name>/skills, whose SKILL.md files the agent is offered from its next turn, and after each `pi.agent.reload`, besides /static/skills and the skills folders of /workspace. Naming a folder trusts everyone who can write to it. */
  skills?: string[];
  /** Locations of /static/skills SKILL.md files the agent is not offered, such as /static/skills/<name>/SKILL.md, from its next turn. It can still read them. */
  disabledSkills?: string[];
  /** The group the agent is listed under, such as Finance; null lists it without one. People write only to the built-in `assistant` in Leyway; they reach every other agent through agents and workflows, with `pi.submitPrompt`. */
  category?: string | null;
  agentName: string;
};
type PiUpdateAgentOutput = {
  description: string;
  model: string | null;
  thinkingLevel: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  permissions: string[];
  instructions: string;
  /** Folders, such as /shared/<name>/skills, whose SKILL.md files the agent is offered from its next turn, and after each `pi.agent.reload`, besides /static/skills and the skills folders of /workspace. Naming a folder trusts everyone who can write to it. */
  skills: string[];
  /** Locations of /static/skills SKILL.md files the agent is not offered, such as /static/skills/<name>/SKILL.md, from its next turn. It can still read them. */
  disabledSkills: string[];
  /** The group the agent is listed under, such as Finance; null lists it without one. People write only to the built-in `assistant` in Leyway; they reach every other agent through agents and workflows, with `pi.submitPrompt`. */
  category: string | null;
  agentName: string;
  steward: PiAgentSteward;
};
type PiDeleteAgentInput = {
  agentName: string;
};
type PiDeleteAgentOutput = {
  deleted: true;
};
type PiReloadAgentInput = {
  agentName: string;
};
type PiReloadAgentOutput = {
  skills: {
    name: string;
    description: string;
    location: string;
  }[];
  problems: {
    path: string;
    message: string;
  }[];
};
type PiListAgentSkillsInput = {
  agentName: string;
};
type PiListAgentSkillsOutput = {
  skills: {
    name: string;
    description: string;
    location: string;
    /** Where the agent found the skill: /static/skills, a skills folder of /workspace, or a folder its definition's `skills` names. */
    source:
      | {
          kind: "static" | "workspace";
        }
      | {
          kind: "folder";
          folder: string;
        };
    /** `offered` from the agent's next reload; `disabled` by its definition's `disabledSkills`; `hidden` by `disable-model-invocation: true`; `replaced` by the skill of the same name at `by`. Only offered skills are listed to the agent, though it can read any of them. */
    status:
      | {
          kind: "offered" | "disabled" | "hidden";
        }
      | {
          kind: "replaced";
          by: string;
        };
  }[];
  problems: {
    path: string;
    message: string;
  }[];
};
type PiSubmitPromptInput = {
  agentName: string;
  content: string;
  /** Names the prompt, so submitting it again never runs it twice; a UUIDv7 when left out. A subagent's names its transcript too, so it holds only letters, digits, and the characters _ : -, and is not only a number. */
  requestId?: string;
  whenBusy?: "followUp" | "steer" | "reject";
  /** When someone stopped the agent: `wait` (the default) leaves the prompt in its paused queue, and `resume` resumes the queue, as a person writing to the agent does. */
  whenPaused?: "wait" | "resume";
  /** Only from an agent's turn, prompting another agent or starting a subagent: notify you, the calling agent, with the event recording how the prompt ended. Works for agents in other scopes too. */
  notifyWhenDone?: boolean;
  /** Run the prompt in a subagent of the agent: a new conversation under the agent's definition that answers it alongside the agent's other work, a few at a time, and then ends. Once it ended, its transcript is written to /workspace/agents/<agent>/subagents/<requestId>.md in the agent's scope. Use it for independent tasks, such as one per document; it cannot steer or be refused as busy. */
  subagent?: boolean;
};
type PiSubmitPromptOutput = {
  requestId: string;
  status: "steered" | "queued";
};
type PiGetPromptInput = {
  agentName: string;
  requestId: string;
};
type PiGetPromptOutput =
  | {
      requestId: string;
      status: "queued" | "running";
    }
  | {
      requestId: string;
      status: "completed";
      answer: string | null;
    }
  | {
      requestId: string;
      status: "failed";
      reason: string;
    }
  | null;
type PiStopAgentInput = {
  agentName: string;
};
type PiStopAgentOutput = {
  stopped: true;
};
type PiResumeAgentInput = {
  agentName: string;
};
type PiResumeAgentOutput = {
  resumed: true;
};
type PiBackfillAgentEventsInput = Record<string, unknown>;
type PiBackfillAgentEventsOutput = {
  agents: {
    agentName: string;
    eventType: "agent.created" | "agent.updated" | "agent.deleted";
  }[];
};
