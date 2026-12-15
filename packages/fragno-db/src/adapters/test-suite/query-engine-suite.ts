import { describe, expect, it, assert } from "vitest";

import superjson, { type SuperJSONResult } from "superjson";

import { DatabaseConstraintError } from "../../errors";
import { internalSchema } from "../../fragments/internal-fragment";
import { getOutboxStateForAdapter } from "../../internal/outbox-state";
import type { OutboxMutation, OutboxPayload } from "../../outbox/outbox";
import { Cursor } from "../../query/cursor";
import {
  createHandlerTxBuilder,
  createServiceTxBuilder,
} from "../../query/unit-of-work/execute-unit-of-work";
import type { UniqueConflictRetryContext } from "../../query/unit-of-work/mutation-recorder";
import { ExponentialBackoffRetryPolicy } from "../../query/unit-of-work/retry-policy";
import { FragnoId, type AnySchema } from "../../schema/create";
import { SqlDriverAdapter } from "../../sql-driver/sql-driver-adapter";
import type { DatabaseAdapter } from "../adapters";
import { suiteCapability, type QueryEngineSuiteHarness } from "./query-engine-harness";
import { queryEngineSuiteSchema, queryEngineSuiteSecondarySchema } from "./query-engine-schema";

const namespace = "query_engine_suite";
const secondaryNamespace = "query_engine_suite_secondary";

const createSuiteUnitOfWork = (adapter: DatabaseAdapter<unknown>, name: string) =>
  adapter.createUnitOfWork(queryEngineSuiteSchema, namespace, name);

const createSuiteBaseUnitOfWork = (adapter: DatabaseAdapter<unknown>, name: string) =>
  adapter.createBaseUnitOfWork(name);

const registerSuiteSchema = (
  adapter: DatabaseAdapter<unknown>,
  schema: AnySchema,
  schemaNamespace: string | null,
) => {
  adapter.registerSchema(schema, schemaNamespace);
};

export function describeQueryEngineSuite(harness: QueryEngineSuiteHarness): void {
  describe(`query engine contract: ${harness.name}`, () => {
    const createContext = async () => {
      const context = await harness.createAdapter();
      const adapterDriver =
        "driver" in context.adapter && context.adapter.driver instanceof SqlDriverAdapter
          ? context.adapter.driver
          : undefined;
      if (context.adapter.prepareMigrations && adapterDriver) {
        await context.adapter
          .prepareMigrations(internalSchema, "")
          .executeWithDriver(adapterDriver, 0);
        await context.adapter
          .prepareMigrations(queryEngineSuiteSchema, namespace)
          .executeWithDriver(adapterDriver, 0);
        await context.adapter
          .prepareMigrations(queryEngineSuiteSecondarySchema, secondaryNamespace)
          .executeWithDriver(adapterDriver, 0);
      }
      return context;
    };

    it("creates, reads, updates, and joins basic rows", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-basic");
        create.create("users", {
          id: "user-basic",
          name: "Alice",
          email: "alice@example.com",
          age: 32,
        });
        create.create("emails", {
          id: "email-basic",
          user_id: "user-basic",
          email: "alice.primary@example.com",
          is_primary: true,
        });
        assert((await create.executeMutations()).success);

        const [[email]] = await createSuiteUnitOfWork(adapter, "read-basic")
          .find("emails", (b) =>
            b
              .whereIndex("emails_email_idx", (eb) => eb("email", "=", "alice.primary@example.com"))
              .joinOne("user", "users", (user) =>
                user
                  .onIndex("primary", (eb) => eb("id", "=", eb.parent("user_id")))
                  .select(["id", "name", "age"]),
              ),
          )
          .executeRetrieve();

        expect(email).toMatchObject({
          email: "alice.primary@example.com",
          user: { name: "Alice", age: 32 },
        });

        const update = createSuiteUnitOfWork(adapter, "update-basic");
        expect(email.user).not.toBeNull();
        update.update("users", email.user!.id, (b) => b.set({ age: 33 }).check());
        assert((await update.executeMutations()).success);

        const [[user]] = await createSuiteUnitOfWork(adapter, "read-updated-basic")
          .find("users", (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "alice@example.com")),
          )
          .executeRetrieve();
        assert(user.age === 33);
        assert(user.id.version === 1);
      } finally {
        await close?.();
      }
    });

    it("executes UOW update with version check and rejects stale update", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-stale-user");
        create.create("users", {
          id: "user-stale",
          name: "Stale",
          email: "stale@example.com",
          age: 20,
        });
        await create.executeMutations();
        const createdId = create.getCreatedIds()[0];

        const update = createSuiteUnitOfWork(adapter, "update-current");
        update.update("users", createdId, (b) => b.set({ name: "Fresh" }).check());
        assert((await update.executeMutations()).success);

        const stale = createSuiteUnitOfWork(adapter, "update-stale");
        stale.update("users", createdId, (b) => b.set({ name: "Wrong" }).check());
        assert(!(await stale.executeMutations()).success);

        const [[user]] = await createSuiteUnitOfWork(adapter, "read-after-stale")
          .find("users", (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "stale@example.com")),
          )
          .executeRetrieve();
        assert(user.name === "Fresh");
      } finally {
        await close?.();
      }
    });

    it("checks unique-index absence against mutation-time state and rolls back on conflict", async () => {
      const { adapter, close } = await createContext();
      try {
        const guarded = createSuiteUnitOfWork(adapter, "check-absence-guarded").findFirst(
          "users",
          (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "absence-target@example.com")),
        );
        const [missingUser] = await guarded.executeRetrieve();
        expect(missingUser).toBeNull();

        const concurrentCreate = createSuiteUnitOfWork(adapter, "check-absence-concurrent-create");
        concurrentCreate.create("users", {
          id: "user-absence-target",
          name: "Concurrent",
          email: "absence-target@example.com",
        });
        assert((await concurrentCreate.executeMutations()).success);

        guarded.create("users", {
          id: "user-absence-rolled-back",
          name: "Rolled back",
          email: "absence-rolled-back@example.com",
        });
        guarded.checkAbsent("users", "users_email_idx", {
          email: "absence-target@example.com",
        });
        assert(!(await guarded.executeMutations()).success);

        const [rolledBackUser] = await createSuiteUnitOfWork(adapter, "check-absence-rollback")
          .findFirst("users", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", "user-absence-rolled-back")),
          )
          .executeRetrieve();
        expect(rolledBackUser).toBeNull();

        const absentCheck = createSuiteUnitOfWork(adapter, "check-absence-success");
        absentCheck.checkAbsent("users", "users_email_idx", {
          email: "still-absent@example.com",
        });
        assert((await absentCheck.executeMutations()).success);
      } finally {
        await close?.();
      }
    });

    it("checks primary-key absence before creating a row", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "check-primary-absence-create");
        create.checkAbsent("users", "primary", { id: "user-primary-absence" });
        create.create("users", {
          id: "user-primary-absence",
          name: "Primary Absence",
          email: "primary-absence@example.com",
        });
        assert((await create.executeMutations()).success);

        const duplicate = createSuiteUnitOfWork(adapter, "check-primary-absence-conflict");
        duplicate.create("users", {
          id: "user-primary-rollback",
          name: "Primary Rollback",
          email: "primary-rollback@example.com",
        });
        duplicate.checkAbsent("users", "primary", { id: "user-primary-absence" });
        assert(!(await duplicate.executeMutations()).success);

        const [rolledBackUser] = await createSuiteUnitOfWork(
          adapter,
          "verify-primary-absence-rollback",
        )
          .findFirst("users", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", "user-primary-rollback")),
          )
          .executeRetrieve();
        expect(rolledBackUser).toBeNull();
      } finally {
        await close?.();
      }
    });

    it("checks composite unique keys without conflating partial matches", async () => {
      const { adapter, close } = await createContext();
      try {
        const firstReservation = createSuiteUnitOfWork(adapter, "reserve-first-key");
        firstReservation.checkAbsent("reservations", "reservations_scope_key_idx", {
          scope: "scope-a",
          key: "shared-key",
        });
        firstReservation.create("reservations", {
          id: "reservation-a",
          scope: "scope-a",
          key: "shared-key",
        });
        assert((await firstReservation.executeMutations()).success);

        const differentScope = createSuiteUnitOfWork(adapter, "reserve-key-in-different-scope");
        differentScope.checkAbsent("reservations", "reservations_scope_key_idx", {
          scope: "scope-b",
          key: "shared-key",
        });
        differentScope.create("reservations", {
          id: "reservation-b",
          scope: "scope-b",
          key: "shared-key",
        });
        assert((await differentScope.executeMutations()).success);

        const duplicateReservation = createSuiteUnitOfWork(adapter, "reject-duplicate-reservation");
        duplicateReservation.checkAbsent("reservations", "reservations_scope_key_idx", {
          scope: "scope-a",
          key: "shared-key",
        });
        assert(!(await duplicateReservation.executeMutations()).success);
      } finally {
        await close?.();
      }
    });

    it("uses the unique constraint as the final guard after an absence check", async () => {
      const { adapter, close } = await createContext();
      try {
        let retryContext: UniqueConflictRetryContext | undefined;
        const contestedReservation = createSuiteUnitOfWork(adapter, "contested-reservation");
        contestedReservation.checkAbsent("reservations", "reservations_scope_key_idx", {
          scope: "scope-a",
          key: "contested-key",
        });
        contestedReservation.create("reservations", {
          id: "reservation-first-contender",
          scope: "scope-a",
          key: "contested-key",
        });
        contestedReservation.create(
          "reservations",
          {
            id: "reservation-second-contender",
            scope: "scope-a",
            key: "contested-key",
          },
          {
            retryOnUniqueConflict: (context) => {
              retryContext = context;
              return true;
            },
          },
        );

        assert(!(await contestedReservation.executeMutations()).success);
        expect(retryContext?.error).toBeInstanceOf(DatabaseConstraintError);
        expect(retryContext?.operation).toEqual({
          type: "create",
          schema: "query_engine_suite",
          namespace,
          table: "reservations",
        });

        const [reservations] = await createSuiteUnitOfWork(
          adapter,
          "verify-contested-reservation-rollback",
        )
          .find("reservations", (b) =>
            b.whereIndex("reservations_scope_key_idx", (eb) =>
              eb.and(eb("scope", "=", "scope-a"), eb("key", "=", "contested-key")),
            ),
          )
          .executeRetrieve();
        expect(reservations).toHaveLength(0);
      } finally {
        await close?.();
      }
    });

    it("checks and deletes rows with version enforcement", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-delete-user");
        create.create("users", {
          id: "user-delete",
          name: "Delete",
          email: "delete@example.com",
          age: 44,
        });
        await create.executeMutations();
        const createdId = create.getCreatedIds()[0];
        const wrongVersionId = new FragnoId({
          externalId: createdId.externalId,
          internalId: createdId.internalId,
          version: createdId.version + 1,
        });

        const badDelete = createSuiteUnitOfWork(adapter, "bad-delete");
        badDelete.delete("users", wrongVersionId, (b) => b.check());
        assert(!(await badDelete.executeMutations()).success);

        const goodDelete = createSuiteUnitOfWork(adapter, "good-delete");
        goodDelete.delete("users", createdId, (b) => b.check());
        assert((await goodDelete.executeMutations()).success);

        const [users] = await createSuiteUnitOfWork(adapter, "read-after-delete")
          .find("users", (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "delete@example.com")),
          )
          .executeRetrieve();
        expect(users).toHaveLength(0);
      } finally {
        await close?.();
      }
    });

    it("fails checked writes to a row replaced under the same ID at the version read", async () => {
      const { adapter, close } = await createContext();
      try {
        const createUser = async (name: string) => {
          const create = createSuiteUnitOfWork(adapter, `create-${name}`);
          create.create("users", {
            id: "user-replaced",
            name,
            email: `${name}@example.com`,
            age: 30,
          });
          await create.executeMutations();
          return create.getCreatedIds()[0];
        };
        const originalId = await createUser("original");
        const remove = createSuiteUnitOfWork(adapter, "delete-original");
        remove.delete("users", originalId, (b) => b.check());
        assert((await remove.executeMutations()).success);
        // The replacement has the original's external ID and version, but not its internal ID.
        await createUser("replacement");

        const update = createSuiteUnitOfWork(adapter, "update-original");
        update.update("users", originalId, (b) => b.set({ name: "stale" }).check());
        assert(!(await update.executeMutations()).success);
        const check = createSuiteUnitOfWork(adapter, "check-original");
        check.check("users", originalId);
        assert(!(await check.executeMutations()).success);
        const removeAgain = createSuiteUnitOfWork(adapter, "delete-original-again");
        removeAgain.deleteMany("users", [originalId], (b) => b.check());
        assert(!(await removeAgain.executeMutations()).success);

        const [users] = await createSuiteUnitOfWork(adapter, "read-replacement")
          .find("users", (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "replacement@example.com")),
          )
          .executeRetrieve();
        expect(users.map((user) => user.name)).toEqual(["replacement"]);
      } finally {
        await close?.();
      }
    });

    it("bulk deletes rows atomically with per-row version enforcement", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-bulk-delete-users");
        for (const index of [1, 2, 3]) {
          create.create("users", {
            id: `bulk-delete-${index}`,
            name: "Bulk Delete",
            email: `bulk-delete-${index}@example.com`,
            age: index,
          });
        }
        assert((await create.executeMutations()).success);
        const staleIds = create.getCreatedIds();

        const bump = createSuiteUnitOfWork(adapter, "bump-bulk-delete-user");
        bump.update("users", staleIds[1], (builder) => builder.set({ age: 22 }).check());
        assert((await bump.executeMutations()).success);

        const staleDelete = createSuiteUnitOfWork(adapter, "stale-bulk-delete-users");
        staleDelete.deleteMany("users", staleIds, (builder) => builder.check());
        assert(!(await staleDelete.executeMutations()).success);

        const [rowsAfterConflict] = await createSuiteUnitOfWork(
          adapter,
          "read-after-bulk-delete-conflict",
        )
          .find("users", (builder) =>
            builder.whereIndex("users_name_idx", (condition) =>
              condition("name", "=", "Bulk Delete"),
            ),
          )
          .executeRetrieve();
        expect(rowsAfterConflict).toHaveLength(3);

        const currentIds = rowsAfterConflict.map((row: { id: FragnoId }) => row.id);
        const validDelete = createSuiteUnitOfWork(adapter, "valid-bulk-delete-users");
        validDelete.deleteMany("users", currentIds, (builder) => builder.check());
        assert((await validDelete.executeMutations()).success);

        const [remainingRows] = await createSuiteUnitOfWork(adapter, "read-after-bulk-delete")
          .find("users", (builder) =>
            builder.whereIndex("users_name_idx", (condition) =>
              condition("name", "=", "Bulk Delete"),
            ),
          )
          .executeRetrieve();
        expect(remainingRows).toEqual([]);
      } finally {
        await close?.();
      }
    });

    it("selects total counts and filtered counts", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-count-users");
        create.create("users", {
          id: "count-1",
          name: "Count",
          email: "count1@example.com",
          age: 10,
        });
        create.create("users", {
          id: "count-2",
          name: "Count",
          email: "count2@example.com",
          age: 30,
        });
        await create.executeMutations();

        const [allCount, filteredCount] = await createSuiteUnitOfWork(adapter, "count-users")
          .find("users", (b) =>
            b.whereIndex("users_name_idx", (eb) => eb("name", "=", "Count")).selectCount(),
          )
          .find("users", (b) =>
            b.whereIndex("users_age_idx", (eb) => eb("age", ">", 20)).selectCount(),
          )
          .executeRetrieve();
        expect(allCount).toBe(2);
        expect(filteredCount).toBe(1);
      } finally {
        await close?.();
      }
    });

    it("paginates with findWithCursor and reports hasNextPage/cursor/empty results", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-cursor-users");
        for (const [id, name] of [
          ["cursor-1", "A"],
          ["cursor-2", "B"],
          ["cursor-3", "C"],
        ] as const) {
          create.create("users", {
            id,
            name: `Cursor ${name}`,
            email: `${id}@example.com`,
            age: 1,
          });
        }
        await create.executeMutations();

        const firstPageUow = createSuiteUnitOfWork(adapter, "cursor-page-1").findWithCursor(
          "users",
          (b) =>
            b
              .whereIndex("users_name_idx", (eb) => eb("name", "starts with", "Cursor"))
              .orderByIndex("users_name_idx", "asc")
              .pageSize(2),
        );
        await firstPageUow.executeRetrieve();
        const [firstPage] = await firstPageUow.retrievalPhase;
        expect(firstPage.items.map((user: { name: string }) => user.name)).toEqual([
          "Cursor A",
          "Cursor B",
        ]);
        assert(firstPage.hasNextPage);
        expect(firstPage.cursor).toBeInstanceOf(Cursor);
        const cursor = firstPage.cursor;
        if (!cursor) {
          throw new Error("Expected first page cursor");
        }

        const secondPageUow = createSuiteUnitOfWork(adapter, "cursor-page-2").findWithCursor(
          "users",
          (b) =>
            b
              .whereIndex("users_name_idx", (eb) => eb("name", "starts with", "Cursor"))
              .after(cursor)
              .orderByIndex("users_name_idx", "asc")
              .pageSize(2),
        );
        await secondPageUow.executeRetrieve();
        const [secondPage] = await secondPageUow.retrievalPhase;
        expect(secondPage.items.map((user: { name: string }) => user.name)).toEqual(["Cursor C"]);
        assert(!secondPage.hasNextPage);
      } finally {
        await close?.();
      }
    });

    it("queries multiple schemas from one UOW with forSchema", async () => {
      const { adapter, close } = await createContext();
      try {
        registerSuiteSchema(adapter, queryEngineSuiteSchema, namespace);
        registerSuiteSchema(adapter, queryEngineSuiteSecondarySchema, secondaryNamespace);
        const create = createSuiteBaseUnitOfWork(adapter, "create-multi-schema");
        create
          .forSchema(queryEngineSuiteSchema)
          .create("users", { id: "multi-user", name: "Multi", email: "multi@example.com", age: 1 });
        create
          .forSchema(queryEngineSuiteSecondarySchema)
          .create("products", { id: "multi-product", name: "Widget", price: 25 });
        assert((await create.executeMutations()).success);

        const read = createSuiteBaseUnitOfWork(adapter, "read-multi-schema");
        read
          .forSchema(queryEngineSuiteSchema)
          .find("users", (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "multi@example.com")),
          );
        read
          .forSchema(queryEngineSuiteSecondarySchema)
          .find("products", (b) =>
            b.whereIndex("products_name_idx", (eb) => eb("name", "=", "Widget")),
          );
        const [users, products] = await read.executeRetrieve();
        assert((users as { name: string }[])[0]?.name === "Multi");
        assert((products as { name: string }[])[0]?.name === "Widget");
      } finally {
        await close?.();
      }
    });

    it.skipIf(!suiteCapability(harness.capabilities, "databaseDefaultTimestamp"))(
      "returns database default timestamps as Date values",
      async () => {
        const { adapter, close } = await createContext();
        try {
          const create = createSuiteUnitOfWork(adapter, "create-default-time-post");
          create.create("users", {
            id: "time-user",
            name: "Time",
            email: "time@example.com",
            age: 1,
          });
          create.create("posts", {
            id: "time-post",
            user_id: "time-user",
            title: "T",
            content: "C",
          });
          await create.executeMutations();
          const [[post]] = await createSuiteUnitOfWork(adapter, "read-default-time-post")
            .find("posts", (b) => b.whereIndex("posts_title_idx", (eb) => eb("title", "=", "T")))
            .executeRetrieve();
          expect(post.created_at).toBeInstanceOf(Date);
        } finally {
          await close?.();
        }
      },
    );

    it("writes outbox payloads with materialized uow.now() values", async () => {
      const { adapter, close } = await createContext();
      try {
        const outboxState = getOutboxStateForAdapter(adapter);
        outboxState.config.enabled = true;
        outboxState.enabledSchemaKeys.add(namespace);

        const create = createSuiteUnitOfWork(adapter, "create-outbox-now-event");
        const uowId = create.idempotencyKey;
        create.create("events", {
          id: "outbox-now-event",
          name: "Outbox Now",
          created_at: create.now(),
          happened_on: new Date("2026-01-01T00:00:00.000Z"),
          payload: { ok: true },
          big_score: 1n,
        });
        assert((await create.executeMutations()).success);

        const [entries, mutationRows] = await adapter
          .createUnitOfWork(internalSchema, null, "read-outbox-now-entry")
          .find("fragno_db_outbox", (b) =>
            b.whereIndex("idx_outbox_uow", (eb) => eb("uowId", "=", uowId)),
          )
          .find("fragno_db_outbox_mutations", (b) =>
            b.whereIndex("idx_outbox_mutations_uow", (eb) => eb("uowId", "=", uowId)),
          )
          .executeRetrieve();

        expect(entries).toHaveLength(1);
        expect(superjson.deserialize<OutboxPayload>(entries[0].payload as SuperJSONResult)).toEqual(
          { version: 2, operations: [] },
        );
        expect(mutationRows).toHaveLength(1);
        const mutation = superjson.deserialize<OutboxMutation>(
          mutationRows[0].payload as SuperJSONResult,
        );
        assert(mutation.op === "create");
        expect(mutation.values["created_at"]).toBeInstanceOf(Date);
        expect(mutation.values["created_at"]).not.toMatchObject({ tag: "db-now" });
      } finally {
        await close?.();
      }
    });

    it("writes outbox create payloads with static and runtime defaults", async () => {
      const { adapter, close } = await createContext();
      try {
        const outboxState = getOutboxStateForAdapter(adapter);
        outboxState.config.enabled = true;
        outboxState.enabledSchemaKeys.add(namespace);

        const create = createSuiteUnitOfWork(adapter, "create-outbox-defaults");
        const uowId = create.idempotencyKey;
        create.create("users", {
          id: "outbox-default-user",
          name: "Defaults",
          email: "outbox-default-user@example.com",
          age: 1,
        });
        create.create("emails", {
          id: "outbox-default-email",
          user_id: "outbox-default-user",
          email: "outbox-default-email@example.com",
        });
        assert((await create.executeMutations()).success);

        const [[email]] = await createSuiteUnitOfWork(adapter, "read-outbox-default-email")
          .find("emails", (b) =>
            b.whereIndex("emails_email_idx", (eb) =>
              eb("email", "=", "outbox-default-email@example.com"),
            ),
          )
          .executeRetrieve();
        expect(email).toMatchObject({
          is_primary: false,
          runtime_label: "runtime-generated",
        });

        const [entries, mutationRows] = await adapter
          .createUnitOfWork(internalSchema, null, "read-outbox-default-entry")
          .find("fragno_db_outbox", (b) =>
            b.whereIndex("idx_outbox_uow", (eb) => eb("uowId", "=", uowId)),
          )
          .find("fragno_db_outbox_mutations", (b) =>
            b.whereIndex("idx_outbox_mutations_uow", (eb) => eb("uowId", "=", uowId)),
          )
          .executeRetrieve();

        expect(entries).toHaveLength(1);
        expect(superjson.deserialize<OutboxPayload>(entries[0].payload as SuperJSONResult)).toEqual(
          { version: 2, operations: [] },
        );
        const mutations = mutationRows.map((row) =>
          superjson.deserialize<OutboxMutation>(row.payload as SuperJSONResult),
        );
        const mutation = mutations.find((candidate) => candidate.table === "emails");
        assert(mutation?.op === "create");
        expect(mutation.values).toMatchObject({
          is_primary: false,
          runtime_label: email.runtime_label,
        });
        expect(mutation.values).not.toHaveProperty("_internalId");
        expect(mutation.values).not.toHaveProperty("_version");
      } finally {
        await close?.();
      }
    });

    it("streams compacted normalized outbox mutations in bounded cursor order", async () => {
      const { adapter, close } = await createContext();
      try {
        const outboxState = getOutboxStateForAdapter(adapter);
        outboxState.config.enabled = true;
        outboxState.enabledSchemaKeys.add(namespace);

        const sharedPayloadValue = { source: "shared" };
        const happenedOn = new Date("2026-01-02T00:00:00.000Z");
        const createFirstEntry = createSuiteUnitOfWork(adapter, "create-streamed-outbox-entry");
        const firstUowId = createFirstEntry.idempotencyKey;
        createFirstEntry.create("users", {
          id: "outbox-stream-removed-user",
          name: "Removed",
          email: "outbox-stream-removed@example.com",
        });
        createFirstEntry.create("events", {
          id: "outbox-stream-special-event",
          name: "Special",
          happened_on: happenedOn,
          payload: { first: sharedPayloadValue, second: sharedPayloadValue },
          big_score: 99n,
          binary_payload: new Uint8Array([1, 2, 3]),
        });
        createFirstEntry.create("events", {
          id: "outbox-stream-later-event",
          name: "Later",
          happened_on: new Date("2026-01-03T00:00:00.000Z"),
          payload: { position: "later" },
          big_score: 100n,
        });
        assert((await createFirstEntry.executeMutations()).success);

        const [firstMutationRows] = await adapter
          .createUnitOfWork(internalSchema, null, "read-streamed-outbox-mutations")
          .find("fragno_db_outbox_mutations", (b) =>
            b.whereIndex("idx_outbox_mutations_uow", (eb) => eb("uowId", "=", firstUowId)),
          )
          .executeRetrieve();
        const removedMutation = firstMutationRows.find(
          (row) => row.externalId === "outbox-stream-removed-user",
        );
        assert(removedMutation);

        const compactFirstEntry = adapter.createUnitOfWork(
          internalSchema,
          null,
          "compact-streamed-outbox-entry",
        );
        compactFirstEntry.delete("fragno_db_outbox_mutations", removedMutation.id, (b) =>
          b.check(),
        );
        assert((await compactFirstEntry.executeMutations()).success);

        const createSecondEntry = createSuiteUnitOfWork(adapter, "create-later-outbox-entry");
        createSecondEntry.create("users", {
          id: "outbox-stream-cursor-user",
          name: "Cursor",
          email: "outbox-stream-cursor@example.com",
        });
        assert((await createSecondEntry.executeMutations()).success);

        const firstPage = [];
        for await (const entry of adapter.streamSerializedOutboxEntries({
          afterVersionstamp: undefined,
          limit: 1,
        })) {
          firstPage.push(entry);
        }
        expect(firstPage).toHaveLength(1);
        const firstSerializedEntry = firstPage[0];
        assert(firstSerializedEntry);
        const firstEntry = JSON.parse(firstSerializedEntry.entryJson) as {
          versionstamp: string;
          uowId: string;
          payload: SuperJSONResult;
        };
        expect(firstEntry).not.toHaveProperty("id");
        expect(firstEntry).not.toHaveProperty("createdAt");
        assert(firstEntry.uowId === firstUowId);

        const firstPayload = superjson.deserialize<OutboxPayload>(firstEntry.payload);
        expect(firstPayload.operations).toHaveLength(2);
        const [specialEvent, laterEvent] = firstPayload.operations;
        assert(specialEvent?.op === "create");
        assert(laterEvent?.op === "create");
        assert(specialEvent.externalId === "outbox-stream-special-event");
        assert(laterEvent.externalId === "outbox-stream-later-event");
        expect(specialEvent.values["happened_on"]).toEqual(happenedOn);
        assert(specialEvent.values["big_score"] === 99n);
        expect(specialEvent.values["binary_payload"]).toEqual(new Uint8Array([1, 2, 3]));
        const streamedPayload = specialEvent.values["payload"] as {
          first: unknown;
          second: unknown;
        };
        assert(streamedPayload.first === streamedPayload.second);

        const secondPage = [];
        for await (const entry of adapter.streamSerializedOutboxEntries({
          afterVersionstamp: firstSerializedEntry.versionstamp,
          limit: 1,
        })) {
          secondPage.push(entry);
        }
        expect(secondPage).toHaveLength(1);
        const secondSerializedEntry = secondPage[0];
        assert(secondSerializedEntry);
        const secondEntry = JSON.parse(secondSerializedEntry.entryJson) as {
          payload: SuperJSONResult;
        };
        const secondPayload = superjson.deserialize<OutboxPayload>(secondEntry.payload);
        expect(secondPayload.operations).toHaveLength(1);
        expect(secondPayload.operations[0]).toMatchObject({
          op: "create",
          externalId: "outbox-stream-cursor-user",
        });
      } finally {
        await close?.();
      }
    });

    it("fails a UOW when check() sees a changed version and rolls back following mutations", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-check-rollback-user");
        create.create("users", {
          id: "check-rollback-user",
          name: "Before",
          email: "check-rollback@example.com",
          age: 1,
        });
        await create.executeMutations();
        const staleId = create.getCreatedIds()[0];

        const bump = createSuiteUnitOfWork(adapter, "bump-check-version");
        bump.update("users", staleId, (b) => b.set({ name: "After" }).check());
        assert((await bump.executeMutations()).success);

        const stale = createSuiteUnitOfWork(adapter, "stale-check-rolls-back");
        stale.check("users", staleId);
        stale.create("users", {
          id: "should-not-exist",
          name: "Rollback",
          email: "rollback@example.com",
          age: 1,
        });
        assert(!(await stale.executeMutations()).success);

        const [rolledBackRows] = await createSuiteUnitOfWork(adapter, "verify-check-rollback")
          .find("users", (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "rollback@example.com")),
          )
          .executeRetrieve();
        expect(rolledBackRows).toHaveLength(0);
      } finally {
        await close?.();
      }
    });

    it("returns created ids for creates, mixed operations, and user-provided ids", async () => {
      const { adapter, close } = await createContext();
      try {
        const first = createSuiteUnitOfWork(adapter, "created-ids-create");
        first.create("users", { name: "Generated", email: "generated@example.com", age: 1 });
        first.create("users", {
          id: "provided-id",
          name: "Provided",
          email: "provided@example.com",
          age: 2,
        });
        assert((await first.executeMutations()).success);
        const ids = first.getCreatedIds();
        expect(ids).toHaveLength(2);
        assert(ids[1].externalId === "provided-id");

        const mixed = createSuiteUnitOfWork(adapter, "created-ids-mixed");
        mixed.update("users", ids[0], (b) => b.set({ age: 3 }).check());
        mixed.create("users", {
          id: "mixed-created",
          name: "Mixed",
          email: "mixed@example.com",
          age: 4,
        });
        mixed.delete("users", ids[1], (b) => b.check());
        assert((await mixed.executeMutations()).success);
        expect(mixed.getCreatedIds().map((id) => id.externalId)).toEqual(["mixed-created"]);
      } finally {
        await close?.();
      }
    });

    it("uses a returned id as a reference in the same transaction", async () => {
      const { adapter, close } = await createContext();
      try {
        const uow = createSuiteUnitOfWork(adapter, "create-with-returned-ref");
        const userRef = uow.create("users", { name: "Ref User", email: "ref@example.com", age: 5 });
        uow.create("posts", { id: "ref-post", user_id: userRef, title: "Ref", content: "Post" });
        assert((await uow.executeMutations()).success);

        const [[post]] = await createSuiteUnitOfWork(adapter, "read-returned-ref")
          .find("posts", (b) =>
            b
              .whereIndex("posts_title_idx", (eb) => eb("title", "=", "Ref"))
              .joinOne("user", "users", (user) =>
                user.onIndex("primary", (eb) => eb("id", "=", eb.parent("user_id"))),
              ),
          )
          .executeRetrieve();
        assert(post.user?.email === "ref@example.com");
      } finally {
        await close?.();
      }
    });

    it("uses an external id string as a reference value", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-external-ref");
        create.create("users", {
          id: "external-ref-user",
          name: "External",
          email: "external-ref@example.com",
          age: 6,
        });
        create.create("emails", {
          id: "external-ref-email",
          user_id: "external-ref-user",
          email: "external-ref-email@example.com",
          is_primary: false,
        });
        assert((await create.executeMutations()).success);

        const [[email]] = await createSuiteUnitOfWork(adapter, "read-external-ref")
          .find("emails", (b) =>
            b
              .whereIndex("emails_email_idx", (eb) =>
                eb("email", "=", "external-ref-email@example.com"),
              )
              .joinOne("user", "users", (user) =>
                user.onIndex("primary", (eb) => eb("id", "=", eb.parent("user_id"))),
              ),
          )
          .executeRetrieve();
        assert(email.user?.id.externalId === "external-ref-user");
      } finally {
        await close?.();
      }
    });

    it("joins comments -> post -> author and comments -> commenter", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-complex-join-data");
        create.create("users", {
          id: "author",
          name: "Author",
          email: "author@example.com",
          age: 30,
        });
        create.create("users", {
          id: "commenter",
          name: "Commenter",
          email: "commenter@example.com",
          age: 31,
        });
        create.create("posts", {
          id: "complex-post",
          user_id: "author",
          title: "Complex",
          content: "Nested",
        });
        create.create("comments", {
          id: "complex-comment",
          post_id: "complex-post",
          user_id: "commenter",
          text: "Nice",
        });
        await create.executeMutations();

        const [[comment]] = await createSuiteUnitOfWork(adapter, "read-complex-join")
          .find("comments", (b) =>
            b
              .whereIndex("comments_post_idx")
              .joinOne("post", "posts", (post) =>
                post
                  .onIndex("primary", (eb) => eb("id", "=", eb.parent("post_id")))
                  .joinOne("author", "users", (author) =>
                    author
                      .onIndex("primary", (eb) => eb("id", "=", eb.parent("user_id")))
                      .select(["name"]),
                  ),
              )
              .joinOne("commenter", "users", (commenter) =>
                commenter
                  .onIndex("primary", (eb) => eb("id", "=", eb.parent("user_id")))
                  .select(["name"]),
              ),
          )
          .executeRetrieve();
        expect(comment).toMatchObject({
          text: "Nice",
          post: { title: "Complex", author: { name: "Author" } },
          commenter: { name: "Commenter" },
        });
      } finally {
        await close?.();
      }
    });

    it("queries many-to-many data through a junction table and nested author join", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-many-to-many");
        create.create("users", {
          id: "m2m-author",
          name: "M2M Author",
          email: "m2m-author@example.com",
          age: 1,
        });
        create.create("posts", {
          id: "m2m-post",
          user_id: "m2m-author",
          title: "M2M",
          content: "Post",
        });
        create.create("tags", { id: "m2m-tag", name: "typescript" });
        create.create("post_tags", { id: "m2m-link", post_id: "m2m-post", tag_id: "m2m-tag" });
        await create.executeMutations();

        const [[link]] = await createSuiteUnitOfWork(adapter, "read-many-to-many")
          .find("post_tags", (b) =>
            b
              .whereIndex("post_tags_post_idx")
              .joinOne("post", "posts", (post) =>
                post
                  .onIndex("primary", (eb) => eb("id", "=", eb.parent("post_id")))
                  .joinOne("author", "users", (author) =>
                    author
                      .onIndex("primary", (eb) => eb("id", "=", eb.parent("user_id")))
                      .select(["name"]),
                  ),
              )
              .joinOne("tag", "tags", (tag) =>
                tag.onIndex("primary", (eb) => eb("id", "=", eb.parent("tag_id"))).select(["name"]),
              ),
          )
          .executeRetrieve();
        expect(link).toMatchObject({
          post: { title: "M2M", author: { name: "M2M Author" } },
          tag: { name: "typescript" },
        });
      } finally {
        await close?.();
      }
    });

    it("enforces unique indexes on create and update", async () => {
      const expectUniqueConstraintError = async (promise: Promise<unknown>) => {
        await expect(promise).rejects.toBeInstanceOf(DatabaseConstraintError);
        await expect(promise).rejects.toMatchObject({ kind: "unique" });
      };

      const { adapter, close } = await createContext();
      try {
        const seed = createSuiteUnitOfWork(adapter, "seed-unique-users");
        seed.create("users", {
          id: "unique-user-a",
          name: "Unique A",
          email: "unique@example.com",
          age: 1,
        });
        seed.create("users", {
          id: "unique-user-b",
          name: "Unique B",
          email: "unique-b@example.com",
          age: 2,
        });
        await seed.executeMutations();

        const badCreate = createSuiteUnitOfWork(adapter, "bad-unique-create");
        badCreate.create("users", {
          id: "unique-user-c",
          name: "Unique C",
          email: "unique@example.com",
          age: 3,
        });
        await expectUniqueConstraintError(badCreate.executeMutations());

        const badUpdate = createSuiteUnitOfWork(adapter, "bad-unique-update");
        badUpdate.update("users", "unique-user-b", (b) => b.set({ email: "unique@example.com" }));
        await expectUniqueConstraintError(badUpdate.executeMutations());
      } finally {
        await close?.();
      }
    });

    it.skipIf(!suiteCapability(harness.capabilities, "constraints"))(
      "enforces foreign keys on create and update",
      async () => {
        const { adapter, close } = await createContext();
        try {
          const badCreate = createSuiteUnitOfWork(adapter, "bad-fk-create");
          badCreate.create("posts", {
            id: "bad-fk-post",
            user_id: "missing-user",
            title: "Bad",
            content: "Bad",
          });
          await expect(badCreate.executeMutations()).rejects.toThrow();

          const create = createSuiteUnitOfWork(adapter, "good-fk-create");
          create.create("users", { id: "fk-user", name: "FK", email: "fk@example.com", age: 1 });
          create.create("posts", {
            id: "fk-post",
            user_id: "fk-user",
            title: "FK",
            content: "Post",
          });
          await create.executeMutations();
          const postId = create.getCreatedIds()[1];

          const badUpdate = createSuiteUnitOfWork(adapter, "bad-fk-update");
          badUpdate.update("posts", postId, (b) => b.set({ user_id: "missing-user" }));
          await expect(badUpdate.executeMutations()).rejects.toThrow();
        } finally {
          await close?.();
        }
      },
    );

    it.skipIf(!suiteCapability(harness.capabilities, "constraints"))(
      "enforces foreign keys on delete",
      async () => {
        const { adapter, close } = await createContext();
        try {
          const create = createSuiteUnitOfWork(adapter, "create-fk-delete");
          create.create("users", {
            id: "fk-delete-user",
            name: "FK Delete",
            email: "fk-delete@example.com",
            age: 1,
          });
          create.create("posts", {
            id: "fk-delete-post",
            user_id: "fk-delete-user",
            title: "FK Delete",
            content: "Post",
          });
          await create.executeMutations();
          const userId = create.getCreatedIds()[0];

          const deleteUser = createSuiteUnitOfWork(adapter, "delete-fk-parent");
          deleteUser.delete("users", userId, (b) => b.check());
          await expect(deleteUser.executeMutations()).rejects.toThrow();
        } finally {
          await close?.();
        }
      },
    );

    it("performs a multi-row transactional transfer with checked updates and a dependent create", async () => {
      const { adapter, close } = await createContext();
      try {
        const seed = createSuiteUnitOfWork(adapter, "seed-transfer");
        seed.create("users", {
          id: "transfer-from",
          name: "From",
          email: "from@example.com",
          age: 100,
        });
        seed.create("users", { id: "transfer-to", name: "To", email: "to@example.com", age: 10 });
        await seed.executeMutations();
        const [fromId, toId] = seed.getCreatedIds();

        const transfer = createSuiteUnitOfWork(adapter, "transfer");
        transfer.update("users", fromId, (b) => b.set({ age: 75 }).check());
        transfer.update("users", toId, (b) => b.set({ age: 35 }).check());
        transfer.create("emails", {
          id: "transfer-receipt",
          user_id: toId,
          email: "receipt@example.com",
          is_primary: false,
        });
        assert((await transfer.executeMutations()).success);

        const [users, receipts] = await createSuiteUnitOfWork(adapter, "verify-transfer")
          .find("users", (b) => b.whereIndex("users_name_idx"))
          .find("emails", (b) =>
            b.whereIndex("emails_email_idx", (eb) => eb("email", "=", "receipt@example.com")),
          )
          .executeRetrieve();
        expect(users.map((user) => user.age).sort((a, b) => a! - b!)).toEqual([35, 75]);
        expect(receipts).toHaveLength(1);
      } finally {
        await close?.();
      }
    });

    it("paginates with a manually-created cursor", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-manual-cursor-users");
        create.create("users", {
          id: "manual-a",
          name: "Manual A",
          email: "manual-a@example.com",
          age: 1,
        });
        create.create("users", {
          id: "manual-b",
          name: "Manual B",
          email: "manual-b@example.com",
          age: 1,
        });
        create.create("users", {
          id: "manual-c",
          name: "Manual C",
          email: "manual-c@example.com",
          age: 1,
        });
        await create.executeMutations();

        const cursor = new Cursor({
          indexName: "users_name_idx",
          orderDirection: "asc",
          pageSize: 2,
          indexValues: { name: "Manual A" },
        });
        const pageUow = createSuiteUnitOfWork(adapter, "manual-cursor-page").findWithCursor(
          "users",
          (b) =>
            b
              .whereIndex("users_name_idx", (eb) => eb("name", "starts with", "Manual"))
              .after(cursor)
              .orderByIndex("users_name_idx", "asc")
              .pageSize(2),
        );
        await pageUow.executeRetrieve();
        const [page] = await pageUow.retrievalPhase;
        expect(page.items.map((user: { name: string }) => user.name)).toEqual([
          "Manual B",
          "Manual C",
        ]);
      } finally {
        await close?.();
      }
    });

    it("paginates by a composite index with findWithCursor", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-composite-cursor-users");
        create.create("users", {
          id: "composite-a",
          name: "Composite",
          email: "composite-a@example.com",
          age: 1,
        });
        create.create("users", {
          id: "composite-b",
          name: "Composite",
          email: "composite-b@example.com",
          age: 2,
        });
        create.create("users", {
          id: "composite-c",
          name: "Composite",
          email: "composite-c@example.com",
          age: 3,
        });
        await create.executeMutations();

        const pageUow = createSuiteUnitOfWork(adapter, "composite-cursor-page").findWithCursor(
          "users",
          (b) =>
            b
              .whereIndex("users_name_id_idx", (eb) => eb("name", "=", "Composite"))
              .orderByIndex("users_name_id_idx", "asc")
              .pageSize(2),
        );
        await pageUow.executeRetrieve();
        const [page] = await pageUow.retrievalPhase;
        expect(page.items.map((user: { id: FragnoId }) => user.id.externalId)).toEqual([
          "composite-a",
          "composite-b",
        ]);
        assert(page.hasNextPage);
      } finally {
        await close?.();
      }
    });

    it("applies page size after primary-index filtering", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-primary-filter-users");
        create.create("users", {
          id: "primary-filter-a",
          name: "Primary A",
          email: "primary-filter-a@example.com",
          age: 1,
        });
        create.create("users", {
          id: "primary-filter-b",
          name: "Primary B",
          email: "primary-filter-b@example.com",
          age: 1,
        });
        await create.executeMutations();

        const [user] = await createSuiteUnitOfWork(adapter, "primary-filter-find-first")
          .findFirst("users", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", "primary-filter-b")),
          )
          .executeRetrieve();

        expect(user).toMatchObject({
          id: expect.objectContaining({ externalId: "primary-filter-b" }),
          name: "Primary B",
        });
      } finally {
        await close?.();
      }
    });

    it("paginates query-tree retrievals with selected fields", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-selected-cursor-users");
        create.create("users", {
          id: "selected-cursor-a",
          name: "Selected Cursor A",
          email: "selected-cursor-a@example.com",
          age: 1,
        });
        create.create("users", {
          id: "selected-cursor-b",
          name: "Selected Cursor B",
          email: "selected-cursor-b@example.com",
          age: 2,
        });
        create.create("users", {
          id: "selected-cursor-c",
          name: "Selected Cursor C",
          email: "selected-cursor-c@example.com",
          age: 3,
        });
        await create.executeMutations();

        const pageUow = createSuiteUnitOfWork(adapter, "selected-cursor-page").findWithCursor(
          "users",
          (b) =>
            b
              .whereIndex("users_name_idx", (eb) => eb("name", "starts with", "Selected Cursor"))
              .select(["id", "name"])
              .orderByIndex("users_name_idx", "asc")
              .pageSize(2),
        );
        await pageUow.executeRetrieve();
        const [page] = await pageUow.retrievalPhase;
        expect(page.items).toMatchObject([
          {
            id: expect.objectContaining({ externalId: "selected-cursor-a" }),
            name: "Selected Cursor A",
          },
          {
            id: expect.objectContaining({ externalId: "selected-cursor-b" }),
            name: "Selected Cursor B",
          },
        ]);
        expect(page.items[0]).not.toHaveProperty("email");
        assert(page.hasNextPage);
      } finally {
        await close?.();
      }
    });

    it("supports findWithCursor as a UOW retrieval operation", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-uow-cursor-users");
        create.create("users", {
          id: "uow-cursor-a",
          name: "UowCursor A",
          email: "uow-cursor-a@example.com",
          age: 1,
        });
        create.create("users", {
          id: "uow-cursor-b",
          name: "UowCursor B",
          email: "uow-cursor-b@example.com",
          age: 1,
        });
        await create.executeMutations();

        const uow = createSuiteUnitOfWork(adapter, "uow-cursor")
          .find("users", (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "uow-cursor-a@example.com")),
          )
          .findWithCursor("users", (b) =>
            b
              .whereIndex("users_name_idx", (eb) => eb("name", "starts with", "UowCursor"))
              .orderByIndex("users_name_idx", "asc")
              .pageSize(1),
          );
        await uow.executeRetrieve();
        const [exactUsers, page] = await uow.retrievalPhase;
        expect(exactUsers).toHaveLength(1);
        expect(page.items).toHaveLength(1);
        assert(page.hasNextPage);
      } finally {
        await close?.();
      }
    });

    it("supports query-tree joins without schema-declared relations", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-query-tree-join-data");
        create.create("users", {
          id: "tree-user",
          name: "Tree",
          email: "tree@example.com",
          age: 1,
        });
        create.create("memberships", { id: "tree-membership-1", user_id: "tree-user" });
        create.create("memberships", { id: "tree-membership-2", user_id: "tree-user" });
        await create.executeMutations();

        const [users] = await createSuiteUnitOfWork(adapter, "read-query-tree-join")
          .find("users", (b) =>
            b
              .whereIndex("users_email_idx", (eb) => eb("email", "=", "tree@example.com"))
              .select(["id", "name"])
              .joinMany("memberships", "memberships", (memberships) =>
                memberships
                  .onIndex("memberships_user_idx", (eb) => eb("user_id", "=", eb.parent("id")))
                  .select(["id", "user_id"])
                  .joinOne("memberUser", "users", (memberUser) =>
                    memberUser
                      .onIndex("primary", (eb) => eb("id", "=", eb.parent("user_id")))
                      .select(["id", "name"]),
                  ),
              ),
          )
          .executeRetrieve();

        expect(users[0]).toMatchObject({
          id: expect.objectContaining({ externalId: "tree-user" }),
          name: "Tree",
          memberships: expect.arrayContaining([
            expect.objectContaining({
              id: expect.objectContaining({ externalId: "tree-membership-1" }),
              memberUser: expect.objectContaining({ name: "Tree" }),
            }),
            expect.objectContaining({
              id: expect.objectContaining({ externalId: "tree-membership-2" }),
              memberUser: expect.objectContaining({ name: "Tree" }),
            }),
          ]),
        });
      } finally {
        await close?.();
      }
    });

    it("supports join-only relations using left-side id coercion", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-join-only-coercion-data");
        create.create("users", {
          id: "join-only-user",
          name: "JoinOnly",
          email: "join-only@example.com",
          age: 1,
        });
        create.create("memberships", { id: "join-only-membership", user_id: "join-only-user" });
        await create.executeMutations();

        const [users] = await createSuiteUnitOfWork(adapter, "read-join-only-coercion")
          .find("users", (b) =>
            b
              .whereIndex("primary", (eb) => eb("id", "=", "join-only-user"))
              .joinMany("memberships", "memberships", (memberships) =>
                memberships
                  .onIndex("memberships_user_idx", (eb) => eb("user_id", "=", eb.parent("id")))
                  .select(["id"]),
              ),
          )
          .executeRetrieve();

        expect(users[0]?.memberships).toMatchObject([
          { id: expect.objectContaining({ externalId: "join-only-membership" }) },
        ]);
      } finally {
        await close?.();
      }
    });

    it("joins on an external id held in a plain string column, in both directions", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-string-id-join-data");
        create.create("users", {
          id: "string-id-user",
          name: "StringId",
          email: "string-id@example.com",
          age: 1,
        });
        create.create("user_notes", {
          id: "string-id-note",
          user_external_id: "string-id-user",
          text: "Named by external id",
        });
        await create.executeMutations();

        const [notes, users] = await createSuiteUnitOfWork(adapter, "read-string-id-join")
          .find("user_notes", (b) =>
            b
              .whereIndex("user_notes_user_idx", (eb) =>
                eb("user_external_id", "=", "string-id-user"),
              )
              .joinOne("user", "users", (user) =>
                user
                  .onIndex("primary", (eb) => eb("id", "=", eb.parent("user_external_id")))
                  .select(["name"]),
              ),
          )
          .find("users", (b) =>
            b
              .whereIndex("primary", (eb) => eb("id", "=", "string-id-user"))
              .joinMany("notes", "user_notes", (note) =>
                note
                  .onIndex("user_notes_user_idx", (eb) =>
                    eb("user_external_id", "=", eb.parent("id")),
                  )
                  .select(["text"]),
              ),
          )
          .executeRetrieve();

        expect(notes).toMatchObject([{ user: { name: "StringId" } }]);
        expect(users[0]?.notes).toMatchObject([{ text: "Named by external id" }]);
      } finally {
        await close?.();
      }
    });

    it("supports findFirst and child whereIndex filtering in joined query-tree retrievals", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-find-first-join-data");
        create.create("users", {
          id: "find-first-user",
          name: "FindFirst",
          email: "find-first@example.com",
          age: 1,
        });
        create.create("users", {
          id: "find-first-other",
          name: "Other",
          email: "find-first-other@example.com",
          age: 1,
        });
        create.create("memberships", { id: "find-first-membership", user_id: "find-first-user" });
        await create.executeMutations();

        const [user] = await createSuiteUnitOfWork(adapter, "read-find-first-join")
          .findFirst("users", (b) =>
            b
              .whereIndex("users_name_idx", (eb) => eb("name", "=", "FindFirst"))
              .select(["id", "name"])
              .joinMany("memberships", "memberships", (memberships) =>
                memberships
                  .onIndex("memberships_user_idx", (eb) => eb("user_id", "=", eb.parent("id")))
                  .select(["id", "user_id"])
                  .joinOne("memberUser", "users", (memberUser) =>
                    memberUser
                      .onIndex("primary", (eb) => eb("id", "=", eb.parent("user_id")))
                      .whereIndex("users_name_idx", (eb) => eb("name", "=", "FindFirst"))
                      .select(["id", "name"]),
                  ),
              ),
          )
          .executeRetrieve();

        expect(user).toMatchObject({
          id: expect.objectContaining({ externalId: "find-first-user" }),
          memberships: [{ memberUser: expect.objectContaining({ name: "FindFirst" }) }],
        });
      } finally {
        await close?.();
      }
    });

    it("returns null for a nullable left-joined relation", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-nullable-join-post");
        create.create("posts", {
          id: "orphan-post",
          user_id: null,
          title: "Orphan",
          content: "No author",
        });
        await create.executeMutations();
        const [[post]] = await createSuiteUnitOfWork(adapter, "read-nullable-join-post")
          .find("posts", (b) =>
            b
              .whereIndex("posts_title_idx", (eb) => eb("title", "=", "Orphan"))
              .joinOne("author", "users", (author) =>
                author.onIndex("primary", (eb) => eb("id", "=", eb.parent("user_id"))),
              ),
          )
          .executeRetrieve();
        expect(post.author).toBeNull();
      } finally {
        await close?.();
      }
    });

    it("does not enforce join-only relations as foreign keys", async () => {
      const { adapter, close } = await createContext();
      try {
        const createInvitation = createSuiteUnitOfWork(adapter, "create-join-only-invitation");
        createInvitation.create("invitations", {
          id: "join-only-invite",
          email: "missing@example.com",
        });
        assert((await createInvitation.executeMutations()).success);

        const createUser = createSuiteUnitOfWork(adapter, "create-join-only-user");
        createUser.create("users", {
          id: "join-only-fk-user",
          name: "JoinOnly FK",
          email: "join-only-fk@example.com",
          age: 1,
        });
        assert((await createUser.executeMutations()).success);

        const createMatchingInvitation = createSuiteUnitOfWork(
          adapter,
          "create-matching-join-only-invitation",
        );
        createMatchingInvitation.create("invitations", {
          id: "matching-join-only-invite",
          email: "join-only-fk@example.com",
        });
        assert((await createMatchingInvitation.executeMutations()).success);

        const deleteUser = createSuiteUnitOfWork(adapter, "delete-join-only-user");
        deleteUser.delete("users", createUser.getCreatedIds()[0], (b) => b.check());
        assert((await deleteUser.executeMutations()).success);
      } finally {
        await close?.();
      }
    });

    it("paginates with encoded cursors, before cursors, descending order, and composite continuation", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-cursor-edge-users");
        for (const [id, name] of [
          ["encoded-a", "Encoded A"],
          ["encoded-b", "Encoded B"],
          ["encoded-c", "Encoded C"],
          ["encoded-d", "Encoded D"],
        ] as const) {
          create.create("users", { id, name, email: `${id}@example.com`, age: 1 });
        }
        for (const id of ["composite-a", "composite-b", "composite-c"] as const) {
          create.create("users", {
            id,
            name: "Encoded Composite",
            email: `${id}@example.com`,
            age: 2,
          });
        }
        await create.executeMutations();

        const ascFirstUow = createSuiteUnitOfWork(
          adapter,
          "encoded-cursor-asc-page-1",
        ).findWithCursor("users", (b) =>
          b
            .whereIndex("users_name_idx", (eb) => eb("name", "starts with", "Encoded "))
            .orderByIndex("users_name_idx", "asc")
            .pageSize(2),
        );
        await ascFirstUow.executeRetrieve();
        const [ascFirstPage] = await ascFirstUow.retrievalPhase;
        expect(ascFirstPage.items.map((user: { name: string }) => user.name)).toEqual([
          "Encoded A",
          "Encoded B",
        ]);
        assert(ascFirstPage.hasNextPage);
        expect(ascFirstPage.cursor).toBeInstanceOf(Cursor);
        if (!ascFirstPage.cursor) {
          throw new Error("Expected encoded cursor first page cursor");
        }

        const ascSecondUow = createSuiteUnitOfWork(
          adapter,
          "encoded-cursor-asc-page-2",
        ).findWithCursor("users", (b) =>
          b
            .whereIndex("users_name_idx", (eb) => eb("name", "starts with", "Encoded "))
            .after(ascFirstPage.cursor!.encode()),
        );
        await ascSecondUow.executeRetrieve();
        const [ascSecondPage] = await ascSecondUow.retrievalPhase;
        expect(ascSecondPage.items.map((user: { name: string }) => user.name)).toEqual([
          "Encoded C",
          "Encoded Composite",
        ]);
        assert(ascSecondPage.hasNextPage);

        const beforeCursor = new Cursor({
          indexName: "users_name_idx",
          orderDirection: "asc",
          pageSize: 2,
          indexValues: { name: "Encoded C" },
        });
        const beforeUow = createSuiteUnitOfWork(adapter, "encoded-cursor-before").findWithCursor(
          "users",
          (b) =>
            b
              .whereIndex("users_name_idx", (eb) => eb("name", "starts with", "Encoded "))
              .before(beforeCursor),
        );
        await beforeUow.executeRetrieve();
        const [beforePage] = await beforeUow.retrievalPhase;
        expect(beforePage.items.map((user: { name: string }) => user.name)).toEqual([
          "Encoded A",
          "Encoded B",
        ]);
        assert(!beforePage.hasNextPage);

        const descFirstUow = createSuiteUnitOfWork(
          adapter,
          "encoded-cursor-desc-page-1",
        ).findWithCursor("users", (b) =>
          b
            .whereIndex("users_name_idx", (eb) => eb("name", "starts with", "Encoded "))
            .orderByIndex("users_name_idx", "desc")
            .pageSize(2),
        );
        await descFirstUow.executeRetrieve();
        const [descFirstPage] = await descFirstUow.retrievalPhase;
        expect(descFirstPage.items.map((user: { name: string }) => user.name)).toEqual([
          "Encoded D",
          "Encoded Composite",
        ]);
        assert(descFirstPage.hasNextPage);
        expect(descFirstPage.cursor).toBeInstanceOf(Cursor);
        if (!descFirstPage.cursor) {
          throw new Error("Expected desc first page cursor");
        }

        const descSecondUow = createSuiteUnitOfWork(
          adapter,
          "encoded-cursor-desc-page-2",
        ).findWithCursor("users", (b) =>
          b
            .whereIndex("users_name_idx", (eb) => eb("name", "starts with", "Encoded "))
            .after(descFirstPage.cursor!),
        );
        await descSecondUow.executeRetrieve();
        const [descSecondPage] = await descSecondUow.retrievalPhase;
        // The first page ended inside the tie on "Encoded Composite"; the rest of it comes next.
        expect(descSecondPage.items.map((user: { name: string }) => user.name)).toEqual([
          "Encoded Composite",
          "Encoded Composite",
        ]);
        assert(descSecondPage.hasNextPage);

        const compositeFirstUow = createSuiteUnitOfWork(
          adapter,
          "encoded-composite-page-1",
        ).findWithCursor("users", (b) =>
          b
            .whereIndex("users_name_id_idx", (eb) => eb("name", "=", "Encoded Composite"))
            .orderByIndex("users_name_id_idx", "asc")
            .pageSize(2),
        );
        await compositeFirstUow.executeRetrieve();
        const [compositeFirstPage] = await compositeFirstUow.retrievalPhase;
        expect(
          compositeFirstPage.items.map((user: { id: FragnoId }) => user.id.externalId),
        ).toEqual(["composite-a", "composite-b"]);
        assert(compositeFirstPage.hasNextPage);
        if (!compositeFirstPage.cursor) {
          throw new Error("Expected composite first page cursor");
        }

        const compositeSecondUow = createSuiteUnitOfWork(
          adapter,
          "encoded-composite-page-2",
        ).findWithCursor("users", (b) =>
          b
            .whereIndex("users_name_id_idx", (eb) => eb("name", "=", "Encoded Composite"))
            .after(compositeFirstPage.cursor!),
        );
        await compositeSecondUow.executeRetrieve();
        const [compositeSecondPage] = await compositeSecondUow.retrievalPhase;
        expect(
          compositeSecondPage.items.map((user: { id: FragnoId }) => user.id.externalId),
        ).toEqual(["composite-c"]);
        assert(!compositeSecondPage.hasNextPage);
      } finally {
        await close?.();
      }
    });

    it("rolls back a failed unique create without leaving a partially indexed row", async () => {
      const { adapter, close } = await createContext();
      try {
        const seed = createSuiteUnitOfWork(adapter, "seed-partial-unique");
        seed.create("users", {
          id: "partial-original",
          name: "Partial Original",
          email: "partial@example.com",
          age: 1,
        });
        await seed.executeMutations();

        const badCreate = createSuiteUnitOfWork(adapter, "bad-partial-unique-create");
        badCreate.create("users", {
          id: "partial-bad",
          name: "Partial Bad",
          email: "partial@example.com",
          age: 2,
        });
        await expect(badCreate.executeMutations()).rejects.toBeInstanceOf(DatabaseConstraintError);

        const [byPrimary, byEmail] = await createSuiteUnitOfWork(adapter, "verify-partial-rollback")
          .find("users", (b) => b.whereIndex("primary", (eb) => eb("id", "=", "partial-bad")))
          .find("users", (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "partial@example.com")),
          )
          .executeRetrieve();
        expect(byPrimary).toHaveLength(0);
        expect(byEmail.map((user) => user.id.externalId)).toEqual(["partial-original"]);
      } finally {
        await close?.();
      }
    });

    it("returns a retryable conflict when the unique conflict decider accepts it", async () => {
      const { adapter, close } = await createContext();
      try {
        const seed = createSuiteUnitOfWork(adapter, "seed-retryable-unique-create");
        seed.create("users", {
          id: "retryable-unique-id",
          name: "Original",
          email: "retryable-original@example.com",
          age: 1,
        });
        assert((await seed.executeMutations()).success);

        let retryContext: UniqueConflictRetryContext | undefined;
        const conflictingCreate = createSuiteUnitOfWork(adapter, "retryable-unique-create");
        conflictingCreate.create(
          "users",
          {
            id: "retryable-unique-id",
            name: "Conflicting",
            email: "retryable-conflicting@example.com",
            age: 2,
          },
          {
            retryOnUniqueConflict: (context) => {
              retryContext = context;
              return true;
            },
          },
        );

        assert(!(await conflictingCreate.executeMutations()).success);
        expect(retryContext?.error).toBeInstanceOf(DatabaseConstraintError);
        expect(retryContext?.operation).toEqual({
          type: "create",
          schema: "query_engine_suite",
          namespace,
          table: "users",
        });

        const [stored] = await createSuiteUnitOfWork(adapter, "verify-retryable-unique-create")
          .find("users", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", "retryable-unique-id")),
          )
          .executeRetrieve();
        expect(stored).toMatchObject([
          {
            name: "Original",
            email: "retryable-original@example.com",
            age: 1,
          },
        ]);
      } finally {
        await close?.();
      }
    });

    it("preserves the constraint error when the unique conflict decider declines it", async () => {
      const { adapter, close } = await createContext();
      try {
        const seed = createSuiteUnitOfWork(adapter, "seed-declined-unique-create");
        seed.create("users", {
          id: "declined-unique-id",
          name: "Original",
          email: "declined-original@example.com",
          age: 1,
        });
        assert((await seed.executeMutations()).success);

        let decisionCount = 0;
        const conflictingCreate = createSuiteUnitOfWork(adapter, "declined-unique-create");
        conflictingCreate.create(
          "users",
          {
            id: "declined-unique-id",
            name: "Conflicting",
            email: "declined-conflicting@example.com",
            age: 2,
          },
          {
            retryOnUniqueConflict: () => {
              decisionCount += 1;
              return false;
            },
          },
        );

        await expect(conflictingCreate.executeMutations()).rejects.toBeInstanceOf(
          DatabaseConstraintError,
        );
        expect(decisionCount).toBe(1);
      } finally {
        await close?.();
      }
    });

    it("returns a retryable conflict for opted-in unique update races", async () => {
      const { adapter, close } = await createContext();
      try {
        const seed = createSuiteUnitOfWork(adapter, "seed-retryable-unique-update");
        seed.create("users", {
          id: "retryable-update-owner",
          name: "Owner",
          email: "claimed@example.com",
          age: 1,
        });
        seed.create("users", {
          id: "retryable-update-target",
          name: "Target",
          email: "available@example.com",
          age: 2,
        });
        assert((await seed.executeMutations()).success);

        const conflictingUpdate = createSuiteUnitOfWork(adapter, "retryable-unique-update");
        conflictingUpdate.update("users", "retryable-update-target", (b) =>
          b.set({ email: "claimed@example.com" }).retryOnUniqueConflict(() => true),
        );

        assert(!(await conflictingUpdate.executeMutations()).success);

        const [stored] = await createSuiteUnitOfWork(adapter, "verify-retryable-unique-update")
          .find("users", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", "retryable-update-target")),
          )
          .executeRetrieve();
        expect(stored).toMatchObject([
          {
            name: "Target",
            email: "available@example.com",
            age: 2,
          },
        ]);
      } finally {
        await close?.();
      }
    });

    it("rolls back earlier mutations when a later checked mutation conflicts", async () => {
      const { adapter, close } = await createContext();
      try {
        const seed = createSuiteUnitOfWork(adapter, "seed-late-conflict");
        seed.create("users", {
          id: "late-conflict-a",
          name: "Late A",
          email: "late-a@example.com",
          age: 10,
        });
        seed.create("users", {
          id: "late-conflict-b",
          name: "Late B",
          email: "late-b@example.com",
          age: 20,
        });
        await seed.executeMutations();
        const [firstId, staleSecondId] = seed.getCreatedIds();

        const bumpSecond = createSuiteUnitOfWork(adapter, "bump-late-conflict-second");
        bumpSecond.update("users", staleSecondId, (b) => b.set({ age: 21 }).check());
        assert((await bumpSecond.executeMutations()).success);

        const staleTransfer = createSuiteUnitOfWork(adapter, "late-conflict-rolls-back-first");
        staleTransfer.update("users", firstId, (b) => b.set({ age: 11 }).check());
        staleTransfer.update("users", staleSecondId, (b) => b.set({ age: 22 }).check());
        assert(!(await staleTransfer.executeMutations()).success);

        const [[first], [second]] = await createSuiteUnitOfWork(adapter, "verify-late-conflict")
          .find("users", (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "late-a@example.com")),
          )
          .find("users", (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "late-b@example.com")),
          )
          .executeRetrieve();
        expect(first).toMatchObject({ age: 10, id: expect.objectContaining({ version: 0 }) });
        expect(second).toMatchObject({ age: 21, id: expect.objectContaining({ version: 1 }) });
      } finally {
        await close?.();
      }
    });

    it("pages through rows that tie on the index or lack a value in it", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-tied-age-users");
        for (const [id, age] of [
          ["tied-a", null],
          ["tied-b", 1],
          ["tied-c", null],
          ["tied-d", 1],
          ["tied-e", 2],
        ] as const) {
          create.create("users", { id, name: id, email: `${id}@example.com`, age });
        }
        await create.executeMutations();

        for (const direction of ["asc", "desc"] as const) {
          const [ordered] = await createSuiteUnitOfWork(adapter, `read-tied-ages-${direction}`)
            .find("users", (b) =>
              b.whereIndex("users_age_idx").orderByIndex("users_age_idx", direction),
            )
            .executeRetrieve();

          const paged: string[] = [];
          let cursor: string | undefined;
          for (let page = 0; page < ordered.length + 1; page += 1) {
            const pageUow = createSuiteUnitOfWork(
              adapter,
              `page-tied-ages-${direction}-${page}`,
            ).findWithCursor("users", (b) => {
              const first = b
                .whereIndex("users_age_idx")
                .orderByIndex("users_age_idx", direction)
                .pageSize(1);
              return cursor ? first.after(cursor) : first;
            });
            await pageUow.executeRetrieve();
            const [result] = await pageUow.retrievalPhase;
            paged.push(...result.items.map((user: { name: string }) => user.name));
            if (!result.hasNextPage) {
              break;
            }
            cursor = result.cursor!.encode();
          }

          expect(paged).toEqual(ordered.map((user) => user.name));
          assert.equal(new Set(paged).size, 5);
        }
      } finally {
        await close?.();
      }
    });

    it("pages a selection without the ID through rows that tie on the index", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-tied-name-users");
        for (const id of ["tied-name-a", "tied-name-b", "tied-name-c"] as const) {
          create.create("users", { id, name: "Tied", email: `${id}@example.com`, age: 1 });
        }
        await create.executeMutations();

        const emails: string[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < 4; page += 1) {
          const pageUow = createSuiteUnitOfWork(adapter, `page-tied-names-${page}`).findWithCursor(
            "users",
            (b) => {
              const first = b
                .whereIndex("users_name_idx", (eb) => eb("name", "=", "Tied"))
                .orderByIndex("users_name_idx", "asc")
                .select(["name", "email"])
                .pageSize(1);
              return cursor ? first.after(cursor) : first;
            },
          );
          await pageUow.executeRetrieve();
          const [result] = await pageUow.retrievalPhase;
          emails.push(...result.items.map((user: { email: string }) => user.email));
          if (!result.hasNextPage) {
            break;
          }
          cursor = result.cursor!.encode();
        }

        // Tied rows keep the order they were created in.
        expect(emails).toEqual([
          "tied-name-a@example.com",
          "tied-name-b@example.com",
          "tied-name-c@example.com",
        ]);
      } finally {
        await close?.();
      }
    });

    it("filters nullable indexed columns with isNull and isNotNull", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-null-age-users");
        create.create("users", {
          id: "null-age-user",
          name: "Null Age",
          email: "null-age@example.com",
          age: null,
        });
        create.create("users", {
          id: "set-age-user",
          name: "Set Age",
          email: "set-age@example.com",
          age: 7,
        });
        await create.executeMutations();

        const [nullAgeUsers, setAgeUsers] = await createSuiteUnitOfWork(adapter, "read-null-ages")
          .find("users", (b) => b.whereIndex("users_age_idx", (eb) => eb.isNull("age")))
          .find("users", (b) => b.whereIndex("users_age_idx", (eb) => eb.isNotNull("age")))
          .executeRetrieve();
        expect(nullAgeUsers).toMatchObject([{ name: "Null Age", age: null }]);
        expect(setAgeUsers.map((user) => user.name).sort()).toEqual(["Set Age"]);
      } finally {
        await close?.();
      }
    });

    it("supports comparison, set, string, and boolean-composition operators", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-operator-users");
        for (const user of [
          { id: "operator-alice", name: "Alice", email: "operator-alice@example.com", age: 20 },
          { id: "operator-alicia", name: "Alicia", email: "operator-alicia@example.com", age: 30 },
          { id: "operator-bob", name: "Bob", email: "operator-bob@example.com", age: 10 },
          { id: "operator-carol", name: "Carol", email: "operator-carol@example.com", age: 40 },
        ] as const) {
          create.create("users", user);
        }
        await create.executeMutations();

        const [
          range,
          outsideRange,
          inNames,
          notInAndNotEndsWith,
          containsNotEquals,
          notStartsWith,
          notContains,
        ] = await createSuiteUnitOfWork(adapter, "read-operator-users")
          .find("users", (b) =>
            b.whereIndex("users_age_idx", (eb) => eb.and(eb("age", ">=", 20), eb("age", "<=", 30))),
          )
          .find("users", (b) =>
            b.whereIndex("users_age_idx", (eb) => eb.or(eb("age", "<", 20), eb("age", ">", 30))),
          )
          .find("users", (b) =>
            b.whereIndex("users_name_idx", (eb) => eb("name", "in", ["Alice", "Bob"])),
          )
          .find("users", (b) =>
            b.whereIndex("users_name_idx", (eb) =>
              eb.and(eb("name", "not in", ["Carol"]), eb.not(eb("name", "ends with", "ia"))),
            ),
          )
          .find("users", (b) =>
            b.whereIndex("users_name_idx", (eb) =>
              eb.and(eb("name", "contains", "lic"), eb("name", "!=", "Alice")),
            ),
          )
          .find("users", (b) =>
            b.whereIndex("users_name_idx", (eb) => eb("name", "not starts with", "A")),
          )
          .find("users", (b) =>
            b.whereIndex("users_name_idx", (eb) => eb("name", "not contains", "lic")),
          )
          .executeRetrieve();

        const names = (rows: { name: string }[]) => rows.map((user) => user.name).sort();
        expect(names(range)).toEqual(["Alice", "Alicia"]);
        expect(names(outsideRange)).toEqual(["Bob", "Carol"]);
        expect(names(inNames)).toEqual(["Alice", "Bob"]);
        expect(names(notInAndNotEndsWith)).toEqual(["Alice", "Bob"]);
        expect(names(containsNotEquals)).toEqual(["Alicia"]);
        expect(names(notStartsWith)).toEqual(["Bob", "Carol"]);
        expect(names(notContains)).toEqual(["Bob", "Carol"]);
      } finally {
        await close?.();
      }
    });

    it("filters by in lists longer than a query binds parameters for", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-long-in-users");
        for (const user of [
          { id: "long-in-alice", name: "Alice", email: "long-in-alice@example.com", age: 20 },
          { id: "long-in-bob", name: "Bob", email: "long-in-bob@example.com", age: 30 },
          { id: "long-in-carol", name: "Carol", email: "long-in-carol@example.com", age: 40 },
        ] as const) {
          create.create("users", user);
        }
        for (const user of ["long-in-alice", "long-in-bob"]) {
          create.create("posts", {
            id: `${user}-post`,
            user_id: user,
            title: `${user} post`,
            content: "Long in",
          });
        }
        await create.executeMutations();
        const [alice] = create.getCreatedIds();

        // More than any supported database binds as separate parameters in one query.
        const padding = (count: number) => Array.from({ length: count }, (_, i) => `missing-${i}`);
        // More bytes than Durable Object SQLite holds in one bound value.
        const longPadding = Array.from({ length: 1_200 }, (_, i) => `${i}-${"x".repeat(2_000)}`);
        const [byName, notByName, byAge, byUser, joined, byLongNames] = await createSuiteUnitOfWork(
          adapter,
          "read-long-in-users",
        )
          .find("users", (b) =>
            b.whereIndex("users_name_idx", (eb) =>
              eb("name", "in", ["Alice", "Bob", ...padding(1_998)]),
            ),
          )
          .find("users", (b) =>
            b.whereIndex("users_name_idx", (eb) =>
              eb("name", "not in", ["Carol", ...padding(1_999)]),
            ),
          )
          .find("users", (b) =>
            b.whereIndex("users_age_idx", (eb) =>
              eb("age", "in", [20, 40, ...Array.from({ length: 1_998 }, (_, i) => 1_000 + i)]),
            ),
          )
          .find("posts", (b) =>
            b.whereIndex("posts_user_idx", (eb) =>
              eb("user_id", "in", [alice, "long-in-bob", ...padding(1_998)]),
            ),
          )
          .find("users", (b) =>
            b
              .whereIndex("users_name_idx", (eb) => eb("name", "=", "Bob"))
              .joinMany("posts", "posts", (posts) =>
                posts
                  .onIndex("posts_title_idx", (eb) =>
                    eb("title", "in", ["long-in-bob post", ...padding(1_999)]),
                  )
                  .select(["title"]),
              ),
          )
          .find("users", (b) =>
            b.whereIndex("users_name_idx", (eb) => eb("name", "in", ["Bob", ...longPadding])),
          )
          .executeRetrieve();

        const names = (rows: { name: string }[]) => rows.map((user) => user.name).sort();
        expect(names(byLongNames)).toEqual(["Bob"]);
        expect(names(byName)).toEqual(["Alice", "Bob"]);
        expect(names(notByName)).toEqual(["Alice", "Bob"]);
        expect(names(byAge)).toEqual(["Alice", "Carol"]);
        expect(byUser.map((post) => post.title).sort()).toEqual([
          "long-in-alice post",
          "long-in-bob post",
        ]);
        expect(joined.map((user) => user.posts.map((post) => post.title))).toEqual([
          ["long-in-bob post"],
        ]);
      } finally {
        await close?.();
      }
    });

    it("filters reference columns by external id string, FragnoId, and reference lists", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-reference-filter-data");
        create.create("users", {
          id: "reference-filter-user",
          name: "Reference Filter",
          email: "reference-filter@example.com",
          age: 1,
        });
        create.create("users", {
          id: "reference-filter-other",
          name: "Reference Filter Other",
          email: "reference-filter-other@example.com",
          age: 1,
        });
        create.create("posts", {
          id: "reference-filter-post",
          user_id: "reference-filter-user",
          title: "Reference Target",
          content: "Target",
        });
        create.create("posts", {
          id: "reference-filter-other-post",
          user_id: "reference-filter-other",
          title: "Reference Other",
          content: "Other",
        });
        await create.executeMutations();
        const [userId] = create.getCreatedIds();

        const [byExternalId, byFragnoId, byReferenceList] = await createSuiteUnitOfWork(
          adapter,
          "read-reference-filter-data",
        )
          .find("posts", (b) =>
            b.whereIndex("posts_user_idx", (eb) => eb("user_id", "=", "reference-filter-user")),
          )
          .find("posts", (b) => b.whereIndex("posts_user_idx", (eb) => eb("user_id", "=", userId)))
          .find("posts", (b) =>
            b.whereIndex("posts_user_idx", (eb) => eb("user_id", "in", [userId])),
          )
          .executeRetrieve();

        expect(byExternalId.map((post) => post.title)).toEqual(["Reference Target"]);
        expect(byFragnoId.map((post) => post.title)).toEqual(["Reference Target"]);
        expect(byReferenceList.map((post) => post.title)).toEqual(["Reference Target"]);
      } finally {
        await close?.();
      }
    });

    it("returns projected JSON values from joinMany without changing their JSON type", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-json-join-data");
        create.create("users", {
          id: "json-join-user",
          name: "JSON Join",
          email: "json-join@example.com",
          age: 1,
        });
        for (const [name, payload] of [
          ["json-array", [1, 2, 3]],
          ["json-object", { nested: { value: "preserved" } }],
        ] as const) {
          create.create("events", {
            id: `event-${name}`,
            user_id: "json-join-user",
            name,
            happened_on: new Date("2026-09-24T00:00:00.000Z"),
            payload,
            big_score: BigInt(1),
          });
        }
        await create.executeMutations();

        const [users] = await createSuiteUnitOfWork(adapter, "read-json-join-data")
          .find("users", (b) =>
            b
              .whereIndex("primary", (eb) => eb("id", "=", "json-join-user"))
              .joinMany("events", "events", (events) =>
                events
                  .onIndex("events_user_idx", (eb) => eb("user_id", "=", eb.parent("id")))
                  .select(["name", "payload"])
                  .orderByIndex("events_name_idx", "asc"),
              ),
          )
          .executeRetrieve();

        expect(users[0]?.events.map(({ name, payload }) => ({ name, payload }))).toEqual([
          { name: "json-array", payload: [1, 2, 3] },
          { name: "json-object", payload: { nested: { value: "preserved" } } },
        ]);
      } finally {
        await close?.();
      }
    });

    it("matches starts with by literal, case-sensitive prefix", async () => {
      const { adapter, close } = await createContext();
      try {
        const names = [
          "pre_fix/a",
          "preXfix/b",
          "PRE_FIX/c",
          "pre_fix",
          "pre_fiy",
          "􏿿z",
          "pre",
          "pre ",
          "pre x",
        ];
        const create = createSuiteUnitOfWork(adapter, "create-starts-with-data");
        for (const [index, name] of names.entries()) {
          create.create("users", {
            id: `starts-with-${index}`,
            name,
            email: `starts-with-${index}@example.com`,
            age: index,
          });
        }
        await create.executeMutations();

        const [underscore, notUnderscore, maxCodePoint, space, notSpace] =
          await createSuiteUnitOfWork(adapter, "read-starts-with-data")
            .find("users", (b) =>
              b.whereIndex("users_name_idx", (eb) => eb("name", "starts with", "pre_fix")),
            )
            .find("users", (b) =>
              b.whereIndex("users_name_idx", (eb) => eb("name", "not starts with", "pre_fix")),
            )
            .find("users", (b) =>
              b.whereIndex("users_name_idx", (eb) => eb("name", "starts with", "\u{10ffff}")),
            )
            .find("users", (b) =>
              b.whereIndex("users_name_idx", (eb) => eb("name", "starts with", "pre ")),
            )
            .find("users", (b) =>
              b.whereIndex("users_name_idx", (eb) => eb("name", "not starts with", "pre ")),
            )
            .executeRetrieve();

        expect(underscore.map((user) => user.name).sort()).toEqual(["pre_fix", "pre_fix/a"]);
        expect(notUnderscore.map((user) => user.name).sort()).toEqual(
          ["PRE_FIX/c", "preXfix/b", "pre_fiy", "\u{10ffff}z", "pre", "pre ", "pre x"].sort(),
        );
        expect(maxCodePoint.map((user) => user.name)).toEqual(["\u{10ffff}z"]);
        // A trailing space is part of the prefix, though MySQL's PAD SPACE collations ignore it.
        expect(space.map((user) => user.name).sort()).toEqual(["pre ", "pre x"]);
        expect(notSpace.map((user) => user.name)).toContain("pre");
      } finally {
        await close?.();
      }
    });

    it("matches no rows for an empty in list and every row for an empty not in list", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-empty-in-data");
        create.create("users", {
          id: "empty-in-user",
          name: "Empty In",
          email: "empty-in@example.com",
          age: 1,
        });
        create.create("events", {
          id: "empty-in-event",
          user_id: "empty-in-user",
          name: "joined",
          happened_on: new Date("2026-09-24T00:00:00.000Z"),
          payload: {},
          big_score: BigInt(1),
          binary_payload: null,
        });
        await create.executeMutations();

        const [none, all] = await createSuiteUnitOfWork(adapter, "read-empty-in-data")
          .find("users", (b) => b.whereIndex("users_name_idx", (eb) => eb("name", "in", [])))
          .find("users", (b) =>
            b
              .whereIndex("users_name_idx", (eb) => eb("name", "not in", []))
              .joinMany("events", "events", (events) =>
                events.onIndex("events_user_idx", (eb) => eb("user_id", "in", [])).select(["name"]),
              ),
          )
          .executeRetrieve();

        expect(none).toEqual([]);
        expect(all.map((user) => ({ name: user.name, events: user.events }))).toEqual([
          { name: "Empty In", events: [] },
        ]);
      } finally {
        await close?.();
      }
    });

    it("returns binary values from joined rows as bytes", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-binary-join-data");
        create.create("users", {
          id: "binary-join-user",
          name: "Binary Join",
          email: "binary-join@example.com",
          age: 1,
        });
        for (const [name, bytes] of [
          ["bytes", new Uint8Array([0, 1, 254, 255])],
          ["empty", new Uint8Array([])],
          ["missing", null],
        ] as const) {
          create.create("events", {
            id: `event-${name}`,
            user_id: "binary-join-user",
            name,
            happened_on: new Date("2026-09-24T00:00:00.000Z"),
            payload: {},
            big_score: BigInt(1),
            binary_payload: bytes,
          });
        }
        await create.executeMutations();

        const [users] = await createSuiteUnitOfWork(adapter, "read-binary-join-data")
          .find("users", (b) =>
            b
              .whereIndex("primary", (eb) => eb("id", "=", "binary-join-user"))
              .joinMany("events", "events", (events) =>
                events
                  .onIndex("events_user_idx", (eb) => eb("user_id", "=", eb.parent("id")))
                  .select(["name", "binary_payload"])
                  .orderByIndex("events_name_idx", "asc"),
              ),
          )
          .executeRetrieve();

        expect(users[0]?.events).toEqual([
          { name: "bytes", binary_payload: new Uint8Array([0, 1, 254, 255]) },
          { name: "empty", binary_payload: new Uint8Array([]) },
          { name: "missing", binary_payload: null },
        ]);
      } finally {
        await close?.();
      }
    });

    it("returns empty arrays for empty joinMany relations and null for filtered-out joinOne relations", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-empty-join-data");
        create.create("users", {
          id: "empty-join-user",
          name: "Empty Join",
          email: "empty-join@example.com",
          age: 1,
        });
        create.create("posts", {
          id: "filtered-join-post",
          user_id: "empty-join-user",
          title: "Filtered Join",
          content: "Filtered",
        });
        await create.executeMutations();

        const [users, posts] = await createSuiteUnitOfWork(adapter, "read-empty-join-data")
          .find("users", (b) =>
            b
              .whereIndex("primary", (eb) => eb("id", "=", "empty-join-user"))
              .joinMany("memberships", "memberships", (memberships) =>
                memberships.onIndex("memberships_user_idx", (eb) =>
                  eb("user_id", "=", eb.parent("id")),
                ),
              ),
          )
          .find("posts", (b) =>
            b
              .whereIndex("posts_title_idx", (eb) => eb("title", "=", "Filtered Join"))
              .joinOne("author", "users", (author) =>
                author
                  .onIndex("primary", (eb) => eb("id", "=", eb.parent("user_id")))
                  .whereIndex("users_name_idx", (eb) => eb("name", "=", "No Match")),
              ),
          )
          .executeRetrieve();

        expect(users[0]).toMatchObject({ memberships: [] });
        expect(posts[0]).toMatchObject({ author: null });
      } finally {
        await close?.();
      }
    });

    it("orders and limits child joinMany relations", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-ordered-child-joins");
        create.create("users", {
          id: "ordered-child-user",
          name: "Ordered Child",
          email: "ordered-child@example.com",
          age: 1,
        });
        for (const suffix of ["a", "b", "c"] as const) {
          create.create("emails", {
            id: `ordered-child-email-${suffix}`,
            user_id: "ordered-child-user",
            email: `ordered-child-${suffix}@example.com`,
            is_primary: suffix === "a",
          });
        }
        await create.executeMutations();

        const [users] = await createSuiteUnitOfWork(adapter, "read-ordered-child-joins")
          .find("users", (b) =>
            b
              .whereIndex("primary", (eb) => eb("id", "=", "ordered-child-user"))
              .joinMany("emails", "emails", (emails) =>
                emails
                  .onIndex("emails_user_idx", (eb) => eb("user_id", "=", eb.parent("id")))
                  .select(["email"])
                  .orderByIndex("emails_email_idx", "desc")
                  .pageSize(2),
              ),
          )
          .executeRetrieve();

        expect(users[0]?.emails).toMatchObject([
          { email: "ordered-child-c@example.com" },
          { email: "ordered-child-b@example.com" },
        ]);
      } finally {
        await close?.();
      }
    });

    it("preserves child joinMany ordering without pagination", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-unpaginated-ordered-child-joins");
        create.create("users", {
          id: "unpaginated-ordered-child-user",
          name: "Unpaginated Ordered Child",
          email: "unpaginated-ordered-child@example.com",
          age: 1,
        });
        for (const suffix of ["a", "b", "c"] as const) {
          create.create("emails", {
            id: `unpaginated-ordered-child-email-${suffix}`,
            user_id: "unpaginated-ordered-child-user",
            email: `unpaginated-ordered-child-${suffix}@example.com`,
            is_primary: false,
          });
        }
        await create.executeMutations();

        const [users] = await createSuiteUnitOfWork(adapter, "read-unpaginated-ordered-child-joins")
          .find("users", (b) =>
            b
              .whereIndex("primary", (eb) => eb("id", "=", "unpaginated-ordered-child-user"))
              .joinMany("emails", "emails", (emails) =>
                emails
                  .onIndex("emails_user_idx", (eb) => eb("user_id", "=", eb.parent("id")))
                  .select(["id"])
                  .orderByIndex("emails_email_idx", "desc"),
              ),
          )
          .executeRetrieve();

        expect(users[0]?.emails.map((email) => email.id.externalId)).toEqual([
          "unpaginated-ordered-child-email-c",
          "unpaginated-ordered-child-email-b",
          "unpaginated-ordered-child-email-a",
        ]);
      } finally {
        await close?.();
      }
    });

    it("filters child joinMany relations with child whereIndex constants", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-filtered-child-joins");
        create.create("users", {
          id: "filtered-child-user",
          name: "Filtered Child",
          email: "filtered-child@example.com",
          age: 1,
        });
        for (const [id, email] of [
          ["filtered-child-email-a", "constant-keep-a@example.com"],
          ["filtered-child-email-b", "constant-drop@example.com"],
          ["filtered-child-email-c", "constant-keep-c@example.com"],
        ] as const) {
          create.create("emails", {
            id,
            user_id: "filtered-child-user",
            email,
            is_primary: false,
          });
        }
        await create.executeMutations();

        const [users] = await createSuiteUnitOfWork(adapter, "read-filtered-child-joins")
          .find("users", (b) =>
            b
              .whereIndex("primary", (eb) => eb("id", "=", "filtered-child-user"))
              .joinMany("emails", "emails", (emails) =>
                emails
                  .onIndex("emails_user_idx", (eb) => eb("user_id", "=", eb.parent("id")))
                  .whereIndex("emails_email_idx", (eb) =>
                    eb("email", "starts with", "constant-keep"),
                  )
                  .select(["email"])
                  .orderByIndex("emails_email_idx", "asc"),
              ),
          )
          .executeRetrieve();

        expect(users[0]?.emails).toMatchObject([
          { email: "constant-keep-a@example.com" },
          { email: "constant-keep-c@example.com" },
        ]);
      } finally {
        await close?.();
      }
    });

    it("executes handlerTx service calls, checked mutation, retry policy, and transform", async () => {
      const { adapter, close } = await createContext();
      try {
        const create = createSuiteUnitOfWork(adapter, "create-handler-tx-user");
        create.create("users", {
          id: "handler-tx-user",
          name: "HandlerTx",
          email: "handler-tx@example.com",
          age: 42,
        });
        await create.executeMutations();

        const [[user]] = await createSuiteUnitOfWork(adapter, "read-handler-tx-user")
          .find("users", (b) =>
            b.whereIndex("users_email_idx", (eb) => eb("email", "=", "handler-tx@example.com")),
          )
          .executeRetrieve();

        let currentUow: ReturnType<typeof createSuiteUnitOfWork> | null = null;
        const getUserById = (userId: typeof user.id) =>
          createServiceTxBuilder(queryEngineSuiteSchema, currentUow!)
            .retrieve((uow) =>
              uow.find("users", (b) => b.whereIndex("primary", (eb) => eb("id", "=", userId))),
            )
            .transformRetrieve(([users]) => users[0] ?? null)
            .build();

        const result = await createHandlerTxBuilder({
          createUnitOfWork: () => {
            currentUow = createSuiteUnitOfWork(adapter, "handler-tx-update");
            return currentUow;
          },
          retryPolicy: new ExponentialBackoffRetryPolicy({ maxRetries: 3, initialDelayMs: 1 }),
        })
          .withServiceCalls(() => [getUserById(user.id)])
          .mutate(({ forSchema, serviceIntermediateResult: [foundUser] }) => {
            if (!foundUser) {
              throw new Error("User not found");
            }
            const newAge = foundUser.age! + 1;
            forSchema(queryEngineSuiteSchema).update("users", foundUser.id, (b) =>
              b.set({ age: newAge }).check(),
            );
            return { previousAge: foundUser.age, newAge };
          })
          .transform(({ mutateResult }) => {
            expect(mutateResult.newAge).toBe(mutateResult.previousAge! + 1);
            return mutateResult;
          })
          .execute();

        expect(result).toEqual({ previousAge: 42, newAge: 43 });

        const [updatedUser] = await createSuiteUnitOfWork(adapter, "verify-handler-tx-user")
          .findFirst("users", (b) => b.whereIndex("primary", (eb) => eb("id", "=", user.id)))
          .executeRetrieve();
        expect(updatedUser).toMatchObject({
          id: expect.objectContaining({ externalId: "handler-tx-user", version: 1 }),
          age: 43,
        });
      } finally {
        await close?.();
      }
    });

    it("re-runs retrieval after a retryable unique update conflict", async () => {
      const { adapter, close } = await createContext();
      try {
        const claimedEmail = "claimed-during-retry@example.com";
        const seed = createSuiteUnitOfWork(adapter, "seed-unique-update-retry");
        seed.create("users", {
          id: "unique-update-owner",
          name: "Owner",
          email: "owner-before-retry@example.com",
          age: 1,
        });
        seed.create("users", {
          id: "unique-update-target",
          name: "Target",
          email: "target-before-retry@example.com",
          age: 2,
        });
        assert((await seed.executeMutations()).success);

        let injectedCompetingUpdate = false;
        const decisions: Array<"claim" | "already-claimed"> = [];
        let attempt = 0;
        const result = await createHandlerTxBuilder({
          createUnitOfWork: () =>
            createSuiteUnitOfWork(adapter, `unique-update-retry-attempt-${attempt++}`),
          retryPolicy: new ExponentialBackoffRetryPolicy({ maxRetries: 3, initialDelayMs: 1 }),
          onAfterRetrieve: async () => {
            if (injectedCompetingUpdate) {
              return;
            }
            injectedCompetingUpdate = true;

            const competingUpdate = createSuiteUnitOfWork(adapter, "claim-email-between-phases");
            competingUpdate.update("users", "unique-update-owner", (b) =>
              b.set({ email: claimedEmail }),
            );
            assert((await competingUpdate.executeMutations()).success);
          },
        })
          .retrieve(({ forSchema }) =>
            forSchema(queryEngineSuiteSchema)
              .findFirst("users", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", "unique-update-target")),
              )
              .findFirst("users", (b) =>
                b.whereIndex("users_email_idx", (eb) => eb("email", "=", claimedEmail)),
              ),
          )
          .mutate(({ forSchema, retrieveResult: [target, owner], currentAttempt }) => {
            if (!target) {
              throw new Error("Target user not found.");
            }

            if (owner) {
              decisions.push("already-claimed");
              return {
                status: "already-claimed" as const,
                ownerId: owner.id.valueOf(),
                currentAttempt,
              };
            }

            decisions.push("claim");
            forSchema(queryEngineSuiteSchema).update("users", target.id, (b) =>
              b
                .set({ email: claimedEmail })
                .check()
                .retryOnUniqueConflict(() => true),
            );
            return {
              status: "claimed" as const,
              ownerId: target.id.valueOf(),
              currentAttempt,
            };
          })
          .execute();

        expect(decisions).toEqual(["claim", "already-claimed"]);
        expect(result).toEqual({
          status: "already-claimed",
          ownerId: "unique-update-owner",
          currentAttempt: 1,
        });

        const [target, owner] = await createSuiteUnitOfWork(adapter, "verify-unique-update-retry")
          .findFirst("users", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", "unique-update-target")),
          )
          .findFirst("users", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", "unique-update-owner")),
          )
          .executeRetrieve();
        expect(target).toMatchObject({ email: "target-before-retry@example.com" });
        expect(owner).toMatchObject({ email: claimedEmail });
      } finally {
        await close?.();
      }
    });

    it("roundtrips DateTime, Date, JSON, and BigInt values", async () => {
      const { adapter, close } = await createContext();
      try {
        const happenedOn = new Date("2024-06-18T00:00:00.000Z");
        const createdAt = new Date("2024-06-18T12:34:56.000Z");
        const bigScore = 9007199254740991n;
        const payload = { nested: { ok: true }, tags: ["a", "b"] };
        const create = createSuiteUnitOfWork(adapter, "create-scalar-event");
        create.create("events", {
          id: "scalar-event",
          name: "Scalar",
          created_at: createdAt,
          happened_on: happenedOn,
          payload,
          big_score: bigScore,
        });
        await create.executeMutations();

        const [[event]] = await createSuiteUnitOfWork(adapter, "read-scalar-event")
          .find("events", (b) => b.whereIndex("events_name_idx", (eb) => eb("name", "=", "Scalar")))
          .executeRetrieve();
        expect(event.created_at).toBeInstanceOf(Date);
        expect(event.happened_on).toBeInstanceOf(Date);
        assert(event.happened_on.toISOString().startsWith("2024-06-18"));
        expect(event.payload).toEqual(payload);
        expect(event.big_score).toBe(bigScore);
      } finally {
        await close?.();
      }
    });
  });
}
