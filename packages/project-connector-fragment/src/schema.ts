import { column, idColumn, schema, type Column } from "@fragno-dev/db/schema";

import type { ProjectConnectorConnectionState } from "./project-connector-contracts";

/** Product-user bindings and OAuth requests; upstream credentials stay in ProjectConnector. */
export const projectConnectorSchema = schema("project-connector-fragment", (s) =>
  s
    .addTable("connectionRequest", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("projectId", column("string"))
        .addColumn("providerConfigId", column("string"))
        .addColumn("externalUserId", column("string"))
        .addColumn("service", column("string"))
        .addColumn("connectionName", column("string").nullable())
        .addColumn("authorizationUrl", column("text"))
        .addColumn("expiresAt", column("string"))
        .addColumn(
          "state",
          column("json") as Column<
            "json",
            ProjectConnectorConnectionState,
            ProjectConnectorConnectionState
          >,
        ),
    )
    .addTable("connectedAccount", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("projectId", column("string"))
        .addColumn("providerConfigId", column("string"))
        .addColumn("externalUserId", column("string"))
        .addColumn("service", column("string"))
        .addColumn("connectionName", column("string").nullable())
        .createIndex("idx_account_external_user_id", ["externalUserId", "id"]),
    )
    .alterTable("connectionRequest", (t) =>
      t.createIndex("idx_request_named_connection", [
        "externalUserId",
        "projectId",
        "providerConfigId",
        "connectionName",
      ]),
    )
    .alterTable("connectedAccount", (t) =>
      t.createIndex("idx_account_named_connection", [
        "externalUserId",
        "projectId",
        "providerConfigId",
        "connectionName",
      ]),
    )
    // Every start has required a name, so no stored row is expected to hold null.
    .alterTable("connectionRequest", (t) => t.alterColumn("connectionName").nullable(false))
    .alterTable("connectedAccount", (t) => t.alterColumn("connectionName").nullable(false))
    // Listing a user's requests across names needs a total order, which the named index lacks.
    .alterTable("connectionRequest", (t) =>
      t.createIndex("idx_request_external_user_id", ["externalUserId", "id"]),
    )
    // Every account a disconnect deleted. The gateway keeps reporting consent that confirmed one
    // as connected, so refresh must never bind these IDs again; fresh consent gets a new ID.
    .addTable("deletedAccount", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("providerConfigId", column("string"))
        .addColumn("externalUserId", column("string"))
        .createIndex("idx_deleted_account_external_user_id", ["externalUserId", "id"]),
    )
    // The gateway's subscriptions this user holds, by the gateway's ID. The account's named
    // connection is kept with it, so a delivery names the connection without reading the account.
    .addTable("triggerSubscription", (t) =>
      t
        .addColumn("id", idColumn())
        .addColumn("accountId", column("string"))
        .addColumn("externalUserId", column("string"))
        .addColumn("projectId", column("string"))
        .addColumn("providerConfigId", column("string"))
        .addColumn("connectionName", column("string"))
        .addColumn("service", column("string"))
        .addColumn("triggerId", column("string"))
        .addColumn(
          "config",
          column("json") as Column<"json", Record<string, unknown>, Record<string, unknown>>,
        )
        // One subscription per account and trigger: every use of the trigger shares it, so the
        // gateway never sends and bills an event twice.
        .createIndex("idx_trigger_subscription_account", ["accountId", "triggerId"], {
          unique: true,
        })
        .createIndex("idx_trigger_subscription_external_user_id", ["externalUserId", "id"]),
    )
    // Deliveries by the gateway's envelope ID, kept a week so its retries are recognized.
    .addTable("triggerEvent", (t) =>
      t.addColumn("id", idColumn()).addColumn("subscriptionId", column("string")),
    ),
);
