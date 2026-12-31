import { column, idColumn, referenceColumn, schema } from "@fragno-dev/db/schema";

export const mcpSchema = schema("mcp-fragment", (s) => {
  return s
    .addTable("server_configuration", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("name", column("string").nullable())
        .addColumn("endpointUrl", column("string"))
        .addColumn("authMode", column("string"))
        .addColumn(
          "createdAt",
          column("timestamp").defaultTo((b) => b.now()),
        )
        .addColumn(
          "updatedAt",
          column("timestamp").defaultTo((b) => b.now()),
        ),
    )
    .addTable("secret", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("serverId", referenceColumn({ table: "server_configuration" }))
        .addColumn("kind", column("string"))
        .addColumn("payload", column("text"))
        .addColumn("expiresAt", column("timestamp").nullable())
        .addColumn(
          "updatedAt",
          column("timestamp").defaultTo((b) => b.now()),
        )
        .createIndex("idx_secret_server_kind", ["serverId", "kind"], { unique: true }),
    )
    .addTable("oauthState", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("serverId", referenceColumn({ table: "server_configuration" }))
        .addColumn("codeVerifier", column("text"))
        .addColumn("redirectUri", column("string"))
        .addColumn("scope", column("string").nullable())
        .addColumn("expiresAt", column("timestamp"))
        .addColumn("consumedAt", column("timestamp").nullable())
        .createIndex("idx_oauth_state_server", ["serverId"]),
    )
    .addTable("server_connection_cache", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("serverId", referenceColumn({ table: "server_configuration" }))
        .addColumn("protocolVersion", column("string").nullable())
        .addColumn("serverInfo", column("json").nullable())
        .addColumn("capabilities", column("json").nullable())
        .addColumn("tools", column("json").nullable())
        .addColumn(
          "updatedAt",
          column("timestamp").defaultTo((b) => b.now()),
        )
        .createIndex("idx_server_connection_cache_server", ["serverId"], { unique: true }),
    )
    .alterTable("oauthState", (t) =>
      // Null only for states started before links were retained; those cannot be resumed.
      t.addColumn("authorizationUrl", column("text").nullable()),
    )
    .alterTable("oauthState", (t) =>
      // States are retained after use, so pending reads seek the newest live one instead of scanning.
      t.createIndex("idx_oauth_state_pending", ["serverId", "consumedAt", "expiresAt"]),
    )
    .alterTable("oauthState", (t) =>
      // A consent keeps the discovery and client its link was made with, and the server takes them
      // over only when it completes. Null only for states started before then; those cannot be
      // completed or resumed.
      t
        .addColumn("discoveryPayload", column("text").nullable())
        .addColumn("clientPayload", column("text").nullable()),
    )
    .alterTable("server_connection_cache", (t) =>
      t.addColumn("instructions", column("text").nullable()),
    )
    .alterTable("server_connection_cache", (t) =>
      // False only for info cached before `onServerInfoChanged` existed, which it never reported.
      t.addColumn("serverInfoReported", column("bool").defaultTo(false)),
    );
});
