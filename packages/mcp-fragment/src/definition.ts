import type { FragnoId } from "@fragno-dev/db/schema";

import { defineFragment } from "@fragno-dev/core";
import { withDatabase, type HookContext, type HookFn, type TypedUnitOfWork } from "@fragno-dev/db";

import { listMcpTools, type McpConnectionMetadata } from "./mcp-api";
import type { McpFragmentConfig as BaseMcpFragmentConfig, McpServerInfo } from "./mcp-types";
import { mcpSchema } from "./schema";
import {
  createOAuthCallbackSnapshot,
  createMcpOperationAuth,
  createOAuthStartSnapshot,
  isCompletableOAuthState,
  isMcpAuthReady,
  mcpAuthReadyUntil,
  resolveMcpOperationAuth,
  resolveOAuthStartClient,
  withClientIssuer,
  withoutOAuthConsent,
  writeOAuthSecretChanges,
  type AuthPersistenceChanges,
} from "./services";

export interface McpServerConfigurationChangedPayload {
  serverId: string;
  current: {
    tools: unknown[];
  };
}

export interface McpServerConfigurationDeletedPayload {
  serverId: string;
}

export interface McpServerReadinessChangedPayload {
  serverId: string;
  /** Whether stored auth can authorize operations; the server can still reject it. */
  ready: boolean;
}

/**
 * A readiness change as delivered. The server is read at delivery rather than stored with the hook,
 * so it is the current configuration, or null after it was deleted.
 */
export interface McpServerReadinessChange extends McpServerReadinessChangedPayload {
  server: { name: string | null; authMode: string } | null;
}

export interface McpServerInfoChangedPayload {
  serverId: string;
}

/**
 * What a server says about itself, read at delivery like a readiness change's server. Its `info` is
 * null while the server says nothing or was not reached yet, and `server` after it was deleted.
 */
export interface McpServerInfoChange extends McpServerInfoChangedPayload {
  server: { endpointUrl: string; info: McpServerInfo | null } | null;
}

export interface McpFragmentHooksConfig {
  onServerConfigurationChanged?: (
    payload: McpServerConfigurationChangedPayload,
    context: HookContext,
  ) => Promise<void> | void;
  onServerConfigurationDeleted?: (
    payload: McpServerConfigurationDeletedPayload,
    context: HookContext,
  ) => Promise<void> | void;
  /**
   * Fires when a write changes whether the server can authorize operations, or the name or auth
   * mode consumers show its readiness with, including creation and credentials the server
   * invalidates during an operation, and when an access token without a refresh token expires.
   */
  onServerReadinessChanged?: (
    payload: McpServerReadinessChange,
    context: HookContext,
  ) => Promise<void> | void;
  /**
   * Fires when an operation finds the server's `serverInfo` changed, and whenever nothing reported
   * was cached to compare it with, as after creation or an upgrade. Also fires when the
   * configuration is replaced, as what the server said before may not describe the replacement.
   */
  onServerInfoChanged?: (
    payload: McpServerInfoChange,
    context: HookContext,
  ) => Promise<void> | void;
}

export type McpFragmentConfig = BaseMcpFragmentConfig & McpFragmentHooksConfig;

export interface McpInternalRefreshServerConfigurationPayload {
  serverId: string;
}

/** The token stored when expiry was scheduled; a later write replaces it and reports itself. */
interface McpInternalAuthExpiredPayload {
  serverId: string;
  expiresAt: string;
}

export type McpHooksMap = {
  internalRefreshServerConfiguration: HookFn<McpInternalRefreshServerConfigurationPayload>;
  internalAuthExpired: HookFn<McpInternalAuthExpiredPayload>;
  onServerConfigurationChanged: HookFn<McpServerConfigurationChangedPayload>;
  onServerConfigurationDeleted: HookFn<McpServerConfigurationDeletedPayload>;
  onServerReadinessChanged: HookFn<McpServerReadinessChangedPayload>;
  onServerInfoChanged: HookFn<McpServerInfoChangedPayload>;
};

/**
 * Caches what a refresh found and reports what changed. The cached row is checked, so of refreshes
 * that overlap only one reports a change; the others run again, find it cached, and write nothing.
 */
export function recordMcpRefresh(
  uow: Pick<
    TypedUnitOfWork<typeof mcpSchema, [], unknown, McpHooksMap>,
    "create" | "delete" | "triggerHook"
  >,
  serverId: string,
  cache:
    | ({ id: FragnoId } & Record<
        | "protocolVersion"
        | "serverInfo"
        | "serverInfoReported"
        | "instructions"
        | "capabilities"
        | "tools",
        unknown
      >)
    | null,
  { metadata, tools }: { metadata: McpConnectionMetadata; tools: unknown[] },
) {
  const found = {
    protocolVersion: metadata.protocolVersion ?? null,
    serverInfo: metadata.serverInfo ?? null,
    serverInfoReported: true,
    instructions: metadata.instructions ?? null,
    capabilities: metadata.capabilities ?? null,
    tools,
  };
  const isCached = (column: keyof typeof found) =>
    cache !== null && JSON.stringify(cache[column]) === JSON.stringify(found[column]);
  if (!isCached("tools")) {
    uow.triggerHook("onServerConfigurationChanged", { serverId, current: { tools } });
  }
  if (!isCached("serverInfo") || !isCached("serverInfoReported")) {
    uow.triggerHook("onServerInfoChanged", { serverId });
  }
  if ((Object.keys(found) as (keyof typeof found)[]).every(isCached)) {
    return;
  }
  if (cache) {
    uow.delete("server_connection_cache", cache.id, (b) => b.check());
  }
  uow.create(
    "server_connection_cache",
    { id: serverId, serverId, ...found },
    { retryOnUniqueConflict: () => true },
  );
}

/** Expiry changes readiness without a write, so a write that starts the countdown schedules it. */
export function scheduleMcpAuthExpiry(
  // Hook transactions type their hooks loosely, so only the one trigger is required.
  uow: {
    triggerHook(
      name: "internalAuthExpired",
      payload: McpInternalAuthExpiredPayload,
      options: { processAt: Date },
    ): void;
  },
  serverId: string,
  authMode: string,
  after: { payload: string; expiresAt: Date | null },
) {
  const readyUntil = mcpAuthReadyUntil(authMode, after);
  if (readyUntil && after.expiresAt && isMcpAuthReady(authMode, after)) {
    uow.triggerHook(
      "internalAuthExpired",
      { serverId, expiresAt: after.expiresAt.toISOString() },
      { processAt: readyUntil },
    );
  }
}

export const mcpFragmentDefinition = defineFragment<McpFragmentConfig>("mcp-fragment")
  .extend(withDatabase(mcpSchema))
  .provideHooks<McpHooksMap>(({ defineHook, config }) => ({
    internalRefreshServerConfiguration: defineHook(async function ({ serverId }) {
      let prepared:
        | {
            authChanges?: AuthPersistenceChanges;
            toolsOperation: Awaited<ReturnType<typeof listMcpTools<AuthPersistenceChanges>>>;
          }
        | undefined;

      const result = await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(mcpSchema)
            .findFirst("server_configuration", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", serverId)),
            )
            .find("secret", (b) =>
              b.whereIndex("idx_secret_server_kind", (eb) => eb("serverId", "=", serverId)),
            )
            .findFirst("server_connection_cache", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", serverId)),
            ),
        )
        .afterRetrieve(async (_uow, [server, secrets]) => {
          if (!server) {
            return;
          }

          const auth = await createMcpOperationAuth({ config, server, secrets });
          const toolsOperation = await listMcpTools({
            endpointUrl: server.endpointUrl,
            auth,
            fetchImplementation: config.fetch,
          });
          prepared = {
            authChanges: toolsOperation.authChanges,
            toolsOperation,
          };
        })
        .mutate(({ forSchema, retrieveResult: [server, secrets, cache] }) => {
          if (!server) {
            return { action: "missing" as const };
          }
          if (!prepared) {
            throw new Error("MCP refresh operation was not prepared");
          }

          const preparedOperation = prepared;
          const uow = forSchema(mcpSchema);
          const upsertSecret = (kind: string, payload: string, expiresAt: Date | null) => {
            const existing = secrets.find((secret) => secret.kind === kind);
            if (existing) {
              uow.update("secret", existing.id, (b) =>
                b.set({ payload, expiresAt, updatedAt: b.now() }).check(),
              );
              return;
            }
            uow.create("secret", {
              id: `${serverId}:${kind}`,
              serverId,
              kind,
              payload,
              expiresAt,
            });
          };

          if (preparedOperation.authChanges) {
            writeOAuthSecretChanges(preparedOperation.authChanges, {
              upsert: (kind, payload) => {
                upsertSecret(kind, payload, null);
              },
              remove: (kind) => {
                const existing = secrets.find((secret) => secret.kind === kind);
                if (existing) {
                  uow.delete("secret", existing.id);
                }
              },
            });
          }
          if (preparedOperation.authChanges?.authPayload) {
            const after = {
              payload: preparedOperation.authChanges.authPayload,
              expiresAt: preparedOperation.authChanges.authExpiresAt ?? null,
            };
            upsertSecret("auth", after.payload, after.expiresAt);
            const before = secrets.find((secret) => secret.kind === "auth");
            const ready = isMcpAuthReady(server.authMode, after);
            if (ready !== isMcpAuthReady(server.authMode, before)) {
              uow.triggerHook("onServerReadinessChanged", { serverId, ready });
            }
            scheduleMcpAuthExpiry(uow, serverId, server.authMode, after);
          }

          if (!preparedOperation.toolsOperation.ok) {
            return {
              action: "error" as const,
              error:
                preparedOperation.toolsOperation.error instanceof Error
                  ? preparedOperation.toolsOperation.error.message
                  : String(preparedOperation.toolsOperation.error),
            };
          }

          const tools = Array.isArray(preparedOperation.toolsOperation.result.tools)
            ? preparedOperation.toolsOperation.result.tools
            : [];
          recordMcpRefresh(uow, serverId, cache, {
            metadata: preparedOperation.toolsOperation.metadata,
            tools,
          });

          return { action: "refreshed" as const };
        })
        .execute();

      if (result.action === "error") {
        throw new Error(result.error);
      }
    }),
    onServerConfigurationChanged: defineHook(async function (payload) {
      await config.onServerConfigurationChanged?.(payload, this);
    }),
    onServerConfigurationDeleted: defineHook(async function (payload) {
      await config.onServerConfigurationDeleted?.(payload, this);
    }),
    onServerReadinessChanged: defineHook(async function (payload) {
      const server = await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(mcpSchema).findFirst("server_configuration", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", payload.serverId)),
          ),
        )
        .transformRetrieve(([server]) => server && { name: server.name, authMode: server.authMode })
        .execute();
      await config.onServerReadinessChanged?.({ ...payload, server }, this);
    }),
    onServerInfoChanged: defineHook(async function (payload) {
      const server = await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(mcpSchema)
            .findFirst("server_configuration", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", payload.serverId)),
            )
            .findFirst("server_connection_cache", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", payload.serverId)),
            ),
        )
        .transformRetrieve(([server, cache]) =>
          server
            ? {
                endpointUrl: server.endpointUrl,
                // Cached server info comes from the SDK's validated handshake.
                info: (cache?.serverInfo ?? null) as McpServerInfo | null,
              }
            : null,
        )
        .execute();
      await config.onServerInfoChanged?.({ ...payload, server }, this);
    }),
    internalAuthExpired: defineHook(async function ({ serverId, expiresAt }) {
      const expired = await this.handlerTx()
        .retrieve(({ forSchema }) =>
          forSchema(mcpSchema)
            .findFirst("server_configuration", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", serverId)),
            )
            .findFirst("secret", (b) =>
              b.whereIndex("idx_secret_server_kind", (eb) =>
                eb.and(eb("serverId", "=", serverId), eb("kind", "=", "auth")),
              ),
            ),
        )
        .transformRetrieve(([server, secret]) =>
          // The hook's due time already passed, so an untouched token is the expired one.
          server !== null &&
          secret !== null &&
          secret.expiresAt?.getTime() === Date.parse(expiresAt) &&
          mcpAuthReadyUntil(server.authMode, secret) !== null
            ? { name: server.name, authMode: server.authMode }
            : null,
        )
        .execute();
      if (expired) {
        await config.onServerReadinessChanged?.({ serverId, ready: false, server: expired }, this);
      }
    }),
  }))
  .providesBaseService(({ defineService, config }) =>
    defineService({
      startOAuth: function (input: {
        serverId: string;
        stateId: string;
        redirectUri: string;
        scope?: string;
        clientId?: string;
        clientSecret?: string;
        discardTokens: boolean;
      }) {
        return this.serviceTx(mcpSchema)
          .retrieve((uow) =>
            uow
              .findFirst("server_configuration", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.serverId)),
              )
              .find("secret", (b) =>
                b.whereIndex("idx_secret_server_kind", (eb) => eb("serverId", "=", input.serverId)),
              ),
          )
          .transformRetrieve(async ([server, secrets]) => {
            if (!server) {
              return { found: false as const };
            }
            const started = await createOAuthStartSnapshot({
              config,
              server,
              secrets,
              stateId: input.stateId,
              redirectUri: input.redirectUri,
              ...resolveOAuthStartClient(secrets, input),
            });
            return {
              found: true as const,
              serverId: server.id.toString(),
              authMode: server.authMode,
              secrets,
              started,
            };
          })
          .mutate(({ uow, retrieveResult }) => {
            if (!retrieveResult.found) {
              return { found: false as const };
            }

            const { started } = retrieveResult;
            const authSecret = retrieveResult.secrets.find((secret) => secret.kind === "auth");
            if (authSecret) {
              // Keeps the client configuration; only consent evidence is discarded.
              const kept = input.discardTokens
                ? { payload: withoutOAuthConsent(authSecret.payload), expiresAt: null }
                : { payload: authSecret.payload, expiresAt: authSecret.expiresAt ?? null };
              // A client ID in the request overrides the configured client, whose secret then
              // goes nowhere and stays unbound.
              const bound =
                input.clientId === undefined
                  ? withClientIssuer(kept.payload, started.issuer)
                  : null;
              const after = { ...kept, payload: bound ?? kept.payload };
              if (input.discardTokens || bound !== null) {
                // Concurrent first consents conflict here, so the retry sees the other's binding.
                uow.update("secret", authSecret.id, (b) =>
                  b.set({ ...after, updatedAt: b.now() }).check(),
                );
              }
              const { authMode } = retrieveResult;
              const ready = isMcpAuthReady(authMode, after);
              if (ready !== isMcpAuthReady(authMode, authSecret)) {
                uow.triggerHook("onServerReadinessChanged", {
                  serverId: retrieveResult.serverId,
                  ready,
                });
              }
            }
            uow.create("oauthState", {
              id: started.oauthState.id,
              serverId: retrieveResult.serverId,
              // The link carries only the PKCE challenge, never the verifier.
              authorizationUrl: started.authorizationUrl.toString(),
              codeVerifier: started.oauthState.codeVerifier,
              redirectUri: started.oauthState.redirectUri,
              scope: started.oauthState.scope ?? null,
              expiresAt: started.oauthState.expiresAt,
              consumedAt: null,
              discoveryPayload: started.discoveryPayload,
              clientPayload: started.clientPayload,
            });

            return { found: true as const };
          })
          .transform(({ retrieveResult }) =>
            retrieveResult.found
              ? {
                  found: true as const,
                  authorizationUrl: retrieveResult.started.authorizationUrl.toString(),
                }
              : { found: false as const },
          )
          .build();
      },

      completeOAuthCallback: function (input: {
        stateId: string;
        code: string;
        iss: string | undefined;
      }) {
        const serverId = input.stateId.split(":")[0] ?? "";
        return this.serviceTx(mcpSchema)
          .retrieve((uow) =>
            uow
              .findFirst("oauthState", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.stateId)),
              )
              .findFirst("server_configuration", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", serverId)),
              )
              .find("secret", (b) =>
                b.whereIndex("idx_secret_server_kind", (eb) => eb("serverId", "=", serverId)),
              )
              .findFirst("server_connection_cache", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", serverId)),
              ),
          )
          .transformRetrieve(async ([state, server, secrets, cache]) => {
            if (
              !state ||
              state.consumedAt ||
              new Date(state.expiresAt).getTime() < Date.now() ||
              !isCompletableOAuthState(state)
            ) {
              return { found: false as const, reason: "invalid_state" as const };
            }
            if (!server) {
              return { found: false as const, reason: "server_not_found" as const };
            }
            const changes = await createOAuthCallbackSnapshot({
              config,
              stateId: input.stateId,
              code: input.code,
              iss: input.iss,
              state,
              server,
              secrets,
            });
            return { found: true as const, server, secrets, cache, changes };
          })
          .mutate(({ uow, retrieveResult }) => {
            if (!retrieveResult.found) {
              return { found: false as const, reason: retrieveResult.reason };
            }

            const serverId = retrieveResult.server.id.toString();
            const upsertSecret = (kind: string, payload: string, expiresAt: Date | null) => {
              const existing = retrieveResult.secrets.find((secret) => secret.kind === kind);
              if (existing) {
                uow.update("secret", existing.id, (b) =>
                  b.set({ payload, expiresAt, updatedAt: b.now() }).check(),
                );
                return;
              }
              uow.create("secret", {
                id: `${serverId}:${kind}`,
                serverId,
                kind,
                payload,
                expiresAt,
              });
            };

            writeOAuthSecretChanges(retrieveResult.changes, {
              upsert: (kind, payload) => {
                upsertSecret(kind, payload, null);
              },
              remove: (kind) => {
                const existing = retrieveResult.secrets.find((secret) => secret.kind === kind);
                if (existing) {
                  uow.delete("secret", existing.id);
                }
              },
            });
            if (retrieveResult.changes.authPayload) {
              const after = {
                payload: retrieveResult.changes.authPayload,
                expiresAt: retrieveResult.changes.authExpiresAt ?? null,
              };
              upsertSecret("auth", after.payload, after.expiresAt);
              uow.update("server_configuration", retrieveResult.server.id, (b) =>
                b.set({ authMode: "oauth", updatedAt: b.now() }).check(),
              );
              const before = retrieveResult.secrets.find((secret) => secret.kind === "auth");
              const ready = isMcpAuthReady("oauth", after);
              if (
                ready !== isMcpAuthReady(retrieveResult.server.authMode, before) ||
                retrieveResult.server.authMode !== "oauth"
              ) {
                uow.triggerHook("onServerReadinessChanged", { serverId, ready });
              }
              scheduleMcpAuthExpiry(uow, serverId, "oauth", after);
              if (retrieveResult.cache) {
                uow.delete("server_connection_cache", retrieveResult.cache.id);
              }
              uow.triggerHook("internalRefreshServerConfiguration", { serverId });
            }
            if (retrieveResult.changes.consumeStateId) {
              uow.update("oauthState", input.stateId, (b) => b.set({ consumedAt: b.now() }));
            }

            return { found: true as const };
          })
          .transform(({ retrieveResult }) =>
            retrieveResult.found
              ? { found: true as const }
              : { found: false as const, reason: retrieveResult.reason },
          )
          .build();
      },

      prepareMcpOperation: function (input: { serverId: string }) {
        return this.serviceTx(mcpSchema)
          .retrieve((uow) =>
            uow
              .findFirst("server_configuration", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.serverId)),
              )
              .find("secret", (b) =>
                b.whereIndex("idx_secret_server_kind", (eb) => eb("serverId", "=", input.serverId)),
              )
              .findFirst("server_connection_cache", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.serverId)),
              ),
          )
          .transformRetrieve(async ([server, secrets, cache]) => {
            if (!server) {
              return { found: false as const };
            }
            const resolved = await resolveMcpOperationAuth({ config, server, secrets });
            return {
              found: true as const,
              serverId: server.id.toString(),
              endpointUrl: server.endpointUrl,
              token: resolved.token,
              secrets,
              cache,
              authChanges: resolved.authChanges,
            };
          })
          .transform(({ retrieveResult }) =>
            retrieveResult.found
              ? {
                  found: true as const,
                  endpointUrl: retrieveResult.endpointUrl,
                  token: retrieveResult.token,
                  secrets: retrieveResult.secrets,
                  cache: retrieveResult.cache,
                  authChanges: retrieveResult.authChanges,
                  serverId: retrieveResult.serverId,
                }
              : { found: false as const },
          )
          .build();
      },
    }),
  )
  .build();
