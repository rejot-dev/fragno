import type { Context } from "@earendil-works/chord/context";
import type {
  PiAgentConfig,
  PiAgentDefinition,
  PiAgentSkill,
  PiAgentSkillReload,
} from "@fragno-dev/backoffice-api/v0/pi";
import { BACKOFFICE_PERMISSION } from "@fragno-dev/backoffice-api/v0/shared/permissions";
import type { BackofficeContextScope } from "@fragno-dev/backoffice-api/v0/shared/scope";

import { ROOT_CONVERSATION_ID, type ConversationId } from "@earendil-works/pi-durable";

import { withBackofficeActorCapabilityGrants } from "@/backoffice-runtime/authority-resolver";
import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import { appendAutomationDelegate } from "@/fragno/automation/authority";
import { codemodeRunnerFor, type CodemodeRunner } from "@/fragno/codemode/codemode-object-execute";
import type { BackofficeStateBackend } from "@/fragno/codemode/state-backend";
import {
  createPiManagerRuntime,
  type PiManagerRuntime,
} from "@/fragno/pi/manager/pi-manager-runtime";
import type {
  InteractiveRuntimeToolContext,
  RegisteredAutomationsRuntime,
} from "@/fragno/runtime-tools/bash-host";
import type { OtpRuntime } from "@/fragno/runtime-tools/families/otp-runtime";
import {
  createAgentRouteBackedRuntimeContext,
  createRouteBackedRuntimeContext,
} from "@/fragno/runtime-tools/route-backed-runtime-context";

import { piAgentActor } from "./pi-agent-actor";
import type { PiAgentTurn } from "./pi-agent-contract";

/** Runtime services available to Backoffice tools executed by a durable Pi agent. */
export type PiRuntimeToolContext = InteractiveRuntimeToolContext & {
  automations: { runtime: RegisteredAutomationsRuntime };
  otp: { runtime: OtpRuntime };
  pi: { runtime: PiManagerRuntime };
};

/** Backoffice authority and services of the turn that owns an agent's current work. */
export type BackofficeAgentTurnContext = {
  /** The submitter's actors with the agent appended as an assistant delegate. */
  execution: BackofficeExecutionContext;
  /** The agent definition's instructions, as read when the turn was admitted. */
  instructions: string;
  /** The skills the agent's last reload found, as read when the turn was admitted. */
  skills: PiAgentSkill[] | null;
  /** Where the agent finds its skills, as read when the turn was admitted. */
  skillSelection: Pick<PiAgentDefinition, "skills" | "disabledSkills">;
  /** Null when the runtime has no Worker Loader; codemode-backed extensions fail closed. */
  codemode: CodemodeRunner | null;
  /** Checks live permissions; persisted actors carry identity, not grants. */
  authorize: () => Promise<void>;
  /** Offers the agent its skills as the files are now, from its next turn; see `pi.agent.reload`. */
  reloadSkills: (context: Context) => Promise<PiAgentSkillReload>;
  /** `toolCallId` names the tool call that uses it; null outside one, such as in a prompt section. */
  toolContext: (
    invocationId: string,
    toolCallId: string | null,
    context: Context,
  ) => PiRuntimeToolContext;
};

/** One agent's Backoffice identity; every capability comes from the turn that owns its work. */
export type BackofficeAgentContext = {
  agentName: string;
  scope: BackofficeContextScope;
  /**
   * The turn that owns work in `conversationId`, the root's or a subagent's. Throws when none
   * does, so nothing runs without an authority.
   */
  activeTurn: (
    conversationId: ConversationId,
    context: Context,
  ) => Promise<BackofficeAgentTurnContext>;
  /** For work done on a turn's behalf before Pi admits it, such as loading its extensions. */
  turn: (turn: PiAgentTurn) => BackofficeAgentTurnContext;
};

/** Returns the scoped filesystem used by durable Pi tools and prompt sections. */
export function requirePiStateBackend(context: PiRuntimeToolContext): BackofficeStateBackend {
  if (!context.stateBackend) {
    throw new Error("Pi requires a state backend.");
  }
  return context.stateBackend;
}

/** Rebuilds the scoped Backoffice context of whichever turn currently owns the agent's work. */
export function createBackofficeAgentContext(input: {
  config: PiAgentConfig;
  runtime: BackofficeRuntimeServices;
  readActiveTurn: (conversationId: ConversationId, context: Context) => Promise<PiAgentTurn | null>;
}): BackofficeAgentContext {
  const { config } = input;
  const agentActor = piAgentActor(config.scope, config.agentName);

  /** `subagent` for a subagent's turn, which nothing it starts notifies and which starts none. */
  function createTurnContext(turn: PiAgentTurn, subagent: boolean): BackofficeAgentTurnContext {
    // The turn runs with the definition it was admitted with; elsewhere, such as in the objects it
    // calls and the work it leaves behind, the agent's current definition narrows it.
    const runtime: BackofficeRuntimeServices = {
      ...input.runtime,
      authorityResolver: withBackofficeActorCapabilityGrants({
        resolver: input.runtime.authorityResolver,
        actor: agentActor,
        grants: turn.agent.permissions,
      }),
    };
    const kernel = new BackofficeKernel(runtime);
    const submitterExecution: BackofficeExecutionContext = {
      kind: "deferred",
      scope: config.scope,
      scopeRestriction: turn.scopeRestriction,
      actors: turn.actors,
      allocation: turn.allocation,
    };
    const execution = appendAutomationDelegate({
      execution: submitterExecution,
      delegate: agentActor,
    });

    // Running a turn is the submitter's act; the definition narrows only what the turn does.
    async function authorize() {
      await kernel.assertAuthorized({
        execution: submitterExecution,
        operation: BACKOFFICE_PERMISSION.pi.modify,
        resource: { kind: "pi-agent-turn", agentName: config.agentName },
      });
    }

    // Like running the turn, reloading is the submitter's act, which the definition does not narrow.
    async function reloadSkills(context: Context) {
      return await createPiManagerRuntime({
        runtime,
        kernel,
        execution: submitterExecution,
        caller: { kind: "none" },
        context,
      }).reloadAgent({ agentName: config.agentName });
    }

    function toolContext(
      invocationId: string,
      toolCallId: string | null,
      context: Context,
    ): PiRuntimeToolContext {
      let promptIndex = 0;
      const createPromptRequestId = () => `${invocationId}:${promptIndex++}`;
      // Whichever scope a tool addresses, prompts and workflows it starts reply to this agent.
      const callingAgent = { scope: config.scope, agentName: config.agentName };
      const options = {
        emitter: { kind: "caller" },
        runtime,
        kernel,
        execution,
        // A factory follows scope changes; a fixed runtime would leak the parent directory into child contexts.
        pi: (scopedExecution: BackofficeExecutionContext) => ({
          runtime: createPiManagerRuntime({
            runtime,
            kernel,
            execution: scopedExecution,
            caller: subagent
              ? { kind: "subagent" }
              : { kind: "agent", agent: callingAgent, toolCallId },
            createPromptRequestId,
            context,
          }),
        }),
      } as const;
      return subagent
        ? createRouteBackedRuntimeContext(options)
        : createAgentRouteBackedRuntimeContext({ ...options, callingAgent });
    }

    return {
      execution,
      instructions: turn.agent.instructions,
      skills: turn.agent.skills,
      skillSelection: {
        skills: turn.agent.skillFolders,
        disabledSkills: turn.agent.disabledSkills,
      },
      codemode: runtime.codemodeExecutor
        ? codemodeRunnerFor(
            kernel.scoped("CODEMODE", config.scope, runtime.objects.codemode).commands,
            execution,
          )
        : null,
      authorize,
      reloadSkills,
      toolContext,
    };
  }

  return {
    agentName: config.agentName,
    scope: config.scope,
    async activeTurn(conversationId, context) {
      const turn = await input.readActiveTurn(conversationId, context);
      if (!turn) {
        throw new Error("PI_AGENT_TURN_UNAVAILABLE: no turn owns this agent's current work.");
      }
      return createTurnContext(turn, conversationId !== ROOT_CONVERSATION_ID);
    },
    // Admitted turns start in the agent's own conversation.
    turn: (turn) => createTurnContext(turn, false),
  };
}
