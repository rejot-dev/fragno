import {
  piAgentPermissionGrantRequirements,
  piThinkingLevelSchema,
  type PiAgentDefinition,
  type PiAgentSkill,
  type PiThinkingLevel,
} from "@leyway/api/v0/pi";
import type { BackofficePermissionRequirement } from "@leyway/api/v0/shared/permissions";

import type { PiAgentModelChoice, PiAgentTurn, PiAvailableModel } from "./pi-agent-contract";
import { MAIN_PI_AGENT_NAME } from "./pi-agent-name";

/** Defined by Backoffice in every scope; a scope cannot create, replace, or delete them. */
export const BUILT_IN_PI_AGENT_DEFINITIONS: readonly PiAgentDefinition[] = [
  {
    agentName: MAIN_PI_AGENT_NAME,
    description: "General-purpose agent for everything you can use in Leyway.",
    model: null,
    // Unused: the built-in agent runs the effort its prompts choose.
    thinkingLevel: "medium",
    permissions: ["*"],
    instructions: "",
    skills: [],
    disabledSkills: [],
    category: null,
    steward: { kind: "backoffice" },
  },
];

/**
 * Whether the agent is the scope's one assistant, the only agent people write to in Leyway. People
 * reach every other agent through agents and workflows, which call `pi.submitPrompt`.
 */
export function isPiAssistant(agent: Pick<PiAgentDefinition, "agentName">): boolean {
  return agent.agentName === MAIN_PI_AGENT_NAME;
}

export function builtInPiAgentDefinition(agentName: string): PiAgentDefinition | null {
  return BUILT_IN_PI_AGENT_DEFINITIONS.find((agent) => agent.agentName === agentName) ?? null;
}

type PiModelRef = Pick<PiAvailableModel, "provider" | "modelId">;

export function piAgentModelRef(model: PiModelRef): string {
  return `${model.provider}/${model.modelId}`;
}

/**
 * Models Backoffice replaced, by `provider/modelId`, and each one's successor. Choices are kept as
 * they were made, in definitions, queued prompts, and Pi's conversations, which keep their model
 * between turns; every reader runs the successor instead, so none has to be rewritten. A successor
 * supports the efforts its model did.
 */
const PI_MODEL_SUCCESSORS: Readonly<Record<string, PiModelRef>> = {
  "openai/gpt-6.1-sol": { provider: "openai", modelId: "gpt-6.2-sol" },
  // Claude moved to Bedrock, which runs it in the scope's jurisdiction.
  "anthropic/claude-opus-5-5": { provider: "amazon-bedrock", modelId: "anthropic.claude-opus-5-5" },
};

/** The model `model` stands for now: the last successor of one Backoffice replaced, else itself. */
export function piCurrentModel<T extends PiModelRef>(model: T): T {
  const successor = PI_MODEL_SUCCESSORS[piAgentModelRef(model)];
  return successor ? piCurrentModel({ ...model, ...successor }) : model;
}

/** A `provider/modelId` reference, as definitions name their model; model IDs may hold `/`. */
function piModelOfRef(ref: string): PiModelRef {
  const slash = ref.indexOf("/");
  return { provider: ref.slice(0, slash), modelId: ref.slice(slash + 1) };
}

/** The available model `model` stands for now (`piCurrentModel`), or null when it is not offered. */
export function findAvailableModel(
  model: PiModelRef,
  availableModels: readonly PiAvailableModel[],
): PiAvailableModel | null {
  const current = piAgentModelRef(piCurrentModel(model));
  return availableModels.find((available) => piAgentModelRef(available) === current) ?? null;
}

/**
 * The effort a model runs when asked for `requested`: that effort, or else the nearest one below it
 * the model supports, or else its lowest.
 */
export function piSupportedThinkingLevel(
  model: Pick<PiAvailableModel, "thinkingLevels">,
  requested: PiThinkingLevel,
): PiThinkingLevel {
  const levels = piThinkingLevelSchema._zod.innerType.options;
  const atMost = model.thinkingLevels.filter(
    (level) => levels.indexOf(level) <= levels.indexOf(requested),
  );
  return atMost[atMost.length - 1] ?? model.thinkingLevels[0];
}

/**
 * A new built-in agent conversation starts on Claude Sonnet 5.5 at medium, or on the first
 * available model where Bedrock is not configured.
 */
export function piBuiltInAgentDefaultModel(
  availableModels: readonly PiAvailableModel[],
): PiAgentModelChoice | null {
  const model =
    findAvailableModel(
      { provider: "amazon-bedrock", modelId: "anthropic.claude-sonnet-5-5" },
      availableModels,
    ) ?? availableModels[0];
  return model
    ? { provider: model.provider, modelId: model.modelId, thinkingLevel: "medium" }
    : null;
}

/**
 * The model a prompt's turn runs with. Only built-in agents choose per prompt, among the available
 * models and the efforts each supports. A prompt that does not choose keeps the conversation's
 * model, and the first one starts it on the default. A defined agent's definition names its model,
 * which admission reads.
 */
export function piPromptModel(
  definition: PiAgentDefinition,
  chosen: PiAgentModelChoice | null,
  provisioned: boolean,
  availableModels: readonly PiAvailableModel[],
):
  | { type: "model"; model: PiAgentModelChoice | null }
  | {
      type: "error";
      status: 400;
      code: "MODEL_NOT_CHOOSABLE" | "MODEL_UNAVAILABLE";
      message: string;
    } {
  const builtIn = definition.steward.kind === "backoffice";
  if (!chosen) {
    return {
      type: "model",
      model: builtIn && !provisioned ? piBuiltInAgentDefaultModel(availableModels) : null,
    };
  }
  if (!builtIn) {
    return {
      type: "error",
      status: 400,
      code: "MODEL_NOT_CHOOSABLE",
      message: `Pi agent '${definition.agentName}' runs the model its definition names.`,
    };
  }
  const model = findAvailableModel(chosen, availableModels);
  if (!model || !model.thinkingLevels.includes(chosen.thinkingLevel)) {
    return {
      type: "error",
      status: 400,
      code: "MODEL_UNAVAILABLE",
      message: model
        ? `${model.label} does not support reasoning effort ${chosen.thinkingLevel}.`
        : `Pi model ${piAgentModelRef(chosen)} is not available.`,
    };
  }
  return { type: "model", model: piCurrentModel(chosen) };
}

/** What a definition lets its agent do. Grants that no longer name a permission grant nothing. */
export function piAgentDefinitionPermissions(
  definition: Pick<PiAgentDefinition, "permissions">,
): BackofficePermissionRequirement[] {
  return [...new Set(definition.permissions.flatMap(piAgentPermissionGrantRequirements))];
}

/**
 * Whether a definition lets its agent open a skill. Reading one takes file access, so an agent
 * without it is offered none instead of a list it cannot follow.
 */
export function piAgentDefinitionReadsSkills(
  definition: Pick<PiAgentDefinition, "permissions">,
): boolean {
  return piAgentDefinitionPermissions(definition).some(
    ({ namespace, permission }) => namespace === "upload" && permission === "read",
  );
}

/**
 * The available model a defined agent runs: its definition's, or the first available one when it
 * names none, which is the preference order. Null when that model is not available.
 */
export function piDefinedAgentModel(
  definition: PiAgentDefinition,
  availableModels: readonly PiAvailableModel[],
): PiAvailableModel | null {
  return definition.model === null
    ? (availableModels[0] ?? null)
    : findAvailableModel(piModelOfRef(definition.model), availableModels);
}

/**
 * A built-in agent runs the model its prompt chose, which null leaves as the conversation's. A
 * defined agent runs its definition's.
 */
function resolvePiAgentModel(
  definition: PiAgentDefinition,
  chosen: PiAgentModelChoice | null,
  availableModels: readonly PiAvailableModel[],
): { type: "model"; model: PiAgentModelChoice | null } | { type: "unavailable" } {
  if (definition.steward.kind === "backoffice") {
    if (availableModels.length === 0 || (chosen && !findAvailableModel(chosen, availableModels))) {
      return { type: "unavailable" };
    }
    return { type: "model", model: chosen && piCurrentModel(chosen) };
  }
  const model = piDefinedAgentModel(definition, availableModels);
  return model
    ? {
        type: "model",
        model: {
          provider: model.provider,
          modelId: model.modelId,
          thinkingLevel: piSupportedThinkingLevel(model, definition.thinkingLevel),
        },
      }
    : { type: "unavailable" };
}

/**
 * An agent's definition and the skills its last reload found, which its turns are offered; null
 * for a new agent or one updated since, whose next turn reloads them.
 */
export type PiAgentAdmissionDefinition = PiAgentDefinition & {
  reloadedSkills: PiAgentSkill[] | null;
};

export type PiAgentAdmission =
  | { type: "turn"; turn: PiAgentTurn }
  | {
      type: "error";
      status: 400 | 404;
      code: "AGENT_NOT_FOUND" | "MODEL_UNAVAILABLE";
      message: string;
    };

/**
 * A turn runs with its agent's definition as it is when the turn is admitted, and the model its
 * prompt chose, if any.
 */
export function admitPiAgentTurn(
  definition: PiAgentAdmissionDefinition | null,
  agentName: string,
  provenance: Pick<PiAgentTurn, "actors" | "scopeRestriction" | "allocation">,
  availableModels: readonly PiAvailableModel[],
  chosen: PiAgentModelChoice | null,
): PiAgentAdmission {
  if (!definition) {
    return {
      type: "error",
      status: 404,
      code: "AGENT_NOT_FOUND",
      message: `Pi agent '${agentName}' is not defined.`,
    };
  }
  const model = resolvePiAgentModel(definition, chosen, availableModels);
  if (model.type === "unavailable") {
    const requested = chosen ? piAgentModelRef(chosen) : definition.model;
    return {
      type: "error",
      status: 400,
      code: "MODEL_UNAVAILABLE",
      message: requested
        ? `Pi model ${requested} is not available.`
        : "No configured Pi model is available.",
    };
  }
  return { type: "turn", turn: piAgentTurnOf(definition, provenance, model.model) };
}

/**
 * A turn under `definition` as it is now. Work that calls no model, such as a clear, needs no
 * admission: it names no model and keeps the conversation's.
 */
export function piAgentTurnOf(
  definition: PiAgentAdmissionDefinition,
  provenance: Pick<PiAgentTurn, "actors" | "scopeRestriction" | "allocation">,
  model: PiAgentModelChoice | null,
): PiAgentTurn {
  return {
    ...provenance,
    agent: {
      model,
      instructions: definition.instructions,
      permissions: piAgentDefinitionPermissions(definition),
      skills: piAgentDefinitionReadsSkills(definition) ? definition.reloadedSkills : [],
      skillFolders: definition.skills,
      disabledSkills: definition.disabledSkills,
    },
  };
}
