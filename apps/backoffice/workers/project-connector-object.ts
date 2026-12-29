import type { FragmentDurableObjectHost } from "@fragno-dev/db/dispatchers/cloudflare-do/fragment-durable-object";
import type { ProjectConnectorFragmentConfig } from "@fragno-dev/project-connector-fragment/definition";
import { backofficeRootOwnerSchema, backofficeScopePathSegment } from "@leyway/api/v0/shared/scope";
import { RpcTarget } from "cloudflare:workers";

import type { BackofficeRuntimeEnv } from "@/backoffice-runtime/backoffice-runtime-env";
import { createBackofficeFragmentHttpTransport } from "@/backoffice-runtime/fragment-http-transport";
import { BackofficeKernel } from "@/backoffice-runtime/kernel";
import {
  backofficeContextScopeFromDurableObjectId,
  requireBackofficeContextScopeFromDurableObjectId,
  backofficeObjectScopeFromContextScope,
  type ProjectConnectorCommands,
} from "@/backoffice-runtime/object-registry";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import {
  createProjectConnectorServer,
  type ProjectConnectorFragment,
} from "@/fragno/project-connector";
import {
  encodeConnectorConnectionId,
  isConnectorOAuthReturnSegment,
} from "@/fragno/runtime-tools/families/integrations/connector-connection-id";
import { recordConnectorTriggerEvent } from "@/fragno/runtime-tools/families/integrations/connector-trigger-recording";
import { recordIntegrationConnectionState } from "@/fragno/runtime-tools/families/integrations/integration-events";
import { isProjectConnectorReturnUriAllowed } from "@/fragno/scoped-public-fragment-routes";

import type { BackofficeObjectState } from "./lib/backoffice-fragment-durable-object";
import type { BackofficeObjectImplementation } from "./lib/backoffice-object-implementation";
import {
  createScopedFragmentDurableObjectRuntime,
  type ScopedFragmentDurableObjectRuntime,
} from "./lib/scoped-fragment-durable-object";

type ProjectConnectorObjectEnv = Pick<
  BackofficeRuntimeEnv,
  | "OOMOL_CONNECTOR_BASE_URL"
  | "OOMOL_PROJECT_API_KEY"
  | "OOMOL_CONNECTOR_CATALOG_API_KEY"
  | "OOMOL_CONNECTOR_WEBHOOK_SECRET"
  | "BACKOFFICE_INTERNAL_REQUEST_SECRET"
>;
type ConfiguredProjectConnectorObject = {
  host: FragmentDurableObjectHost<ProjectConnectorFragmentConfig, ProjectConnectorFragment>;
  scopedRuntime: ScopedFragmentDurableObjectRuntime<ProjectConnectorFragment>;
};

/** Isolates provider bindings by the authoritative user, organization, or project object identity. */
export class ProjectConnectorObject extends RpcTarget implements ProjectConnectorCommands {
  readonly #configured: ConfiguredProjectConnectorObject | null;
  readonly #forwardHttpRequest: ReturnType<typeof createBackofficeFragmentHttpTransport>;

  constructor({
    state,
    env,
    nowEpochMs,
    runtime,
    implementation,
  }: {
    state: BackofficeObjectState;
    env: ProjectConnectorObjectEnv;
    nowEpochMs: () => number;
    runtime: BackofficeRuntimeServices;
    implementation: BackofficeObjectImplementation;
  }) {
    super();
    this.#forwardHttpRequest = createBackofficeFragmentHttpTransport({
      address: {
        binding: "PROJECT_CONNECTOR",
        scope: backofficeObjectScopeFromContextScope(
          requireBackofficeContextScopeFromDurableObjectId(state.id, "PROJECT_CONNECTOR"),
        ),
      },
      env,
      nowEpochMs,
    });
    const baseUrl = env.OOMOL_CONNECTOR_BASE_URL?.trim();
    const apiKey = env.OOMOL_PROJECT_API_KEY?.trim();
    if (!baseUrl || !apiKey) {
      this.#configured = null;
      return;
    }
    const host: FragmentDurableObjectHost<
      ProjectConnectorFragmentConfig,
      ProjectConnectorFragment
    > = implementation.createFragmentHost({
      name: "Connector",
      createRuntime: (config) =>
        createProjectConnectorServer(
          config,
          implementation.fragmentDatabase,
          new BackofficeKernel(runtime),
          scopedRuntime.requireOwnerScope().kind,
        ),
      onProcessError: (error) => {
        console.error("Connector hook processor error", error);
      },
      onDispatcherError: (error) => {
        console.warn("Connector hook dispatcher initialization failed", error);
      },
    });
    const scopedRuntime = createScopedFragmentDurableObjectRuntime({
      name: "Connector",
      state,
      ownerScope: backofficeContextScopeFromDurableObjectId(state.id, "PROJECT_CONNECTOR"),
      host,
      scopeSchema: backofficeRootOwnerSchema,
      createSource: function createScopedProjectConnectorConfig(
        scope,
      ): ProjectConnectorFragmentConfig {
        // Provider accounts are user-owned. Use the ID-backed user scope upstream; caller-supplied
        // identities and organization slugs are not authoritative account owners. An organization's
        // Connector serves only the catalog, so it never acts for this identity.
        const externalUserId = backofficeScopePathSegment(scope);
        return {
          baseUrl,
          apiKey,
          catalogApiKey: env.OOMOL_CONNECTOR_CATALOG_API_KEY?.trim() || null,
          getExternalUserId: () => externalUserId,
          webhookSecret: env.OOMOL_CONNECTOR_WEBHOOK_SECRET?.trim() || null,
          onTriggerEvent: async (delivery, context, gateway) => {
            // Deliveries reach only user scopes: the endpoint routes by the account's owner.
            if (scope.kind !== "user") {
              return;
            }
            await recordConnectorTriggerEvent(
              runtime.objects.automations.for(scope).commands,
              { scope, delivery, gateway },
              { propagationContext: context.capturePropagationContext() },
            );
          },
          onConnectionReadinessChanged: async (payload, context) => {
            await recordIntegrationConnectionState(
              runtime.objects.automations.for(scope).commands,
              {
                id: context.hookId.toString(),
                scope,
                service: payload.service,
                // Events name the setup address: a pending or failed attempt has no account yet.
                connectionId: encodeConnectorConnectionId([
                  "named",
                  payload.connection.projectId,
                  payload.connection.providerConfigId,
                  payload.connection.connectionName,
                ]),
                state: payload.ready ? "ready" : "unavailable",
                label: { name: payload.connection.connectionName, authMethod: "oauth" },
                occurredAt: context.createdAt,
                sequence: context.order,
              },
              { propagationContext: context.capturePropagationContext() },
            );
          },
          onConnectionDeleted: async (payload, context) => {
            await recordIntegrationConnectionState(
              runtime.objects.automations.for(scope).commands,
              {
                id: context.hookId.toString(),
                scope,
                service: payload.service,
                connectionId: encodeConnectorConnectionId([
                  "named",
                  payload.connection.projectId,
                  payload.connection.providerConfigId,
                  payload.connection.connectionName,
                ]),
                state: "disconnected",
                occurredAt: context.createdAt,
                sequence: context.order,
              },
              { propagationContext: context.capturePropagationContext() },
            );
          },
          allowedReturnUrls: (redirectUri) =>
            isProjectConnectorReturnUriAllowed({
              appOrigins: runtime.config.appOrigins,
              redirectUri,
              // Every return names its connection, so the return confirms that one alone.
              returnSegment: isConnectorOAuthReturnSegment,
            }),
        };
      },
    });
    this.#configured = { host, scopedRuntime };
    void state.blockConcurrencyWhile(async () => {
      await scopedRuntime.initializeFromOwnerScope();
    });
  }

  async alarm(): Promise<void> {
    if (this.#configured) {
      await this.#configured.scopedRuntime.alarm();
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (!this.#configured) {
      return Response.json(
        { code: "NOT_CONFIGURED", message: "Connector is not configured." },
        { status: 400 },
      );
    }
    const { host, scopedRuntime } = this.#configured;
    return await this.#forwardHttpRequest(request, async (verifiedRequest, options) =>
      host.fetch(await scopedRuntime.getRuntime(), verifiedRequest, options),
    );
  }
}
