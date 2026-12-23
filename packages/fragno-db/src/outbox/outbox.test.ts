import { describe, expect, it, assert } from "vitest";

import { KyselyPGlite } from "kysely-pglite";
import { SQLocalKysely } from "sqlocal/kysely";
import superjson, { type SuperJSONResult } from "superjson";

import { defineFragment, instantiate } from "@fragno-dev/core";

import { PGlite } from "@electric-sql/pglite";

import { PGLiteDriverConfig, SQLocalDriverConfig } from "../adapters/generic-sql/driver-config";
import { SqlAdapter } from "../adapters/generic-sql/generic-sql-adapter";
import { internalSchema, type InternalFragmentInstance } from "../fragments/internal-fragment";
import { getInternalFragment } from "../internal/adapter-registry";
import type { AnyFragnoInstantiatedDatabaseFragment, DatabaseRequestContext } from "../mod";
import { ConcurrencyConflictError } from "../query/unit-of-work/execute-unit-of-work";
import type { AnySchema } from "../schema/create";
import { schema, idColumn, column, referenceColumn, FragnoReference } from "../schema/create";
import { withDatabase } from "../with-database";
import type { OutboxEntry, OutboxPayload } from "./outbox";

const outboxSchema = schema("outbox", (s) => {
  return s
    .addTable("users", (t) => {
      return t
        .addColumn("id", idColumn())
        .addColumn("email", column("string"))
        .addColumn(
          "createdAt",
          column("timestamp").defaultTo((b) => b.now()),
        )
        .addColumn("status", column("string").defaultTo("pending"))
        .addColumn("count", column("integer").defaultTo(0))
        .addColumn("enabled", column("bool").defaultTo(true))
        .addColumn(
          "runtimeLabel",
          column("string").defaultTo$(() => "runtime-generated"),
        )
        .createIndex("idx_users_email", ["email"], { unique: true });
    })
    .addTable("posts", (t) => {
      return t
        .addColumn("id", idColumn())
        .addColumn("authorId", referenceColumn({ table: "users" }))
        .addColumn("title", column("string"));
    });
});

const alphaSchema = schema("alpha", (s) =>
  s.addTable("alpha_items", (t) =>
    t.addColumn("id", idColumn()).addColumn("name", column("string")),
  ),
);

const betaSchema = schema("beta", (s) =>
  s.addTable("beta_items", (t) =>
    t.addColumn("id", idColumn()).addColumn("title", column("string")),
  ),
);

const outboxFragmentName = "outbox-test";
const outboxFragmentDef = defineFragment(outboxFragmentName)
  .extend(withDatabase(outboxSchema))
  .build();

type OutboxAdapterConfig =
  | { type: "kysely-sqlite"; outboxEnabled?: boolean; outboxTables?: readonly string[] }
  | { type: "kysely-pglite"; outboxEnabled?: boolean; outboxTables?: readonly string[] };

type OutboxTestContext = {
  fragment: AnyFragnoInstantiatedDatabaseFragment;
  internalFragment: InternalFragmentInstance;
  cleanup: () => Promise<void>;
};

async function migrateSchema(
  adapter: SqlAdapter,
  schemaToMigrate: AnySchema,
  namespace: string,
): Promise<void> {
  const migrations = adapter.prepareMigrations(schemaToMigrate, namespace);
  await migrations.executeWithDriver(adapter.driver, 0);
}

async function createAdapter(config: OutboxAdapterConfig): Promise<{
  adapter: SqlAdapter;
  cleanup: () => Promise<void>;
}> {
  if (config.type === "kysely-sqlite") {
    const { dialect } = new SQLocalKysely(":memory:");
    const adapter = new SqlAdapter({
      dialect,
      driverConfig: new SQLocalDriverConfig(),
    });

    await migrateSchema(adapter, internalSchema, "");
    await migrateSchema(adapter, outboxSchema, outboxSchema.name);

    return {
      adapter,
      cleanup: async () => {
        await adapter.close();
      },
    };
  }

  const pgliteDatabase = new PGlite();
  const { dialect } = new KyselyPGlite(pgliteDatabase);
  const adapter = new SqlAdapter({
    dialect,
    driverConfig: new PGLiteDriverConfig(),
  });

  await migrateSchema(adapter, internalSchema, "");
  await migrateSchema(adapter, outboxSchema, outboxSchema.name);

  return {
    adapter,
    cleanup: async () => {
      await adapter.close();
    },
  };
}

async function buildOutboxTest(adapterConfig: OutboxAdapterConfig): Promise<OutboxTestContext> {
  const { adapter, cleanup } = await createAdapter(adapterConfig);
  const fragment = instantiate(outboxFragmentDef)
    .withConfig({})
    .withRoutes([])
    .withOptions({
      databaseAdapter: adapter,
      outbox: adapterConfig.outboxEnabled
        ? {
            enabled: true,
            ...(adapterConfig.outboxTables ? { tables: adapterConfig.outboxTables } : {}),
          }
        : undefined,
    })
    .build();

  return {
    fragment,
    internalFragment: getInternalFragment(adapter),
    cleanup,
  };
}

async function listOutbox(
  internalFragment: InternalFragmentInstance,
  options?: { afterVersionstamp?: string; limit?: number },
): Promise<OutboxEntry[]> {
  return internalFragment.inContext(async function (this: DatabaseRequestContext) {
    return (await this.handlerTx()
      .withServiceCalls(() => [internalFragment.services.outboxService.list(options)] as const)
      .transform(({ serviceResult: [result] }) => result)
      .execute()) as OutboxEntry[];
  });
}

async function listOutboxMutations(internalFragment: InternalFragmentInstance): Promise<
  Array<{
    entryVersionstamp: string;
    mutationVersionstamp: string;
    uowId: string;
    schema: string;
    table: string;
    externalId: string | null;
    op: string;
    payload: unknown;
  }>
> {
  return internalFragment.inContext(async function (this: DatabaseRequestContext) {
    return await this.handlerTx()
      .retrieve(({ forSchema }) =>
        forSchema(internalSchema).find("fragno_db_outbox_mutations", (b) =>
          b
            .whereIndex("idx_outbox_mutations_entry")
            .orderByIndex("idx_outbox_mutations_entry", "asc"),
        ),
      )
      .transformRetrieve(([result]) => result)
      .execute();
  });
}

async function createUser(fragment: AnyFragnoInstantiatedDatabaseFragment, email: string) {
  return fragment.inContext(async function (this: DatabaseRequestContext) {
    await this.handlerTx()
      .mutate(({ forSchema }) => forSchema(outboxSchema).create("users", { email }))
      .execute();

    const user = await this.handlerTx()
      .retrieve(({ forSchema }) =>
        forSchema(outboxSchema).findFirst("users", (b) =>
          b.whereIndex("idx_users_email", (eb) => eb("email", "=", email)),
        ),
      )
      .transformRetrieve(([result]) => result)
      .execute();

    if (!user) {
      throw new Error("Expected user to be created.");
    }

    return user.id;
  });
}

async function findUser(fragment: AnyFragnoInstantiatedDatabaseFragment, email: string) {
  return fragment.inContext(async function (this: DatabaseRequestContext) {
    return await this.handlerTx()
      .retrieve(({ forSchema }) =>
        forSchema(outboxSchema).findFirst("users", (b) =>
          b.whereIndex("idx_users_email", (eb) => eb("email", "=", email)),
        ),
      )
      .transformRetrieve(([result]) => result)
      .execute();
  });
}

async function createUserWithDbNow(fragment: AnyFragnoInstantiatedDatabaseFragment, email: string) {
  return fragment.inContext(async function (this: DatabaseRequestContext) {
    await this.handlerTx()
      .mutate(({ forSchema }) => {
        const uow = forSchema(outboxSchema);
        return uow.create("users", { email, createdAt: uow.now() });
      })
      .execute();
  });
}

async function createPost(
  fragment: AnyFragnoInstantiatedDatabaseFragment,
  title: string,
  authorId: FragnoReference,
) {
  return fragment.inContext(async function (this: DatabaseRequestContext) {
    return await this.handlerTx()
      .mutate(({ forSchema }) => forSchema(outboxSchema).create("posts", { title, authorId }))
      .transform(({ mutateResult }) => mutateResult)
      .execute();
  });
}

const adapterConfigs = [{ type: "kysely-sqlite" as const }, { type: "kysely-pglite" as const }];

describe("Fragno DB Outbox", () => {
  it("does not write outbox entries when disabled", async () => {
    const { fragment, internalFragment, cleanup } = await buildOutboxTest({
      type: "kysely-sqlite",
    });

    await createUser(fragment, "disabled@example.com");

    const entries = await listOutbox(internalFragment);
    expect(entries).toHaveLength(0);
    const mutations = await listOutboxMutations(internalFragment);
    expect(mutations).toHaveLength(0);

    await cleanup();
  });

  it("writes only mutations from the configured tables", async () => {
    const { fragment, internalFragment, cleanup } = await buildOutboxTest({
      type: "kysely-sqlite",
      outboxEnabled: true,
      outboxTables: ["posts"],
    });

    const userId = await createUser(fragment, "selected-tables@example.com");
    expect(await listOutbox(internalFragment)).toHaveLength(0);

    await createPost(fragment, "Included", FragnoReference.fromInternal(userId.internalId!));

    const entries = await listOutbox(internalFragment);
    expect(entries).toHaveLength(1);
    const payload = superjson.deserialize(entries[0].payload as SuperJSONResult) as OutboxPayload;
    expect(payload.operations).toEqual([
      expect.objectContaining({
        op: "create",
        table: "posts",
        values: expect.objectContaining({ title: "Included" }),
      }),
    ]);
    expect(entries[0].refMap).toEqual({ "0.authorId": userId.externalId });
    const operation = payload.operations[0];
    assert(operation.op === "create");
    expect(await listOutboxMutations(internalFragment)).toEqual([
      expect.objectContaining({ table: "posts", externalId: operation.externalId }),
    ]);

    await cleanup();
  });

  it.each(adapterConfigs)(
    "retrieves and truncates normalized mutations with ordinary UOW deletes (%s)",
    async (adapterConfig) => {
      const { fragment, internalFragment, cleanup } = await buildOutboxTest({
        ...adapterConfig,
        outboxEnabled: true,
      });

      await createUser(fragment, "truncate@example.com");

      await fragment.inContext(async function (this: DatabaseRequestContext) {
        await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(outboxSchema).find("users", (b) =>
              b
                .whereIndex("idx_users_email", (eb) => eb("email", "=", "truncate@example.com"))
                .withOutboxMutations(),
            ),
          )
          .mutate(({ forSchema, retrieveResult: [users] }) => {
            const outbox = forSchema(outboxSchema);
            for (const user of users) {
              outbox.delete("users", user.id, (b) => b.check().omitOutbox());
              for (const mutation of user.$outboxMutations) {
                outbox.outbox.deleteMutation(mutation.id);
              }
            }
            outbox.outbox.notifyTruncate("users", {
              match: { email: "truncate@example.com" },
              externalIds: users.map((user) => user.id.externalId),
            });
          })
          .execute();
      });

      const mutationRows = await listOutboxMutations(internalFragment);
      expect(mutationRows).toEqual([
        expect.objectContaining({
          table: "users",
          externalId: null,
          op: "truncate",
        }),
      ]);

      const entries = await listOutbox(internalFragment);
      expect(entries).toHaveLength(2);
      const firstPayload = superjson.deserialize(
        entries[0].payload as SuperJSONResult,
      ) as OutboxPayload;
      const secondPayload = superjson.deserialize(
        entries[1].payload as SuperJSONResult,
      ) as OutboxPayload;
      expect(firstPayload.operations).toEqual([]);
      expect(secondPayload.operations).toEqual([
        expect.objectContaining({
          op: "truncate",
          table: "users",
          match: { email: "truncate@example.com" },
          externalIds: expect.any(Array),
        }),
      ]);

      await cleanup();
    },
    15_000,
  );

  it.each(adapterConfigs)(
    "records an update as nothing, or as a create of the whole row (%s)",
    async (adapterConfig) => {
      const { fragment, internalFragment, cleanup } = await buildOutboxTest({
        ...adapterConfig,
        outboxEnabled: true,
      });
      await createUser(fragment, "republished@example.com");
      const user = await findUser(fragment, "republished@example.com");
      assert(user);

      const update = async (status: string, outbox: "omit" | Readonly<Record<string, unknown>>) =>
        fragment.inContext(async function (this: DatabaseRequestContext) {
          await this.handlerTx()
            .mutate(({ forSchema }) => {
              forSchema(outboxSchema).update("users", user.id, (b) =>
                outbox === "omit"
                  ? b.set({ status }).omitOutbox()
                  : b.set({ status }).publishAsCreate(outbox),
              );
            })
            .execute();
        });

      await update("active", user);
      // The row changed since it was read, so publishing it as read would undo that in replicas.
      await expect(update("stale", user)).rejects.toThrow(ConcurrencyConflictError);
      await update("unsynced", "omit");

      const operations = (await listOutbox(internalFragment)).flatMap(
        (entry) =>
          (superjson.deserialize(entry.payload as SuperJSONResult) as OutboxPayload).operations,
      );
      expect(operations.map(({ op }) => op)).toEqual(["create", "create"]);
      expect(operations[1]).toMatchObject({
        op: "create",
        table: "users",
        externalId: user.id.externalId,
        values: {
          id: user.id.externalId,
          email: "republished@example.com",
          status: "active",
          count: 0,
          enabled: true,
          runtimeLabel: "runtime-generated",
        },
      });

      await cleanup();
    },
    15_000,
  );

  it.each(adapterConfigs)(
    "retrieves the normalized mutations of joined rows (%s)",
    async (adapterConfig) => {
      const { fragment, internalFragment, cleanup } = await buildOutboxTest({
        ...adapterConfig,
        outboxEnabled: true,
      });

      const userId = await createUser(fragment, "joined@example.com");
      await createPost(fragment, "Joined", FragnoReference.fromInternal(userId.internalId!));

      const posts = await fragment.inContext(async function (this: DatabaseRequestContext) {
        return await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(outboxSchema).find("posts", (b) =>
              b
                .whereIndex("primary")
                .joinOne("author", "users", (author) =>
                  author
                    .onIndex("primary", (eb) => eb("id", "=", eb.parent("authorId")))
                    .withOutboxMutations(),
                ),
            ),
          )
          .transformRetrieve(([rows]) => rows)
          .execute();
      });

      const userMutation = (await listOutboxMutations(internalFragment)).find(
        (mutation) => mutation.table === "users",
      );
      assert(userMutation);
      expect(userMutation.externalId).toBe(userId.externalId);
      expect(posts).toHaveLength(1);
      expect(posts[0].author?.$outboxMutations).toHaveLength(1);

      await fragment.inContext(async function (this: DatabaseRequestContext) {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            forSchema(outboxSchema).outbox.deleteMutations(
              posts.flatMap((post) => post.author?.$outboxMutations.map(({ id }) => id) ?? []),
            );
          })
          .execute();
      });
      expect(
        (await listOutboxMutations(internalFragment)).map((mutation) => mutation.table),
      ).toEqual(["posts"]);

      await cleanup();
    },
    15_000,
  );

  it("stores refMap placeholders and lists entries in order", async () => {
    const { fragment, internalFragment, cleanup } = await buildOutboxTest({
      type: "kysely-sqlite",
      outboxEnabled: true,
    });

    const userId = await createUser(fragment, "alpha@example.com");
    expect(userId.internalId).toBeDefined();

    await createPost(fragment, "Hello", FragnoReference.fromInternal(userId.internalId!));

    const entries = await listOutbox(internalFragment);
    expect(entries).toHaveLength(2);
    assert(entries[0].versionstamp < entries[1].versionstamp);

    const filtered = await listOutbox(internalFragment, {
      afterVersionstamp: entries[0].versionstamp,
      limit: 1,
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].versionstamp).toBe(entries[1].versionstamp);

    const payload = superjson.deserialize(entries[1].payload as SuperJSONResult) as OutboxPayload;
    assert(payload.version === 2);
    expect(payload.operations).toHaveLength(1);
    const [mutation] = payload.operations;
    if (mutation.op !== "create") {
      throw new Error("Expected create mutation in outbox payload.");
    }
    expect(mutation.values).toMatchObject({
      authorId: { __fragno_ref: "0.authorId" },
    });
    expect(entries[1].refMap).toEqual({
      "0.authorId": userId.externalId,
    });

    await internalFragment.inContext(async function (this: DatabaseRequestContext) {
      await this.handlerTx()
        .withServiceCalls(() => [
          internalFragment.services.settingsService.set("outbox-test", "noop", "1"),
        ])
        .execute();
    });

    const afterInternal = await listOutbox(internalFragment);
    expect(afterInternal).toHaveLength(2);

    await cleanup();
  });

  it("materializes db-now values before serializing outbox payloads", async () => {
    const { fragment, internalFragment, cleanup } = await buildOutboxTest({
      type: "kysely-sqlite",
      outboxEnabled: true,
    });

    await createUserWithDbNow(fragment, "db-now@example.com");

    const entries = await listOutbox(internalFragment);
    expect(entries).toHaveLength(1);
    const payload = superjson.deserialize(entries[0].payload as SuperJSONResult) as OutboxPayload;
    const mutation = payload.operations[0];
    assert(mutation.op === "create");
    expect(mutation.values["createdAt"]).toBeInstanceOf(Date);
    expect(mutation.values["createdAt"]).not.toMatchObject({ tag: "db-now" });

    await cleanup();
  });

  it("materializes omitted db-now defaults before serializing create outbox payloads", async () => {
    const { fragment, internalFragment, cleanup } = await buildOutboxTest({
      type: "kysely-sqlite",
      outboxEnabled: true,
    });

    await createUser(fragment, "db-now-default@example.com");

    const entries = await listOutbox(internalFragment);
    expect(entries).toHaveLength(1);
    const payload = superjson.deserialize(entries[0].payload as SuperJSONResult) as OutboxPayload;
    const mutation = payload.operations[0];
    assert(mutation.op === "create");
    expect(mutation.values["createdAt"]).toBeInstanceOf(Date);
    expect(mutation.values["createdAt"]).not.toMatchObject({ tag: "db-now" });

    await cleanup();
  });

  it("writes mutation log rows for each outbox entry", async () => {
    const { fragment, internalFragment, cleanup } = await buildOutboxTest({
      type: "kysely-sqlite",
      outboxEnabled: true,
    });

    const userId = await createUser(fragment, "log-alpha@example.com");
    expect(userId.internalId).toBeDefined();

    await createPost(fragment, "Log", FragnoReference.fromInternal(userId.internalId!));

    const entries = await listOutbox(internalFragment);
    const mutations = await listOutboxMutations(internalFragment);

    expect(entries).toHaveLength(2);
    expect(mutations).toHaveLength(2);

    const entryByVersion = new Map(entries.map((entry) => [entry.versionstamp, entry]));

    for (const entry of entries) {
      const payload = superjson.deserialize(entry.payload as SuperJSONResult) as OutboxPayload;
      expect(payload.operations).toHaveLength(1);
    }

    for (const mutationRow of mutations) {
      const entry = entryByVersion.get(mutationRow.entryVersionstamp);
      expect(entry).toBeDefined();
      const payload = superjson.deserialize(entry!.payload as SuperJSONResult) as OutboxPayload;
      const mutation = payload.operations[0];
      expect(mutationRow.mutationVersionstamp).toBe(mutation.versionstamp);
      expect(mutationRow.uowId).toBe(entry!.uowId);
      expect(mutationRow.schema).toBe(mutation.schema);
      expect(mutationRow.table).toBe(mutation.table);
      expect(mutationRow.externalId).toBe(mutation.op === "truncate" ? null : mutation.externalId);
      expect(mutationRow.op).toBe(mutation.op);
      expect(superjson.deserialize(mutationRow.payload as SuperJSONResult)).toEqual(mutation);
    }

    await cleanup();
  });

  it.each(adapterConfigs)(
    "persists outbox mutations across insert batches (%s)",
    async (adapterConfig) => {
      const { fragment, internalFragment, cleanup } = await buildOutboxTest({
        ...adapterConfig,
        outboxEnabled: true,
      });
      const emails = Array.from({ length: 55 }, (_, index) => `batch-${index}@example.com`);

      try {
        await fragment.inContext(async function (this: DatabaseRequestContext) {
          await this.handlerTx()
            .mutate(({ forSchema }) => {
              const users = forSchema(outboxSchema);
              for (const email of emails) {
                users.create("users", { email });
              }
            })
            .execute();
        });

        const entries = await listOutbox(internalFragment);
        const mutationRows = await listOutboxMutations(internalFragment);
        expect(entries).toHaveLength(1);
        expect(mutationRows).toHaveLength(emails.length);

        const payload = superjson.deserialize(
          entries[0].payload as SuperJSONResult,
        ) as OutboxPayload;
        expect(payload.operations).toHaveLength(emails.length);
        expect(
          payload.operations.map((operation) =>
            operation.op === "create" ? operation.values["email"] : null,
          ),
        ).toEqual(emails);
        expect(new Set(mutationRows.map((row) => row.mutationVersionstamp)).size).toBe(
          emails.length,
        );
        expect(mutationRows.map((row) => row.entryVersionstamp)).toEqual(
          Array(emails.length).fill(entries[0].versionstamp),
        );
        expect(await findUser(fragment, emails[0])).not.toBeNull();
        expect(await findUser(fragment, emails[54])).not.toBeNull();
      } finally {
        await cleanup();
      }
    },
    30_000,
  );

  it("orders outbox entries by commit order across concurrent UOWs", async () => {
    const { fragment, internalFragment, cleanup } = await buildOutboxTest({
      type: "kysely-sqlite",
      outboxEnabled: true,
    });

    const createUow = fragment.$internal.deps.createUnitOfWork;
    const uow1 = createUow();
    const uow2 = createUow();
    const uow1Id = uow1.idempotencyKey;
    const uow2Id = uow2.idempotencyKey;

    uow1.forSchema(outboxSchema).create("users", { email: "order-1@example.com" });
    uow2.forSchema(outboxSchema).create("users", { email: "order-2@example.com" });

    const completionOrder: string[] = [];
    await Promise.all([
      uow1.executeMutations().then(() => completionOrder.push(uow1Id)),
      uow2.executeMutations().then(() => completionOrder.push(uow2Id)),
    ]);

    const entries = await listOutbox(internalFragment);
    expect(entries.map((entry) => entry.uowId)).toEqual(completionOrder);
    assert(entries[0].versionstamp < entries[1].versionstamp);

    await cleanup();
  });

  it("only writes outbox entries for schemas that opt in", async () => {
    const { dialect } = new SQLocalKysely(":memory:");
    const adapter = new SqlAdapter({
      dialect,
      driverConfig: new SQLocalDriverConfig(),
    });

    try {
      await migrateSchema(adapter, internalSchema, "");
      await migrateSchema(adapter, alphaSchema, alphaSchema.name);
      await migrateSchema(adapter, betaSchema, betaSchema.name);

      const alphaDef = defineFragment("alpha-fragment").extend(withDatabase(alphaSchema)).build();
      const betaDef = defineFragment("beta-fragment").extend(withDatabase(betaSchema)).build();

      const alphaFragment = instantiate(alphaDef)
        .withConfig({})
        .withRoutes([])
        .withOptions({ databaseAdapter: adapter, outbox: { enabled: true } })
        .build();

      const betaFragment = instantiate(betaDef)
        .withConfig({})
        .withRoutes([])
        .withOptions({ databaseAdapter: adapter })
        .build();

      await alphaFragment.inContext(async function (this: DatabaseRequestContext) {
        await this.handlerTx()
          .mutate(({ forSchema }) =>
            forSchema(alphaSchema).create("alpha_items", { name: "alpha" }),
          )
          .execute();
      });

      await betaFragment.inContext(async function (this: DatabaseRequestContext) {
        await this.handlerTx()
          .mutate(({ forSchema }) => forSchema(betaSchema).create("beta_items", { title: "beta" }))
          .execute();
      });

      const entries = await listOutbox(getInternalFragment(adapter));
      const mutationSchemas = entries
        .map((entry) => superjson.deserialize(entry.payload as SuperJSONResult) as OutboxPayload)
        .flatMap((payload) => payload.operations.map((mutation) => mutation.schema));

      expect(mutationSchemas).toContain(alphaSchema.name);
      expect(mutationSchemas).not.toContain(betaSchema.name);
    } finally {
      await adapter.close();
    }
  });

  describe.each(adapterConfigs)("adapter opt-in (%s)", (adapterConfig) => {
    it("materializes omitted static and runtime defaults in create payloads", async () => {
      const { fragment, internalFragment, cleanup } = await buildOutboxTest({
        ...adapterConfig,
        outboxEnabled: true,
      });

      const email = `defaults-${adapterConfig.type}@example.com`;
      await createUser(fragment, email);

      const user = await findUser(fragment, email);
      expect(user).toMatchObject({
        status: "pending",
        count: 0,
        enabled: true,
        runtimeLabel: "runtime-generated",
      });

      const entries = await listOutbox(internalFragment);
      expect(entries).toHaveLength(1);
      const payload = superjson.deserialize(entries[0].payload as SuperJSONResult) as OutboxPayload;
      const mutation = payload.operations[0];
      assert(mutation.op === "create");
      expect(mutation.values).toMatchObject({
        status: "pending",
        count: 0,
        enabled: true,
        runtimeLabel: user?.runtimeLabel,
      });
      expect(mutation.values["createdAt"]).toBeInstanceOf(Date);
      expect(mutation.values).not.toHaveProperty("_internalId");
      expect(mutation.values).not.toHaveProperty("_version");

      await cleanup();
    });

    it("writes outbox rows only when enabled", async () => {
      const { fragment, internalFragment, cleanup } = await buildOutboxTest(adapterConfig);

      await createUser(fragment, "disabled@example.com");
      const disabledEntries = await listOutbox(internalFragment);
      expect(disabledEntries).toHaveLength(0);
      await cleanup();

      const {
        fragment: enabledFragment,
        internalFragment: enabledInternal,
        cleanup: enabledCleanup,
      } = await buildOutboxTest({
        ...adapterConfig,
        outboxEnabled: true,
      });
      await createUser(enabledFragment, "enabled@example.com");
      const enabledEntries = await listOutbox(enabledInternal);
      expect(enabledEntries).toHaveLength(1);
      await enabledCleanup();
    }, 10_000);
  });
});
