import {
  AgentRosterAssistant,
  AgentRosterGroup,
  type AgentRosterAgent,
} from "@leyway/design-system/agents/agent-roster";
import { EmptyState } from "@leyway/design-system/feedback/empty-state";
import { PaneSpinner } from "@leyway/design-system/feedback/pane-message";
import { BackofficeSystemState } from "@leyway/design-system/feedback/system-state";
import { CardCatalogList } from "@leyway/design-system/layout/card-catalog";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";

import { isBackofficeObjectAvailableInContext } from "@/backoffice-runtime/object-registry";
import {
  backofficeRouteScopeFromResolvedScope,
  backofficeRuntimeScopeFromResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { useWriteToScopeAssistant } from "@/components/backoffice/open-agent-drawer";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { SECTION_ICONS } from "@/components/backoffice/section-icons";
import { isPiAssistant } from "@/fragno/pi/agent/agent-definitions";
import { piAgentDisplayName } from "@/fragno/pi/agent/pi-agent-name";
import { piAgentTint } from "@/fragno/pi/agent/pi-agent-tint";
import { requireScopeSelection } from "@/layouts/backoffice-shell-request.server";

import { shouldRevalidateWithinScope } from "../scope-revalidation";
import type { Route } from "./+types/agents";
import { describePiAgentActivity, piAgentQueueStatus, type PiAgentListing } from "./agent-activity";
import { usePiAgentDirectory } from "./agent-directory";
import { piAgentPath } from "./path";

export function loader({ context }: Route.LoaderArgs) {
  const selectedScope = requireScopeSelection(context);
  return {
    selectedScope,
    // Some workspaces, such as an installed app's, have no agents.
    hasAgents: isBackofficeObjectAvailableInContext(
      "PI_MANAGER",
      backofficeRuntimeScopeFromResolvedScope(selectedScope),
    ),
  };
}

/** The agents come from the replica, so navigating within the scope reads nothing. */
export const shouldRevalidate = shouldRevalidateWithinScope;

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Agents · ${loaderData?.selectedScope.label ?? "scope"}` }];
}

export default function BackofficeAgents({ loaderData }: Route.ComponentProps) {
  const { selectedScope, hasAgents } = loaderData;
  // The page fills the window and the roster scrolls inside it, under group headings that stick to
  // its top, as the integrations catalog does.
  return (
    <div className="flex h-[var(--bo-page-height)] min-h-0 flex-col overflow-hidden">
      <h1 className="sr-only">Agents for {selectedScope.label}</h1>
      <BackofficeTabHeader
        trail={[]}
        items={[{ id: "agents", label: "Agents", icon: SECTION_ICONS.agents, siblings: null }]}
        ariaLabel="Breadcrumb"
        trailing={null}
        options={null}
      />
      <div className={`${backofficePageBodyClassName} flex min-h-0 flex-1 flex-col`}>
        {hasAgents ? (
          <AgentDirectory selectedScope={selectedScope} />
        ) : (
          <BackofficeSystemState
            tone="empty"
            title="This workspace has no agents."
            description="Switch to an organization, a project, or your own workspace to talk to its agents."
          />
        )}
      </div>
    </div>
  );
}

function AgentDirectory({ selectedScope }: { selectedScope: BackofficeScopeSelection }) {
  const directory = usePiAgentDirectory();
  if (directory.status === "loading") {
    return <PaneSpinner label="Synchronizing agents" />;
  }
  if (directory.status === "unavailable") {
    return (
      <BackofficeSystemState
        tone="error"
        label="Unavailable"
        title="Agents could not be synchronized."
        description={directory.message}
      />
    );
  }
  return (
    <AgentRoster agents={directory.agents} now={directory.now} selectedScope={selectedScope} />
  );
}

/**
 * In the person's own personal scope, their assistant first, which they write to in the drawer;
 * then the agents it hands work to: those Backoffice builds in, each category by name, and the
 * agents without one last. Every other scope's main agent is one of its built-in agents.
 */
function AgentRoster({
  agents,
  now,
  selectedScope,
}: {
  agents: readonly PiAgentListing[];
  now: number;
  selectedScope: BackofficeScopeSelection;
}) {
  // Only the person's own personal scope has their assistant, which the drawer opens.
  const writeToAssistant = useWriteToScopeAssistant(selectedScope);
  const personalScope = writeToAssistant !== null;
  const routeScope = backofficeRouteScopeFromResolvedScope(selectedScope);
  const assistant = personalScope ? (agents.find((agent) => isPiAssistant(agent)) ?? null) : null;
  const builtIn: (AgentRosterAgent & { to: string })[] = [];
  const categories = new Map<string, (AgentRosterAgent & { to: string })[]>();
  const uncategorized: (AgentRosterAgent & { to: string })[] = [];
  for (const agent of agents) {
    if (personalScope && isPiAssistant(agent)) {
      continue;
    }
    const card = {
      ...rosterAgent(agent, personalScope, now),
      to: piAgentPath(routeScope, agent.agentName),
    };
    const { category, steward } = agent.definition;
    if (steward.kind === "backoffice") {
      builtIn.push(card);
    } else if (category === null) {
      uncategorized.push(card);
    } else {
      categories.set(category, [...(categories.get(category) ?? []), card]);
    }
  }
  const groups = [...categories].sort(([left], [right]) => left.localeCompare(right));
  if (uncategorized.length > 0) {
    groups.push([groups.length === 0 ? "Agents" : "Other agents", uncategorized]);
  }
  if (builtIn.length > 0) {
    groups.unshift(["Built in", builtIn]);
  }
  return (
    <CardCatalogList ref={null}>
      {assistant === null || writeToAssistant === null ? null : (
        <AgentRosterAssistant
          agent={rosterAgent(assistant, personalScope, now)}
          tint={piAgentTint(assistant.agentName, selectedScope, personalScope)}
          onWrite={writeToAssistant}
        />
      )}
      {groups.length === 0 ? (
        <EmptyState
          title="No other agents yet."
          description="Ask the assistant to define one, or install one with a Marketplace package."
          action={null}
        />
      ) : (
        groups.map(([title, cards]) => (
          <AgentRosterGroup key={title} title={title} agents={cards} />
        ))
      )}
    </CardCatalogList>
  );
}

function rosterAgent(agent: PiAgentListing, personalScope: boolean, now: number): AgentRosterAgent {
  const turns = agent.turnsPerBucket.reduce((total, count) => total + count, 0);
  return {
    agentName: agent.agentName,
    displayName: piAgentDisplayName(agent.agentName, personalScope),
    description: agent.definition.description,
    packageName:
      agent.definition.steward.kind === "package" ? agent.definition.steward.listingId : null,
    status: agent.answering ? "answering" : agent.paused ? "stopped" : "idle",
    queue: piAgentQueueStatus(agent)?.label ?? null,
    activity: describePiAgentActivity(agent, now),
    turns: turns === 0 ? null : { perBucket: agent.turnsPerBucket, total: turns },
  };
}
