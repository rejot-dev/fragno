import type { PostHog } from "posthog-node";

import {
  backofficeAttributionProperties,
  type BackofficeAttribution,
} from "@/backoffice-runtime/backoffice-attribution";
import {
  backofficeScopeFields,
  type BackofficeTelemetry,
  type BackofficeTelemetryObject,
  type BackofficeTelemetrySignal,
} from "@/backoffice-runtime/backoffice-telemetry";
import { formatUsageQuantity } from "@/fragno/billing/usage-limits";

import { createCloudflarePostHog, shutdownCloudflarePostHog } from "./cloudflare-posthog";

type CloudflarePostHogTelemetryEnv = Pick<
  CloudflareEnv,
  "POSTHOG_PROJECT_TOKEN" | "POSTHOG_HOST" | "CF_VERSION_METADATA"
>;

/**
 * Sends an object's signals to PostHog. Signals recorded while a client starts join its batch, so
 * the signals of one invocation usually share one delivery.
 */
export function createCloudflarePostHogTelemetry(
  env: CloudflarePostHogTelemetryEnv,
  state: Pick<DurableObjectState, "waitUntil">,
): BackofficeTelemetry {
  let batch: { signals: BackofficeTelemetrySignal[]; delivery: Promise<void> } | null = null;

  async function deliver(signals: BackofficeTelemetrySignal[]) {
    let client: PostHog | null;
    try {
      client = await createCloudflarePostHog(env);
    } finally {
      batch = null;
    }
    if (!client) {
      return;
    }
    for (const signal of signals) {
      try {
        sendSignal(client, env, signal);
      } catch {
        console.warn("PostHog telemetry capture failed.");
      }
    }
    await shutdownCloudflarePostHog(client);
  }

  /** Adds the signal to the batch being prepared, or starts one, and returns its delivery. */
  function enqueue(signal: BackofficeTelemetrySignal): Promise<void> {
    if (batch) {
      batch.signals.push(signal);
      return batch.delivery;
    }
    const signals = [signal];
    const delivery = deliver(signals).catch(() => {
      console.warn("PostHog telemetry delivery failed.");
    });
    batch = { signals, delivery };
    state.waitUntil(delivery);
    return delivery;
  }

  return {
    record(signal) {
      void enqueue(signal);
    },
    async deliver(signal) {
      await enqueue(signal);
    },
  };
}

function sendSignal(
  client: PostHog,
  env: CloudflarePostHogTelemetryEnv,
  signal: BackofficeTelemetrySignal,
) {
  const object = objectProperties(signal.object);
  // Metric attributes stay low-cardinality: each combination is its own series.
  const series = { object: object.object, scope_kind: object.scope_kind };
  const distinctId = `object:${object.scope ?? object.object}`;
  const envelope = {
    ...object,
    ...(object.organization_id === null
      ? {}
      : { $groups: { organization: object.organization_id } }),
    source: "cloudflare-object",
    release: env.CF_VERSION_METADATA.id,
    // An object is nobody: processing its ID would create a person profile per scope.
    $process_person_profile: false,
  };

  switch (signal.kind) {
    case "durable-hook-attempt": {
      const { attempt, outcome } = signal;
      client.metrics.count("durable_hook.attempts", 1, {
        attributes: {
          ...series,
          hook_namespace: attempt.namespace,
          hook_name: attempt.hookName,
          outcome: outcome.status,
        },
      });
      if (outcome.status !== "failed") {
        return;
      }
      client.captureException(outcome.error, {
        distinctId,
        properties: {
          ...envelope,
          hook_namespace: attempt.namespace,
          hook_name: attempt.hookName,
          hook_id: attempt.hookId.toString(),
          hook_correlation_id: attempt.idempotencyKey,
          attempt: attempt.attempt,
          max_attempts: attempt.maxAttempts,
          // Without source maps, PostHog groups by message, which carries per-hook ids.
          $exception_fingerprint: `durable-hook:${attempt.namespace}:${attempt.hookName}:${errorName(outcome.error)}`,
        },
      });
      return;
    }
    case "durable-hooks-lost-alarm":
      client.capture({
        distinctId,
        event: "durable_hooks_lost_alarm",
        properties: {
          ...envelope,
          lost_alarm_scheduled_at: signal.alarm.scheduledAt.toISOString(),
        },
      });
      return;
    case "durable-hooks-stuck-requeued":
      client.capture({
        distinctId,
        event: "durable_hooks_stuck_requeued",
        properties: {
          ...envelope,
          hook_namespace: signal.stuck.namespace,
          hook_names: [...new Set(signal.stuck.events.map((event) => event.hookName))],
          hook_count: signal.stuck.events.length,
          stuck_timeout_minutes: signal.stuck.timeoutMinutes,
        },
      });
      return;
    case "host-error":
      client.metrics.count("object.host_errors", 1, {
        attributes: { ...series, stage: signal.stage },
      });
      client.captureException(signal.error, {
        distinctId,
        properties: {
          ...envelope,
          host_error_stage: signal.stage,
          $exception_fingerprint: `host-error:${object.object}:${signal.stage}:${errorName(signal.error)}`,
        },
      });
      return;
    case "workflow-finished": {
      const { outcome } = signal;
      client.metrics.count("workflow.instances.finished", 1, {
        attributes: { ...series, workflow_name: signal.workflowName, status: outcome.status },
      });
      const actor = attributedActor(signal.attribution, distinctId);
      const workflow = {
        ...envelope,
        ...actor.properties,
        workflow_name: signal.workflowName,
        workflow_program: signal.program?.name ?? null,
        workflow_program_source: signal.program?.source ?? null,
        workflow_instance_id: signal.instanceId,
        workflow_run_generation: signal.runGeneration,
        status: outcome.status,
      };
      client.capture({
        distinctId: actor.distinctId,
        event: "workflow_instance_finished",
        properties: workflow,
      });
      if (outcome.status === "errored") {
        captureRecordedException(client, actor.distinctId, outcome.error, {
          ...workflow,
          // A workflow we ship is one failure everywhere; a script is its scope's own code.
          $exception_fingerprint:
            signal.program === null
              ? `workflow:${signal.workflowName}:${outcome.error.name}`
              : `workflow:${signal.workflowName}:${object.scope}:${signal.program.name}:${outcome.error.name}`,
        });
      }
      return;
    }
    case "codemode-run-finished": {
      const { outcome } = signal;
      const attributes = {
        ...series,
        activation: signal.activationKind,
        status: outcome.status,
      };
      client.metrics.count("codemode.runs.finished", 1, { attributes });
      client.metrics.histogram("codemode.run.duration", signal.durationMs, {
        unit: "ms",
        attributes,
      });
      // A failed workflow tick is reported with its workflow once the workflow errors.
      if (outcome.status !== "failed" || signal.activationKind === "workflow") {
        return;
      }
      const actor = attributedActor(signal.attribution, distinctId);
      captureRecordedException(client, actor.distinctId, outcome.error, {
        ...envelope,
        ...actor.properties,
        codemode_run_id: signal.runId,
        codemode_origin: signal.origin.kind === "file" ? signal.origin.path : "inline",
        codemode_activation: signal.activationKind,
        codemode_error_kind: outcome.error.kind,
        duration_ms: signal.durationMs,
        // Inline code has no identity to group by, so PostHog groups it by error name and message.
        ...(signal.origin.kind === "file"
          ? {
              $exception_fingerprint: `codemode:${object.scope}:${signal.origin.path}:${outcome.error.kind}:${outcome.error.name}`,
            }
          : {}),
      });
      return;
    }
    case "account-created":
      client.capture({
        // Where a visitor came from is counted, never kept on their account: the website's
        // privacy policy says visits are not linked to accounts. PostHog links an event to a
        // person by its ID even when it does not process one, so the ID is one nobody has.
        distinctId: crypto.randomUUID(),
        event: "sign_up_completed",
        properties: {
          ...envelope,
          sign_up_method: signal.signUp?.method ?? null,
          referring_domain: signal.signUp?.referringDomain ?? null,
          utm_source: signal.signUp?.utmSource ?? null,
          $process_person_profile: false,
        },
      });
      return;
    case "route-created": {
      const actor = attributedActor(signal.attribution, distinctId);
      client.capture({
        distinctId: actor.distinctId,
        event: "automation_route_created",
        properties: {
          ...envelope,
          ...actor.properties,
          route_steward: signal.steward,
          trigger_kind: signal.trigger,
        },
      });
      return;
    }
    case "integration-set-up": {
      const actor = attributedActor(signal.attribution, distinctId);
      client.capture({
        distinctId: actor.distinctId,
        event: "integration_set_up",
        properties: {
          ...envelope,
          ...actor.properties,
          service: signal.service,
          connection_kind: signal.connectionKind,
          setup_status: signal.status,
        },
      });
      return;
    }
    case "integration-connected": {
      // Nothing downstream of a connection's source says who set it up. A personal workspace's
      // connections are its person's; elsewhere the event is the scope's own.
      const { scope } = signal.object;
      const userId = scope?.kind === "user" ? scope.userId : null;
      client.capture({
        distinctId: userId ?? distinctId,
        event: "integration_connected",
        properties: {
          ...envelope,
          user_id: userId,
          service: signal.service,
          connection_kind: signal.connectionKind,
          $process_person_profile: userId !== null,
        },
      });
      return;
    }
    case "onboarding-finished":
      client.capture({
        // The person's own step, so it joins the events their browser and requests send.
        distinctId: signal.userId,
        event: "onboarding_completed",
        properties: { ...envelope, user_id: signal.userId, $process_person_profile: true },
      });
      return;
    case "access-code-redeemed":
      client.capture({
        distinctId,
        event: "access_code_redeemed",
        properties: {
          ...envelope,
          access_code_id: signal.accessCodeId,
          access_code_label: signal.accessCodeLabel,
        },
      });
      return;
    case "usage-limit-reached": {
      const { status } = signal;
      client.capture({
        distinctId,
        event: "usage_limit_reached",
        properties: {
          ...envelope,
          period: signal.period,
          meter: status.meter,
          unit: status.unit,
          limit_setting: status.setting,
          limit_quantity: status.limit.quantity,
          used_quantity: status.used,
          limit_display: formatUsageQuantity(status.meter, status.limit.quantity),
          used_display: formatUsageQuantity(status.meter, status.used),
        },
      });
      return;
    }
    default:
      throw new Error("Unsupported Backoffice telemetry signal.", {
        cause: signal satisfies never,
      });
  }
}

function errorName(error: unknown) {
  return error instanceof Error ? error.name : "UnknownError";
}

/**
 * Captures an error that was stored without its stack. `captureException` would attach a stack from
 * this reporter, which PostHog groups by, so the exception is sent as it was recorded: frameless.
 */
function captureRecordedException(
  client: PostHog,
  distinctId: string,
  error: { name: string; message: string },
  properties: Record<string, unknown>,
) {
  client.capture({
    distinctId,
    event: "$exception",
    properties: {
      ...properties,
      $exception_list: [
        {
          type: error.name,
          value: error.message,
          mechanism: { type: "generic", handled: true, synthetic: false, exception_id: 0 },
        },
      ],
      $exception_level: "error",
    },
    // The exception list above is the metadata whose absence this flag's warning is about.
    _originatedFromCaptureException: true,
  });
}

/**
 * The identity and properties of work that names who did it. A person's work is theirs, under the
 * ID their browser analytics use. An automation's stays the object's, so that running on a schedule
 * does not make the person who set it up look active; they are named in `owner_user_id`.
 */
function attributedActor(attribution: BackofficeAttribution, objectDistinctId: string) {
  return {
    distinctId: attribution.kind === "person" ? attribution.userId : objectDistinctId,
    properties: {
      ...backofficeAttributionProperties(attribution),
      $process_person_profile: attribution.kind === "person",
    },
  };
}

function objectProperties({ host, scope }: BackofficeTelemetryObject) {
  const fields = backofficeScopeFields(scope);
  return {
    object: host,
    scope: fields.scope,
    scope_kind: fields.scopeKind,
    organization_id: fields.orgId,
    project_id: fields.projectId,
    app_id: fields.appId,
  };
}
