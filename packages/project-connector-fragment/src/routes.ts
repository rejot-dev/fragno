import { decodeCursor, type Cursor } from "@fragno-dev/db/cursor";
import { z } from "zod";

import { defineRoutes } from "@fragno-dev/core";

import { projectConnectorFragmentDefinition } from "./definition";
import {
  confirmProjectConnectorRequest,
  ProjectConnectorClientError,
  ProjectConnectorInputError,
} from "./project-connector-client";
import {
  projectConnectorAccountsSchema,
  projectConnectorNamedConnectionSchema,
  projectConnectorNamedRequestSchema,
  projectConnectorNamedAccountSchema,
  projectConnectorStatusSchema,
  projectConnectorProviderConfigsSchema,
  projectConnectorProvidersSchema,
  projectConnectorProviderActionsSchema,
  projectConnectorConnectInputSchema,
  projectConnectorConnectionSchema,
  projectConnectorConnectionRequestsSchema,
  projectConnectorConnectionDeletionSchema,
  projectConnectorProfileSchema,
  projectConnectorExecutionSchema,
  projectConnectorProxyRequestSchema,
  projectConnectorProxyResultSchema,
  projectConnectorTriggerDeletionSchema,
  projectConnectorTriggerDeliveryResultSchema,
  projectConnectorTriggerMessageSchema,
  projectConnectorTriggerSubscriptionUpdateSchema,
  projectConnectorTriggerSubscribeInputSchema,
  projectConnectorTriggerSubscribeResultSchema,
  projectConnectorTriggerSubscriptionSchema,
  projectConnectorTriggerSubscriptionsSchema,
  projectConnectorWebhookEnvelopeSchema,
  type ProjectConnectorConnectionState,
} from "./project-connector-contracts";
import { projectConnectorSchema } from "./schema";
import { verifyProjectConnectorWebhookSignature } from "./webhook-signature";

function serializeProjectConnectorRequest(
  saved: Omit<z.output<typeof projectConnectorConnectionSchema>, "id"> & {
    id: { toString(): string };
  },
): z.output<typeof projectConnectorConnectionSchema> {
  return {
    id: saved.id.toString(),
    projectId: saved.projectId,
    providerConfigId: saved.providerConfigId,
    externalUserId: saved.externalUserId,
    service: saved.service,
    connectionName: saved.connectionName,
    authorizationUrl: saved.authorizationUrl,
    expiresAt: saved.expiresAt,
    state: saved.state,
  };
}

const REQUEST_PAGE_SIZE = 25;

const TRIGGER_EVENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function serializeTriggerSubscription(
  subscription: {
    id: { toString(): string };
    accountId: string;
    triggerId: string;
    config: Record<string, unknown>;
  },
  gateway: z.output<typeof projectConnectorTriggerSubscriptionSchema>["gateway"],
): z.output<typeof projectConnectorTriggerSubscriptionSchema> {
  return {
    id: subscription.id.toString(),
    accountId: subscription.accountId,
    triggerId: subscription.triggerId,
    config: subscription.config,
    gateway,
  };
}

/** Authenticated routes never accept a product user ID or account binding from the browser. */
export const projectConnectorRoutes = defineRoutes(projectConnectorFragmentDefinition).create(
  ({ config, deps, defineRoute }) => [
    defineRoute({
      method: "GET",
      path: "/provider-configs",
      outputSchema: projectConnectorProviderConfigsSchema,
      errorCodes: ["UNAUTHENTICATED", "PROJECT_CONNECTOR_ERROR"],
      handler: async function ({ headers }, { json, error }) {
        if (!(await config.getExternalUserId(headers))) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        try {
          return json(await deps.projectConnector.listProviderConfigs());
        } catch (cause) {
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "GET",
      path: "/providers",
      outputSchema: projectConnectorProvidersSchema,
      errorCodes: ["UNAUTHENTICATED", "PROJECT_CONNECTOR_ERROR"],
      handler: async function ({ headers }, { json, error }) {
        if (!(await config.getExternalUserId(headers))) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        try {
          return json(await deps.projectConnector.listProviders());
        } catch (cause) {
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "GET",
      path: "/provider-configs/:providerConfigId/actions",
      outputSchema: projectConnectorProviderActionsSchema,
      errorCodes: ["UNAUTHENTICATED", "PROVIDER_CONFIG_NOT_FOUND", "PROJECT_CONNECTOR_ERROR"],
      handler: async function ({ headers, pathParams }, { json, error }) {
        if (!(await config.getExternalUserId(headers))) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        try {
          const actions = await deps.projectConnector.listProviderActions(
            pathParams.providerConfigId,
          );
          if (!actions) {
            return error(
              {
                code: "PROVIDER_CONFIG_NOT_FOUND",
                message: "Provider configuration not found",
              },
              404,
            );
          }
          return json(actions);
        } catch (cause) {
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "GET",
      path: "/status",
      outputSchema: projectConnectorStatusSchema,
      errorCodes: ["UNAUTHENTICATED", "PROJECT_CONNECTOR_ERROR"],
      handler: async function ({ headers }, { json, error }) {
        if (!(await config.getExternalUserId(headers))) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        try {
          return json(await deps.projectConnector.check());
        } catch (cause) {
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "POST",
      path: "/connection-requests",
      inputSchema: projectConnectorConnectInputSchema,
      outputSchema: projectConnectorConnectionSchema,
      errorCodes: ["UNAUTHENTICATED", "RETURN_URI_NOT_ALLOWED", "PROJECT_CONNECTOR_ERROR"],
      handler: async function ({ headers, input }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        const body = await input.valid();
        if (!config.allowedReturnUrls(new URL(body.returnUri))) {
          return error(
            { code: "RETURN_URI_NOT_ALLOWED", message: "OAuth return URL is not allowed" },
            400,
          );
        }
        try {
          const remote = await deps.projectConnector.connect(externalUserId, body);
          if (
            remote.externalUserId !== externalUserId ||
            remote.connectionName !== body.connectionName ||
            ("providerConfigId" in body
              ? remote.providerConfigId !== body.providerConfigId
              : remote.service !== body.service)
          ) {
            throw new ProjectConnectorClientError("connection_identity_mismatch", 502);
          }
          const connection = {
            id: remote.id,
            projectId: remote.projectId,
            providerConfigId: remote.providerConfigId,
            externalUserId,
            service: remote.service,
            connectionName: remote.connectionName,
            authorizationUrl: remote.authorizationUrl,
            expiresAt: remote.expiresAt,
            state: { status: "initiated" as const },
          };
          const named = {
            projectId: remote.projectId,
            providerConfigId: remote.providerConfigId,
            connectionName: body.connectionName,
          };
          // Another attempt leaves a name that already has a confirmed account ready.
          const notReady = {
            externalUserId,
            service: remote.service,
            connection: named,
            ready: false,
          };
          if (body.replace) {
            // Starting over deletes every earlier request, pending ones included: their links are
            // abandoned, and refreshing them finds nothing to bind.
            await this.handlerTx()
              .retrieve(({ forSchema }) =>
                forSchema(projectConnectorSchema)
                  .findFirst("connectedAccount", (b) =>
                    b.whereIndex("idx_account_named_connection", (eb) =>
                      eb.and(
                        eb("externalUserId", "=", externalUserId),
                        eb("projectId", "=", named.projectId),
                        eb("providerConfigId", "=", named.providerConfigId),
                        eb("connectionName", "=", named.connectionName),
                      ),
                    ),
                  )
                  .find("connectionRequest", (b) =>
                    b
                      .whereIndex("idx_request_named_connection", (eb) =>
                        eb.and(
                          eb("externalUserId", "=", externalUserId),
                          eb("projectId", "=", named.projectId),
                          eb("providerConfigId", "=", named.providerConfigId),
                          eb("connectionName", "=", named.connectionName),
                        ),
                      )
                      .select(["id"]),
                  ),
              )
              .mutate(({ forSchema, retrieveResult: [account, earlier] }) => {
                const uow = forSchema(projectConnectorSchema);
                uow.create("connectionRequest", connection);
                for (const request of earlier) {
                  uow.delete("connectionRequest", request.id, (b) => b.check());
                }
                if (!account) {
                  uow.triggerHook("onConnectionReadinessChanged", notReady);
                }
              })
              .execute();
          } else {
            // Additive starts never read the name's requests, however long its history grows.
            await this.handlerTx()
              .retrieve(({ forSchema }) =>
                forSchema(projectConnectorSchema).findFirst("connectedAccount", (b) =>
                  b.whereIndex("idx_account_named_connection", (eb) =>
                    eb.and(
                      eb("externalUserId", "=", externalUserId),
                      eb("projectId", "=", named.projectId),
                      eb("providerConfigId", "=", named.providerConfigId),
                      eb("connectionName", "=", named.connectionName),
                    ),
                  ),
                ),
              )
              .mutate(({ forSchema, retrieveResult: [account] }) => {
                const uow = forSchema(projectConnectorSchema);
                uow.create("connectionRequest", connection);
                if (!account) {
                  uow.triggerHook("onConnectionReadinessChanged", notReady);
                }
              })
              .execute();
          }
          return json(connection);
        } catch (cause) {
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "GET",
      path: "/connection-requests/by-name",
      queryParameters: ["projectId", "providerConfigId", "connectionName"],
      outputSchema: projectConnectorNamedRequestSchema,
      errorCodes: ["UNAUTHENTICATED", "INVALID_SELECTOR", "CONNECTION_AMBIGUOUS"],
      handler: async function ({ headers, query }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        const selector = projectConnectorNamedConnectionSchema.safeParse({
          projectId: query.get("projectId"),
          providerConfigId: query.get("providerConfigId"),
          connectionName: query.get("connectionName"),
        });
        if (!selector.success) {
          return error(
            { code: "INVALID_SELECTOR", message: "Invalid named connection selector" },
            400,
          );
        }
        const [page] = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema).findWithCursor("connectionRequest", (b) =>
              b
                .whereIndex("idx_request_named_connection", (eb) =>
                  eb.and(
                    eb("externalUserId", "=", externalUserId),
                    eb("projectId", "=", selector.data.projectId),
                    eb("providerConfigId", "=", selector.data.providerConfigId),
                    eb("connectionName", "=", selector.data.connectionName),
                  ),
                )
                .orderByIndex("idx_request_named_connection", "asc")
                .pageSize(2),
            ),
          )
          .execute();
        if (page.items.length > 1) {
          return error(
            {
              code: "CONNECTION_AMBIGUOUS",
              message: "Project Connector named connection matches multiple OAuth requests.",
            },
            409,
          );
        }
        const [saved] = page.items;
        return json({ request: saved ? serializeProjectConnectorRequest(saved) : null });
      },
    }),
    defineRoute({
      method: "GET",
      path: "/connection-requests/current",
      queryParameters: ["cursor"],
      outputSchema: projectConnectorConnectionRequestsSchema,
      errorCodes: ["UNAUTHENTICATED", "INVALID_CURSOR"],
      handler: async function ({ headers, query }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        let cursor: Cursor | null = null;
        const rawCursor = query.get("cursor");
        if (rawCursor) {
          try {
            cursor = decodeCursor(rawCursor);
            const requestId = cursor.indexValues["id"];
            if (
              cursor.indexName !== "idx_request_external_user_id" ||
              cursor.orderDirection !== "asc" ||
              cursor.pageSize !== REQUEST_PAGE_SIZE ||
              cursor.indexValues["externalUserId"] !== externalUserId ||
              typeof requestId !== "string" ||
              requestId.length === 0
            ) {
              throw new Error("Request cursor does not match this user or query");
            }
          } catch {
            return error({ code: "INVALID_CURSOR", message: "Invalid request cursor" }, 400);
          }
        }
        const [page] = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema).findWithCursor("connectionRequest", (b) => {
              const ordered = b
                .whereIndex("idx_request_external_user_id", (eb) =>
                  eb("externalUserId", "=", externalUserId),
                )
                .orderByIndex("idx_request_external_user_id", "asc")
                .pageSize(REQUEST_PAGE_SIZE);
              return cursor ? ordered.after(cursor) : ordered;
            }),
          )
          .execute();
        return json({
          requests: page.items.map(serializeProjectConnectorRequest),
          cursor: page.cursor?.encode() ?? null,
          hasNextPage: page.hasNextPage,
        });
      },
    }),
    defineRoute({
      method: "POST",
      path: "/connection-requests/:requestId/refresh",
      outputSchema: projectConnectorConnectionSchema,
      errorCodes: ["UNAUTHENTICATED", "REQUEST_NOT_FOUND", "PROJECT_CONNECTOR_ERROR"],
      handler: async function ({ headers, pathParams }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        let confirmed: ProjectConnectorConnectionState | null = null;
        try {
          const result = await this.handlerTx()
            .retrieve(({ forSchema }) =>
              forSchema(projectConnectorSchema)
                .findFirst("connectionRequest", (b) =>
                  b
                    .whereIndex("primary", (eb) => eb("id", "=", pathParams.requestId))
                    // Whether the request is its name's only one needs at most two of the name's.
                    .joinMany("named", "connectionRequest", (named) =>
                      named
                        .onIndex("idx_request_named_connection", (eb) =>
                          eb.and(
                            eb("externalUserId", "=", eb.parent("externalUserId")),
                            eb("projectId", "=", eb.parent("projectId")),
                            eb("providerConfigId", "=", eb.parent("providerConfigId")),
                            eb("connectionName", "=", eb.parent("connectionName")),
                          ),
                        )
                        .select(["id"])
                        .pageSize(2),
                    ),
                )
                // Confirmation supplies the account ID later; acquire owned IDs in the single read phase.
                .find("connectedAccount", (b) =>
                  b
                    .whereIndex("idx_account_external_user_id", (eb) =>
                      eb("externalUserId", "=", externalUserId),
                    )
                    .select(["id", "projectId", "providerConfigId", "service", "connectionName"]),
                )
                .find("deletedAccount", (b) =>
                  b
                    .whereIndex("idx_deleted_account_external_user_id", (eb) =>
                      eb("externalUserId", "=", externalUserId),
                    )
                    .select(["id"]),
                ),
            )
            .afterRetrieve(async (_uow, [saved]) => {
              // OCC retries must not reuse a confirmation prepared for an older snapshot.
              confirmed = null;
              if (
                !saved ||
                saved.externalUserId !== externalUserId ||
                saved.state.status !== "initiated"
              ) {
                return;
              }
              const remote = await deps.projectConnector.getConnectionRequest(saved.id.toString());
              confirmed = confirmProjectConnectorRequest(
                { ...saved, id: saved.id.toString() },
                remote,
              );
            })
            .mutate(({ forSchema, retrieveResult: [saved, accounts, deleted] }) => {
              if (!saved || saved.externalUserId !== externalUserId) {
                return null;
              }
              const reported: ProjectConnectorConnectionState = confirmed ?? saved.state;
              // The gateway keeps reporting consent that confirmed an account a disconnect deleted,
              // even under another name, which would bind a credential that no longer works.
              const state: ProjectConnectorConnectionState =
                reported.status === "connected" &&
                deleted.some((account) => account.id.toString() === reported.connectedAccountId)
                  ? {
                      status: "failed",
                      errorCode: "account_disconnected",
                      errorMessage: "The account was disconnected while consent completed.",
                    }
                  : reported;
              const uow = forSchema(projectConnectorSchema);
              if (saved.state.status === "initiated" && state.status !== "initiated") {
                uow.update("connectionRequest", saved.id, (b) => b.set({ state }).check());
                if (state.status === "connected") {
                  const existing = accounts.find(
                    (account) => account.id.toString() === state.connectedAccountId,
                  );
                  const sameName =
                    (named: (typeof accounts)[number] | typeof saved) =>
                    (other: (typeof accounts)[number]) =>
                      other.projectId === named.projectId &&
                      other.providerConfigId === named.providerConfigId &&
                      other.connectionName === named.connectionName;
                  // A replacing start deleted the name's other requests, so its request is the
                  // name's only one, and its account becomes the name's only one. Additive starts
                  // leave several requests and keep every account.
                  if (saved.named.length === 1) {
                    for (const account of accounts) {
                      if (account !== existing && sameName(saved)(account)) {
                        uow.delete("connectedAccount", account.id, (b) => b.check());
                      }
                    }
                  }
                  // The read misses a deletion committed while the gateway answered, such as of
                  // another name the account was bound and disconnected under meanwhile.
                  uow.checkAbsent("deletedAccount", "primary", { id: state.connectedAccountId });
                  const binding = {
                    projectId: saved.projectId,
                    providerConfigId: saved.providerConfigId,
                    service: saved.service,
                    connectionName: saved.connectionName,
                  };
                  if (existing) {
                    // Reauthorization rebinds only the same owned account ID, not other accounts
                    // sharing its name. Updating in place advances the row's version, so a
                    // disconnect of its old name that read it conflicts instead of deleting it here.
                    uow.update("connectedAccount", existing.id, (b) => b.set(binding).check());
                  } else {
                    // An incoming ID belonging to another user must fail the create, never replace
                    // their binding.
                    uow.create("connectedAccount", {
                      id: state.connectedAccountId,
                      externalUserId: saved.externalUserId,
                      ...binding,
                    });
                  }
                  // Reauthorization can move the account to this name, leaving its old name without one.
                  if (
                    existing &&
                    !sameName(saved)(existing) &&
                    !accounts.some((account) => account !== existing && sameName(existing)(account))
                  ) {
                    uow.triggerHook("onConnectionReadinessChanged", {
                      externalUserId,
                      service: existing.service,
                      connection: {
                        projectId: existing.projectId,
                        providerConfigId: existing.providerConfigId,
                        connectionName: existing.connectionName,
                      },
                      ready: false,
                    });
                  }
                  const wasReady = accounts.some(sameName(saved));
                  if (!wasReady) {
                    uow.triggerHook("onConnectionReadinessChanged", {
                      externalUserId,
                      service: saved.service,
                      connection: {
                        projectId: saved.projectId,
                        providerConfigId: saved.providerConfigId,
                        connectionName: saved.connectionName,
                      },
                      ready: true,
                    });
                  }
                }
              }
              return serializeProjectConnectorRequest({ ...saved, state });
            })
            .execute();
          if (!result) {
            return error(
              { code: "REQUEST_NOT_FOUND", message: "Connection request not found" },
              404,
            );
          }
          return json(result);
        } catch (cause) {
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "GET",
      path: "/accounts",
      queryParameters: ["cursor"],
      outputSchema: projectConnectorAccountsSchema,
      errorCodes: ["UNAUTHENTICATED", "INVALID_CURSOR"],
      handler: async function ({ headers, query }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        let cursor: Cursor | null = null;
        const rawCursor = query.get("cursor");
        if (rawCursor) {
          try {
            cursor = decodeCursor(rawCursor);
            const accountId = cursor.indexValues["id"];
            if (
              cursor.indexName !== "idx_account_external_user_id" ||
              cursor.orderDirection !== "asc" ||
              cursor.pageSize !== 25 ||
              cursor.indexValues["externalUserId"] !== externalUserId ||
              typeof accountId !== "string" ||
              accountId.length === 0
            ) {
              throw new Error("Account cursor does not match this user or query");
            }
          } catch {
            return error({ code: "INVALID_CURSOR", message: "Invalid account cursor" }, 400);
          }
        }
        const [page] = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema).findWithCursor("connectedAccount", (b) => {
              const ordered = b
                .whereIndex("idx_account_external_user_id", (eb) =>
                  eb("externalUserId", "=", externalUserId),
                )
                .orderByIndex("idx_account_external_user_id", "asc")
                .pageSize(25);
              return cursor ? ordered.after(cursor) : ordered;
            }),
          )
          .execute();
        return json({
          accounts: page.items.map((account) => ({
            id: account.id.toString(),
            projectId: account.projectId,
            providerConfigId: account.providerConfigId,
            externalUserId: account.externalUserId,
            service: account.service,
            connectionName: account.connectionName,
          })),
          cursor: page.cursor?.encode() ?? null,
          hasNextPage: page.hasNextPage,
        });
      },
    }),
    defineRoute({
      method: "GET",
      path: "/accounts/by-name",
      queryParameters: ["projectId", "providerConfigId", "connectionName"],
      outputSchema: projectConnectorNamedAccountSchema,
      errorCodes: ["UNAUTHENTICATED", "INVALID_SELECTOR", "CONNECTION_AMBIGUOUS"],
      handler: async function ({ headers, query }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        const selector = projectConnectorNamedConnectionSchema.safeParse({
          projectId: query.get("projectId"),
          providerConfigId: query.get("providerConfigId"),
          connectionName: query.get("connectionName"),
        });
        if (!selector.success) {
          return error(
            { code: "INVALID_SELECTOR", message: "Invalid named connection selector" },
            400,
          );
        }
        const [page] = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema).findWithCursor("connectedAccount", (b) =>
              b
                .whereIndex("idx_account_named_connection", (eb) =>
                  eb.and(
                    eb("externalUserId", "=", externalUserId),
                    eb("projectId", "=", selector.data.projectId),
                    eb("providerConfigId", "=", selector.data.providerConfigId),
                    eb("connectionName", "=", selector.data.connectionName),
                  ),
                )
                .orderByIndex("idx_account_named_connection", "asc")
                .pageSize(2),
            ),
          )
          .execute();
        if (page.items.length > 1) {
          return error(
            {
              code: "CONNECTION_AMBIGUOUS",
              message: "Project Connector named connection matches multiple confirmed accounts.",
            },
            409,
          );
        }
        const [account] = page.items;
        return json({
          account: account
            ? {
                id: account.id.toString(),
                projectId: account.projectId,
                providerConfigId: account.providerConfigId,
                externalUserId: account.externalUserId,
                service: account.service,
                connectionName: account.connectionName,
              }
            : null,
        });
      },
    }),
    defineRoute({
      method: "DELETE",
      path: "/connections/by-name",
      queryParameters: ["projectId", "providerConfigId", "connectionName"],
      outputSchema: projectConnectorConnectionDeletionSchema,
      errorCodes: ["UNAUTHENTICATED", "INVALID_SELECTOR"],
      handler: async function ({ headers, query }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        const selector = projectConnectorNamedConnectionSchema.safeParse({
          projectId: query.get("projectId"),
          providerConfigId: query.get("providerConfigId"),
          connectionName: query.get("connectionName"),
        });
        if (!selector.success) {
          return error(
            { code: "INVALID_SELECTOR", message: "Invalid named connection selector" },
            400,
          );
        }
        const named = selector.data;
        const deleted = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema)
              .find("connectedAccount", (b) =>
                b.whereIndex("idx_account_named_connection", (eb) =>
                  eb.and(
                    eb("externalUserId", "=", externalUserId),
                    eb("projectId", "=", named.projectId),
                    eb("providerConfigId", "=", named.providerConfigId),
                    eb("connectionName", "=", named.connectionName),
                  ),
                ),
              )
              .find("connectionRequest", (b) =>
                b
                  .whereIndex("idx_request_named_connection", (eb) =>
                    eb.and(
                      eb("externalUserId", "=", externalUserId),
                      eb("projectId", "=", named.projectId),
                      eb("providerConfigId", "=", named.providerConfigId),
                      eb("connectionName", "=", named.connectionName),
                    ),
                  )
                  .select(["id", "service"]),
              )
              .find("triggerSubscription", (b) =>
                b.whereIndex("idx_trigger_subscription_external_user_id", (eb) =>
                  eb("externalUserId", "=", externalUserId),
                ),
              ),
          )
          .mutate(({ forSchema, retrieveResult: [accounts, requests, subscriptions] }) => {
            const service = accounts[0]?.service ?? requests[0]?.service;
            if (service === undefined) {
              return false;
            }
            const uow = forSchema(projectConnectorSchema);
            for (const account of accounts) {
              uow.delete("connectedAccount", account.id, (b) => b.check());
              // The gateway deletes the credential only once this commits, and the record keeps
              // refresh from binding the account again, then and afterwards.
              const deleted = {
                id: account.id.toString(),
                providerConfigId: account.providerConfigId,
                externalUserId,
              };
              uow.create("deletedAccount", deleted);
              uow.triggerHook("deleteGatewayAccount", deleted);
              // No subscription outlives its account at the gateway either.
              for (const subscription of subscriptions) {
                if (subscription.accountId === deleted.id) {
                  uow.delete("triggerSubscription", subscription.id, (b) => b.check());
                  uow.triggerHook("deleteGatewaySubscription", { id: subscription.id.toString() });
                }
              }
            }
            // Requests go too: the gateway keeps a confirmed request pointing at the deleted
            // account, and a deleted request never binds.
            for (const request of requests) {
              uow.delete("connectionRequest", request.id, (b) => b.check());
            }
            uow.triggerHook("onConnectionDeleted", { externalUserId, service, connection: named });
            return true;
          })
          .execute();
        return json({ deleted });
      },
    }),
    defineRoute({
      method: "GET",
      path: "/accounts/:accountId/profile",
      outputSchema: projectConnectorProfileSchema,
      errorCodes: ["UNAUTHENTICATED", "ACCOUNT_NOT_FOUND", "PROJECT_CONNECTOR_ERROR"],
      handler: async function ({ headers, pathParams }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        const [account] = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema).findFirst("connectedAccount", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", pathParams.accountId)),
            ),
          )
          .execute();
        if (!account || account.externalUserId !== externalUserId) {
          return error({ code: "ACCOUNT_NOT_FOUND", message: "Connected account not found" }, 404);
        }
        try {
          const profile = await deps.projectConnector.getProfile(account.id.toString());
          if (
            profile.connectedAccountId !== account.id.toString() ||
            profile.externalUserId !== externalUserId ||
            profile.service !== account.service
          ) {
            throw new ProjectConnectorClientError("account_identity_mismatch", 502);
          }
          return json(profile);
        } catch (cause) {
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "POST",
      path: "/accounts/:accountId/actions/:actionId",
      inputSchema: z.strictObject({ input: z.record(z.string(), z.unknown()) }),
      outputSchema: projectConnectorExecutionSchema,
      errorCodes: [
        "UNAUTHENTICATED",
        "ACCOUNT_NOT_FOUND",
        "ACTION_SERVICE_MISMATCH",
        "INVALID_ACTION_INPUT",
        "PROJECT_CONNECTOR_ERROR",
      ],
      handler: async function ({ headers, pathParams, input }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        const body = await input.valid();
        const [account] = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema).findFirst("connectedAccount", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", pathParams.accountId)),
            ),
          )
          .execute();
        if (!account || account.externalUserId !== externalUserId) {
          return error({ code: "ACCOUNT_NOT_FOUND", message: "Connected account not found" }, 404);
        }
        // Pinning providerConfigId overrides Connector's actionId-prefix service check, so we keep
        // accounts to their own service's actions here.
        if (!pathParams.actionId.startsWith(`${account.service}.`)) {
          return error(
            {
              code: "ACTION_SERVICE_MISMATCH",
              message: "Action must belong to the connected account service",
            },
            400,
          );
        }
        try {
          return json(
            await deps.projectConnector.execute(
              { ...account, id: account.id.toString() },
              pathParams.actionId,
              body.input,
            ),
          );
        } catch (cause) {
          // The caller's input, not the gateway, is at fault: a retry gets the same refusal.
          if (cause instanceof ProjectConnectorInputError) {
            return error(
              { code: "INVALID_ACTION_INPUT", message: cause.problem },
              cause.status === 404 ? 404 : 400,
            );
          }
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "POST",
      path: "/accounts/:accountId/proxy",
      inputSchema: projectConnectorProxyRequestSchema,
      outputSchema: projectConnectorProxyResultSchema,
      errorCodes: [
        "UNAUTHENTICATED",
        "ACCOUNT_NOT_FOUND",
        "INVALID_PROXY_REQUEST",
        "PROXY_NOT_SUPPORTED",
        "PROJECT_CONNECTOR_ERROR",
      ],
      handler: async function ({ headers, pathParams, input }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        const body = await input.valid();
        const [account] = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema).findFirst("connectedAccount", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", pathParams.accountId)),
            ),
          )
          .execute();
        if (!account || account.externalUserId !== externalUserId) {
          return error({ code: "ACCOUNT_NOT_FOUND", message: "Connected account not found" }, 404);
        }
        try {
          return json(
            await deps.projectConnector.proxy({ ...account, id: account.id.toString() }, body),
          );
        } catch (cause) {
          if (cause instanceof ProjectConnectorInputError) {
            return error({ code: "INVALID_PROXY_REQUEST", message: cause.problem }, 400);
          }
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          // The provider configuration decides; a retry gets the same refusal.
          if (cause.code === "proxy_not_supported") {
            return error(
              {
                code: "PROXY_NOT_SUPPORTED",
                message: "The account's provider configuration does not allow proxy requests",
              },
              400,
            );
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "GET",
      path: "/accounts/:accountId/trigger-subscriptions",
      outputSchema: projectConnectorTriggerSubscriptionsSchema,
      errorCodes: ["UNAUTHENTICATED", "ACCOUNT_NOT_FOUND", "PROJECT_CONNECTOR_ERROR"],
      handler: async function ({ headers, pathParams }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        const [account, subscriptions] = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema)
              .findFirst("connectedAccount", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", pathParams.accountId)),
              )
              .find("triggerSubscription", (b) =>
                b.whereIndex("idx_trigger_subscription_account", (eb) =>
                  eb("accountId", "=", pathParams.accountId),
                ),
              ),
          )
          .execute();
        if (!account || account.externalUserId !== externalUserId) {
          return error({ code: "ACCOUNT_NOT_FOUND", message: "Connected account not found" }, 404);
        }
        try {
          const gateway = subscriptions.length
            ? await deps.projectConnector.listTriggerSubscriptions({
                externalUserId,
                id: pathParams.accountId,
              })
            : [];
          return json({
            subscriptions: subscriptions.map((subscription) =>
              serializeTriggerSubscription(
                subscription,
                gateway.find(({ id }) => id === subscription.id.toString())?.state ?? null,
              ),
            ),
          });
        } catch (cause) {
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "POST",
      path: "/accounts/:accountId/trigger-subscriptions",
      inputSchema: projectConnectorTriggerSubscribeInputSchema,
      outputSchema: projectConnectorTriggerSubscribeResultSchema,
      errorCodes: [
        "UNAUTHENTICATED",
        "ACCOUNT_NOT_FOUND",
        "TRIGGER_SERVICE_MISMATCH",
        "INVALID_TRIGGER_CONFIG",
        "TRIGGER_SUBSCRIPTION_REFUSED",
        "PROJECT_CONNECTOR_ERROR",
      ],
      handler: async function ({ headers, pathParams, input }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        const body = await input.valid();
        const [account, existing] = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema)
              .findFirst("connectedAccount", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", pathParams.accountId)),
              )
              .findFirst("triggerSubscription", (b) =>
                b.whereIndex("idx_trigger_subscription_account", (eb) =>
                  eb.and(
                    eb("accountId", "=", pathParams.accountId),
                    eb("triggerId", "=", body.triggerId),
                  ),
                ),
              ),
          )
          .execute();
        if (!account || account.externalUserId !== externalUserId) {
          return error({ code: "ACCOUNT_NOT_FOUND", message: "Connected account not found" }, 404);
        }
        if (!body.triggerId.startsWith(`${account.service}.`)) {
          return error(
            {
              code: "TRIGGER_SERVICE_MISMATCH",
              message: "Trigger must belong to the connected account service",
            },
            400,
          );
        }
        const gatewayAccount = { externalUserId, id: account.id.toString() };
        try {
          // Every use of a trigger shares the account's one subscription to it.
          if (existing) {
            const gateway = await deps.projectConnector.listTriggerSubscriptions(gatewayAccount);
            return json({
              subscription: serializeTriggerSubscription(
                existing,
                gateway.find(({ id }) => id === existing.id.toString())?.state ?? null,
              ),
              created: false,
            });
          }
          const created = await deps.projectConnector.createTriggerSubscription(
            gatewayAccount,
            body,
          );
          const row = {
            id: created.id,
            accountId: gatewayAccount.id,
            externalUserId,
            projectId: account.projectId,
            providerConfigId: account.providerConfigId,
            connectionName: account.connectionName,
            service: account.service,
            triggerId: body.triggerId,
            config: body.config,
          };
          await this.handlerTx()
            .mutate(({ forSchema }) => {
              forSchema(projectConnectorSchema).create("triggerSubscription", row);
            })
            .execute();
          return json({
            subscription: serializeTriggerSubscription(row, created.state),
            created: true,
          });
        } catch (cause) {
          if (cause instanceof ProjectConnectorInputError) {
            return error({ code: "INVALID_TRIGGER_CONFIG", message: cause.problem }, 400);
          }
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          // The gateway refuses for reasons a retry does not fix, such as no project webhook for
          // the event or no credit; its code says which.
          if (cause.status >= 400 && cause.status < 500) {
            return error({ code: "TRIGGER_SUBSCRIPTION_REFUSED", message: cause.message }, 409);
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "PATCH",
      path: "/trigger-subscriptions/:subscriptionId",
      inputSchema: projectConnectorTriggerSubscriptionUpdateSchema,
      outputSchema: projectConnectorTriggerSubscriptionSchema,
      errorCodes: [
        "UNAUTHENTICATED",
        "SUBSCRIPTION_NOT_FOUND",
        "TRIGGER_UPDATE_REFUSED",
        "PROJECT_CONNECTOR_ERROR",
      ],
      handler: async function ({ headers, pathParams, input }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        const body = await input.valid();
        const [subscription] = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema).findFirst("triggerSubscription", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", pathParams.subscriptionId)),
            ),
          )
          .execute();
        if (!subscription || subscription.externalUserId !== externalUserId) {
          return error(
            { code: "SUBSCRIPTION_NOT_FOUND", message: "Trigger subscription not found" },
            404,
          );
        }
        try {
          const updated = await deps.projectConnector.updateTriggerSubscription(
            subscription.id.toString(),
            body,
          );
          return json(serializeTriggerSubscription(subscription, updated.state));
        } catch (cause) {
          if (!(cause instanceof ProjectConnectorClientError)) {
            throw cause;
          }
          // Such as an interval below the trigger's minimum; retrying the same change fails again.
          if (cause.status >= 400 && cause.status < 500) {
            return error({ code: "TRIGGER_UPDATE_REFUSED", message: cause.message }, 409);
          }
          return error({ code: "PROJECT_CONNECTOR_ERROR", message: cause.message }, 502);
        }
      },
    }),
    defineRoute({
      method: "DELETE",
      path: "/trigger-subscriptions/:subscriptionId",
      outputSchema: projectConnectorTriggerDeletionSchema,
      errorCodes: ["UNAUTHENTICATED"],
      handler: async function ({ headers, pathParams }, { json, error }) {
        const externalUserId = await config.getExternalUserId(headers);
        if (!externalUserId) {
          return error({ code: "UNAUTHENTICATED", message: "Authentication required" }, 401);
        }
        const deleted = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema).findFirst("triggerSubscription", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", pathParams.subscriptionId)),
            ),
          )
          .mutate(({ forSchema, retrieveResult: [subscription] }) => {
            if (!subscription || subscription.externalUserId !== externalUserId) {
              return false;
            }
            const uow = forSchema(projectConnectorSchema);
            uow.delete("triggerSubscription", subscription.id, (b) => b.check());
            uow.triggerHook("deleteGatewaySubscription", { id: subscription.id.toString() });
            return true;
          })
          .execute();
        return json({ deleted });
      },
    }),
    defineRoute({
      method: "POST",
      path: "/trigger-events",
      outputSchema: projectConnectorTriggerDeliveryResultSchema,
      errorCodes: ["WEBHOOK_NOT_CONFIGURED", "INVALID_SIGNATURE", "INVALID_ENVELOPE"],
      handler: async function ({ headers, rawBody }, { json, error }) {
        // Unset, the gateway keeps retrying until it is.
        if (config.webhookSecret === null) {
          return error(
            { code: "WEBHOOK_NOT_CONFIGURED", message: "No webhook secret is configured" },
            503,
          );
        }
        const body = rawBody ?? "";
        const signed = await verifyProjectConnectorWebhookSignature({
          secret: config.webhookSecret,
          header: headers.get("x-oo-signature"),
          rawBody: body,
          nowEpochMs: Date.now(),
        });
        if (!signed) {
          return error({ code: "INVALID_SIGNATURE", message: "Invalid webhook signature" }, 401);
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(body);
        } catch {
          return error({ code: "INVALID_ENVELOPE", message: "Invalid webhook envelope" }, 400);
        }
        const envelope = projectConnectorWebhookEnvelopeSchema.safeParse(parsed);
        if (!envelope.success) {
          return error({ code: "INVALID_ENVELOPE", message: "Invalid webhook envelope" }, 400);
        }
        if (envelope.data.type !== "trigger.message") {
          return json({ recorded: false });
        }
        const message = projectConnectorTriggerMessageSchema.safeParse(envelope.data.data);
        if (!message.success) {
          return error({ code: "INVALID_ENVELOPE", message: "Invalid trigger message" }, 400);
        }
        const { id: eventId, createdAt } = envelope.data;
        const delivery = message.data;
        const recorded = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(projectConnectorSchema)
              .findFirst("triggerSubscription", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", delivery.subscriptionId)),
              )
              .findFirst("triggerEvent", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", eventId)),
              ),
          )
          .mutate(({ forSchema, retrieveResult: [subscription, seen] }) => {
            // A late delivery after an unsubscribe, or one for another user, is not ours to keep;
            // acknowledging it stops the retries.
            if (
              seen ||
              !subscription ||
              subscription.accountId !== delivery.connectedAccountId ||
              subscription.externalUserId !== delivery.externalUserId ||
              subscription.triggerId !== delivery.triggerId
            ) {
              return false;
            }
            const uow = forSchema(projectConnectorSchema);
            uow.create("triggerEvent", { id: eventId, subscriptionId: delivery.subscriptionId });
            uow.triggerHook("onTriggerEvent", {
              eventId,
              createdAt,
              subscriptionId: delivery.subscriptionId,
              triggerId: delivery.triggerId,
              account: {
                id: subscription.accountId,
                externalUserId: subscription.externalUserId,
                projectId: subscription.projectId,
                providerConfigId: subscription.providerConfigId,
                connectionName: subscription.connectionName,
                service: subscription.service,
              },
              payload: delivery.payload,
            });
            uow.triggerHook(
              "expireTriggerEvent",
              { id: eventId },
              { processAt: new Date(Date.now() + TRIGGER_EVENT_RETENTION_MS) },
            );
            return true;
          })
          .execute();
        return json({ recorded });
      },
    }),
  ],
);
