import type { PiAgentDefinition } from "@fragno-dev/backoffice-api/v0/pi";
import { useMarkdownText } from "@fragno-private/backoffice-ui/markdown-text";
import { AgentProfile } from "@fragno-private/design-system/agents/agent-profile";
import { AgentSkillList } from "@fragno-private/design-system/agents/agent-skill-list";
import {
  ChatColumn,
  ChatThread,
  ChatViewport,
} from "@fragno-private/design-system/agents/chat-thread";
import { PaneMessage, PaneSpinner } from "@fragno-private/design-system/feedback/pane-message";
import { useEffect, useState } from "react";

import { piDefinedAgentModel } from "@/fragno/pi/agent/agent-definitions";
import type { PiAvailableModel } from "@/fragno/pi/agent/pi-agent-contract";
import { formatPiAgentName } from "@/fragno/pi/agent/pi-agent-name";
import { describePiAgentSteward } from "@/routes/backoffice/agents/agent-labels";
import type { PiAgentSkillsLookup } from "@/routes/backoffice/agents/agent-profile.server";
import type { PiAgentDirectoryState } from "@/routes/backoffice/agents/agent-types";

/**
 * The agent's config in the drawer, in place of its conversation. They follow its definition in
 * the synchronized directory, so a change the assistant makes shows as it lands; only its skills
 * are read from the server, which reads files.
 */
export function AgentDrawerConfig({
  directory,
  agentName,
  agentPath,
  availableModelOptions,
}: {
  directory: PiAgentDirectoryState;
  agentName: string;
  agentPath: string;
  /** Null until the drawer has read them. */
  availableModelOptions: readonly PiAvailableModel[] | null;
}) {
  const MarkdownText = useMarkdownText();
  const agent =
    directory.status === "ready"
      ? (directory.agents.find((listing) => listing.agentName === agentName)?.definition ?? null)
      : null;

  if (directory.status !== "ready" || agent === null) {
    return directory.status === "loading" ? (
      <PaneSpinner label="Synchronizing agents" />
    ) : (
      <PaneMessage tone="failed">
        {directory.status === "unavailable"
          ? directory.message
          : `${formatPiAgentName(agentName)} is not an agent in this scope.`}
      </PaneMessage>
    );
  }
  const builtIn = agent.steward.kind === "backoffice";
  return (
    // In the chat's container, so switching between the two keeps the column in place.
    <ChatThread>
      <ChatViewport>
        <ChatColumn>
          <AgentProfile
            displayName={formatPiAgentName(agent.agentName)}
            description={agent.description}
            category={agent.category}
            maintainer={describePiAgentSteward(agent.steward)}
            model={
              builtIn || availableModelOptions === null
                ? "Chosen with each message"
                : piAgentModel(agent, availableModelOptions)
            }
            reasoning={
              builtIn
                ? "Chosen with each message"
                : agent.thinkingLevel[0].toUpperCase() + agent.thinkingLevel.slice(1)
            }
            permissions={agent.permissions}
            instructions={
              agent.instructions.trim() === "" ? null : <MarkdownText text={agent.instructions} />
            }
            skills={<AgentSkills agentPath={agentPath} agent={agent} />}
          />
        </ChatColumn>
      </ChatViewport>
    </ChatThread>
  );
}

/** The skills the agent finds, or why they could not be listed. */
function AgentSkills({ agentPath, agent }: { agentPath: string; agent: PiAgentDefinition }) {
  const skills = useAgentSkills(agentPath, agent);
  if (skills.status === "loading") {
    return <p className="text-sm text-[var(--bo-muted)]">Listing skills…</p>;
  }
  if (skills.status === "failed") {
    return <p className="text-sm text-[var(--bo-muted)]">{skills.message}</p>;
  }
  if (!skills.lookup.listed) {
    return <p className="text-sm text-[var(--bo-muted)]">{skills.lookup.message}</p>;
  }
  return (
    <AgentSkillList skills={skills.lookup.skills.skills} problems={skills.lookup.skills.problems} />
  );
}

type AgentSkillsState =
  | { status: "loading" }
  | { status: "ready"; lookup: PiAgentSkillsLookup }
  | { status: "failed"; message: string };

/**
 * The skills the agent finds, listed again when its synchronized definition changes which ones it
 * finds, as when the assistant disables one.
 */
function useAgentSkills(agentPath: string, agent: PiAgentDefinition): AgentSkillsState {
  const [state, setState] = useState<AgentSkillsState>({ status: "loading" });
  const selection = JSON.stringify([agent.skills, agent.disabledSkills]);
  useEffect(() => {
    let ignore = false;
    const controller = new AbortController();
    async function listSkills() {
      try {
        const response = await fetch(`${agentPath}/skills`, {
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Its skills could not be listed (status ${response.status}).`);
        }
        // This application-owned resource route returns its loader data unchanged.
        const lookup = await response.json<PiAgentSkillsLookup>();
        if (!ignore) {
          setState({ status: "ready", lookup });
        }
      } catch (cause) {
        if (!ignore) {
          setState({
            status: "failed",
            message: cause instanceof Error ? cause.message : String(cause),
          });
        }
      }
    }
    void listSkills();
    return () => {
      ignore = true;
      controller.abort();
    };
  }, [agentPath, selection]);
  return state;
}

/** The model a defined agent runs, by its label, or why it runs none. */
function piAgentModel(agent: PiAgentDefinition, availableModels: readonly PiAvailableModel[]) {
  const model = piDefinedAgentModel(agent, availableModels);
  if (model === null) {
    return `${agent.model ?? "No model"} (unavailable)`;
  }
  return agent.model === null ? `${model.label} (preferred)` : model.label;
}
