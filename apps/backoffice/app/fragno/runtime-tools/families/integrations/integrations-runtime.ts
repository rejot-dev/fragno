import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";

import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import type { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";

import { createApiIntegration } from "./api-integration";
import { createAppIntegration } from "./app-integration";
import { createConnectorIntegration } from "./connector-integration";
import { createEmailIntegration } from "./email-integration";
import { createGitHubIntegration } from "./github-integration";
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
