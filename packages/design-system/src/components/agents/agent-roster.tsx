import type { ReactNode } from "react";
import { Link } from "react-router";

import { AgentFace } from "../brand/agent-face";
import { Button, ButtonLink } from "../controls/button";
import { SparkBars } from "../data/spark-bars";
import { Icon } from "../icon";
import { AgentMonogram } from "./agent-monogram";

/** One agent as the overview shows it. */
export type AgentRosterAgent = {
  agentName: string;
  /** The name people read, such as "Code Reviewer". */
  displayName: string;
  description: string;
  /** Who keeps the agent, such as "Built in" or "Installed by package bookkeeping". */
  maintainer: string;
  /** Status lights, such as Answering or 2 queued; null when the agent is idle. */
  status: ReactNode;
  /** What it did last, such as "Answered 5 minutes ago", shown while it is idle. */
  activity: string;
  /** Turns it ended per hour over the last day; null when it ended none. */
  turns: { perBucket: readonly number[]; total: number } | null;
};

/**
 * The assistant, the one agent people write to, above the agents it hands work to. Its face and
 * the button to write to it make it the overview's first stop.
 */
export function AgentRosterAssistant({
  agent,
  write,
  profileTo,
}: {
  agent: AgentRosterAgent;
  /**
   * Where to write to it: the conversation beside the page, or the assistant's page, for one that
   * is not the reader's own.
   */
  write: { kind: "beside"; onOpen: () => void } | { kind: "page"; to: string };
  /** The assistant's page, with its profile: model, permissions, instructions, and skills. */
  profileTo: string;
}) {
  return (
    <section
      aria-label={agent.displayName}
      className="bo-panel-surface flex flex-col gap-space-200 rounded-[8px] bg-[var(--bo-panel)] p-space-300 sm:flex-row sm:items-center sm:gap-space-300"
    >
      <AgentFace size="peel" motion="lively" />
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
        <AgentRosterPulse agent={agent} layout="inline" className="mt-space-150" />
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-space-100">
        <ButtonLink variant="ghost" to={profileTo} className="px-space-150 text-[var(--bo-muted)]">
          <Icon name="user" className="size-4" />
          Profile
        </ButtonLink>
        {write.kind === "beside" ? (
          <Button
            variant="secondary"
            onClick={write.onOpen}
            className="border border-[color:var(--bo-border)] px-space-200"
          >
            <Icon name="message-square" className="size-4" />
            Write to the assistant
          </Button>
        ) : (
          <ButtonLink
            variant="secondary"
            to={write.to}
            className="border border-[color:var(--bo-border)] px-space-200"
          >
            <Icon name="message-square" className="size-4" />
            Write to the assistant
          </ButtonLink>
        )}
      </div>
    </section>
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
      <ul className="mt-space-200 grid gap-space-200 sm:grid-cols-2 xl:grid-cols-3">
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
    <article className="bo-panel-surface group relative flex h-full flex-col gap-space-150 rounded-[8px] bg-[var(--bo-panel)] p-space-200 transition-[background-color] duration-150 ease-out hover:bg-[var(--bo-panel-2)]">
      <div className="flex min-w-0 items-center gap-space-150">
        <AgentMonogram agentName={agent.agentName} displayName={agent.displayName} size="card" />
        <div className="min-w-0">
          <h4 className="truncate text-sm font-semibold text-[var(--bo-fg)]">
            <Link
              to={agent.to}
              className="outline-none after:absolute after:inset-0 after:rounded-[8px] focus-visible:after:ring-2 focus-visible:after:ring-[color:var(--bo-accent)]/30"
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
        layout="spread"
        className="mt-auto border-t border-[color:var(--bo-border)] pt-space-150"
      />
    </article>
  );
}

/**
 * What the agent is doing, or did last, beside its turns over the last day: `spread` across a
 * card's footer, or `inline` after the assistant's description.
 */
function AgentRosterPulse({
  agent,
  layout,
  className,
}: {
  agent: AgentRosterAgent;
  layout: "spread" | "inline";
  className: string;
}) {
  return (
    <div
      className={`flex min-w-0 flex-wrap items-center gap-x-space-150 gap-y-space-050 text-xs ${layout === "spread" ? "justify-between" : ""} ${className}`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-space-150 gap-y-space-050">
        {agent.status ?? (
          <span title={agent.activity} className="min-w-0 truncate text-[var(--bo-muted)]">
            {agent.activity}
          </span>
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
