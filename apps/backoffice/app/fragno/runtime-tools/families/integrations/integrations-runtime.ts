import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";

import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import type { BackofficeKernel } from "@/backoffice-runtime/kernel";
import { BackofficeOperationError } from "@/backoffice-runtime/operation-error";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";

import { createApiIntegration } from "./api-integration";
import { createAppIntegration } from "./app-integration";
import { createConnectorIntegration } from "./connector-integration";
import { createEmailIntegration } from "./email-integration";
import { createGitHubIntegration } from "./github-integration";
import {
  recordIntegrationConnectionProfile,
  recordIntegrationConnectionState,
  type IntegrationConnectionProfile,
  type IntegrationConnectionState,
  INTEGRATION_BACKFILL_EVENT_PREFIX,
} from "./integration-events";
import { createIntegrationRegistry } from "./integration-registry";
import type { IntegrationsRuntime } from "./integration-tools";
import { createMcpIntegration } from "./mcp-integration";
import { createResendIntegration } from "./resend-integration";
import { createTelegramIntegration } from "./telegram-integration";
import { createWebhookIntegration } from "./webhook-integration";
import { createWorkersAiIntegration } from "./workers-ai-integration";

/** Every request resolves deterministic addresses against the selected scope's authoritative source. */
export function createIntegrationsRuntime({
  runtime,
  kernel,
  execution,
  nowEpochMs,
}: {
  runtime: Pick<BackofficeRuntimeServices, "objects" | "config">;
  kernel: BackofficeKernel;
  execution: BackofficeExecutionContext;
  nowEpochMs: () => number;
}): IntegrationsRuntime {
  const registry = createIntegrationRegistry([
    createApiIntegration({ runtime }),
    createWebhookIntegration({ runtime }),
    createMcpIntegration({ runtime, nowEpochMs }),
    createGitHubIntegration({ runtime, nowEpochMs }),
    createTelegramIntegration({ runtime, nowEpochMs }),
    createResendIntegration({ runtime, nowEpochMs }),
    createEmailIntegration({ runtime }),
    createWorkersAiIntegration({ runtime, nowEpochMs }),
    createAppIntegration({ runtime, nowEpochMs }),
    ...(execution.scope.kind === "user"
      ? [createConnectorIntegration({ runtime, nowEpochMs })]
      : []),
  ]);
  const context = { kernel, execution };

  return {
    discover: () => registry.discover(context),
    list: ({ cursor }) => registry.list(context, cursor),
    async setup(input) {
      const progress = await registry.setup(context, input);
      // A check sets nothing up, and neither does input the connection refused or sent back.
      if (
        input.kind !== "check" &&
        (progress.status === "needs-authorization" ||
          progress.status === "pending" ||
          progress.status === "ready")
      ) {
        try {
          await runtime.objects.automations.for(execution.scope).commands.reportIntegrationSetUp({
            connectionId: input.connectionId,
            actors: execution.actors,
            status: progress.status,
          });
        } catch {
          // The connection is set up whether or not analytics hears of it.
          console.warn("Reporting an integration's setup failed.");
        }
      }
      return progress;
    },
    reconfigure: (input) => registry.reconfigure(context, input),
    disconnect: ({ connectionId }) => registry.disconnect(context, connectionId),
    async backfillConnectionEvents() {
      const automations = runtime.objects.automations.for(execution.scope).commands;
      const connections: {
        connectionId: string;
        service: string;
        state: IntegrationConnectionState | "disconnected";
      }[] = [];
      const recordedProfiles = new Map(
        (await automations.listIntegrationConnections()).map(({ connectionId, profile }) => [
          connectionId,
          profile,
        ]),
      );
      let cursor: string | null = null;
      do {
        const page = await registry.list(context, cursor);
        // A backfill reports every configured connection, so a skipped source fails it; a rerun
        // records nothing already recorded.
        const [unavailable] = page.unavailableSources;
        if (unavailable) {
          throw new BackofficeOperationError(
            "operation_failed",
            `Integrations source ${unavailable.source} could not list: ${unavailable.reason}`,
          );
        }
        for (const { connectionId, integrationId, name, authMethod } of page.connections) {
          const connection = await registry.resolve(context, connectionId);
          const state = await connection.state();
          await recordIntegrationConnectionState(
            automations,
            {
              // Stable per connection and label, so a rerun repeats no state an earlier backfill
              // recorded, but records a renamed connection or one recorded before events had labels.
              id: `${INTEGRATION_BACKFILL_EVENT_PREFIX}${connectionId}:${JSON.stringify([name, authMethod])}`,
              scope: execution.scope,
              service: integrationId,
              connectionId,
              state,
              label: { name, authMethod },
              occurredAt: new Date(nowEpochMs()),
              sequence: null,
            },
            { propagationContext: null },
          );
          const recorded = recordedProfiles.get(connectionId) ?? null;
          if (connection.profile && !isSameProfile(connection.profile, recorded)) {
            await recordIntegrationConnectionProfile(
              automations,
              {
                // Keyed by the profile it replaces, so a rerun records nothing new.
                id: `${INTEGRATION_BACKFILL_EVENT_PREFIX}${connectionId}:${recorded?.eventId ?? "first"}`,
                scope: execution.scope,
                service: integrationId,
                connectionId,
                profile: connection.profile,
                occurredAt: new Date(nowEpochMs()),
                sequence: null,
              },
              { propagationContext: null },
            );
          }
          connections.push({ connectionId, service: integrationId, state });
        }
        cursor = page.cursor;
      } while (cursor !== null);
      // A removed source records nothing when it goes, so its connections would stay ready or
      // unavailable in views and to routes indefinitely.
      for (const recorded of await automations.listIntegrationConnections()) {
        const { connectionId } = recorded;
        if (recorded.state === "disconnected" || registry.claims(connectionId)) {
          continue;
        }
        await recordIntegrationConnectionState(
          automations,
          {
            // Keyed by the state it closes, so a rerun records nothing new.
            id: `${INTEGRATION_BACKFILL_EVENT_PREFIX}${connectionId}:${recorded.eventId}`,
            scope: execution.scope,
            service: recorded.service,
            connectionId,
            state: "disconnected",
            occurredAt: new Date(nowEpochMs()),
            sequence: null,
          },
          { propagationContext: null },
        );
        connections.push({ connectionId, service: recorded.service, state: "disconnected" });
      }
      return { connections };
    },
    async get({ connectionId }) {
      const connection = await registry.resolve(context, connectionId);
      const [inspection, settings] = await Promise.all([
        connection.inspect(),
        connection.settings(),
      ]);
      return { ...connection.identity, ...inspection, settings };
    },
    async actions({ connectionId }) {
      const connection = await registry.resolve(context, connectionId);
      return (await connection.actions()).map((action) => action.definition);
    },
    async clientContract({ connectionId }) {
      const connection = await registry.resolve(context, connectionId);
      return {
        instructions: connection.instructions,
        actions: (await connection.actions()).map((action) => action.definition),
      };
    },
    async execute({ connectionId, actionId, input, unchecked }) {
      const connection = await registry.resolve(context, connectionId);
      return await connection.execute({ actionId, input, unchecked });
    },
    async describe({ connectionId }) {
      // No tool wraps this read, so it checks the permission integrations.get requires itself.
      await kernel.assertAuthorized({
        execution,
        operation: BACKOFFICE_PERMISSION.integrations.read,
        resource: { connectionId },
      });
      const connection = await registry.resolve(context, connectionId);
      const [inspection, details] = await Promise.all([connection.inspect(), connection.details()]);
      return { connection: { ...connection.identity, ...inspection }, details };
    },
    async verify({ connectionId }) {
      const connection = await registry.resolve(context, connectionId);
      return { ...connection.identity, ...(await connection.verify()) };
    },
  };
}

function isSameProfile(
  left: IntegrationConnectionProfile,
  right: IntegrationConnectionProfile | null,
): boolean {
  return (
    right !== null &&
    left.title === right.title &&
    left.description === right.description &&
    left.websiteUrl === right.websiteUrl &&
    left.icon?.lightUrl === right.icon?.lightUrl &&
    left.icon?.darkUrl === right.icon?.darkUrl
  );
}
