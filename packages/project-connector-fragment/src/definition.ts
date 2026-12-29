import type { z } from "zod";

import { defineFragment } from "@fragno-dev/core";
import { withDatabase, type HookContext, type HookFn } from "@fragno-dev/db";

import {
  createProjectConnectorClient,
  ProjectConnectorClientError,
  type ProjectConnectorClientConfig,
} from "./project-connector-client";
import type {
  projectConnectorNamedConnectionSchema,
  projectConnectorProfileSchema,
} from "./project-connector-contracts";
import { projectConnectorSchema } from "./schema";

export interface ProjectConnectorConnectionReadinessChangedPayload {
  externalUserId: string;
  /** Provider service of the named connection's configuration, e.g. gmail. */
  service: string;
  connection: z.output<typeof projectConnectorNamedConnectionSchema>;
  /** Whether a confirmed account exists under this name. */
  ready: boolean;
}

export interface ProjectConnectorConnectionDeletedPayload {
  externalUserId: string;
  /** Provider service of the named connection's configuration, e.g. gmail. */
  service: string;
  connection: z.output<typeof projectConnectorNamedConnectionSchema>;
}

/** The account a delivery came from, as its subscription recorded it. */
export interface ProjectConnectorTriggerAccount {
  /** The gateway's connected account ID. */
  id: string;
  externalUserId: string;
  projectId: string;
  providerConfigId: string;
  connectionName: string;
  service: string;
}

/** One `trigger.message` delivery, recorded once, with the trigger's payload as the gateway sent it. */
export interface ProjectConnectorTriggerEventPayload {
  /** The gateway's envelope ID, which its retries repeat. */
  eventId: string;
  /** When the gateway created the event, in epoch milliseconds. */
  createdAt: number;
  subscriptionId: string;
  triggerId: string;
  account: ProjectConnectorTriggerAccount;
  payload: Record<string, unknown>;
}

/** Calls the gateway as the delivery's account, for what the trigger's payload leaves out. */
/**
 * An action's result for a trigger hook. The gateway refusing the call (4xx), such as for an action
 * the account's configuration does not allow, is a result; an outage throws, so the hook retries.
 */
export type ProjectConnectorTriggerExecution =
  | { status: "executed"; output: unknown }
  | { status: "refused"; code: string };

export interface ProjectConnectorTriggerAccountGateway {
  execute(
    actionId: string,
    input: Record<string, unknown>,
  ): Promise<ProjectConnectorTriggerExecution>;
  getProfile(): Promise<z.output<typeof projectConnectorProfileSchema>>;
}

/** Integrators own authentication and restrict OAuth return URLs; project keys remain server-only. */
export type ProjectConnectorFragmentConfig = ProjectConnectorClientConfig & {
  getExternalUserId: (headers: Headers) => string | null | Promise<string | null>;
  allowedReturnUrls: (url: URL) => boolean;
  /**
   * The project webhook's `whsec_...` secret, which signs every delivery to `POST /trigger-events`.
   * Null refuses deliveries with 503, so the gateway retries them until it is set.
   */
  webhookSecret: string | null;
  /**
   * Fires once per delivery, after it commits, and retries until it returns. It may call the
   * gateway as the delivery's account, such as for a header the trigger's payload lacks.
   */
  onTriggerEvent?: (
    payload: ProjectConnectorTriggerEventPayload,
    context: HookContext,
    gateway: ProjectConnectorTriggerAccountGateway,
  ) => Promise<void> | void;
  /**
   * Fires when a write changes whether a named connection has a confirmed account: not ready when
   * the first request for the name starts, ready when a refresh confirms its first account, and not
   * ready for a name left without an account when a refresh moves its account ID to another name.
   * The gateway does not report consent or revocation, so both are noticed only through refresh.
   */
  onConnectionReadinessChanged?: (
    payload: ProjectConnectorConnectionReadinessChangedPayload,
    context: HookContext,
  ) => Promise<void> | void;
  /**
   * Fires when `DELETE /connections/by-name` removes a name that had a request or an account. The
   * name has neither afterwards, until a new start.
   */
  onConnectionDeleted?: (
    payload: ProjectConnectorConnectionDeletedPayload,
    context: HookContext,
  ) => Promise<void> | void;
};

type ProjectConnectorHooksMap = {
  onConnectionReadinessChanged: HookFn<ProjectConnectorConnectionReadinessChangedPayload>;
  onConnectionDeleted: HookFn<ProjectConnectorConnectionDeletedPayload>;
  deleteGatewayAccount: HookFn<{ id: string; providerConfigId: string; externalUserId: string }>;
  onTriggerEvent: HookFn<ProjectConnectorTriggerEventPayload>;
  deleteGatewaySubscription: HookFn<{ id: string }>;
  expireTriggerEvent: HookFn<{ id: string }>;
};

/** OOMOL Project Connector dependencies and scoped account persistence. */
export const projectConnectorFragmentDefinition = defineFragment<ProjectConnectorFragmentConfig>(
  "project-connector-fragment",
)
  .extend(withDatabase(projectConnectorSchema))
  .withDependencies(({ config }) => ({
    projectConnector: createProjectConnectorClient(config),
  }))
  .provideHooks<ProjectConnectorHooksMap>(({ defineHook, config, deps }) => ({
    onConnectionReadinessChanged: defineHook(async function (payload) {
      await config.onConnectionReadinessChanged?.(payload, this);
    }),
    onConnectionDeleted: defineHook(async function (payload) {
      await config.onConnectionDeleted?.(payload, this);
    }),
    // Runs after the disconnect commits, since a deleted credential cannot be restored if the
    // disconnect then lost to a concurrent write. The gateway accepts repeated deletes, so retries
    // are safe.
    deleteGatewayAccount: defineHook(async function (account) {
      await deps.projectConnector.deleteAccount(account);
    }),
    onTriggerEvent: defineHook(async function (event) {
      const { account } = event;
      await config.onTriggerEvent?.(event, this, {
        execute: async (actionId, input) => {
          try {
            const { output } = await deps.projectConnector.execute(account, actionId, input);
            return { status: "executed", output };
          } catch (cause) {
            if (
              cause instanceof ProjectConnectorClientError &&
              cause.status >= 400 &&
              cause.status < 500
            ) {
              return { status: "refused", code: cause.code };
            }
            throw cause;
          }
        },
        getProfile: async () => await deps.projectConnector.getProfile(account.id),
      });
    }),
    // Like deleteGatewayAccount: after the commit, and safe to repeat.
    deleteGatewaySubscription: defineHook(async function ({ id }) {
      await deps.projectConnector.deleteTriggerSubscription(id);
    }),
    // The gateway stops retrying a delivery after about four hours; a week covers it.
    expireTriggerEvent: defineHook(async function ({ id }) {
      await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(projectConnectorSchema).findFirst("triggerEvent", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", id)),
          ),
        )
        .mutate(({ forSchema, retrieveResult: [event] }) => {
          if (event) {
            forSchema(projectConnectorSchema).delete("triggerEvent", event.id);
          }
        })
        .execute();
    }),
  }))
  .build();
