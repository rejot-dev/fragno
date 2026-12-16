import { defineFragment } from "@fragno-dev/core";
import { withDatabase, type HookContext, type HookFn, type TypedUnitOfWork } from "@fragno-dev/db";

import type {
  ApiFragmentConfig as BaseApiFragmentConfig,
  ApiRequestInput,
  WebhookDelivery,
  WebhookEndpoint,
} from "./api-types";
import { apiSchema } from "./schema";
import {
  apiAuthReadyUntil,
  createOAuthCallbackSnapshot,
  createOAuthStartSnapshot,
  isApiAuthReady,
  performApiRequest,
  resolveApiOperationAuth,
  storedAuthPayloadSchema,
} from "./services";

export interface ApiConnectionHookSnapshot {
  slug: string;
  name: string | null;
  baseUrl: string;
  authMode: string;
  status: string;
}

export interface ApiConnectionChangedPayload {
  connectionId: string;
  connection: ApiConnectionHookSnapshot;
}

export interface ApiConnectionDeletedPayload {
  connectionId: string;
  previous: ApiConnectionHookSnapshot;
}

export interface ApiConnectionReadinessChangedPayload {
  connectionId: string;
  /** Whether stored auth can authorize requests; providers can still reject it. */
  ready: boolean;
}

/**
 * A readiness change as delivered. The connection is read at delivery rather than stored with the
 * hook, so it is the current connection, or null after it was deleted.
 */
export interface ApiConnectionReadinessChange extends ApiConnectionReadinessChangedPayload {
  connection: ApiConnectionHookSnapshot | null;
}

/** The token stored when expiry was scheduled; a later write replaces it and reports itself. */
interface InternalAuthExpiredPayload {
  connectionId: string;
  expiresAt: string;
}

/** Names the stored delivery; the endpoint and delivery IDs let hook queues be read at a glance. */
interface InternalWebhookReceivedPayload {
  endpointId: string;
  deliveryId: string;
  hookId: string;
}

export interface WebhookEndpointHookSnapshot {
  name: WebhookEndpoint["name"];
  status: WebhookEndpoint["status"];
  authConfig: WebhookEndpoint["authConfig"];
  verification: WebhookEndpoint["verification"];
  deliveryIdentity: WebhookEndpoint["deliveryIdentity"];
  secretRefs: WebhookEndpoint["secretRefs"];
}

export type WebhookEndpointChangedPayload =
  | { change: "created"; endpointId: string; endpoint: WebhookEndpointHookSnapshot }
  | {
      change: "updated";
      endpointId: string;
      endpoint: WebhookEndpointHookSnapshot;
      /** The endpoint before the write, so consumers can tell what it changed. */
      previous: WebhookEndpointHookSnapshot;
    }
  | { change: "deleted"; endpointId: string };

export interface ApiFragmentHooksConfig {
  onConnectionChanged?: (
    payload: ApiConnectionChangedPayload,
    context: HookContext,
  ) => Promise<void> | void;
  onConnectionDeleted?: (
    payload: ApiConnectionDeletedPayload,
    context: HookContext,
  ) => Promise<void> | void;
  /**
   * Fires when a write changes whether the connection can authorize requests, or the name or auth
   * mode consumers show its readiness with, including creation, and when an access token without a
   * refresh token expires.
   */
  onConnectionReadinessChanged?: (
    payload: ApiConnectionReadinessChange,
    context: HookContext,
  ) => Promise<void> | void;
  onWebhookEndpointChanged?: (
    payload: WebhookEndpointChangedPayload,
    context: HookContext,
  ) => Promise<void> | void;
  onWebhookReceived?: (payload: WebhookDelivery, context: HookContext) => Promise<void> | void;
}

export type ApiFragmentConfig = BaseApiFragmentConfig & ApiFragmentHooksConfig;

export type ApiHooksMap = {
  onConnectionChanged: HookFn<ApiConnectionChangedPayload>;
  onConnectionDeleted: HookFn<ApiConnectionDeletedPayload>;
  onConnectionReadinessChanged: HookFn<ApiConnectionReadinessChangedPayload>;
  onAuthExpired: HookFn<InternalAuthExpiredPayload>;
  onWebhookEndpointChanged: HookFn<WebhookEndpointChangedPayload>;
  onWebhookReceived: HookFn<InternalWebhookReceivedPayload>;
};

type ApiUow = TypedUnitOfWork<typeof apiSchema, unknown[], unknown, ApiHooksMap>;

/** Expiry changes readiness without a write, so a write that starts the countdown schedules it. */
function scheduleAuthExpiry(
  uow: ApiUow,
  connectionId: string,
  authMode: string,
  after: { payload: string; expiresAt: Date | null },
) {
  const readyUntil = apiAuthReadyUntil(authMode, after);
  if (readyUntil && after.expiresAt && isApiAuthReady(authMode, after)) {
    uow.triggerHook(
      "onAuthExpired",
      { connectionId, expiresAt: after.expiresAt.toISOString() },
      { processAt: readyUntil },
    );
  }
}

function connectionHookSnapshot(connection: {
  id: { toString(): string } | string;
  name?: string | null;
  baseUrl: string;
  authMode: string;
  status: string;
}): ApiConnectionHookSnapshot {
  return {
    slug: connection.id.toString(),
    name: connection.name ?? null,
    baseUrl: connection.baseUrl,
    authMode: connection.authMode,
    status: connection.status,
  };
}

export function webhookDeliveryOfRow(row: {
  id: { toString(): string };
  endpointId: string;
  deliveryId: string;
  receivedAt: Date;
  headers: Record<string, string>;
  query: Record<string, string>;
  body: Record<string, unknown>;
  contentType: string | null;
}): WebhookDelivery {
  return {
    endpointId: row.endpointId,
    deliveryId: row.deliveryId,
    hookId: row.id.toString(),
    receivedAt: row.receivedAt.toISOString(),
    headers: row.headers,
    query: row.query,
    body: row.body,
    contentType: row.contentType,
  };
}

export const apiFragmentDefinition = defineFragment<ApiFragmentConfig>("api-fragment")
  .extend(withDatabase(apiSchema))
  // Dependencies are built only for server instances; clients read the routes without a config.
  .withDependencies(({ config }) => {
    if (
      !Number.isSafeInteger(config.webhookDeliveryRetentionMs) ||
      config.webhookDeliveryRetentionMs <= 0
    ) {
      throw new Error(
        `webhookDeliveryRetentionMs must be a positive whole number of milliseconds, got ${config.webhookDeliveryRetentionMs}.`,
      );
    }
    return { webhookDeliveryRetentionMs: config.webhookDeliveryRetentionMs };
  })
  .provideHooks<ApiHooksMap>(({ defineHook, config }) => ({
    onConnectionChanged: defineHook(async function (payload) {
      await config.onConnectionChanged?.(payload, this);
    }),
    onConnectionDeleted: defineHook(async function (payload) {
      await config.onConnectionDeleted?.(payload, this);
    }),
    onConnectionReadinessChanged: defineHook(async function (payload) {
      const connection = await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(apiSchema).findFirst("api_connection", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", payload.connectionId)),
          ),
        )
        .transformRetrieve(([connection]) => connection && connectionHookSnapshot(connection))
        .execute();
      await config.onConnectionReadinessChanged?.({ ...payload, connection }, this);
    }),
    onAuthExpired: defineHook(async function ({ connectionId, expiresAt }) {
      const expired = await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(apiSchema)
            .findFirst("api_connection", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", connectionId)),
            )
            .findFirst("secret", (b) =>
              b.whereIndex("idx_secret_connection_kind", (eb) =>
                eb.and(eb("connectionId", "=", connectionId), eb("kind", "=", "auth")),
              ),
            ),
        )
        .transformRetrieve(([connection, secret]) =>
          // The hook's due time already passed, so an untouched token is the expired one.
          connection !== null &&
          secret !== null &&
          secret.expiresAt?.getTime() === Date.parse(expiresAt) &&
          apiAuthReadyUntil(connection.authMode, secret) !== null
            ? connectionHookSnapshot(connection)
            : null,
        )
        .execute();
      if (expired) {
        await config.onConnectionReadinessChanged?.(
          { connectionId, ready: false, connection: expired },
          this,
        );
      }
    }),
    onWebhookEndpointChanged: defineHook(async function (payload) {
      await config.onWebhookEndpointChanged?.(payload, this);
    }),
    onWebhookReceived: defineHook(async function ({ hookId }) {
      const delivery = await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(apiSchema).findFirst("webhookDelivery", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", hookId)),
          ),
        )
        .transformRetrieve(([delivery]) => delivery)
        .execute();
      // The hook completes in a later transaction than `processedAt`, so a lost completion replays
      // it. Cleanup deletes only processed deliveries, so a missing one was processed too.
      if (delivery?.processedAt !== null) {
        return;
      }
      await config.onWebhookReceived?.(webhookDeliveryOfRow(delivery), this);
      await this.handlerTx()
        .mutate(({ forSchema }) => {
          forSchema(apiSchema).update("webhookDelivery", hookId, (b) =>
            b.set({ processedAt: new Date() }),
          );
        })
        .execute();
    }),
  }))
  .providesBaseService(({ defineService, config }) =>
    defineService({
      startOAuth: function (input: {
        connectionId: string;
        stateId: string;
        redirectUri: string;
        scopes?: string[];
        extraAuthorizationParams?: Record<string, string>;
        discardTokens: boolean;
      }) {
        return this.serviceTx(apiSchema)
          .retrieve((uow) =>
            uow
              .findFirst("api_connection", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.connectionId)),
              )
              .findFirst("secret", (b) =>
                b.whereIndex("idx_secret_connection_kind", (eb) =>
                  eb.and(eb("connectionId", "=", input.connectionId), eb("kind", "=", "auth")),
                ),
              ),
          )
          .transformRetrieve(async ([connection, secret]) => {
            if (!connection) {
              return { found: false as const, reason: "connection_not_found" as const };
            }
            if (!secret) {
              return { found: false as const, reason: "auth_not_configured" as const };
            }
            const auth = storedAuthPayloadSchema.parse(JSON.parse(secret.payload));
            if (auth.type !== "oauth") {
              return { found: false as const, reason: "auth_not_oauth" as const };
            }
            const snapshot = await createOAuthStartSnapshot({
              connection,
              auth,
              stateId: input.stateId,
              redirectUri: input.redirectUri,
              scopes: input.scopes,
              extraAuthorizationParams: input.extraAuthorizationParams,
            });
            // Keeps the client configuration; only consent evidence is discarded.
            const clientPayload = JSON.stringify({
              ...auth,
              tokens: undefined,
              redirectUri: undefined,
            });
            return {
              found: true as const,
              authorizationUrl: snapshot.authorizationUrl.toString(),
              oauthState: snapshot.oauthState,
              connectionId: connection.id.toString(),
              secretId: secret.id,
              clientPayload,
              discardChangesReadiness:
                isApiAuthReady(connection.authMode, secret) !==
                isApiAuthReady(connection.authMode, { payload: clientPayload, expiresAt: null }),
            };
          })
          .mutate(({ uow, retrieveResult }) => {
            if (!retrieveResult.found) {
              return retrieveResult;
            }
            uow.create("oauthState", {
              id: retrieveResult.oauthState.id,
              connectionId: retrieveResult.oauthState.connectionId,
              authorizationUrl: retrieveResult.oauthState.authorizationUrl,
              codeVerifier: retrieveResult.oauthState.codeVerifier,
              redirectUri: retrieveResult.oauthState.redirectUri,
              scope: retrieveResult.oauthState.scope,
              expiresAt: retrieveResult.oauthState.expiresAt,
              consumedAt: null,
            });
            if (input.discardTokens) {
              uow.update("secret", retrieveResult.secretId, (b) =>
                b
                  .set({
                    payload: retrieveResult.clientPayload,
                    expiresAt: null,
                    updatedAt: b.now(),
                  })
                  .check(),
              );
              if (retrieveResult.discardChangesReadiness) {
                uow.triggerHook("onConnectionReadinessChanged", {
                  connectionId: retrieveResult.connectionId,
                  ready: false,
                });
              }
            }
            return { found: true as const, authorizationUrl: retrieveResult.authorizationUrl };
          })
          .transform(({ retrieveResult }) => retrieveResult)
          .build();
      },

      completeOAuthCallback: function (input: { stateId: string; code: string }) {
        const stateConnectionSeparatorIndex = input.stateId.lastIndexOf(":");
        const connectionId =
          stateConnectionSeparatorIndex === -1
            ? ""
            : input.stateId.slice(0, stateConnectionSeparatorIndex);
        return this.serviceTx(apiSchema)
          .retrieve((uow) =>
            uow
              .findFirst("oauthState", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.stateId)),
              )
              .findFirst("api_connection", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", connectionId)),
              )
              .findFirst("secret", (b) =>
                b.whereIndex("idx_secret_connection_kind", (eb) =>
                  eb.and(eb("connectionId", "=", connectionId), eb("kind", "=", "auth")),
                ),
              ),
          )
          .transformRetrieve(async ([state, connection, secret]) => {
            if (!state || state.consumedAt || new Date(state.expiresAt).getTime() < Date.now()) {
              return { found: false as const, reason: "invalid_state" as const };
            }
            if (!connection) {
              return { found: false as const, reason: "connection_not_found" as const };
            }
            if (!secret) {
              return { found: false as const, reason: "auth_not_configured" as const };
            }
            const auth = storedAuthPayloadSchema.parse(JSON.parse(secret.payload));
            if (auth.type !== "oauth") {
              return { found: false as const, reason: "auth_not_oauth" as const };
            }
            const changes = await createOAuthCallbackSnapshot({
              config,
              stateId: input.stateId,
              code: input.code,
              state,
              auth,
            });
            return {
              found: true as const,
              connection,
              changes,
              wasReady: isApiAuthReady(connection.authMode, secret),
            };
          })
          .mutate(({ uow, retrieveResult }) => {
            if (!retrieveResult.found) {
              return retrieveResult;
            }
            const connectionId = retrieveResult.connection.id.toString();
            if (retrieveResult.changes.authPayload) {
              uow.update("secret", `${connectionId}:auth`, (b) =>
                b.set({
                  payload: retrieveResult.changes.authPayload,
                  expiresAt: retrieveResult.changes.authExpiresAt ?? null,
                  updatedAt: b.now(),
                }),
              );
              uow.update("api_connection", retrieveResult.connection.id, (b) =>
                b.set({ authMode: "oauth", updatedAt: b.now() }).check(),
              );
              const connection = connectionHookSnapshot({
                ...retrieveResult.connection,
                authMode: "oauth",
              });
              uow.triggerHook("onConnectionChanged", { connectionId, connection });
              const after = {
                payload: retrieveResult.changes.authPayload,
                expiresAt: retrieveResult.changes.authExpiresAt ?? null,
              };
              const ready = isApiAuthReady("oauth", after);
              if (
                ready !== retrieveResult.wasReady ||
                retrieveResult.connection.authMode !== "oauth"
              ) {
                uow.triggerHook("onConnectionReadinessChanged", { connectionId, ready });
              }
              scheduleAuthExpiry(uow, connectionId, "oauth", after);
            }
            uow.update("oauthState", input.stateId, (b) => b.set({ consumedAt: b.now() }));
            return { found: true as const };
          })
          .transform(({ retrieveResult }) => retrieveResult)
          .build();
      },

      executeApiRequest: function (input: { connectionId: string; request: ApiRequestInput }) {
        return this.serviceTx(apiSchema)
          .retrieve((uow) =>
            uow
              .findFirst("api_connection", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.connectionId)),
              )
              .find("secret", (b) =>
                b.whereIndex("idx_secret_connection_kind", (eb) =>
                  eb("connectionId", "=", input.connectionId),
                ),
              ),
          )
          .transformRetrieve(async ([connection, secrets]) => {
            if (!connection) {
              return { found: false as const };
            }
            if (connection.status !== "active") {
              return { found: false as const, reason: "connection_disabled" as const };
            }
            const resolved = await resolveApiOperationAuth({ config, secrets });
            const response = await performApiRequest({
              config,
              baseUrl: connection.baseUrl,
              credentials: resolved.credentials,
              request: input.request,
            });
            return {
              found: true as const,
              connection,
              secrets,
              authChanges: resolved.authChanges,
              response,
            };
          })
          .mutate(({ uow, retrieveResult }) => {
            if (!retrieveResult.found) {
              return retrieveResult;
            }
            const connectionId = retrieveResult.connection.id.toString();
            const authChanges = retrieveResult.authChanges;
            if (authChanges?.authPayload) {
              const existing = retrieveResult.secrets.find((secret) => secret.kind === "auth");
              if (existing) {
                uow.update("secret", existing.id, (b) =>
                  b
                    .set({
                      payload: authChanges.authPayload,
                      expiresAt: authChanges.authExpiresAt ?? null,
                      updatedAt: b.now(),
                    })
                    .check(),
                );
              } else {
                uow.create("secret", {
                  id: `${connectionId}:auth`,
                  connectionId,
                  kind: "auth",
                  payload: authChanges.authPayload,
                  expiresAt: authChanges.authExpiresAt ?? null,
                });
              }
              uow.triggerHook("onConnectionChanged", {
                connectionId,
                connection: connectionHookSnapshot(retrieveResult.connection),
              });
              const { authMode } = retrieveResult.connection;
              const after = {
                payload: authChanges.authPayload,
                expiresAt: authChanges.authExpiresAt ?? null,
              };
              const ready = isApiAuthReady(authMode, after);
              if (ready !== isApiAuthReady(authMode, existing)) {
                uow.triggerHook("onConnectionReadinessChanged", { connectionId, ready });
              }
              scheduleAuthExpiry(uow, connectionId, authMode, after);
            }
            return { found: true as const, response: retrieveResult.response };
          })
          .transform(({ mutateResult }) => mutateResult)
          .build();
      },

      refreshClientCredentialsToken: function (input: { connectionId: string }) {
        return this.serviceTx(apiSchema)
          .retrieve((uow) =>
            uow
              .findFirst("api_connection", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.connectionId)),
              )
              .find("secret", (b) =>
                b.whereIndex("idx_secret_connection_kind", (eb) =>
                  eb("connectionId", "=", input.connectionId),
                ),
              ),
          )
          .transformRetrieve(async ([connection, secrets]) => {
            if (!connection) {
              return { found: false as const };
            }
            const resolved = await resolveApiOperationAuth({ config, secrets });
            return {
              found: true as const,
              connection,
              secrets,
              authChanges: resolved.authChanges,
              tokenPresent: resolved.credentials.length > 0,
            };
          })
          .mutate(({ uow, retrieveResult }) => {
            if (!retrieveResult.found) {
              return retrieveResult;
            }
            const authChanges = retrieveResult.authChanges;
            if (authChanges?.authPayload) {
              const existing = retrieveResult.secrets.find((secret) => secret.kind === "auth");
              if (existing) {
                uow.update("secret", existing.id, (b) =>
                  b
                    .set({
                      payload: authChanges.authPayload,
                      expiresAt: authChanges.authExpiresAt ?? null,
                      updatedAt: b.now(),
                    })
                    .check(),
                );
              }
              const connectionId = retrieveResult.connection.id.toString();
              const connection = connectionHookSnapshot(retrieveResult.connection);
              uow.triggerHook("onConnectionChanged", { connectionId, connection });
              const { authMode } = retrieveResult.connection;
              const after = {
                payload: authChanges.authPayload,
                expiresAt: authChanges.authExpiresAt ?? null,
              };
              const ready = isApiAuthReady(authMode, after);
              if (ready !== isApiAuthReady(authMode, existing)) {
                uow.triggerHook("onConnectionReadinessChanged", { connectionId, ready });
              }
              scheduleAuthExpiry(uow, connectionId, authMode, after);
            }
            return { found: true as const, tokenPresent: retrieveResult.tokenPresent };
          })
          .transform(({ mutateResult }) => mutateResult)
          .build();
      },
    }),
  )
  .build();
