import type { ComponentProps } from "react";
import { Link } from "react-router";

import { AgentFace } from "../brand/agent-face";
import { AssistantFace, type AssistantTint } from "../brand/assistant-face";
import { Button } from "../controls/button";
import { SparkBars } from "../data/spark-bars";
import { Icon } from "../icon";
import { CATALOG_CARD_FOCUS, CATALOG_CARD_RESTING, CardCatalogGroup } from "../layout/card-catalog";

export type AgentRosterStatus = "answering" | "stopped" | "idle";

const STATUS_LABELS: Record<Exclude<AgentRosterStatus, "idle">, string> = {
  answering: "Answering",
  stopped: "Stopped",
};

/** One agent as the overview shows it. */
export type AgentRosterAgent = {
  agentName: string;
  /** The name people read, such as "Code Reviewer". */
  displayName: string;
  description: string;
  /**
   * The package that installed the agent, such as "bookkeeping", which keeps it and changes it when
   * installed again; null for one the workspace's members keep, or one built in, which its group
   * already says.
   */
  packageName: string | null;
  /** What it is doing now, marked on the corner of its icon; idle marks nothing. */
  status: AgentRosterStatus;
  /** What waits in its queue, such as "2 queued"; null when nothing waits. */
  queue: string | null;
  /** What it is doing or did last, such as "Answering" or "Answered 5 minutes ago". */
  activity: string;
  /** Turns it ended per hour over the last day; null when it ended none. */
  turns: { perBucket: readonly number[]; total: number } | null;
};

/**
 * The assistant, the one agent people write to, above the agents it hands work to. Its face and
 * the button to write to it make it the overview's first stop: a person's own assistant's round
 * face in its `tint`, or, for a workspace's agent, the agents' square one.
 */
export function AgentRosterAssistant({
  agent,
  tint,
  onWrite,
}: {
  agent: AgentRosterAgent;
  tint: AssistantTint | null;
  /** Opens the conversation with it beside the page. */
  onWrite: () => void;
}) {
  return (
    // Flat on the page, as the agents' cards are at rest; its padding keeps its face and name in
    // line with theirs. Set apart from the groups below as the integrations' Configured group is,
    // by a divider midway between it and the first group's heading.
    <section
      aria-label={agent.displayName}
      className="mb-space-150 flex flex-col gap-space-200 border-b border-[color:var(--bo-border)] p-space-150 pb-space-300 sm:flex-row sm:items-start sm:gap-space-300"
    >
      <AgentStatusFace status={agent.status} tint={tint} />
      <div className="min-w-0 flex-1">
        <h2 className="text-lg font-semibold tracking-[-0.01em] text-[var(--bo-fg)]">
          {agent.displayName}
        </h2>
        <p className="mt-space-050 max-w-2xl text-sm leading-6 text-pretty text-[var(--bo-muted)]">
          {agent.description}
        </p>
        {/* In the text column, under the description, as on the agents' cards. */}
        <AgentRosterPulse agent={agent} className="mt-space-150" />
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-space-100">
        <Button variant="secondary" onClick={onWrite} className="px-space-200">
          <Icon name="message-square" className="size-4" />
          Write to the assistant
        </Button>
      </div>
    </section>
  );
}

/**
 * A group of agents, such as a category, as cards that each open the agent's page, in a
 * `CardCatalogList` as the integrations catalog lists its groups.
 */
export function AgentRosterGroup({
  title,
  agents,
}: {
  title: string;
  agents: readonly (AgentRosterAgent & { to: string })[];
}) {
  return (
    <CardCatalogGroup id={title} label={title} setApart={false} divided={false}>
      {agents.map((agent) => (
        <AgentRosterCard key={agent.agentName} agent={agent} />
      ))}
    </CardCatalogGroup>
  );
}

/**
 * An agent's card, drawn as an integration's: one link, its face beside its name and description,
 * with what it is doing below them.
 */
function AgentRosterCard({ agent }: { agent: AgentRosterAgent & { to: string } }) {
  return (
    <Link
      to={agent.to}
      className={`flex min-h-20 items-start gap-space-150 rounded-[4px] border px-space-150 py-space-150 transition-[border-color,background-color,box-shadow] duration-150 ease-out ${CATALOG_CARD_RESTING} ${CATALOG_CARD_FOCUS}`}
    >
      <AgentCardFace status={agent.status} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-space-100">
          {/* truncate clips to the line box, and the brand font's tall ascent sets its glyphs low
              in it, so text-sm's 20px line would cut off descenders. */}
          <span className="truncate text-sm leading-6 font-semibold text-[var(--bo-fg)]">
            {agent.displayName}
          </span>
          {/* Shrinks far faster than the name, so a long package name is cut off, not the agent's. */}
          {agent.packageName === null ? null : (
            <span className="min-w-0 shrink-[100] truncate text-xs text-[var(--bo-muted-2)]">
              From {agent.packageName}
            </span>
          )}
        </div>
        <p className="mt-space-050 line-clamp-2 text-xs leading-5 text-pretty text-[var(--bo-muted)]">
          {agent.description}
        </p>
        <AgentRosterPulse agent={agent} className="mt-space-100" />
      </div>
    </Link>
  );
}

/**
 * What the agent is doing, or did last, and what waits in its queue, with its turns over the last
 * day at the other end: the last line of the assistant's block, and of each card's text.
 */
function AgentRosterPulse({ agent, className }: { agent: AgentRosterAgent; className: string }) {
  return (
    <div
      className={`flex min-w-0 flex-wrap items-center justify-between gap-x-space-150 gap-y-space-050 text-xs ${className}`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-space-150 gap-y-space-050">
        <span title={agent.activity} className="min-w-0 truncate text-[var(--bo-muted)]">
          {agent.activity}
        </span>
        {agent.queue === null ? null : (
          <span className="shrink-0 text-[var(--bo-muted)] tabular-nums">{agent.queue}</span>
        )}
      </div>
      {agent.turns === null ? null : (
        <span
          className="flex shrink-0 items-center gap-space-100 text-[var(--bo-muted-2)] tabular-nums"
          title={`${agent.turns.total} ${agent.turns.total === 1 ? "turn" : "turns"} in the last 24 hours`}
        >
          <SparkBars
            values={agent.turns.perBucket}
            ariaLabel={`${agent.displayName}: ${agent.turns.total} turns in the last 24 hours`}
          />
          {agent.turns.total}
        </span>
      )}
    </div>
  );
}

/**
 * The assistant's face, moving as it is doing: thinking while it answers, resting once someone
 * stopped it. A person's own assistant's face is round, in its `tint`; null draws the agents' square
 * one.
 */
function AgentStatusFace({
  status,
  tint,
}: {
  status: AgentRosterStatus;
  tint: AssistantTint | null;
}) {
  const motion = FACE_MOTIONS[status];
  return (
    <span className="relative flex shrink-0">
      {tint === null ? (
        <AgentFace size="peel" motion={motion} />
      ) : (
        <AssistantFace tint={tint} size="peel" motion={motion} />
      )}
      <StatusLabel status={status} />
    </span>
  );
}

/**
 * An agent card's face, moving as the assistant's does, as large as the tile an integration's logo
 * sits in, without the tile.
 */
function AgentCardFace({ status }: { status: AgentRosterStatus }) {
  return (
    <span className="relative flex shrink-0">
      <AgentFace size="catalog" motion={FACE_MOTIONS[status]} />
      <StatusLabel status={status} />
    </span>
  );
}

/** What the agent is doing, for screen readers, who hear it change; nothing while it is idle. */
function StatusLabel({ status }: { status: AgentRosterStatus }) {
  return (
    <span role="status" className="sr-only">
      {status === "idle" ? "" : STATUS_LABELS[status]}
    </span>
  );
}

const FACE_MOTIONS = {
  answering: "thinking",
  stopped: "resting",
  idle: "lively",
} as const satisfies Record<AgentRosterStatus, ComponentProps<typeof AgentFace>["motion"]>;
