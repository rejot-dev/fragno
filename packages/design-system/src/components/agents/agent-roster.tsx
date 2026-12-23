import type { ReactNode } from "react";
import { Link } from "react-router";

import { AgentFace } from "../brand/agent-face";
import { AssistantFace } from "../brand/assistant-face";
import { type AssistantTint } from "../brand/assistant-tint";
import { Button, ButtonLink } from "../controls/button";
import { SparkBars } from "../data/spark-bars";
import { CornerMark } from "../feedback/corner-mark";
import { Icon } from "../icon";
import { Surface } from "../layout/surface";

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
  /** Who keeps the agent, such as "Built in" or "Installed by package bookkeeping". */
  maintainer: string;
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
  profileTo,
}: {
  agent: AgentRosterAgent;
  tint: AssistantTint | null;
  /** Opens the conversation with it beside the page. */
  onWrite: () => void;
  /** The assistant's page, with its profile: model, permissions, instructions, and skills. */
  profileTo: string;
}) {
  return (
    <Surface
      variant="panel"
      element="section"
      aria-label={agent.displayName}
      className="flex flex-col gap-space-300 p-space-150"
    >
      <div className="flex flex-col gap-space-200 sm:flex-row sm:items-center sm:gap-space-300">
        <MarkedIcon status={agent.status}>
          {tint === null ? (
            <AgentFace size="peel" motion="lively" />
          ) : (
            <AssistantFace tint={tint} size="peel" motion="lively" />
          )}
        </MarkedIcon>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-space-150 gap-y-space-050">
            <h2 className="text-lg font-semibold tracking-[-0.01em] text-[var(--bo-fg)]">
              {agent.displayName}
            </h2>
            <span className="text-xs text-[var(--bo-muted-2)]">{agent.maintainer}</span>
          </div>
          <p className="mt-space-050 max-w-2xl text-sm leading-6 text-pretty text-[var(--bo-muted)]">
            {agent.description}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-space-100">
          <ButtonLink
            variant="ghost"
            to={profileTo}
            className="px-space-150 text-[var(--bo-muted)]"
          >
            <Icon name="user" className="size-4" />
            Profile
          </ButtonLink>
          <Button variant="secondary" onClick={onWrite} className="px-space-200">
            <Icon name="message-square" className="size-4" />
            Write to the assistant
          </Button>
        </div>
      </div>
      <AgentRosterPulse
        agent={agent}
        className="border-t border-[color:var(--bo-border)] pt-space-150"
      />
    </Surface>
  );
}

/** A group of agents, such as a category, as cards that each open the agent's page. */
export function AgentRosterGroup({
  title,
  agents,
}: {
  title: string;
  agents: readonly (AgentRosterAgent & { to: string })[];
}) {
  return (
    <section aria-label={title}>
      <header className="flex items-baseline gap-space-100 border-b border-[color:var(--bo-border)] pb-space-100">
        <h3 className="text-sm font-semibold text-[var(--bo-fg)]">{title}</h3>
        <span className="text-sm text-[var(--bo-muted-2)] tabular-nums">{agents.length}</span>
      </header>
      <ul className="mt-space-200 grid gap-cards sm:grid-cols-2 xl:grid-cols-3">
        {agents.map((agent) => (
          <li key={agent.agentName}>
            <AgentRosterCard agent={agent} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function AgentRosterCard({ agent }: { agent: AgentRosterAgent & { to: string } }) {
  return (
    // The name's link covers the card, so the whole card opens the agent.
    <Surface
      variant="panel"
      element="article"
      className="group relative flex h-full flex-col gap-space-200 p-space-150 transition-[background-color] duration-150 ease-out hover:bg-[var(--bo-panel-2)]"
    >
      <div className="flex min-w-0 items-center gap-space-150">
        <MarkedIcon status={agent.status}>
          <AgentFace size="bar" motion="lively" />
        </MarkedIcon>
        <div className="min-w-0">
          <h4 className="truncate text-sm font-semibold text-[var(--bo-fg)]">
            <Link
              to={agent.to}
              className="outline-none after:absolute after:inset-0 after:rounded-[4px] focus-visible:after:ring-2 focus-visible:after:ring-[color:var(--bo-accent)]/30"
            >
              {agent.displayName}
            </Link>
          </h4>
          <p className="truncate text-xs text-[var(--bo-muted-2)]">{agent.maintainer}</p>
        </div>
      </div>
      <p className="line-clamp-3 text-sm leading-6 text-pretty text-[var(--bo-muted)]">
        {agent.description}
      </p>
      <AgentRosterPulse
        agent={agent}
        className="mt-auto border-t border-[color:var(--bo-border)] pt-space-150"
      />
    </Surface>
  );
}

/**
 * The footer of the assistant's panel and of each card: what the agent is doing, or did last, and
 * what waits in its queue, with its turns over the last day at the other end.
 */
// Its content sits as far from the card's bottom edge as from the rule above it, so the footer
// reads as a strip of its own; callers pad the card's bottom by the footer's pt-space-150.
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
 * The agent's icon with what it is doing marked on its top-right corner, as the integrations mark
 * theirs, and named for screen readers, who hear it change.
 */
function MarkedIcon({ status, children }: { status: AgentRosterStatus; children: ReactNode }) {
  return (
    <span className="relative flex shrink-0">
      {children}
      {status === "idle" ? null : (
        <CornerMark kind={status === "answering" ? "active" : "attention"} />
      )}
      <span role="status" className="sr-only">
        {status === "idle" ? "" : STATUS_LABELS[status]}
      </span>
    </span>
  );
}
