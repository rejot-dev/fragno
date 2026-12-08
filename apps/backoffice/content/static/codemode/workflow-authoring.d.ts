// ── Workflow helpers ──────────────────────────────────────────────────────
/** Relative duration. Numbers are milliseconds; strings use duration syntax such as "5 minutes", "30s", or "1 day". */
type WorkflowDuration = string | number;

/** Where an owner's objects are kept; null when they were kept anywhere before jurisdictions. */
type WorkflowJurisdiction = "eu" | "us" | null;

type WorkflowRootOwnerScope =
  | { kind: "org"; orgId: string; jurisdiction: WorkflowJurisdiction }
  | { kind: "user"; userId: string; jurisdiction: WorkflowJurisdiction };

type WorkflowAppScope = { kind: "app"; owner: WorkflowRootOwnerScope; appId: string };

type WorkflowContextScope =
  | { kind: "system" }
  | WorkflowRootOwnerScope
  | WorkflowAppScope
  | {
      kind: "project";
      owner: { kind: "org"; orgId: string; jurisdiction: WorkflowJurisdiction } | WorkflowAppScope;
      projectId: string;
    };

type WorkflowActorEntity =
  | { scope: "internal"; type: string; id: string }
  | { scope: "external"; source: string; type: string; id: string };

type WorkflowActor<TRole extends "initiator" | "principal" | "delegate" | "assistant"> =
  WorkflowActorEntity & { role: TRole };

type WorkflowActors = Readonly<{
  initiator: WorkflowActor<"initiator">;
  principal: WorkflowActor<"principal"> | null;
  delegation: readonly (WorkflowActor<"delegate"> | WorkflowActor<"assistant">)[];
}>;

type WorkflowEvent<TPayload = Record<string, unknown>> = {
  /** Domain event id. Automation workflows receive the triggering automation event id. */
  id: string;
  scope: WorkflowContextScope;
  source: string;
  eventType: string;
  occurredAt: string;
  payload: Readonly<TPayload>;
  actors: WorkflowActors;
  /** What the event is about: the scope it lives in, and a person it concerns. */
  subject?: ({ scope?: WorkflowContextScope; userId?: string } & Record<string, unknown>) | null;
  /** Stable workflow instance creation time across retries and restarts. */
  timestamp: Date;
  instanceId: string;
};

type WorkflowStepConfig = {
  retries?: {
    limit: number;
    delay: WorkflowDuration;
    backoff?: "constant" | "linear" | "exponential";
  };
};

type WorkflowStepEmission<TPayload = unknown> = {
  id: string;
  actor: string;
  stepKey: string;
  epoch: string;
  sequence: number;
  payload: TPayload;
  createdAt: Date;
};

type WorkflowStepEvent<TPayload = unknown> = {
  id: string;
  type: string;
  payload: Readonly<TPayload>;
  timestamp: Date;
  consume(): void;
};

type WorkflowStepConsumedEvent<TPayload = unknown> = {
  id: string;
  type: string;
  payload: Readonly<TPayload>;
  timestamp: Date;
};

type WorkflowStepConsumeTx = {
  /** Queue an outbound workflow-authored emission for the step-emission pump to persist. */
  emit(payload: unknown): void;
  /** Emissions for this step that were already persisted before the current attempt started. */
  previousEmissions(): Promise<WorkflowStepEmission[]>;
};

type WorkflowStepTx = WorkflowStepConsumeTx & {
  /** Events durably acknowledged by this step before the current attempt started. */
  previousConsumedEvents<TPayload = unknown>(): Promise<WorkflowStepConsumedEvent<TPayload>[]>;
  /** Observe durable workflow events while this step is active. */
  onEvent<TPayload = unknown>(
    type: string,
    handler: (event: WorkflowStepEvent<TPayload>) => void | Promise<void>,
  ): () => void;
};

/**
 * Durable steps. Workflow code awaits only steps; tool calls and other I/O go inside `step.do`.
 * A step that waits for time, an event, or its next retry stays pending until the run resumes.
 */
type WorkflowStep = {
  /**
   * Run replay-safe work as a durable workflow step. The callback calls no other steps. Steps of one
   * name in a run are told apart by their order. What AI a workflow's steps cost is reported by
   * name, adding up a name's steps across runs, so a step named after its item, such as
   * `save ${id}`, is reported apart per item. Usage records keep step names, run IDs, and file
   * paths after the run is gone, so name them after IDs, never after people, such as by email.
   */
  do<T>(name: string, callback: (tx: WorkflowStepTx) => Promise<T> | T): Promise<T>;
  do<T>(
    name: string,
    config: WorkflowStepConfig,
    callback: (tx: WorkflowStepTx) => Promise<T> | T,
  ): Promise<T>;
  sleep(name: string, duration: WorkflowDuration): Promise<void>;
  sleepUntil(name: string, timestamp: Date | number): Promise<void>;
  waitForEvent<TPayload = unknown>(
    name: string,
    options: {
      type: string;
      timeout?: WorkflowDuration;
      onConsume?: (
        tx: WorkflowStepConsumeTx,
        event: { type: string; payload: Readonly<TPayload>; timestamp: Date },
      ) => Promise<void> | void;
    },
  ): Promise<{ type: string; payload: Readonly<TPayload>; timestamp: Date }>;
};

type CodemodeWorkflowDefinitionOptions = {
  /** Required remote workflow name used to identify this durable run. */
  name: string;
};

type CodemodeWorkflowRunHandle = {
  instanceId: string;
};

/**
 * Define a durable workflow. As the whole codemode program, it starts a run; as the default
 * export of a saved .workflow.js file, it is the workflow that routes and workflow.createInstance
 * start. The callback runs later with real workflow step controls. Pass the returned instanceId to
 * workflow.getInstance(...) to observe completion across isolated code-mode calls.
 */
declare function defineWorkflow<TPayload = unknown, TOutput = unknown>(
  options: CodemodeWorkflowDefinitionOptions,
  run: (event: WorkflowEvent<TPayload>, step: WorkflowStep) => Promise<TOutput> | TOutput,
): CodemodeWorkflowRunHandle;
