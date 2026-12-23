import { describe, expect, it, assert } from "vitest";

import { column, FragnoId, idColumn, schema } from "@fragno-dev/db/schema";
import superjson from "superjson";

import type { OutboxPayload } from "@fragno-dev/db";

import {
  decodeOutboxPayload,
  outboxMutationsToUowOperations,
  resolveOutboxRefs,
  uowOperationsToLofiMutations,
  type LofiMutation,
} from "./mod";

describe("outbox utilities", () => {
  it("decodes payloads and enforces schema presence", () => {
    const payload: OutboxPayload = {
      version: 2,
      operations: [
        {
          op: "create",
          schema: "app",
          table: "users",
          externalId: "user-1",
          versionstamp: "vs",
          values: { name: "Ada" },
        },
      ],
    };

    const decoded = decodeOutboxPayload(superjson.serialize(payload));
    expect(decoded).toEqual(payload);

    const missingSchemaPayload = superjson.serialize({
      version: 2,
      operations: [
        {
          op: "create",
          table: "users",
          externalId: "user-2",
          versionstamp: "vs",
          values: { name: "Grace" },
        },
      ],
    });

    expect(() => decodeOutboxPayload(missingSchemaPayload)).toThrow(
      "Outbox operation schema is required",
    );

    const emptySchemaPayload = superjson.serialize({
      version: 2,
      operations: [
        {
          op: "create",
          schema: "",
          table: "users",
          externalId: "user-3",
          versionstamp: "vs",
          values: { name: "Linus" },
        },
      ],
    });

    expect(() => decodeOutboxPayload(emptySchemaPayload)).toThrow(
      "Outbox operation schema is required",
    );
  });

  it("rejects truncate notifications without an object match", () => {
    for (const match of [null, [], "all"] as const) {
      const payload = superjson.serialize({
        version: 2,
        operations: [
          {
            op: "truncate",
            schema: "app",
            table: "users",
            match,
            externalIds: ["user-1"],
            versionstamp: "vs",
          },
        ],
      });

      expect(() => decodeOutboxPayload(payload)).toThrow("Outbox truncate match must be an object");
    }
  });

  it("rejects truncate notifications without external IDs", () => {
    for (const externalIds of [undefined, null, [], [""], ["user-1", 2]] as const) {
      const payload = superjson.serialize({
        version: 2,
        operations: [
          {
            op: "truncate",
            schema: "app",
            table: "users",
            match: { name: "Ada" },
            externalIds,
            versionstamp: "vs",
          },
        ],
      });

      expect(() => decodeOutboxPayload(payload)).toThrow(
        "Outbox truncate external IDs must be non-empty strings",
      );
    }
  });

  it("rejects non-scalar truncate match values", () => {
    const payload = superjson.serialize({
      version: 2,
      operations: [
        {
          op: "truncate",
          schema: "app",
          table: "users",
          match: { profile: { name: "Ada" } },
          externalIds: ["user-1"],
          versionstamp: "vs",
        },
      ],
    });

    expect(() => decodeOutboxPayload(payload)).toThrow(
      "Outbox truncate match values must be scalars",
    );
  });

  it("resolves outbox refs in create values and update sets", () => {
    const createMutation: LofiMutation = {
      op: "create",
      schema: "app",
      table: "users",
      externalId: "user-1",
      versionstamp: "vs",
      values: {
        accountId: { __fragno_ref: "0.accountId" },
        name: "Ada",
      },
    };

    const resolvedCreate = resolveOutboxRefs(createMutation, {
      "0.accountId": "account-1",
    });

    assert(resolvedCreate.values["accountId"] === "account-1");
    assert(resolvedCreate.values["name"] === "Ada");

    const updateMutation: LofiMutation = {
      op: "update",
      schema: "app",
      table: "users",
      externalId: "user-1",
      versionstamp: "vs",
      set: {
        accountId: { __fragno_ref: "1.accountId" },
      },
    };

    const resolvedUpdate = resolveOutboxRefs(updateMutation, {
      "1.accountId": "account-2",
    });

    assert(resolvedUpdate.set["accountId"] === "account-2");

    expect(() =>
      resolveOutboxRefs(createMutation, {
        "0.other": "missing",
      }),
    ).toThrow("Outbox ref 0.accountId not found");
  });

  it("converts uow operations into lofi mutations", () => {
    const appSchema = schema("app", (s) =>
      s.addTable("users", (t) =>
        t
          .addColumn("id", idColumn())
          .addColumn("name", column("string"))
          .addColumn("email", column("string"))
          .createIndex("idx_email", ["email"], { unique: true }),
      ),
    );

    const mutations = uowOperationsToLofiMutations([
      {
        type: "create",
        schema: appSchema,
        table: "users",
        generatedExternalId: "user-1",
        values: { name: "Ada" },
      },
      {
        type: "update",
        schema: appSchema,
        table: "users",
        id: "user-1",
        checkVersion: false,
        outbox: { kind: "update" },
        set: { name: "Grace" },
      },
      {
        type: "delete",
        schema: appSchema,
        table: "users",
        id: "user-2",
        checkVersion: false,
      },
      {
        type: "delete-many",
        schema: appSchema,
        table: "users",
        ids: ["user-3", "user-4"],
        checkVersion: false,
        omitOutbox: false,
      },
      {
        type: "check",
        schema: appSchema,
        table: "users",
        id: FragnoId.fromExternal("user-5", 1),
      },
      {
        type: "check-absent",
        schema: appSchema,
        table: "users",
        indexName: "idx_email",
        values: { email: "missing@example.com" },
      },
    ]);

    expect(mutations).toEqual([
      {
        op: "create",
        schema: "app",
        table: "users",
        externalId: "user-1",
        versionstamp: "uow-001",
        values: { name: "Ada" },
      },
      {
        op: "update",
        schema: "app",
        table: "users",
        externalId: "user-1",
        versionstamp: "uow-002",
        set: { name: "Grace" },
      },
      {
        op: "delete",
        schema: "app",
        table: "users",
        externalId: "user-2",
        versionstamp: "uow-003",
      },
      {
        op: "delete",
        schema: "app",
        table: "users",
        externalId: "user-3",
        versionstamp: "uow-007",
      },
      {
        op: "delete",
        schema: "app",
        table: "users",
        externalId: "user-4",
        versionstamp: "uow-008",
      },
    ]);
  });

  it("preserves source-operation indices after skipped checks", () => {
    const appSchema = schema("app", (s) =>
      s.addTable("users", (t) => t.addColumn("id", idColumn()).addColumn("name", column("string"))),
    );
    const callbackIndices: number[] = [];

    const mutations = uowOperationsToLofiMutations(
      [
        {
          type: "check",
          schema: appSchema,
          table: "users",
          id: FragnoId.fromExternal("user-1", 0),
        },
        {
          type: "update",
          schema: appSchema,
          table: "users",
          id: "user-1",
          checkVersion: false,
          outbox: { kind: "update" },
          set: { name: "Grace" },
        },
      ],
      {
        versionstamp: (_operation, index) => {
          callbackIndices.push(index);
          return `custom-${index}`;
        },
      },
    );

    expect(callbackIndices).toEqual([1]);
    expect(mutations).toEqual([
      expect.objectContaining({ op: "update", versionstamp: "custom-1" }),
    ]);

    const [defaultMutation] = uowOperationsToLofiMutations([
      {
        type: "check",
        schema: appSchema,
        table: "users",
        id: FragnoId.fromExternal("user-1", 0),
      },
      {
        type: "update",
        schema: appSchema,
        table: "users",
        id: "user-1",
        checkVersion: false,
        outbox: { kind: "update" },
        set: { name: "Grace" },
      },
    ]);
    assert(defaultMutation?.versionstamp === "uow-002");
  });

  it("assigns expanded bulk deletes indices outside the source-operation range", () => {
    const appSchema = schema("app", (s) =>
      s.addTable("users", (t) => t.addColumn("id", idColumn()).addColumn("name", column("string"))),
    );
    const callbackIndices: number[] = [];

    const mutations = uowOperationsToLofiMutations(
      [
        {
          type: "delete-many",
          schema: appSchema,
          table: "users",
          ids: ["user-1", "user-2"],
          checkVersion: false,
          omitOutbox: false,
        },
      ],
      {
        versionstamp: (_operation, index) => {
          callbackIndices.push(index);
          return `custom-${index}`;
        },
      },
    );

    expect(callbackIndices).toEqual([1, 2]);
    expect(mutations.map((mutation) => mutation.versionstamp)).toEqual(["custom-1", "custom-2"]);
  });

  it("adds db-now defaults when converting create uow operations", () => {
    const appSchema = schema("app", (s) =>
      s.addTable("users", (t) =>
        t
          .addColumn("id", idColumn())
          .addColumn("name", column("string"))
          .addColumn(
            "createdAt",
            column("timestamp").defaultTo((b) => b.now()),
          ),
      ),
    );

    const [mutation] = uowOperationsToLofiMutations([
      {
        type: "create",
        schema: appSchema,
        table: "users",
        generatedExternalId: "user-1",
        values: { name: "Ada" },
      },
    ]);

    assert(mutation?.op === "create");
    expect(mutation.values).toMatchObject({
      name: "Ada",
      createdAt: { tag: "db-now" },
    });

    const [materializedMutation] = uowOperationsToLofiMutations(
      [
        {
          type: "create",
          schema: appSchema,
          table: "users",
          generatedExternalId: "user-1",
          values: { name: "Ada" },
        },
      ],
      { now: new Date("2026-07-03T00:00:00.000Z") },
    );
    assert(materializedMutation?.op === "create");
    expect(materializedMutation.values["createdAt"]).toEqual(new Date("2026-07-03T00:00:00.000Z"));
  });

  it("converts outbox mutations into uow operations", () => {
    const appSchema = schema("app", (s) =>
      s.addTable("users", (t) => t.addColumn("id", idColumn()).addColumn("name", column("string"))),
    );

    const mutations: LofiMutation[] = [
      {
        op: "create",
        schema: "app",
        table: "users",
        externalId: "user-1",
        versionstamp: "vs",
        values: { name: "Ada" },
      },
      {
        op: "update",
        schema: "app",
        table: "users",
        externalId: "user-1",
        versionstamp: "vs",
        set: { name: "Grace" },
      },
      {
        op: "delete",
        schema: "app",
        table: "users",
        externalId: "user-2",
        versionstamp: "vs",
      },
    ];

    const ops = outboxMutationsToUowOperations(mutations, { app: appSchema });

    expect(ops).toHaveLength(3);
    expect(ops[0]).toMatchObject({
      type: "create",
      table: "users",
      generatedExternalId: "user-1",
      values: { name: "Ada" },
    });
    expect(ops[1]).toMatchObject({
      type: "update",
      table: "users",
      id: "user-1",
      checkVersion: false,
      outbox: { kind: "update" },
      set: { name: "Grace" },
    });
    expect(ops[2]).toMatchObject({
      type: "delete",
      table: "users",
      id: "user-2",
      checkVersion: false,
    });

    expect(() => outboxMutationsToUowOperations(mutations, { other: appSchema })).toThrow(
      "Unknown outbox schema: app",
    );
  });
});
