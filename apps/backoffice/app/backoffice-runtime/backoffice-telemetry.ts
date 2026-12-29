import type { CodemodeWireError } from "@fragno-dev/codemode/execution/codemode-error-contract";
import type { DurableHooksLostAlarm } from "@fragno-dev/db/dispatchers/cloudflare-do";
import type {
  DurableHookAttempt,
  DurableHookAttemptOutcome,
  StuckHookProcessingInfo,
} from "@fragno-dev/db/hooks";
import type { WorkflowTerminalHookPayload } from "@fragno-dev/workflows/workflow";
import type { AutomationActors } from "@leyway/api/v0/automation";
import {
  backofficeScopeOrganization,
  backofficeScopePathSegment,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";

import type { HookContext } from "@fragno-dev/db";

import type { AutomationRouteCreation } from "@/fragno/automation/internal-hooks";
import type { ExhaustedUsageLimit } from "@/fragno/billing/usage-limits";
import type {
  CodemodeRunFinishedHookPayload,
  CodemodeRunOrigin,
} from "@/fragno/codemode/codemode-fragment";
import type { IntegrationConnectionKind } from "@/fragno/runtime-tools/families/integrations/integration-connections";

import type { BackofficeAttribution, BackofficeAttributor } from "./backoffice-attribution";
import type { BackofficeObjectScope } from "./object-registry";

/** The object whose runtime reported a signal. */
export type BackofficeTelemetryObject = {
  /** The hosted Fragment runtime, such as `Automations`. */
  host: string;
  /** Null for objects that no registry address names, such as Pi agents. */
  scope: BackofficeObjectScope | null;
};

/** How monitoring names a scope, in Cloudflare logs and spans as in PostHog. */
export type BackofficeScopeFields = {
  /** The scope's path, such as `org/org-1`; null for objects no registry address names. */
  scope: string | null;
  scopeKind: string;
  orgId: string | null;
  /** The project the scope is, and the app it is or belongs to; null for any other scope. */
  projectId: string | null;
  appId: string | null;
};

export function backofficeScopeFields(
  scope: BackofficeObjectScope | BackofficeContextScope | null,
): BackofficeScopeFields {
  if (scope === null) {
    return { scope: null, scopeKind: "unaddressed", orgId: null, projectId: null, appId: null };
  }
  switch (scope.kind) {
    case "singleton":
    case "system":
      return { scope: "system", scopeKind: "system", orgId: null, projectId: null, appId: null };
    case "named":
      return {
        scope: `named:${scope.name}`,
        scopeKind: "named",
        orgId: null,
        projectId: null,
        appId: null,
      };
    case "org":
    case "user":
    case "app":
    case "project":
      return {
        scope: backofficeScopePathSegment(scope),
        scopeKind: scope.kind,
        orgId: backofficeScopeOrganization(scope)?.orgId ?? null,
        projectId: scope.kind === "project" ? scope.projectId : null,
        appId:
          scope.kind === "app"
            ? scope.appId
            : scope.kind === "project" && scope.owner.kind === "app"
              ? scope.owner.appId
              : null,
      };
    default:
      throw new Error("Unsupported Backoffice object scope kind.", {
        cause: scope satisfies never,
      });
  }
}

/** The span attributes for a scope; absent values are left off the span. */
export function backofficeScopeSpanAttributes(fields: BackofficeScopeFields) {
  return {
    "backoffice.scope": fields.scope ?? undefined,
    "backoffice.scope_kind": fields.scopeKind,
    "backoffice.org_id": fields.orgId ?? undefined,
  };
}

/** The script a workflow run ran, by the name it gives its workflow. */
export type WorkflowProgram = {
  name: string;
  /**
   * Where the script comes from. `saved` is a file a scope keeps, which Workflows lists once it
   * ran; `inline` is an agent's own, run once and never saved; `static` is one we ship.
   */
  source: "saved" | "inline" | "static";
};

/** A connection as someone set it up, for the scope's Automations object to report. */
export type IntegrationSetUp = {
  connectionId: string;
  actors: AutomationActors;
  status: "needs-authorization" | "pending" | "ready";
};

/** An operational fact a host reports for monitoring, alongside its traces and logs. */
export type BackofficeHostSignal =
  | {
      kind: "durable-hook-attempt";
      attempt: DurableHookAttempt;
      outcome: DurableHookAttemptOutcome;
    }
  | {
      /**
       * The host replaced an alarm that never fired. Until then, none of its hooks ran, and nothing
       * else reports that: a stalled queue is silent.
       */
      kind: "durable-hooks-lost-alarm";
      alarm: DurableHooksLostAlarm;
    }
  | {
      /** Hooks whose attempt died with its runtime went back to the queue. */
      kind: "durable-hooks-stuck-requeued";
      stuck: StuckHookProcessingInfo;
    }
  | {
      /** Failures outside any one hook, which the host would otherwise only log. */
      kind: "host-error";
      stage: "migration" | "dispatcher" | "hook-processor";
      error: unknown;
    }
  | {
      kind: "workflow-finished";
      attribution: BackofficeAttribution;
      workflowName: string;
      /** The script a workflow host runs for this instance, such as a Codemode workflow's name. */
      program: WorkflowProgram | null;
      instanceId: string;
      runGeneration: number;
      outcome:
        | { status: "complete" }
        | { status: "errored"; error: { name: string; message: string } }
        | { status: "terminated" };
    }
  | {
      kind: "codemode-run-finished";
      attribution: BackofficeAttribution;
      runId: string;
      origin: CodemodeRunOrigin;
      activationKind: CodemodeRunFinishedHookPayload["activationKind"];
      durationMs: number;
      outcome:
        | { status: "completed" }
        | { status: "failed"; error: CodemodeWireError }
        | { status: "suspended" };
    }
  | {
      /**
       * Someone signed up, by any method. An account an organization made for a person is not
       * reported: its owner did not sign up.
       */
      kind: "account-created";
      /** Null when the account's creation was not seen, as after the object restarted. */
      signUp: {
        /** Better Auth's name for the way in, such as `email-password` or `oauth`. */
        method: string;
        /** Where the sign-up link said the person came from; null when it said nothing. */
        referringDomain: string | null;
        utmSource: string | null;
      } | null;
    }
  | {
      /** An automation route was created, by whoever `attribution` names. Seeded routes are not. */
      kind: "route-created";
      attribution: BackofficeAttribution;
      /** Who keeps the route: a package's and an app's routes arrive with an installation. */
      steward: AutomationRouteCreation["steward"];
      trigger: AutomationRouteCreation["trigger"];
    }
  | {
      /**
       * A connection someone set up became usable in this scope for the first time. Connecting it
       * again after a disconnection is not reported.
       */
      kind: "integration-connected";
      service: string;
      connectionKind: IntegrationConnectionKind | null;
    }
  | {
      /**
       * Someone, or an agent acting for them, set a connection up. `status` is how far that got it:
       * a connection that still needs authorizing is not usable yet.
       */
      kind: "integration-set-up";
      attribution: BackofficeAttribution;
      service: string;
      connectionKind: IntegrationConnectionKind | null;
      status: IntegrationSetUp["status"];
    }
  | {
      /** A person finished onboarding, which opens Backoffice to them. Reported once. */
      kind: "onboarding-finished";
      userId: string;
    }
  | {
      /** An access code admitted a new account; a retried sign-up is not reported again. */
      kind: "access-code-redeemed";
      accessCodeId: string;
      accessCodeLabel: string;
    }
  | {
      /** Recorded usage used up an owner's monthly limit; usage past it is not reported again. */
      kind: "usage-limit-reached";
      period: string;
      status: ExhaustedUsageLimit;
    };

export type BackofficeTelemetrySignal = BackofficeHostSignal & {
  object: BackofficeTelemetryObject;
};

/**
 * Delivery is best-effort: recording never throws and never changes the outcome it describes.
 * `record` delivers in the background; `deliver` resolves once the signal is sent, for a signal
 * whose runtime may die before a background delivery finishes. Neither rejects.
 */
export type BackofficeTelemetry = {
  record(signal: BackofficeTelemetrySignal): void;
  deliver(signal: BackofficeTelemetrySignal): Promise<void>;
};

/** Records signals as one host of one object. */
export type BackofficeHostTelemetry = {
  record(signal: BackofficeHostSignal): void;
  deliver(signal: BackofficeHostSignal): Promise<void>;
};

/** For runtimes that report nowhere, such as Node deployments. */
export const discardBackofficeTelemetry: BackofficeTelemetry = {
  record() {},
  async deliver() {},
};

/**
 * Reports each terminal workflow transition on its hook's first attempt, so an owner handler that
 * retries or fails for good does not change how often it counts. An attempt whose commit loses to a
 * concurrent writer runs again as a first attempt and reports twice; that is rare enough to accept.
 */
export function reportFinishedWorkflows(
  telemetry: BackofficeHostTelemetry,
  describe: (payload: WorkflowTerminalHookPayload) => Promise<{
    /** The script a workflow host runs for the instance; null for a workflow we ship. */
    program: WorkflowProgram | null;
    attribution: BackofficeAttribution;
  }>,
  onWorkflowTerminal: (payload: WorkflowTerminalHookPayload, context: HookContext) => Promise<void>,
) {
  return async function (payload: WorkflowTerminalHookPayload, context: HookContext) {
    if (context.attempts === 0) {
      telemetry.record({
        kind: "workflow-finished",
        ...(await describe(payload)),
        workflowName: payload.workflowName,
        instanceId: payload.instanceId,
        runGeneration: payload.runGeneration,
        outcome:
          payload.status === "errored"
            ? // The runner records an error with every errored transition.
              { status: "errored", error: payload.error! }
            : { status: payload.status },
      });
    }
    await onWorkflowTerminal(payload, context);
  };
}

/** Reports each finished Codemode run once, by the same first-attempt rule as workflows. */
export function reportFinishedCodemodeRuns(
  telemetry: BackofficeHostTelemetry,
  attribute: BackofficeAttributor,
  onRunFinished: (run: CodemodeRunFinishedHookPayload, context: HookContext) => Promise<void>,
) {
  return async function (run: CodemodeRunFinishedHookPayload, context: HookContext) {
    if (context.attempts === 0) {
      telemetry.record({
        kind: "codemode-run-finished",
        attribution: await attribute(run.actors),
        runId: run.runId,
        origin: run.origin,
        activationKind: run.activationKind,
        durationMs: Date.parse(run.finishedAt) - Date.parse(run.startedAt),
        outcome:
          run.status === "failed" ? { status: "failed", error: run.error } : { status: run.status },
      });
    }
    await onRunFinished(run, context);
  };
}
