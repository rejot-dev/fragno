import { normalizeCode } from "@fragno-dev/codemode/runtime-api";
import {
  automationActorsSchema,
  automationDelegatedActorSchema,
  automationEntityRefsEqual,
  type AutomationActors,
} from "@leyway/api/v0/automation";
import {
  type AutomationEvent,
  type AutomationEventPayload,
  automationEventSchema,
} from "@leyway/api/v0/events";
import {
  type BackofficeAllocation,
  storedBackofficeAllocationSchema,
} from "@leyway/api/v0/shared/allocation";
import type { BackofficePermissionRequirement } from "@leyway/api/v0/shared/permissions";
import { piAgentNameSchema } from "@leyway/api/v0/shared/pi-agent-name";
import {
  type BackofficeContextScope,
  backofficeContextScopeSchema,
  backofficeContextScopesEqual,
  backofficeScopePathSegment,
  parseBackofficeScopePathSegment,
} from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import { backofficeExecutionScopeRestriction } from "@/backoffice-runtime/context";
import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import type { NpmDependencyMap } from "@/backoffice-runtime/dynamic-workers/npm-dependencies";
import { knownBackofficePermissions } from "@/backoffice-runtime/stored-permissions";
import { type WorkflowReplyTo, workflowReplyToSchema } from "@/fragno/automation/workflow-reply";
import type { CodemodeWorkflowProgram } from "@/fragno/codemode/workflow-program";

export const CODEMODE_WORKFLOW = "codemode-script";

const CODEMODE_CAPABILITY_ACTOR_ID_PREFIX = `${CODEMODE_WORKFLOW}/`;

/**
 * The delegate that narrows one codemode workflow run to the capability grants it was started with,
 * which its stored parameters keep. Everything the run causes keeps it, so it names the run:
 * `codemode-script/<scope segment of the Automations object running it>/<instance ID>`. Scope
 * segments encode `/`, so the instance ID follows the first one after the prefix.
 */
export function codemodeCapabilityActor({
  ownerScope,
  instanceId,
}: {
  ownerScope: BackofficeContextScope;
  instanceId: string;
}): AutomationActors["delegation"][number] {
  return {
    scope: "internal",
    type: "capability",
    id: `${CODEMODE_CAPABILITY_ACTOR_ID_PREFIX}${backofficeScopePathSegment(ownerScope)}/${instanceId}`,
    role: "delegate",
  };
}

/** The run a `codemodeCapabilityActor` names; null for any other actor. */
export function codemodeCapabilityActorRun(
  actor: AutomationActors["delegation"][number],
): { ownerScope: BackofficeContextScope; instanceId: string } | null {
  if (
    actor.scope !== "internal" ||
    actor.type !== "capability" ||
    !actor.id.startsWith(CODEMODE_CAPABILITY_ACTOR_ID_PREFIX)
  ) {
    return null;
  }
  const run = actor.id.slice(CODEMODE_CAPABILITY_ACTOR_ID_PREFIX.length);
  const separator = run.indexOf("/");
  return separator < 0
    ? null
    : {
        ownerScope: parseBackofficeScopePathSegment(run.slice(0, separator)),
        instanceId: run.slice(separator + 1),
      };
}

export type CodemodeCapabilityGrant = {
  actor: AutomationActors["delegation"][number];
  permissions: readonly BackofficePermissionRequirement[];
};

const codemodeCapabilityGrantSchema: z.ZodType<CodemodeCapabilityGrant> = z.strictObject({
  actor: automationDelegatedActorSchema,
  // Workflow snapshots are replayed after permissions may have been removed from the kernel.
  permissions: z
    .array(z.strictObject({ namespace: z.string(), permission: z.string() }))
    .transform(knownBackofficePermissions),
});

export type CodemodeWorkflowTrigger<T extends AutomationEventPayload> =
  | { type: "event"; event: AutomationEvent }
  | { type: "manual"; payload: T };

/** A program as its run is created: whole, with the modules it runs. */
export type InlineCodemodeWorkflowProgram = CodemodeWorkflowProgram & {
  dependencies: NpmDependencyMap;
};

/**
 * A program as its run keeps it, once the Automations object stored its modules and dependencies,
 * which runs of the same program share; see `codemode-workflow-programs`.
 */
export type StoredCodemodeWorkflowProgram = Pick<
  CodemodeWorkflowProgram,
  "filename" | "workflowName"
> & { programId: string };

export type CodemodeWorkflowParams = {
  program: InlineCodemodeWorkflowProgram | StoredCodemodeWorkflowProgram;
  trigger: CodemodeWorkflowTrigger<AutomationEventPayload>;
  execution: {
    scope: BackofficeExecutionContext["scope"];
    scopeRestriction: BackofficeExecutionContext["scope"] | null;
    actors: AutomationActors;
    allocation: BackofficeAllocation;
    capabilityGrants: readonly CodemodeCapabilityGrant[];
  };
  replyTo: WorkflowReplyTo | null;
};

const inlineCodemodeWorkflowProgramSchema = z.strictObject({
  filename: z.string().trim().min(1),
  modules: z.record(z.string(), z.string()),
  dependencies: z.record(z.string().trim().min(1), z.string().trim().min(1)),
  workflowName: z.string().trim().min(1),
});

const storedCodemodeWorkflowProgramSchema = z.strictObject({
  filename: z.string().trim().min(1),
  workflowName: z.string().trim().min(1),
  programId: z.string().min(1),
});

/**
 * The guest once evaluated a program expression and accepted a workflow definition, a bare
 * `(event, step)` run function, or a function returning either. The module keeps all three, and
 * calls a factory inside the run, where the guest called it, rather than at module evaluation.
 */
function legacyWorkflowModuleSource(code: string, workflowName: string) {
  const name = JSON.stringify(workflowName);
  return `const program = (
${normalizeCode(code.trim().replace(/;*$/u, ""))}
);
export default typeof program !== "function"
  ? program
  : program.length >= 2
    ? defineWorkflow({ name: ${name} }, program)
    : defineWorkflow({ name: ${name} }, async (event, step) => {
        const value = await program();
        return await (typeof value === "function" ? value : value.run)(event, step);
      });
`;
}

/** Workflow snapshots from before workflow modules store their program as one expression. */
const legacyCodemodeWorkflowProgramSnapshotSchema = z.strictObject({
  code: z.string().min(1),
  // The oldest snapshots predate pinned imports and import nothing.
  modules: z.record(z.string(), z.string()).default({}),
  dependencies: z.record(z.string().trim().min(1), z.string().trim().min(1)),
  workflowName: z.string().trim().min(1),
  filename: z.string().trim().min(1),
});

const legacyCodemodeWorkflowProgramSchema = legacyCodemodeWorkflowProgramSnapshotSchema.transform(
  ({ code, modules, filename, ...program }) => {
    // Marketplace installation programs were named by a package-relative path.
    const entry = filename.startsWith("/") ? filename : `/${filename}`;
    return {
      ...program,
      filename: entry,
      modules: { ...modules, [entry]: legacyWorkflowModuleSource(code, program.workflowName) },
    };
  },
);

/** Runs started before agent replies named a scope reply to an agent of their own scope. */
const legacyAgentReplyToSchema = z.strictObject({
  kind: z.literal("agent"),
  agentName: piAgentNameSchema,
});

const codemodeWorkflowParamsFields = {
  trigger: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("event"), event: automationEventSchema }),
    z.strictObject({
      type: z.literal("manual"),
      payload: z.record(z.string(), z.unknown()),
    }),
  ]),
  // Persisted snapshots may still carry the removed billing selection; ownership now decides.
  execution: z.object({
    scope: backofficeContextScopeSchema,
    scopeRestriction: backofficeContextScopeSchema.nullable(),
    actors: automationActorsSchema,
    // Snapshots from before allocations existed are unallocated.
    allocation: storedBackofficeAllocationSchema,
    capabilityGrants: z.array(codemodeCapabilityGrantSchema),
  }),
  // Existing workflow snapshots predate replies and report to no one.
  replyTo: z.union([workflowReplyToSchema, legacyAgentReplyToSchema]).nullable().default(null),
};

/** Params as runs keep them, in every shape they were saved in. */
export const codemodeWorkflowParamsSchema: z.ZodType<CodemodeWorkflowParams> = z
  .object({
    program: z.union([
      storedCodemodeWorkflowProgramSchema,
      inlineCodemodeWorkflowProgramSchema,
      legacyCodemodeWorkflowProgramSchema,
    ]),
    ...codemodeWorkflowParamsFields,
  })
  .transform(({ replyTo, ...params }) => ({
    ...params,
    replyTo:
      replyTo?.kind === "agent" && !("scope" in replyTo)
        ? { ...replyTo, scope: params.execution.scope }
        : replyTo,
  }));

export const assertCodemodeCapabilityGrantsBelongToExecution = ({
  execution,
  capabilityGrants,
}: {
  execution: BackofficeExecutionContext;
  capabilityGrants: readonly CodemodeCapabilityGrant[];
}) => {
  for (const grant of capabilityGrants) {
    const actorBelongsToExecution = execution.actors.delegation.some((actor) =>
      automationEntityRefsEqual(actor, grant.actor),
    );
    if (!actorBelongsToExecution) {
      throw new Error(
        `Codemode capability grant actor '${grant.actor.type}:${grant.actor.id}' is not part of the execution delegation chain.`,
      );
    }
  }
};

export type PreparedCodemodeWorkflowInstance = {
  workflowName: typeof CODEMODE_WORKFLOW;
  remoteWorkflowName: string;
  instanceId: string;
  program: CodemodeWorkflowParams["program"];
};

export function prepareCodemodeWorkflowInstance({
  program,
  dependencies,
  instanceId,
}: {
  program: CodemodeWorkflowProgram;
  dependencies?: NpmDependencyMap;
  instanceId: string;
}): PreparedCodemodeWorkflowInstance & { program: InlineCodemodeWorkflowProgram } {
  return {
    workflowName: CODEMODE_WORKFLOW,
    remoteWorkflowName: program.workflowName,
    instanceId,
    program: { ...program, dependencies: dependencies ?? {} },
  };
}

export function createCodemodeWorkflowInstanceInput<TPayload extends AutomationEventPayload>({
  prepared,
  trigger,
  execution,
  capabilityGrants = [],
  replyTo,
}: {
  prepared: PreparedCodemodeWorkflowInstance;
  trigger: CodemodeWorkflowTrigger<TPayload>;
  execution: BackofficeExecutionContext;
  capabilityGrants?: readonly CodemodeCapabilityGrant[];
  replyTo: WorkflowReplyTo | null;
}) {
  if (
    trigger.type === "event" &&
    !backofficeContextScopesEqual(trigger.event.scope, execution.scope)
  ) {
    throw new Error("Codemode event and execution scopes must match.");
  }
  assertCodemodeCapabilityGrantsBelongToExecution({ execution, capabilityGrants });

  return {
    workflowName: prepared.workflowName,
    remoteWorkflowName: prepared.remoteWorkflowName,
    instanceId: prepared.instanceId,
    params: {
      program: prepared.program,
      trigger,
      execution: {
        scope: execution.scope,
        scopeRestriction: backofficeExecutionScopeRestriction(execution),
        actors: execution.actors,
        allocation: execution.allocation,
        capabilityGrants,
      },
      replyTo,
    } satisfies CodemodeWorkflowParams,
  };
}
