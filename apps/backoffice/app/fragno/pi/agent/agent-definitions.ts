import {
  piAgentPermissionGrantRequirements,
  piThinkingLevelSchema,
  type PiAgentDefinition,
  type PiAgentSkill,
  type PiThinkingLevel,
} from "@fragno-dev/backoffice-api/v0/pi";
import type { BackofficePermissionRequirement } from "@fragno-dev/backoffice-api/v0/shared/permissions";

import type { PiAgentModelChoice, PiAgentTurn, PiAvailableModel } from "./pi-agent-contract";
import { MAIN_PI_AGENT_NAME } from "./pi-agent-name";

/** Defined by Backoffice in every scope; a scope cannot create, replace, or delete them. */
export const BUILT_IN_PI_AGENT_DEFINITIONS: readonly PiAgentDefinition[] = [
  {
    agentName: MAIN_PI_AGENT_NAME,
    description:
      "General-purpose Leyway assistant that works with everything the person prompting it may use.",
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
 * Whether people write to the agent in Leyway: an agent without a category is an assistant. People
 * reach an agent of any category only through agents and workflows, which call `pi.submitPrompt`.
 */
export function isPiAssistant(definition: Pick<PiAgentDefinition, "category">): boolean {
  return definition.category === null;
}

export function builtInPiAgentDefinition(agentName: string): PiAgentDefinition | null {
  return BUILT_IN_PI_AGENT_DEFINITIONS.find((agent) => agent.agentName === agentName) ?? null;
}

export function piAgentModelRef(model: Pick<PiAvailableModel, "provider" | "modelId">): string {
  return `${model.provider}/${model.modelId}`;
}

function findAvailableModel(
  model: Pick<PiAvailableModel, "provider" | "modelId">,
  availableModels: readonly PiAvailableModel[],
): PiAvailableModel | null {
  return (
    availableModels.find((available) => piAgentModelRef(available) === piAgentModelRef(model)) ??
    null
  );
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
 * A new built-in agent conversation starts on GPT-6.1 Sol at medium, or on the first available
 * model where Sol is not available, as without an OpenAI key.
 */
export function piBuiltInAgentDefaultModel(
  availableModels: readonly PiAvailableModel[],
): PiAgentModelChoice | null {
  const model =
    findAvailableModel({ provider: "openai", modelId: "gpt-6.1-sol" }, availableModels) ??
    availableModels[0];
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
  return { type: "model", model: chosen };
}

/** What a definition lets its agent do. Grants that no longer name a permission grant nothing. */
export function piAgentDefinitionPermissions(
  definition: Pick<PiAgentDefinition, "permissions">,
): BackofficePermissionRequirement[] {
  return [...new Set(definition.permissions.flatMap(piAgentPermissionGrantRequirements))];
}

/**
 * The available model a defined agent runs: its definition's, or the first available one when it
 * names none, which is the preference order. Null when that model is not available.
 */
export function piDefinedAgentModel(
  definition: PiAgentDefinition,
  availableModels: readonly PiAvailableModel[],
): PiAvailableModel | null {
  const requested = definition.model;
  return (
    (requested === null
      ? availableModels[0]
      : availableModels.find((available) => piAgentModelRef(available) === requested)) ?? null
  );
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
    return { type: "model", model: chosen };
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
      skills: definition.reloadedSkills,
      skillFolders: definition.skills,
      disabledSkills: definition.disabledSkills,
    },
  };
}
