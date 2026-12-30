import { z } from "zod";

import type { BackofficeApiOperation } from "../api";
import { automationStewardSchema, type AutomationSteward } from "./automation";
import { ACTION_HINTS, reachingOutside } from "./shared/action-hints";
import { STATIC_PATHS } from "./shared/file-system";
import {
  allBackofficePermissionRequirements,
  BACKOFFICE_PERMISSION,
  type BackofficePermissionRequirement,
} from "./shared/permissions";
import { piAgentNameSchema } from "./shared/pi-agent-name";
import { backofficeContextScopeSchema } from "./shared/scope";

export const piAgentModelSchema = z.lazy(() =>
  z.object({
    provider: z.string().min(1),
    modelId: z.string().min(1),
  }),
);

/** Pi's reasoning efforts, from none to the most a model offers. */
export const piThinkingLevelSchema = z.lazy(() =>
  z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]),
);

export type PiThinkingLevel = z.infer<typeof piThinkingLevelSchema>;

/** One agent object's immutable address; usage belongs to its scope's root owner. */
export const piAgentConfigSchema = z.lazy(() =>
  z.object({
    scope: backofficeContextScopeSchema,
    agentName: piAgentNameSchema,
  }),
);

export type PiAgentConfig = z.infer<typeof piAgentConfigSchema>;

const PI_AGENT_INSTRUCTIONS_MAX_LENGTH = 32_768;

/** The permissions a grant names: `*`, `namespace.*`, or one `namespace.permission`. */
export function piAgentPermissionGrantRequirements(
  grant: string,
): readonly BackofficePermissionRequirement[] {
  if (grant === "*") {
    return allBackofficePermissionRequirements;
  }
  const separator = grant.indexOf(".");
  const namespace = separator === -1 ? grant : grant.slice(0, separator);
  const permission = separator === -1 ? "" : grant.slice(separator + 1);
  return allBackofficePermissionRequirements.filter(
    (requirement) =>
      requirement.namespace === namespace &&
      (permission === "*" || requirement.permission === permission),
  );
}

const piAgentPermissionGrantSchema = z.lazy(() =>
  z
    .string()
    .trim()
    .refine((grant) => piAgentPermissionGrantRequirements(grant).length > 0, {
      error: (issue) => `Unknown Backoffice permission '${String(issue.input)}'.`,
    }),
);

/** A folder an agent loads skills from, besides `/static/skills` and `/workspace`'s `skills` folders. */
const piAgentSkillFolderSchema = z.lazy(() =>
  z
    .string()
    .regex(/^\/[^*?[\]{}]*[^/]$/, "Expected an absolute folder path without wildcards.")
    .refine((path) => !path.split("/").includes(".."), "Expected a path without '..'."),
);

/**
 * A skill an agent is offered, from its `SKILL.md`'s frontmatter as of the agent's last reload. The
 * agent reads the body from `location` when it uses the skill, so bodies are always current.
 */
export const piAgentSkillSchema = z.lazy(() =>
  z.object({
    name: z.string().min(1),
    description: z.string().min(1),
    location: z.string().regex(/^\/.*\/SKILL\.md$/),
  }),
);
export type PiAgentSkill = z.infer<typeof piAgentSkillSchema>;

/** What a reload offers the agent from then on, and the `SKILL.md` files it could not offer. */
export const piAgentSkillReloadSchema = z.lazy(() =>
  z.object({
    skills: z.array(piAgentSkillSchema),
    problems: z.array(z.object({ path: z.string(), message: z.string() })),
  }),
);
export type PiAgentSkillReload = z.infer<typeof piAgentSkillReloadSchema>;

/**
 * A `SKILL.md` an agent finds, where it found it, and whether it is offered. A skill of a later
 * source replaces one of the same name: a folder's replaces `/static`'s, and `/workspace`'s both.
 */
export const piAgentSkillListingSchema = z.lazy(() =>
  z.object({
    skills: z.array(
      piAgentSkillSchema._zod.innerType.extend({
        source: z
          .discriminatedUnion("kind", [
            z.object({ kind: z.literal("static") }),
            z.object({ kind: z.literal("workspace") }),
            z.object({ kind: z.literal("folder"), folder: z.string() }),
          ])
          .describe(
            "Where the agent found the skill: /static/skills, a skills folder of /workspace, or a folder its definition's `skills` names.",
          ),
        status: z
          .discriminatedUnion("kind", [
            z.object({ kind: z.literal("offered") }),
            z.object({ kind: z.literal("disabled") }),
            z.object({ kind: z.literal("hidden") }),
            z.object({ kind: z.literal("replaced"), by: z.string() }),
          ])
          .describe(
            "`offered` from the agent's next reload; `disabled` by its definition's `disabledSkills`; `hidden` by `disable-model-invocation: true`; `replaced` by the skill of the same name at `by`. Only offered skills are listed to the agent, though it can read any of them.",
          ),
      }),
    ),
    problems: piAgentSkillReloadSchema._zod.innerType.shape.problems,
  }),
);
export type PiAgentSkillListing = z.infer<typeof piAgentSkillListingSchema>;

const piAgentCategorySchema = z.lazy(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(48)
    .refine(
      (category) => category.toLowerCase() !== "assistant",
      "The built-in assistant is the only assistant; choose another category.",
    )
    .nullable()
    .describe(
      "The group the agent is listed under, such as Finance; null lists it without one. People write only to the built-in `assistant` in Leyway; they reach every other agent through agents and workflows, with `pi.submitPrompt`.",
    ),
);

/** A built-in skill an agent is not offered. */
const piAgentDisabledSkillSchema = z.lazy(() =>
  z
    .string()
    .regex(
      new RegExp(`^${STATIC_PATHS.skills}/[^*?[\\]{}]+/SKILL\\.md$`),
      `Expected the location of a built-in skill, such as ${STATIC_PATHS.skills}/<name>/SKILL.md.`,
    )
    .refine((path) => !path.split("/").includes(".."), "Expected a path without '..'."),
);

const piAgentDefinitionFieldsSchema = z.lazy(() =>
  z.object({
    description: z.string().trim().min(1),
    /** `provider/modelId`; null selects the preferred available model. */
    model: z
      .string()
      .regex(/^[^/\s]+\/\S+$/, "Expected a model as provider/modelId.")
      .nullable(),
    /**
     * How hard the agent reasons. A model that does not offer it runs at the nearest effort below,
     * or else its lowest.
     */
    thinkingLevel: piThinkingLevelSchema,
    /** Narrow every turn: an agent can never do more than the person prompting it. */
    permissions: z.array(piAgentPermissionGrantSchema),
    /** Markdown guidance added to the agent's system prompt; empty adds none. */
    instructions: z.string().max(PI_AGENT_INSTRUCTIONS_MAX_LENGTH),
    /**
     * Folders whose skills the agent is offered after its next reload, such as a share's. Naming a
     * folder trusts everyone who can write to it.
     */
    skills: z
      .array(piAgentSkillFolderSchema)
      .max(16)
      .describe(
        "Folders, such as /shared/<name>/skills, whose SKILL.md files the agent is offered from its next turn, and after each `pi.agent.reload`, besides /static/skills and the skills folders of /workspace. Naming a folder trusts everyone who can write to it.",
      ),
    /** Built-in skills the agent is not offered, by the location of their `SKILL.md`. */
    disabledSkills: z
      .array(piAgentDisabledSkillSchema)
      .max(64)
      .describe(
        "Locations of /static/skills SKILL.md files the agent is not offered, such as /static/skills/<name>/SKILL.md, from its next turn. It can still read them.",
      ),
    category: piAgentCategorySchema,
  }),
);

export type PiAgentSteward = AutomationSteward | { kind: "backoffice" };

/**
 * Who may change an agent: members of its scope, the package that declares it, or Backoffice, which
 * defines the built-in agents.
 */
export const piAgentStewardSchema: z.ZodType<PiAgentSteward> = z
  .lazy(() => z.union([automationStewardSchema, z.strictObject({ kind: z.literal("backoffice") })]))
  .meta({ id: "PiAgentSteward" });

export const piAgentDefinitionSchema = z.lazy(() =>
  piAgentDefinitionFieldsSchema._zod.innerType.extend({
    agentName: piAgentNameSchema,
    steward: piAgentStewardSchema,
  }),
);

export type PiAgentDefinition = z.infer<typeof piAgentDefinitionSchema>;

/**
 * The definition fields an update replaces. An agent granted nothing could only chat, so a
 * definition grants at least one permission.
 */
export const piAgentDefinitionUpdateSchema = z.lazy(() =>
  piAgentDefinitionFieldsSchema._zod.innerType.extend({
    thinkingLevel: piThinkingLevelSchema.default("low"),
    skills: piAgentDefinitionFieldsSchema._zod.innerType.shape.skills.default([]),
    disabledSkills: piAgentDefinitionFieldsSchema._zod.innerType.shape.disabledSkills.default([]),
    category: piAgentDefinitionFieldsSchema._zod.innerType.shape.category.default(null),
    permissions: piAgentDefinitionFieldsSchema._zod.innerType.shape.permissions.min(
      1,
      'Grant at least one permission; use ["*"] to let the agent do whatever its prompter may.',
    ),
  }),
);

export type PiAgentDefinitionUpdate = z.infer<typeof piAgentDefinitionUpdateSchema>;

export const piAgentDefinitionCreateSchema = z.lazy(() =>
  piAgentDefinitionUpdateSchema._zod.innerType.extend({
    agentName: piAgentNameSchema,
  }),
);

export type PiAgentDefinitionCreate = z.infer<typeof piAgentDefinitionCreateSchema>;

/** A created definition, and the model it resolves to, which a null `model` leaves unnamed. */
export const piAgentCreatedSchema = z.lazy(() =>
  piAgentDefinitionSchema._zod.innerType.extend({
    resolvedModel: z
      .string()
      .nullable()
      .describe(
        "The model the agent runs, as provider/modelId: its `model`, or the preferred available model when `model` is null. Null when that model is not available.",
      ),
  }),
);

export type PiAgentCreated = z.infer<typeof piAgentCreatedSchema>;

/** A defined agent; its durable conversation is provisioned by its first turn. */
export const piManagerAgentSchema = z.lazy(() =>
  piAgentDefinitionSchema._zod.innerType.extend({
    provisioned: z.boolean(),
  }),
);

export type PiManagerAgent = z.infer<typeof piManagerAgentSchema>;

export const piManagerAgentDirectorySchema = z.lazy(() =>
  z.object({
    agents: z.array(piManagerAgentSchema),
  }),
);

export type PiManagerAgentDirectory = z.infer<typeof piManagerAgentDirectorySchema>;

/**
 * `followUp` waits in the agent's queue for a turn of its own. `steer` joins the running turn at its
 * next tool boundary when that turn has the same authority, and otherwise waits like `followUp`.
 * `reject` is refused while the agent runs a turn or has queued work.
 */
export const piPromptWhenBusySchema = z.lazy(() => z.enum(["followUp", "steer", "reject"]));

/**
 * `wait` leaves a prompt for an agent someone stopped in its paused queue; `resume` resumes the
 * queue, as a person writing to the agent does.
 */
export const piPromptWhenPausedSchema = z.lazy(() => z.enum(["wait", "resume"]));

const piAgentDirectoryOutputSchema = z.lazy(() =>
  z.object({
    agents: z.array(piAgentDefinitionSchema),
  }),
);

export const piPromptReceiptOutputSchema = z.lazy(() =>
  z.object({
    requestId: z.string(),
    // `steered` joined the running turn; `queued` waits in the agent's queue for a turn of its own.
    status: z.enum(["steered", "queued"]),
  }),
);
export type PiPromptReceipt = z.infer<typeof piPromptReceiptOutputSchema>;

/**
 * Where a submitted prompt stands. `running` is in a turn; `completed` was answered, with the
 * answer's text, null when it said nothing; `failed` will never be answered, e.g. its turn failed
 * or was aborted, or it was dropped from the queue.
 */
export const piPromptStatusSchema = z.lazy(() =>
  z.discriminatedUnion("status", [
    z.object({ requestId: z.string(), status: z.enum(["queued", "running"]) }),
    z.object({
      requestId: z.string(),
      status: z.literal("completed"),
      answer: z.string().nullable(),
    }),
    z.object({ requestId: z.string(), status: z.literal("failed"), reason: z.string() }),
  ]),
);
export type PiPromptStatus = z.infer<typeof piPromptStatusSchema>;

/**
 * Who asked for a subagent: its agent's own turn, by the tool call that asked; another agent's
 * turn; an installed app, with its slug when it asked, null for one gone by then; or a person.
 */
export type PiSubagentAsker =
  | { kind: "turn"; toolCallId: string }
  | { kind: "agent"; agentName: string }
  | { kind: "app"; appId: string; appSlug: string | null }
  | { kind: "person" };

/** An item waiting in an agent's queue for its conversation, as its viewers see it. */
export type PiAgentQueueEntry =
  | { type: "prompt"; requestId: string; content: string }
  | { type: "notification"; requestId: string; source: string; eventType: string };

/** What a subagent was asked to do, when, and by whom. */
export type PiSubagentAsk = {
  requestId: string;
  task: string;
  askedAt: string;
  askedBy: PiSubagentAsker;
};

/**
 * A subagent of the agent and where it stands: waiting for a slot, dropped from the queue before
 * it started, running since it started, or how it ended.
 */
export type PiSubagentSummary = PiSubagentAsk & {
  state:
    | { status: "waiting" }
    | { status: "dropped"; reason: string }
    | { status: "running"; startedAt: string }
    | { status: "answered"; startedAt: string; answeredAt: string }
    | { status: "stopped"; startedAt: string }
    | { status: "failed"; startedAt: string; reason: string };
};

/**
 * The subagents a list of them leaves out, which are older: those that started under Pi IDs up to
 * `through`. `cursor` continues the list there; it is opaque.
 */
export type PiOlderSubagents = { through: number; cursor: string };

/**
 * What the `pi.agent.watch` WebSocket sends, one JSON frame per message:
 *
 * - `view` and `ops`: a conversation's whole view once, then each commit's ops, which turn the view
 *   the socket has into the committed one. `subagent` names the conversation: null for the agent's
 *   own, which every socket follows, or the request ID of a subagent the socket subscribed to.
 * - `queue`: the items waiting in the agent's queue for its conversation, and how many subagents
 *   wait for a slot, whenever they change.
 * - `subagents`: on connecting, the oldest subagents that wait, up to 50, those that run, and the
 *   newest of the others; `older` says which of those it leaves out, null when none.
 * - `subagent`: a subagent that changed since, which replaces the one with its request ID.
 * - `unsubscribed`: the socket follows the subagent no longer, as when it never started.
 *
 * The view is Pi Durable's `ConversationView` and the ops are Chord's `Op`, which `applyImmutable`
 * from `@earendil-works/chord/delta` applies.
 */
export type PiAgentWatchFrame<TView = unknown, TOp = unknown> =
  | { type: "view"; subagent: string | null; view: TView }
  | { type: "ops"; subagent: string | null; ops: readonly TOp[] }
  | { type: "queue"; paused: boolean; items: PiAgentQueueEntry[]; waitingSubagents: number }
  | { type: "subagents"; subagents: PiSubagentSummary[]; older: PiOlderSubagents | null }
  | { type: "subagent"; subagent: PiSubagentSummary }
  | { type: "unsubscribed"; subagent: string; message: string };

/**
 * What a `pi.agent.watch` client sends, one JSON message each: to follow a started subagent's
 * conversation, by the request ID that asked for it, as `view` and `ops` frames, or to stop. A
 * socket follows at most `PI_AGENT_WATCH_SUBAGENT_LIMIT` at once, and may send twice as many
 * messages while its first view is on its way.
 */
export type PiAgentWatchMessage =
  | { type: "subscribe"; subagent: string }
  | { type: "unsubscribe"; subagent: string };

/**
 * `pi.agent.watch` closes with a code from 4000 up, and says why, when reconnecting cannot help,
 * such as for a missing permission or a damaged conversation; any other close is worth reconnecting
 * after.
 */
export const PI_AGENT_WATCH_REFUSED = 4000;

/** How many subagents one `pi.agent.watch` socket follows at most; it declines the rest. */
export const PI_AGENT_WATCH_SUBAGENT_LIMIT = 16;

// Pi refuses to store a request ID with NUL or a lone UTF-16 surrogate, both of which JSON carries.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** A request ID that names a prompt, as Pi can store it. */
export const piRequestIdSchema = z
  .string()
  .trim()
  .min(1)
  .refine((requestId) => !requestId.includes("\0") && !LONE_SURROGATE.test(requestId), {
    message: "A request ID cannot contain NUL or a lone UTF-16 surrogate.",
  });

/**
 * A request ID that starts a subagent, which names the subagent's transcript files too. Older
 * transcripts are named by numbers, such as `42` and its second part `42-2`, so none may be one.
 */
export const piSubagentRequestIdSchema = piRequestIdSchema
  .regex(/^[A-Za-z0-9_:-]+$/, {
    message:
      "A subagent's request ID names its transcript, so it holds only letters, digits, and the characters _ : -.",
  })
  .refine((requestId) => !/^\d+(-\d+)?$/.test(requestId), {
    message:
      "A subagent's request ID cannot be only a number, such as 42 or 42-2, which name older transcripts; prefix it, as in issue-42.",
  });

const agentInputSchema = z.lazy(() => z.strictObject({ agentName: piAgentNameSchema }));

/** Names one of the agent's subagents, by the request ID that started it; null names the agent. */
function subagentInputSchema(read: "conversation" | "work") {
  return piRequestIdSchema
    .nullable()
    .default(null)
    .describe(
      `The request ID that started a subagent of the agent, to read that subagent's ${read} instead of the agent's.`,
    );
}

const promptSubmitInputSchema = z.lazy(() =>
  agentInputSchema._zod.innerType.extend({
    content: z.string().trim().min(1),
    requestId: piRequestIdSchema
      .optional()
      .describe(
        "Names the prompt, so submitting it again never runs it twice; a UUIDv7 when left out. A subagent's names its transcript too, so it holds only letters, digits, and the characters _ : -, and is not only a number.",
      ),
    whenBusy: piPromptWhenBusySchema.optional(),
    whenPaused: piPromptWhenPausedSchema
      .optional()
      .describe(
        "When someone stopped the agent: `wait` (the default) leaves the prompt in its paused queue, and `resume` resumes the queue, as a person writing to the agent does.",
      ),
    notifyWhenDone: z
      .boolean()
      .optional()
      .describe(
        "Only from an agent's turn, prompting another agent or starting a subagent: notify you, the calling agent, with the event recording how the prompt ended. Works for agents in other scopes too.",
      ),
    subagent: z
      .boolean()
      .optional()
      .describe(
        "Run the prompt in a subagent of the agent: a new conversation under the agent's definition that answers it alongside the agent's other work, a few at a time, and then ends. Once it ended, its transcript is written to /workspace/agents/<agent>/subagents/<requestId>.md in the agent's scope. Use it for independent tasks, such as one per document; it cannot steer or be refused as busy.",
      ),
  }),
);

/** Another agent's conversation; models otherwise tend to read their own. */
const readAgentInputSchema = z.lazy(() =>
  z.strictObject({
    agentName: piAgentNameSchema.describe(
      "The agent whose conversation to read, by its name from `pi.listAgents`; it is yours only when you pass your own name.",
    ),
  }),
);

const messagesListInputSchema = z.lazy(() =>
  readAgentInputSchema._zod.innerType.extend({
    last: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(20)
      .describe("How many of the most recent messages to return."),
    before: z
      .number()
      .int()
      .positive()
      .nullable()
      .default(null)
      .describe("A previous page's `before`, to read the messages preceding it."),
    subagent: subagentInputSchema("conversation"),
  }),
);

/**
 * What was said in an agent's conversation, without thinking, tool calls, or tool results. A
 * `notification` marks where the agent was asked to handle delivered events, which explains an
 * answer no one prompted. A `compaction` holds the summary that replaced earlier messages in the
 * agent's context, where it was made.
 */
const piAgentMessageSchema = z.lazy(() =>
  z.union([
    z.object({
      entryId: z.number().int().positive(),
      role: z.enum(["user", "assistant", "compaction"]),
      text: z.string(),
      sentAt: z.string(),
    }),
    z.object({
      entryId: z.number().int().positive(),
      role: z.literal("notification"),
      notifications: z.array(z.object({ routeId: z.string().nullable(), eventId: z.string() })),
      sentAt: z.string(),
    }),
  ]),
);
export type PiAgentMessage = z.infer<typeof piAgentMessageSchema>;

export const piAgentMessagePageSchema = z.lazy(() =>
  z.object({
    messages: z.array(piAgentMessageSchema),
    // The oldest message's entry ID while earlier messages exist; null at the start of what is read.
    before: z.number().int().positive().nullable(),
  }),
);
export type PiAgentMessagePage = z.infer<typeof piAgentMessagePageSchema>;

/**
 * Which entries a page of a conversation holds, as Pi Durable's `EntryQuery` scans them: IDs in
 * an inclusive range, in one order, at most `pageSize` of them.
 */
export const piAgentEntryRangeSchema = z.object({
  minEntryId: z
    .number()
    .int()
    .positive()
    .nullable()
    .default(null)
    .describe("The oldest entry ID the page may hold; null for none."),
  maxEntryId: z
    .number()
    .int()
    .positive()
    .nullable()
    .default(null)
    .describe("The newest entry ID the page may hold; null for none."),
  order: z
    .enum(["descending", "ascending"])
    .default("descending")
    .describe("`descending` reads newest first, `ascending` oldest first."),
  pageSize: z
    .number()
    .int()
    .min(1)
    .max(256)
    .default(100)
    .describe("How many entries the page holds at most."),
});
export type PiAgentEntryRange = z.output<typeof piAgentEntryRangeSchema>;

const historyInputSchema = z.lazy(() =>
  readAgentInputSchema._zod.innerType.extend({
    ...piAgentEntryRangeSchema.shape,
    subagent: subagentInputSchema("conversation"),
  }),
);

/** A page of a conversation's entries, in the order asked for. */
export const piAgentHistoryPageSchema = z.lazy(() =>
  z.object({
    entries: z.array(z.unknown()).describe("Pi Durable's `EntryRecord`s, in the order asked for."),
    more: z
      .boolean()
      .describe("Whether the range holds entries past the page: read on from the last entry's ID."),
  }),
);
export type PiAgentHistoryPage = z.infer<typeof piAgentHistoryPageSchema>;

/** What one call of a codemode run did, as a reader of the run cares. */
export const codemodeCallSubjectSchema = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("skill"), name: z.string() }),
    z.object({ kind: z.literal("read"), path: z.string() }),
    z.object({ kind: z.literal("list"), pattern: z.string() }),
    z.object({ kind: z.literal("search"), keywords: z.array(z.string()), pattern: z.string() }),
    z.object({
      kind: z.literal("action"),
      connectionId: z.string(),
      actionId: z.string(),
      // Another scope a context handle named, such as "org:acme"; null for the run's own scope.
      scope: z.string().nullable(),
      // The action's own input, cut to one line.
      input: z.string(),
    }),
    z.object({
      kind: z.literal("tool"),
      // `provider.tool`, as the program called it.
      name: z.string(),
      scope: z.string().nullable(),
      // What the call does, such as "Save file".
      label: z.string(),
      // The input value it acted on, such as a path, cut to one line; null when the label says it all.
      target: z.string().nullable(),
    }),
    // A call only its name and raw input describe: one whose input its tool would refuse, or one
    // recorded before tools had labels.
    z.object({
      kind: z.literal("call"),
      name: z.string(),
      scope: z.string().nullable(),
      input: z.string(),
    }),
  ]),
);
export type CodemodeCallSubject = z.infer<typeof codemodeCallSubjectSchema>;

const codemodeCallSchema = z.lazy(() =>
  z.discriminatedUnion("status", [
    z.object({
      subject: codemodeCallSubjectSchema,
      // When the call started, counted from the run's `startedAt`.
      offsetMs: z.number(),
      status: z.literal("running"),
    }),
    z.object({
      subject: codemodeCallSubjectSchema,
      offsetMs: z.number(),
      status: z.literal("succeeded"),
      durationMs: z.number(),
    }),
    z.object({
      subject: codemodeCallSubjectSchema,
      offsetMs: z.number(),
      status: z.literal("failed"),
      durationMs: z.number(),
      error: z.string(),
    }),
  ]),
);

/**
 * A codemode run's calls: when it started, its newest calls, oldest first, and how many earlier
 * ones it left out.
 */
export const codemodeCallsSchema = z.lazy(() =>
  z.object({
    // Epoch milliseconds.
    startedAt: z.number(),
    items: z.array(codemodeCallSchema),
    omitted: z.number().int().nonnegative(),
  }),
);
export type CodemodeCalls = z.infer<typeof codemodeCallsSchema>;

const activityInputSchema = z.lazy(() =>
  readAgentInputSchema._zod.innerType.extend({ subagent: subagentInputSchema("work") }),
);

/**
 * The tools a conversation ran, oldest first, from its newest compaction or clear on: running ones
 * too, and what each codemode run called so far. `calls` is null for other tools.
 */
export const piAgentActivitySchema = z.lazy(() =>
  z.object({
    tools: z.array(
      z.object({
        toolCallId: z.string(),
        name: z.string(),
        status: z.enum(["running", "succeeded", "failed"]),
        calls: codemodeCallsSchema.nullable(),
      }),
    ),
    // The earliest tool runs, which `tools` leaves out.
    omitted: z.number().int().nonnegative(),
  }),
);
export type PiAgentActivity = z.infer<typeof piAgentActivitySchema>;

/**
 * Opens `pi.agent.watch` for one agent without a bearer header, which a browser's WebSocket cannot
 * send. A ticket opens it from the calling app's registered origins, and from clients that send no
 * origin, such as servers.
 */
export const piAgentWatchTicketSchema = z.lazy(() =>
  z.object({
    ticket: z.string().min(1),
    expiresAt: z.iso.datetime(),
  }),
);
export type PiAgentWatchTicket = z.infer<typeof piAgentWatchTicketSchema>;

const exportInputSchema = z.lazy(() =>
  readAgentInputSchema._zod.innerType.extend({
    out: z
      .string()
      .trim()
      .regex(/^\/workspace\/.+\.jsonl$/u, {
        message:
          "Write the export to a .jsonl file under /workspace, such as /workspace/agent.jsonl.",
      })
      .describe("Absolute path of the .jsonl file to write under /workspace."),
    history: z
      .boolean()
      .default(false)
      .describe(
        "Also write what came before the agent's newest compaction or clear, which are left out by default, as in the chat.",
      ),
  }),
);

/**
 * The ended subagents transcribed, each by the request ID that started it, with the paths of its
 * prose's workspace files and the keys of its archive's blobs, in order.
 */
export const piArchivedSubagentsSchema = z.lazy(() =>
  z.object({
    archived: z.array(
      z.object({
        requestId: z.string(),
        transcript: z.array(z.string()),
        archive: z.array(z.string()),
      }),
    ),
  }),
);
export type PiArchivedSubagents = z.infer<typeof piArchivedSubagentsSchema>;

export const piOperations = {
  "pi.agent.list": {
    description: "List the built-in agents and the agents defined in the current scope.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.pi.read],
    input: z.lazy(() => z.strictObject({})),
    output: piAgentDirectoryOutputSchema,
  },
  "pi.agent.get": {
    description:
      "Get one defined agent, and whether its conversation is provisioned: its first prompt provisions it, and `pi.agent.watch` opens only then.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.pi.read],
    input: agentInputSchema,
    output: piManagerAgentSchema,
  },
  "pi.agent.create": {
    description:
      'Define an agent in the current scope. Use permissions ["*"] unless the agent should be limited: each turn already runs with the prompter\'s permissions, and the grants only narrow them.',
    hints: ACTION_HINTS.adds,
    permissions: [BACKOFFICE_PERMISSION.pi.manage],
    input: z.lazy(() => piAgentDefinitionCreateSchema._zod.innerType.strict()),
    output: piAgentCreatedSchema,
  },
  "pi.agent.update": {
    description:
      "Replace an agent's whole definition, including its permissions ([\"*\"] narrows nothing). The agent keeps its conversation; the new definition applies from its next turn. Only agents whose `steward` is members change this way: a package's agents change when it is installed again, and built-in agents never.",
    hints: ACTION_HINTS.replaces,
    permissions: [BACKOFFICE_PERMISSION.pi.manage],
    input: z.lazy(() => piAgentDefinitionCreateSchema._zod.innerType.strict()),
    output: piAgentDefinitionSchema,
  },
  "pi.agent.delete": {
    description:
      "Idempotently delete an agent's definition, if members are its steward; uninstalling a package deletes its agents. Its stored conversation is kept and resumes if the name is defined again.",
    hints: ACTION_HINTS.replaces,
    permissions: [BACKOFFICE_PERMISSION.pi.manage],
    input: agentInputSchema,
    output: z.lazy(() => z.object({ deleted: z.literal(true) })),
  },
  "pi.agent.messages": {
    description:
      "Read the most recent messages of a started agent's conversation, oldest first, by the agent's name; call `pi.listAgents` to find the agent a request means rather than assuming it is you: what users said and the agent answered, without thinking, tool calls, or tool results. Like the chat, it reads from the agent's newest compaction or clear on, with the compaction's summary where it was made. Pass the returned `before` to read further back; it is null at the newest compaction or clear, or the conversation's start. To read a prompt's answer, use `pi.getPrompt`. Pass `subagent` to read one of the agent's subagents instead.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.pi.read],
    input: messagesListInputSchema,
    output: piAgentMessagePageSchema,
  },
  "pi.agent.history": {
    description:
      "Read a page of a started agent's whole conversation, compactions and clears included, as Pi Durable's entries with thinking, tool calls, and tool results: an entry ID range in one order, newest first by default. `pi.agent.watch`'s view holds only the newest entries; a chat loads the rest with this, as Pi Durable's `ConversationTranscript` asks its loader. Read further from the last entry's ID while `more` is true. To read what was said since the newest compaction, use `pi.agent.messages`. Pass `subagent` to read one of the agent's subagents instead.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.pi.read],
    input: historyInputSchema,
    output: piAgentHistoryPageSchema,
  },
  "pi.agent.activity": {
    description:
      "What a started agent's conversation, or one of its subagents', does with its tools, by the agent's name: each tool it ran, oldest first, including those still running, and for each codemode run the calls it made, such as the skills it loaded, the files it read, and the integration actions it ran. Like the chat, it reads from the agent's newest compaction or clear on. Pass `subagent` to read a subagent, by the request ID that started it.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.pi.read],
    input: activityInputSchema,
    output: piAgentActivitySchema,
  },
  "pi.agent.reload": {
    description:
      "Reload the skills an agent is offered, by the agent's name: read the frontmatter of every SKILL.md under /static/skills, the skills folders of /workspace, and the folders its definition names, and offer those from its next turn. Until then a new or edited skill is not offered, though an edited one's body is read as it is now. Returns the skills it offers and the files it could not read.",
    hints: ACTION_HINTS.ensures,
    permissions: [BACKOFFICE_PERMISSION.pi.read, BACKOFFICE_PERMISSION.pi.modify],
    input: agentInputSchema,
    output: piAgentSkillReloadSchema,
  },
  "pi.agent.skills": {
    description:
      "List the skills an agent finds as the files are now, by the agent's name: every SKILL.md under /static/skills, the skills folders of /workspace, and the folders its definition names, each with where it was found and whether it is offered, disabled by the definition's `disabledSkills`, hidden, or replaced by a skill of the same name. The agent sees changes from its next reload. Lists only for a caller who may read files.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.pi.read, BACKOFFICE_PERMISSION.upload.read],
    input: agentInputSchema,
    output: piAgentSkillListingSchema,
  },
  "pi.agent.watchTicket": {
    description:
      "A ticket that opens the `pi.agent.watch` WebSocket for one agent, with your permissions, as the `ticket` query parameter instead of a bearer credential: for an app's browser, which cannot send WebSocket headers. Connect within a minute; the socket stays open after the ticket expires, and reconnecting needs a new one. An app's ticket opens the socket only from its registered origins.",
    hints: ACTION_HINTS.adds,
    permissions: [BACKOFFICE_PERMISSION.pi.read],
    input: agentInputSchema,
    output: piAgentWatchTicketSchema,
  },
  "pi.agent.export": {
    description:
      "Write a started agent's conversation to a JSONL file, by the agent's name; call `pi.listAgents` to find the agent a request means rather than assuming it is you. The file holds a header line, then the durable entries oldest first, including thinking, tool calls, and tool results. Like the chat, it holds the entries from the agent's newest compaction or clear on, with that compaction or clear; pass `history` for every entry.",
    hints: ACTION_HINTS.replaces,
    permissions: [BACKOFFICE_PERMISSION.pi.read, BACKOFFICE_PERMISSION.upload.modify],
    input: exportInputSchema,
    output: z.lazy(() =>
      z.object({ path: z.string(), entryCount: z.number().int().nonnegative() }),
    ),
  },
  "pi.agent.archiveSubagents": {
    description:
      "Transcribe each of an agent's subagents that ended, by the agent's name: for subagents that ended before the agent transcribed its subagents itself, which it does for each one that ends from then on. Each subagent's prose is written to /workspace/agents/<agent>/subagents/<requestId>.md, by the request ID that started it, continuing in <requestId>.2.md and on past 1.9 MB: what it was asked and answered, with the input of each tool it called and what failed, after frontmatter naming its request ID, who asked, and how it ended. A file that exists is left as it is, so edits are kept. Its durable entries, including thinking, tool calls, and tool results, are stored as JSONL blobs at agents/<agent>/subagents/<requestId>.jsonl, continuing in <requestId>.2.jsonl and on past 8 MiB, after a header line with the same; a rerun stores the same bytes again. Subagents a stop ended before their prompt said nothing and are left out. Returns each subagent it transcribed with its files' paths and its blobs' keys.",
    hints: ACTION_HINTS.ensures,
    permissions: [BACKOFFICE_PERMISSION.pi.read, BACKOFFICE_PERMISSION.upload.modify],
    input: agentInputSchema,
    output: piArchivedSubagentsSchema,
  },
  "pi.prompt.submit": {
    description:
      "Durably queue a prompt for an agent, or steer its running turn, and return a receipt saying which. A request ID still queued is not queued twice. The prompt's outcome is recorded as a pi turn.completed, turn.failed, turn.aborted, or queue.dropped event, each with the request ID in its subject. With `subagent`, the prompt runs in a new conversation of the agent instead of its own, and ends with it. With `notifyWhenDone`, that event is also delivered to the calling agent as a notification; read the answer with `pi.getPrompt` in the prompted agent's scope. The turn runs with the caller's current permissions, narrowed by the agent's definition. Usage belongs to the agent scope's root owner, independently of the caller or their active organization.",
    hints: reachingOutside(ACTION_HINTS.changes),
    permissions: [BACKOFFICE_PERMISSION.pi.modify],
    input: promptSubmitInputSchema,
    output: piPromptReceiptOutputSchema,
  },
  "pi.prompt.get": {
    description:
      "Where a prompt submitted with a request ID stands: queued, running, completed with the answer's text, or failed with the reason it will not be answered. Null when the agent never received the request. A subagent's prompt is found by its request ID too.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.pi.read],
    input: z.lazy(() => agentInputSchema._zod.innerType.extend({ requestId: piRequestIdSchema })),
    output: z.lazy(() => piPromptStatusSchema.nullable()),
  },
  "pi.agent.stop": {
    description:
      'Stop an agent: abort its running turn and background work, and pause its queue. Queued and new prompts wait until `pi.agent.resume`, or a prompt submitted with `whenPaused: "resume"`, resumes it.',
    hints: ACTION_HINTS.replaces,
    permissions: [BACKOFFICE_PERMISSION.pi.modify],
    input: agentInputSchema,
    output: z.lazy(() => z.object({ stopped: z.literal(true) })),
  },
  "pi.agent.resume": {
    description:
      "Resume an agent someone stopped: its paused queue starts again with its oldest prompt, and its waiting subagents start.",
    hints: reachingOutside(ACTION_HINTS.replaces),
    permissions: [BACKOFFICE_PERMISSION.pi.modify],
    input: agentInputSchema,
    output: z.lazy(() => z.object({ resumed: z.literal(true) })),
  },
  "pi.agent.backfillEvents": {
    description:
      "Record the scope's defined agents as pi agent.* events, for agents defined before those events were recorded, so views and routes built on the events see every agent. For each agent the events record missing, deleted, or with a different definition, it records agent.created or agent.updated with the current definition, and for each agent they record that is no longer defined, agent.deleted. Routes on those events run for each new event. A rerun records nothing new. Built-in agents are left out: they are defined in every scope. Returns the events it recorded.",
    hints: ACTION_HINTS.ensures,
    permissions: [BACKOFFICE_PERMISSION.pi.manage],
    input: z.lazy(() => z.strictObject({})),
    output: z.lazy(() =>
      z.object({
        agents: z.array(
          z.object({
            agentName: piAgentNameSchema,
            eventType: z.enum(["agent.created", "agent.updated", "agent.deleted"]),
          }),
        ),
      }),
    ),
  },
} satisfies Record<string, BackofficeApiOperation>;
