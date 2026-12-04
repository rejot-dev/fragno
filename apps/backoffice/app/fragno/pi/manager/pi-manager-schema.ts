import type { AutomationSteward } from "@fragno-dev/backoffice-api/v0/automation";
import type {
  PiAgentConfig,
  PiAgentDefinition,
  PiAgentSkill,
  PiThinkingLevel,
} from "@fragno-dev/backoffice-api/v0/pi";
import type { PiAgentNotification } from "@fragno-dev/backoffice-api/v0/pi-conversation/notification-entry";
import { column, idColumn, schema, type Column } from "@fragno-dev/db/schema";

import type { PiAgentModelChoice, PiAgentTurn } from "@/fragno/pi/agent/pi-agent-contract";

const jsonColumn = <T>() => column("json") as Column<"json", T, T>;

/** How install scripts labelled the agents they defined, before agents had stewards. */
type LegacyMarketplaceManagedBy = {
  kind: "marketplace";
  listingId: string;
  resourceKey: string;
  version: string;
};

/** Who asked for a queued item; the queue admits its turn when the item runs. */
export type PiAgentTurnProvenance = Pick<PiAgentTurn, "actors" | "scopeRestriction" | "allocation">;

/**
 * What a queued item asks the agent for. A prompt's model is the one its turn runs with, which
 * null leaves as the conversation's. A subagent is a prompt that runs in a new conversation of its
 * own, beside the agent's, so its model starts that conversation; its agent's conversation lists it by when
 * it was submitted, an ISO timestamp. A compaction never waits: the queue dispatches it when a turn
 * leaves the context past its threshold, or when someone requests one while the conversation is
 * free, with their instructions for its summary. The next turn waits until it settles.
 */
export type PiAgentQueueInput =
  | { type: "prompt"; content: string; model: PiAgentModelChoice | null }
  | {
      type: "subagent";
      content: string;
      model: PiAgentModelChoice | null;
      submittedAt: string;
      /** The tool call of the agent's own turn that asked for it; null when anyone else did. */
      askingToolCall: string | null;
    }
  | { type: "notification"; notification: PiAgentNotification }
  | { type: "compaction"; instructions: string | null };

/**
 * Where an item is in its agent's queue. Dispatched items are the turn Pi runs, several when it
 * handles notifications together, and each names that turn by its Pi request ID; a steered item
 * joined it under its own. Settled and dropped items stay, so a resent request ID is recognized and
 * never runs twice, and a settled one still names the turn that handled it.
 */
export type PiAgentQueueItemState =
  | { status: "queued" }
  | { status: "dispatched"; turn: PiAgentTurn; turnRequestId: string }
  | { status: "steered"; turn: PiAgentTurn }
  | { status: "settled"; turnRequestId: string }
  | { status: "dropped"; reason: string };

export const AGENT_QUEUE_STATUS_INDEX = "idx_agent_queue_item_agentName_status_position";
export const AGENT_QUEUE_REQUEST_INDEX = "idx_agent_queue_item_agentName_requestId";
export const AGENT_QUEUE_SUBAGENT_INDEX = "idx_agent_queue_item_agentName_subagent_position";

/**
 * A scope's agent definitions, keyed by agent name, the agents that have been provisioned, and
 * each agent's queue of work waiting for a turn. A provisioning outlives its definition, so a
 * deleted agent's conversation resumes if it returns.
 */
export const piAgentDirectorySchema = schema("pi_manager", (s) =>
  s
    .noOp("removed obsolete session addTable history")
    .noOp("removed obsolete session scopeRestriction alterTable history")
    .addTable("agent", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("billingOrganizationId", column("string").nullable())
        .addColumn(
          "createdAt",
          column("timestamp").defaultTo((b) => b.now()),
        ),
    )
    .addTable("agent_definition", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("description", column("text"))
        .addColumn("model", column("string").nullable())
        .addColumn("permissions", jsonColumn<string[]>())
        .addColumn("instructions", column("text"))
        .addColumn("managedBy", jsonColumn<LegacyMarketplaceManagedBy>().nullable()),
    )
    .noOp("removed agent queueRevision column; the agent row's version replaces it")
    .addTable("agent_queue_item", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("agentName", column("string"))
        // The agent row's version after the change that queued the item.
        .addColumn("position", column("integer"))
        .addColumn("requestId", column("string"))
        .addColumn("input", jsonColumn<PiAgentQueueInput>())
        .addColumn("provenance", jsonColumn<PiAgentTurnProvenance>())
        // Repeats the state's status, which the index needs as a column.
        .addColumn("status", column("string"))
        .addColumn("state", jsonColumn<PiAgentQueueItemState>())
        .createIndex(AGENT_QUEUE_STATUS_INDEX, ["agentName", "status", "position"])
        .createIndex(AGENT_QUEUE_REQUEST_INDEX, ["agentName", "requestId"], { unique: true }),
    )
    // Stopping an agent pauses its queue: nothing waiting is dispatched until it is resumed.
    .alterTable("agent", (t) => t.addColumn("paused", column("bool").defaultTo(false)))
    .alterTable("agent", (t) => t.dropColumn("billingOrganizationId"))
    // Null for definitions written before stewardship, which belong to members; writes set it.
    .alterTable("agent_definition", (t) =>
      t.addColumn("steward", jsonColumn<AutomationSteward>().nullable()),
    )
    // The agent whose turn sent a prompt and asked to hear how it ends; null asks for nothing.
    .alterTable("agent_queue_item", (t) =>
      t.addColumn("replyTo", jsonColumn<PiAgentConfig>().nullable()),
    )
    // Repeats whether the input is a subagent, which the index listing an agent's subagents needs
    // as a column.
    .alterTable("agent_queue_item", (t) =>
      t
        .addColumn("subagent", column("bool").defaultTo(false))
        .createIndex(AGENT_QUEUE_SUBAGENT_INDEX, ["agentName", "subagent", "position"]),
    )
    // Definitions written before they chose an effort ran at low.
    .alterTable("agent_definition", (t) =>
      t.addColumn("thinkingLevel", column("string").defaultTo("low")),
    )
    // Folders the agent loads skills from besides the defaults; null for definitions written
    // before agents named any.
    .alterTable("agent_definition", (t) => t.addColumn("skills", jsonColumn<string[]>().nullable()))
    // The skills each agent is offered, by agent name, as of its last reload. A built-in agent has
    // no definition row, so the cache is a table of its own.
    .addTable("agent_skills", (t) =>
      t.addColumn("id", idColumn()).addColumn("skills", jsonColumn<PiAgentSkill[]>()),
    )
    // Built-in skills the agent is not offered; null for definitions written before agents could
    // disable any. A null category makes the agent an assistant, as every agent was before.
    .alterTable("agent_definition", (t) =>
      t
        .addColumn("disabledSkills", jsonColumn<string[]>().nullable())
        .addColumn("category", column("string").nullable()),
    ),
);

export type AgentDefinitionRow = {
  id: { valueOf(): string };
  description: string;
  model: string | null;
  thinkingLevel: string;
  permissions: string[];
  instructions: string;
  skills: string[] | null;
  disabledSkills: string[] | null;
  category: string | null;
  managedBy: LegacyMarketplaceManagedBy | null;
  steward: AutomationSteward | null;
};

export function definitionFromRow(row: AgentDefinitionRow): PiAgentDefinition {
  return {
    agentName: row.id.valueOf(),
    description: row.description,
    model: row.model,
    // Written only from validated definitions.
    thinkingLevel: row.thinkingLevel as PiThinkingLevel,
    permissions: row.permissions,
    instructions: row.instructions,
    skills: row.skills ?? [],
    disabledSkills: row.disabledSkills ?? [],
    category: row.category,
    steward: row.steward ?? { kind: "members" },
  };
}

/** The listing whose pre-stewardship install script labelled this agent, if one did. */
export function legacyMarketplaceAgentListingId(row: AgentDefinitionRow): string | null {
  return row.steward === null ? (row.managedBy?.listingId ?? null) : null;
}
