import { useMarkdownText } from "@fragno-private/backoffice-ui/markdown-text";
import { AgentProfile } from "@fragno-private/design-system/agents/agent-profile";
import { AgentSkillList } from "@fragno-private/design-system/agents/agent-skill-list";
import type { PiAgentDefinition } from "@leyway/api/v0/pi";
import { useEffect, useState } from "react";

import { piDefinedAgentModel } from "@/fragno/pi/agent/agent-definitions";
import type { PiAvailableModel } from "@/fragno/pi/agent/pi-agent-contract";
import type { PiAgentSkillsLookup } from "@/routes/backoffice/agents/agent-profile.server";

/**
 * The agent's profile beside its conversation on its page. It follows the definition in the
 * synchronized directory, so a change the assistant makes shows as it lands; only its skills are
 * read from the server, which reads files.
 */
export function AgentProfilePanel({
  agent,
  agentPath,
  availableModelOptions,
}: {
  agent: PiAgentDefinition;
  agentPath: string;
  /** Null until the page has read them. */
  availableModelOptions: readonly PiAvailableModel[] | null;
}) {
  const MarkdownText = useMarkdownText();
  const builtIn = agent.steward.kind === "backoffice";
  return (
    <AgentProfile
      description={agent.description}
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
