import { beforeAll, beforeEach, describe, expect, it, vi, assert } from "vitest";

import SQLite from "better-sqlite3";
import { SqliteDialect } from "kysely";

import { instantiate } from "@fragno-dev/core";

import { BetterSQLite3DriverConfig } from "../adapters/generic-sql/driver-config";
import { SqlAdapter } from "../adapters/generic-sql/generic-sql-adapter";
import { InMemoryAdapter } from "../adapters/in-memory/in-memory-adapter";
import type { FragnoPublicConfigWithDatabase } from "../db-fragment-definition-builder";
import { internalFragmentDef, internalSchema } from "../fragments/internal-fragment";
import { getRegistryForAdapterSync } from "../internal/adapter-registry";
import { FragnoId } from "../schema/create";
import {
  defaultDurableHookRetryPolicy,
  type DurableHookRetryPolicy,
} from "./durable-hook-retry-policy";
import { DurableHooksLogger } from "./durable-hooks-logger";
import { registerDurableHooksRuntime } from "./durable-hooks-runtime";
import {
  defineDurableHook,
  prepareHookMutations,
  processHooks,
  createDurableHooksRunner,
  type HooksMap,
  type HookContext,
  type HookHandlerTx,
  type DurableHookPropagationContext,
  type DurableHookAttempt,
  type DurableHookAttemptOutcome,
  type DurableHooksInstrumentation,
  type HookProcessorConfig,
} from "./hooks";

const TEST_NS = "test";

const noRetries: DurableHookRetryPolicy = { ...defaultDurableHookRetryPolicy, maxAttempts: 1 };

type OptionsWithAdapter = FragnoPublicConfigWithDatabase & {
  databaseAdapter: SqlAdapter;
};

describe("Hook System", () => {
  const handlerTx = (() => {
    throw new Error("handlerTx not configured for hooks test");
  }) as HookHandlerTx;
  let sqliteDatabase: SQLite.Database;
  let adapter: SqlAdapter;
  let internalFragment: ReturnType<typeof instantiateFragment>;

  async function processHooksToCompletion(config: HookProcessorConfig) {
    const run = await processHooks(config);
    return await run.completion;
  }

  function instantiateFragment(options: OptionsWithAdapter) {
    return instantiate(internalFragmentDef)
      .withConfig({ registry: getRegistryForAdapterSync(options.databaseAdapter) })
      .withOptions(options)
      .build();
  }

  beforeAll(async () => {
    sqliteDatabase = new SQLite(":memory:");

    const dialect = new SqliteDialect({
      database: sqliteDatabase,
    });

    adapter = new SqlAdapter({
      dialect,
      driverConfig: new BetterSQLite3DriverConfig(),
    });

    {
      const migrations = adapter.prepareMigrations(internalSchema, TEST_NS);
      await migrations.executeWithDriver(adapter.driver, 0);
    }

    const options: OptionsWithAdapter = {
      databaseAdapter: adapter,
      databaseNamespace: TEST_NS,
    };

    internalFragment = instantiateFragment(options);

    return async () => {
      await adapter.close();
    };
  }, 12000);

  describe("prepareHookMutations", () => {
    beforeEach(() => {
      sqliteDatabase.exec("DELETE FROM fragno_hooks_test");
    });

    it("should create hook records for triggered hooks", async () => {
      const hooks: HooksMap = {
        onTest: defineDurableHook(vi.fn()),
      };
      const onSuccess = vi.fn();
      const onBeforeMutate = vi.fn();

      await internalFragment.inContext(async function () {
        await this.handlerTx({
          onAfterMutate: onSuccess,
          onBeforeMutate,
        })
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema, hooks);

            // Trigger a hook
            uow.triggerHook("onTest", { data: "test" });

            // Prepare hook mutations
            prepareHookMutations(uow, internalFragment);
          })
          .execute();
      });

      // Verify callbacks were executed
      expect(onSuccess).toHaveBeenCalledOnce();
      expect(onBeforeMutate).toHaveBeenCalledOnce();

      // Verify hook was created
      const events = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(TEST_NS)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        hookName: "onTest",
        payload: { data: "test" },
        attempts: 0,
        maxAttempts: defaultDurableHookRetryPolicy.maxAttempts,
      });
    });

    it("should persist context captured by durable hooks instrumentation", async () => {
      const propagationContext = {
        traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
        tracestate: "vendor=value",
      };
      const instrumentation: DurableHooksInstrumentation = {
        captureContext: vi.fn(() => propagationContext),
        runAttempt: async (_attempt, execute) => await execute(),
      };
      const hooks: HooksMap = {
        onTraced: defineDurableHook(vi.fn()),
      };

      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema, hooks);
            uow.triggerHook("onTraced", { data: "test" });
            prepareHookMutations(uow, internalFragment, instrumentation);
          })
          .execute();
      });

      const events = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(TEST_NS)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });

      expect(instrumentation.captureContext).toHaveBeenCalledWith({
        namespace: TEST_NS,
        hookName: "onTraced",
        idempotencyKey: expect.any(String),
      });
      expect(events).toHaveLength(1);
      expect(events[0]?.propagationContext).toEqual(propagationContext);
    });

    it("should fail the transaction when instrumentation cannot capture context", async () => {
      const captureFailure = new Error("context capture failed");
      const instrumentation: DurableHooksInstrumentation = {
        captureContext: vi.fn(() => {
          throw captureFailure;
        }),
        runAttempt: async (_attempt, execute) => await execute(),
      };
      const hooks: HooksMap = {
        onTraced: defineDurableHook(vi.fn()),
      };

      await expect(
        internalFragment.inContext(async function () {
          await this.handlerTx()
            .mutate(({ forSchema }) => {
              const uow = forSchema(internalSchema, hooks);
              uow.triggerHook("onTraced", { data: "test" });
              prepareHookMutations(uow, internalFragment, instrumentation);
            })
            .execute();
        }),
      ).rejects.toBe(captureFailure);

      const events = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(TEST_NS)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });
      expect(events).toEqual([]);
    });

    it("should let a hook override ambient propagation context", async () => {
      const explicitContext = { custom: "hook-context" };
      const instrumentation: DurableHooksInstrumentation = {
        captureContext: vi.fn(() => ({ custom: "ambient-context" })),
        runAttempt: async (_attempt, execute) => await execute(),
      };
      const hooks: HooksMap = {
        onExplicitContext: defineDurableHook(vi.fn()),
      };

      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema, hooks);
            uow.triggerHook(
              "onExplicitContext",
              { data: "test" },
              { propagationContext: explicitContext },
            );
            prepareHookMutations(uow, internalFragment, instrumentation);
          })
          .execute();
      });

      const events = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(TEST_NS)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });

      expect(instrumentation.captureContext).not.toHaveBeenCalled();
      expect(events[0]?.propagationContext).toEqual(explicitContext);
    });

    it("should store a provided hook id", async () => {
      const namespace = internalFragment.$internal.deps.namespace ?? internalSchema.name;
      const hookId = "hook-id-1";
      const hooks: HooksMap = {
        onId: defineDurableHook(vi.fn()),
      };

      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema, hooks);

            uow.triggerHook("onId", { data: "test" }, { id: hookId });

            prepareHookMutations(uow, internalFragment);
          })
          .execute();
      });

      const events = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(namespace)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });

      expect(events).toHaveLength(1);
      expect(events[0]?.id.externalId).toBe(hookId);
    });

    it("should fail when a hook id already exists", async () => {
      const namespace = internalFragment.$internal.deps.namespace ?? internalSchema.name;
      const hookId = "hook-id-conflict";
      const hooks: HooksMap = {
        onIdConflict: defineDurableHook(vi.fn()),
      };

      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema, hooks);

            uow.triggerHook("onIdConflict", { data: "first" }, { id: hookId });

            prepareHookMutations(uow, internalFragment);
          })
          .execute();
      });

      await expect(
        internalFragment.inContext(async function () {
          await this.handlerTx()
            .mutate(({ forSchema }) => {
              const uow = forSchema(internalSchema, hooks);

              uow.triggerHook("onIdConflict", { data: "second" }, { id: hookId });

              prepareHookMutations(uow, internalFragment);
            })
            .execute();
        }),
      ).rejects.toThrow();

      const events = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(namespace)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });

      expect(events).toHaveLength(1);
      expect(events[0]?.id.externalId).toBe(hookId);
    });

    it("should record the maxAttempts of the retry policy its namespace defines", async () => {
      const hooks: HooksMap = {
        onSingleAttempt: defineDurableHook(vi.fn(), { retryPolicy: noRetries }),
      };
      registerDurableHooksRuntime({ hooks, namespace: TEST_NS, internalFragment, handlerTx });

      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema, hooks);
            uow.triggerHook("onSingleAttempt", { data: "test" });
            prepareHookMutations(uow, internalFragment);
          })
          .execute();
      });

      const events = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(TEST_NS)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });

      expect(events).toHaveLength(1);
      assert(events[0]?.maxAttempts === 1);
    });

    it("should set nextRetryAt when processAt is in the future", async () => {
      const hooks: HooksMap = {
        onScheduled: defineDurableHook(vi.fn()),
      };
      const futureTime = new Date(Date.now() + 60000);

      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema, hooks);

            uow.triggerHook("onScheduled", { data: "test" }, { processAt: futureTime });

            prepareHookMutations(uow, internalFragment);
          })
          .execute();
      });

      const events = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(TEST_NS)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });

      expect(events).toHaveLength(1);
      expect(events[0]?.nextRetryAt).toBeInstanceOf(Date);
      expect(events[0]?.nextRetryAt?.getTime()).toBe(futureTime.getTime());
    });

    it("should keep processAt in the past while remaining immediately eligible", async () => {
      const hooks: HooksMap = {
        onImmediate: defineDurableHook(vi.fn()),
      };
      const pastTime = new Date(Date.now() - 60000);

      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema, hooks);

            uow.triggerHook("onImmediate", { data: "test" }, { processAt: pastTime });

            prepareHookMutations(uow, internalFragment);
          })
          .execute();
      });

      const events = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(TEST_NS)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });

      expect(events).toHaveLength(1);
      expect(events[0]?.nextRetryAt).toBeInstanceOf(Date);
      expect(events[0]?.nextRetryAt?.getTime()).toBe(pastTime.getTime());
    });

    it("should preserve full hookName in queued hooks log summary when it contains colons", async () => {
      const hookName = "on:segment:created";
      const hooks: HooksMap = {
        [hookName]: defineDurableHook(vi.fn()),
      };
      const debugSpy = vi.spyOn(DurableHooksLogger, "debug").mockImplementation(() => {});

      try {
        await internalFragment.inContext(async function () {
          await this.handlerTx()
            .mutate(({ forSchema }) => {
              const uow = forSchema(internalSchema, hooks);
              uow.triggerHook(hookName, { data: "test" });
              prepareHookMutations(uow, internalFragment);
            })
            .execute();
        });

        const queuedCall = debugSpy.mock.calls.find(
          ([message]) => message === "Durable hooks queued",
        );
        expect(queuedCall).toBeDefined();

        const fields = queuedCall?.[1]?.fields;
        assert(typeof fields === "function");

        const summary = (
          fields as () => {
            hooks: Array<{ namespace: string; hookName: string; count: number }>;
            total: number;
          }
        )();

        expect(summary.hooks).toContainEqual({
          namespace: TEST_NS,
          hookName,
          count: 1,
        });
        assert(summary.total === 1);
      } finally {
        debugSpy.mockRestore();
      }
    });
  });

  describe("processHooks", () => {
    const createPendingHook = async (namespace: string, hookName: string) =>
      await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema);
            return uow.create("fragno_hooks", {
              namespace,
              hookName,
              payload: { email: "test@example.com" },
              status: "pending",
              attempts: 0,
              maxAttempts: 1,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "test-nonce",
              propagationContext: null,
            });
          })
          .execute();
      });

    const getHook = async (eventId: FragnoId) =>
      await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHookById(eventId)] as const,
          )
          .transform(({ serviceResult: [event] }) => event)
          .execute();
      });

    it("should execute hooks and mark them as completed", async () => {
      const namespace = "test-success";
      let capturedActiveContext: DurableHookPropagationContext | null = null;
      const hookFn = vi.fn(function (this: HookContext) {
        capturedActiveContext = this.capturePropagationContext();
      });
      const hooks: HooksMap = {
        onSuccess: defineDurableHook(hookFn),
      };
      const propagationContext = {
        traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      };
      const activePropagationContext = {
        traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-1111111111111111-01",
      };
      const instrumentation: DurableHooksInstrumentation = {
        captureContext: vi.fn(() => activePropagationContext),
        runAttempt: vi.fn(async (_attempt, execute) => await execute()),
      };

      let eventId: FragnoId;

      // Create a pending hook event
      await internalFragment.inContext(async function () {
        const createdId = await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema);
            return uow.create("fragno_hooks", {
              namespace,
              hookName: "onSuccess",
              payload: { email: "test@example.com" },
              status: "pending",
              attempts: 0,
              maxAttempts: 5,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "test-nonce",
              propagationContext,
            });
          })
          .execute();
        eventId = createdId;
      });

      // Process hooks
      await processHooksToCompletion({
        hooks,
        namespace,
        internalFragment,
        handlerTx,
        instrumentation,
      });

      expect(instrumentation.runAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          namespace,
          hookName: "onSuccess",
          attempt: 1,
          maxAttempts: defaultDurableHookRetryPolicy.maxAttempts,
          propagationContext,
        }),
        expect.any(Function),
      );

      // Verify hook was called
      expect(hookFn).toHaveBeenCalledOnce();
      expect(hookFn).toHaveBeenCalledWith({ email: "test@example.com" });

      // Verify hook context (this)
      const hookContext = hookFn.mock.contexts[0] as HookContext;
      assert(hookContext.idempotencyKey === "test-nonce");
      expect(hookContext.propagationContext).toEqual(propagationContext);
      expect(capturedActiveContext).toEqual(activePropagationContext);
      expect(instrumentation.captureContext).toHaveBeenCalledWith({
        namespace,
        hookName: "onSuccess",
        idempotencyKey: "test-nonce",
      });

      // Verify event was marked as completed
      const result = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHookById(eventId)] as const,
          )
          .transform(({ serviceResult: [event] }) => event)
          .execute();
      });

      assert(result?.status === "completed");
      expect(result?.lastAttemptAt).toBeInstanceOf(Date);
    });

    it.each(["resolves", "rejects"] as const)(
      "should fail an attempt when instrumentation %s without calling execute",
      async (outcome) => {
        const namespace = `test-instrumentation-skips-execute-${outcome}`;
        const hookFn = vi.fn();
        const eventId = await createPendingHook(namespace, "onSkipped");
        const instrumentation: DurableHooksInstrumentation = {
          captureContext: () => null,
          async runAttempt<T>() {
            if (outcome === "rejects") {
              throw new Error("instrumentation failed before execution");
            }
            return undefined as T;
          },
        };

        await processHooksToCompletion({
          hooks: { onSkipped: defineDurableHook(hookFn, { retryPolicy: noRetries }) },
          namespace,
          internalFragment,
          handlerTx,
          instrumentation,
        });

        const event = await getHook(eventId);
        expect(hookFn).not.toHaveBeenCalled();
        expect(event).toMatchObject({
          status: "failed",
          attempts: 1,
          error: expect.stringContaining("did not call execute()"),
        });
      },
    );

    it("should execute a hook once and fail the attempt when instrumentation calls execute twice", async () => {
      const namespace = "test-instrumentation-repeats-execute";
      const hookFn = vi.fn();
      const eventId = await createPendingHook(namespace, "onRepeated");
      const instrumentation: DurableHooksInstrumentation = {
        captureContext: () => null,
        async runAttempt<T>(_attempt: DurableHookAttempt, execute: () => Promise<T>): Promise<T> {
          const result = await execute();
          try {
            await execute();
          } catch {
            // The processor must still reject the attempt when instrumentation swallows this error.
          }
          return result;
        },
      };

      await processHooksToCompletion({
        hooks: { onRepeated: defineDurableHook(hookFn, { retryPolicy: noRetries }) },
        namespace,
        internalFragment,
        handlerTx,
        instrumentation,
      });

      const event = await getHook(eventId);
      expect(hookFn).toHaveBeenCalledOnce();
      expect(event).toMatchObject({
        status: "failed",
        attempts: 1,
        error: expect.stringContaining("called execute() more than once"),
      });
    });

    it("should preserve a hook error swallowed by instrumentation", async () => {
      const namespace = "test-instrumentation-swallows-hook-error";
      const hookFn = vi.fn(() => {
        throw new Error("hook execution failed");
      });
      const eventId = await createPendingHook(namespace, "onFailure");
      const instrumentation: DurableHooksInstrumentation = {
        captureContext: () => null,
        async runAttempt<T>(_attempt: DurableHookAttempt, execute: () => Promise<T>): Promise<T> {
          try {
            await execute();
          } catch {
            return undefined as T;
          }
          return undefined as T;
        },
      };

      await processHooksToCompletion({
        hooks: { onFailure: defineDurableHook(hookFn, { retryPolicy: noRetries }) },
        namespace,
        internalFragment,
        handlerTx,
        instrumentation,
      });

      const event = await getHook(eventId);
      expect(hookFn).toHaveBeenCalledOnce();
      expect(event).toMatchObject({
        status: "failed",
        attempts: 1,
        error: "hook execution failed",
      });
    });

    it("should wait for execute when instrumentation returns before the hook settles", async () => {
      const namespace = "test-instrumentation-returns-before-execute";
      const hookStarted = Promise.withResolvers<void>();
      const releaseHook = Promise.withResolvers<void>();
      const hookFn = vi.fn(async () => {
        hookStarted.resolve();
        await releaseHook.promise;
      });
      const eventId = await createPendingHook(namespace, "onDeferred");
      const instrumentation: DurableHooksInstrumentation = {
        captureContext: () => null,
        async runAttempt<T>(_attempt: DurableHookAttempt, execute: () => Promise<T>): Promise<T> {
          void execute();
          return undefined as T;
        },
      };

      let processingSettled = false;
      const processing = processHooksToCompletion({
        hooks: { onDeferred: defineDurableHook(hookFn, { retryPolicy: noRetries }) },
        namespace,
        internalFragment,
        handlerTx,
        instrumentation,
      }).finally(() => {
        processingSettled = true;
      });

      await hookStarted.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert(!processingSettled);

      releaseHook.resolve();
      await processing;

      expect(await getHook(eventId)).toMatchObject({ status: "completed" });
    });

    it("should report each committed attempt outcome without letting the observer change it", async () => {
      const namespace = "test-instrumentation-observes-outcomes";
      const dependencyError = new Error("Dependency unavailable");
      const completedId = await createPendingHook(namespace, "onCompleted");
      const retriedId = await createPendingHook(namespace, "onRetried");
      const exhaustedId = await createPendingHook(namespace, "onExhausted");
      const outcomes: Array<[string, DurableHookAttemptOutcome]> = [];
      const instrumentation: DurableHooksInstrumentation = {
        captureContext: () => null,
        runAttempt: async (_attempt, execute) => await execute(),
        observeAttemptOutcome(attempt, outcome) {
          outcomes.push([attempt.hookName, outcome]);
          throw new Error("observer failed");
        },
      };

      await processHooksToCompletion({
        hooks: {
          onCompleted: defineDurableHook(vi.fn()),
          onRetried: defineDurableHook(vi.fn().mockRejectedValue(dependencyError)),
          onExhausted: defineDurableHook(vi.fn().mockRejectedValue(dependencyError), {
            retryPolicy: noRetries,
          }),
        },
        namespace,
        internalFragment,
        handlerTx,
        instrumentation,
      });

      expect(Object.fromEntries(outcomes)).toEqual({
        onCompleted: { status: "completed" },
        onRetried: { status: "retry-scheduled", error: dependencyError },
        onExhausted: { status: "failed", error: dependencyError },
      });
      expect(await getHook(completedId)).toMatchObject({ status: "completed" });
      expect(await getHook(retriedId)).toMatchObject({ status: "pending", attempts: 1 });
      expect(await getHook(exhaustedId)).toMatchObject({ status: "failed", attempts: 1 });
    });

    it("should put a deferred hook back to pending without counting its attempt", async () => {
      const namespace = "test-deferred-attempt";
      const deferredId = await createPendingHook(namespace, "onDeferred");
      const outcomes: DurableHookAttemptOutcome[] = [];

      await processHooksToCompletion({
        hooks: {
          onDeferred: defineDurableHook(function () {
            this.defer(60_000);
          }),
        },
        namespace,
        internalFragment,
        handlerTx,
        instrumentation: {
          captureContext: () => null,
          runAttempt: async (_attempt, execute) => await execute(),
          observeAttemptOutcome(_attempt, outcome) {
            outcomes.push(outcome);
          },
        },
      });

      expect(outcomes).toEqual([{ status: "deferred" }]);
      const hook = await getHook(deferredId);
      expect(hook).toMatchObject({ status: "pending", attempts: 0 });
      // Both from the database's clock, in the write that deferred it.
      assert(hook?.nextRetryAt && hook.lastAttemptAt);
      expect(hook.nextRetryAt.getTime() - hook.lastAttemptAt.getTime()).toBeGreaterThanOrEqual(
        59_000,
      );
    });

    it("should keep the state of a writer that changed a hook during its attempt", async () => {
      const namespace = "test-claim-conflict";
      let eventId!: FragnoId;

      const hookFn = vi.fn(async (payload: { externalId: string; version: number }) => {
        const conflictId = new FragnoId({
          externalId: payload.externalId,
          version: payload.version,
        });
        await internalFragment.inContext(async function () {
          await this.handlerTx()
            .mutate(({ forSchema }) => {
              const uow = forSchema(internalSchema);
              uow.update("fragno_hooks", conflictId, (b) => b.set({ status: "processing" }));
            })
            .execute();
        });
      });

      const hooks: HooksMap = {
        onConflict: defineDurableHook(hookFn),
      };

      await internalFragment.inContext(async function () {
        const createdId = await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema);
            return uow.create("fragno_hooks", {
              id: "hook-conflict-id",
              namespace,
              hookName: "onConflict",
              payload: { externalId: "hook-conflict-id", version: 0 },
              status: "pending",
              attempts: 0,
              maxAttempts: 5,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "test-nonce-conflict",
            });
          })
          .execute();
        eventId = createdId;
      });

      const instrumentation: DurableHooksInstrumentation = {
        captureContext: () => null,
        runAttempt: async (_attempt, execute) => await execute(),
        observeAttemptOutcome: vi.fn(),
      };

      await processHooksToCompletion({
        hooks,
        namespace,
        internalFragment,
        handlerTx,
        instrumentation,
      });

      expect(hookFn).toHaveBeenCalledOnce();
      // The conflicting writer's state stands, so no outcome of this attempt was committed.
      expect(instrumentation.observeAttemptOutcome).not.toHaveBeenCalled();
      expect(hookFn).toHaveBeenCalledWith({
        externalId: eventId.externalId,
        version: eventId.version,
      });

      const event = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHookById(eventId)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });

      assert(event?.status === "processing");
    });

    it("records the outcomes of hooks claimed with one an administrator stopped", async () => {
      const namespace = "test-stopped-in-batch";
      const hooks: HooksMap = {
        onSibling: defineDurableHook(async () => {}),
        onStopped: defineDurableHook(async function (this: HookContext) {
          const hookId = this.hookId.externalId;
          await internalFragment.inContext(async function () {
            await this.handlerTx()
              .withServiceCalls(
                () =>
                  [
                    internalFragment.services.hookService.failHook(
                      namespace,
                      hookId,
                      "Stopped by an administrator.",
                    ),
                  ] as const,
              )
              .execute();
          });
        }),
      };
      const siblingId = await createPendingHook(namespace, "onSibling");
      const stoppedId = await createPendingHook(namespace, "onStopped");

      await processHooksToCompletion({ hooks, namespace, internalFragment, handlerTx });

      expect(await getHook(siblingId)).toMatchObject({ status: "completed" });
      expect(await getHook(stoppedId)).toMatchObject({
        status: "failed",
        error: "Stopped by an administrator.",
      });
    });

    it("records a hook's outcome while hooks claimed with it still run", async () => {
      const namespace = "test-outcome-per-hook";
      const slowHookReleased = Promise.withResolvers<void>();
      const quickHookRecorded = Promise.withResolvers<void>();
      const hooks: HooksMap = {
        onQuick: defineDurableHook(async () => {}),
        onSlow: defineDurableHook(async () => await slowHookReleased.promise),
      };
      const quickId = await createPendingHook(namespace, "onQuick");
      const slowId = await createPendingHook(namespace, "onSlow");

      const run = await processHooks(
        {
          hooks,
          namespace,
          internalFragment,
          handlerTx,
          instrumentation: {
            captureContext: () => null,
            runAttempt: async (_attempt, execute) => await execute(),
            observeAttemptOutcome: (attempt) => {
              if (attempt.hookName === "onQuick") {
                quickHookRecorded.resolve();
              }
            },
          },
        },
        { claimLimit: 2 },
      );
      await quickHookRecorded.promise;

      // A crash now would lose only the slow hook's attempt.
      expect(await getHook(quickId)).toMatchObject({ status: "completed" });
      expect(await getHook(slowId)).toMatchObject({ status: "processing" });

      slowHookReleased.resolve();
      await run.completion;
      expect(await getHook(slowId)).toMatchObject({ status: "completed" });
    });

    it("fails the run when an outcome cannot be recorded, after the others record theirs", async () => {
      const namespace = "test-outcome-not-recorded";
      const hooks: HooksMap = {
        onRecorded: defineDurableHook(async () => {}),
        onUnrecorded: defineDurableHook(async () => {}),
      };
      const recordedId = await createPendingHook(namespace, "onRecorded");
      const unrecordedId = await createPendingHook(namespace, "onUnrecorded");
      let finalizations = 0;

      await expect(
        processHooksToCompletion({
          hooks,
          namespace,
          internalFragment,
          handlerTx,
          // The second outcome's transaction fails before it reaches the database.
          transactionInstrumentation: {
            run: (context, execute) => {
              if (context.transactionName === `internal.hooks.${namespace}.finalizeAttempt`) {
                finalizations += 1;
                if (finalizations === 2) {
                  throw new Error("database unavailable");
                }
              }
              return execute();
            },
          },
        }),
      ).rejects.toThrow("Database transaction instrumentation");

      const statuses = [(await getHook(recordedId))?.status, (await getHook(unrecordedId))?.status];
      expect(statuses.toSorted((left, right) => String(left).localeCompare(String(right)))).toEqual(
        ["completed", "processing"],
      );
    });

    it("leaves a hook that replaced the attempted one under the same ID as it is", async () => {
      const namespace = "test-replaced-hook";
      const hookId = "replaced-hook-id";
      const createHook = (status: "pending" | "failed") =>
        internalFragment.inContext(async function () {
          return await this.handlerTx()
            .mutate(({ forSchema }) =>
              forSchema(internalSchema).create("fragno_hooks", {
                id: hookId,
                namespace,
                hookName: "onReplaced",
                payload: {},
                status,
                attempts: 0,
                maxAttempts: 5,
                lastAttemptAt: null,
                nextRetryAt: null,
                error: null,
                nonce: `nonce-${status}`,
              }),
            )
            .execute();
        });
      const hooks: HooksMap = {
        // While it runs, the hook is deleted, and a new one takes its ID, reaching the version
        // the attempt claimed.
        onReplaced: defineDurableHook(async function (this: HookContext) {
          const claimedId = this.hookId;
          await internalFragment.inContext(async function () {
            await this.handlerTx()
              .mutate(({ forSchema }) =>
                forSchema(internalSchema).delete("fragno_hooks", claimedId),
              )
              .execute();
          });
          const replacementId = await createHook("failed");
          await internalFragment.inContext(async function () {
            await this.handlerTx()
              .mutate(({ forSchema }) =>
                forSchema(internalSchema).update("fragno_hooks", replacementId, (b) =>
                  b.set({ error: "The replacement's own state." }),
                ),
              )
              .execute();
          });
        }),
      };
      await createHook("pending");

      await processHooksToCompletion({ hooks, namespace, internalFragment, handlerTx });

      const replacement = await getHook(new FragnoId({ externalId: hookId, version: 0 }));
      expect(replacement).toMatchObject({
        status: "failed",
        error: "The replacement's own state.",
      });
    });

    it("fails a hook whose attempts keep not finishing, while its neighbours complete", async () => {
      const namespace = "test-poison-hook";
      const releasePoison = Promise.withResolvers<void>();
      const neighbourRecorded = Promise.withResolvers<void>();
      const poison = vi.fn(async () => await releasePoison.promise);
      const hooks: HooksMap = {
        onPoison: defineDurableHook(poison),
        onNeighbour: defineDurableHook(async () => {}),
      };
      const longAgo = () => new Date(Date.now() - 20 * 60_000);
      const stuckError =
        "The previous attempt did not finish: its runtime stopped, or it ran past the stuck timeout.";
      // Claimed once already by a runtime that died: that claim counted its attempt.
      const poisonId = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .mutate(({ forSchema }) =>
            forSchema(internalSchema).create("fragno_hooks", {
              namespace,
              hookName: "onPoison",
              payload: {},
              status: "processing",
              attempts: 1,
              maxAttempts: 2,
              lastAttemptAt: longAgo(),
              nextRetryAt: null,
              error: null,
              nonce: "nonce-poison",
            }),
          )
          .execute();
      });
      const neighbourId = await createPendingHook(namespace, "onNeighbour");
      const config: HookProcessorConfig = {
        hooks,
        namespace,
        internalFragment,
        handlerTx,
        stuckProcessingTimeoutMinutes: 1,
        instrumentation: {
          captureContext: () => null,
          runAttempt: async (_attempt, execute) => await execute(),
          observeAttemptOutcome: (attempt) => {
            if (attempt.hookName === "onNeighbour") {
              neighbourRecorded.resolve();
            }
          },
        },
      };

      // Claimed again as stuck, with its neighbour; its runtime dies again, mid-attempt.
      const firstRun = await processHooks(config);
      await neighbourRecorded.promise;
      expect(await getHook(neighbourId)).toMatchObject({ status: "completed" });
      expect(await getHook(poisonId)).toMatchObject({
        status: "processing",
        attempts: 2,
        error: stuckError,
      });
      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) =>
            forSchema(internalSchema).update("fragno_hooks", poisonId.externalId, (b) =>
              b.set({ lastAttemptAt: longAgo() }),
            ),
          )
          .execute();
      });

      // Out of attempts, it fails instead of running again.
      await processHooksToCompletion(config);
      expect(poison).toHaveBeenCalledOnce();
      expect(await getHook(poisonId)).toMatchObject({ status: "failed", error: stuckError });

      // The attempt that never finished cannot record over that.
      releasePoison.resolve();
      await firstRun.completion;
      expect(await getHook(poisonId)).toMatchObject({ status: "failed", error: stuckError });
    });

    it("should mark failed hooks for retry", async () => {
      const namespace = "test-failure";
      const hookFn = vi.fn().mockRejectedValue(new Error("Hook failed"));
      const hooks: HooksMap = {
        onFailure: defineDurableHook(hookFn),
      };

      let eventId: FragnoId;

      await internalFragment.inContext(async function () {
        const createdId = await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema);
            return uow.create("fragno_hooks", {
              namespace,
              hookName: "onFailure",
              payload: { data: "test" },
              status: "pending",
              attempts: 0,
              maxAttempts: 5,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "test-nonce",
            });
          })
          .execute();
        eventId = createdId;
      });

      await processHooksToCompletion({
        hooks,
        namespace,
        internalFragment,
        handlerTx,
      });

      expect(hookFn).toHaveBeenCalledOnce();

      const result = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHookById(eventId)] as const,
          )
          .transform(({ serviceResult: [event] }) => event)
          .execute();
      });

      assert(result?.status === "pending");
      assert(result?.attempts === 1);
      assert(result?.error === "Hook failed");
      expect(result?.nextRetryAt).toBeInstanceOf(Date);
    });

    it("should mark failed hooks as permanently failed when max retries exceeded", async () => {
      const namespace = "test-max-retries";
      const hookFn = vi.fn().mockRejectedValue(new Error("Permanent failure"));
      const hooks: HooksMap = {
        onMaxRetries: defineDurableHook(hookFn, { retryPolicy: noRetries }),
      };

      let eventId: FragnoId;

      await internalFragment.inContext(async function () {
        const createdId = await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema);
            return uow.create("fragno_hooks", {
              namespace,
              hookName: "onMaxRetries",
              payload: { data: "test" },
              status: "pending",
              attempts: 0,
              maxAttempts: 1,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "test-nonce",
            });
          })
          .execute();
        eventId = createdId;
      });

      await processHooksToCompletion({
        hooks,
        namespace,
        internalFragment,
        handlerTx,
      });

      const result = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHookById(eventId)] as const,
          )
          .transform(({ serviceResult: [event] }) => event)
          .execute();
      });

      assert(result?.status === "failed");
      assert(result?.attempts === 1);
      assert(result?.error === "Permanent failure");
    });

    it("should retry by the hook's own policy after a jittered, capped backoff", async () => {
      const namespace = "test-hook-retry-policy";
      const hookFn = vi.fn().mockRejectedValue(new Error("Dependency unavailable"));
      const retryPolicy: DurableHookRetryPolicy = {
        maxAttempts: 4,
        initialDelayMs: 1_000,
        backoffMultiplier: 2,
        maxDelayMs: 1_500,
        isRetryable: () => true,
      };

      let eventId: FragnoId;
      await internalFragment.inContext(async function () {
        eventId = await this.handlerTx()
          .mutate(({ forSchema }) =>
            forSchema(internalSchema).create("fragno_hooks", {
              namespace,
              hookName: "onRetry",
              payload: {},
              status: "pending",
              attempts: 2,
              // Recorded under an earlier policy; the definition's policy governs.
              maxAttempts: 1,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "test-nonce",
            }),
          )
          .execute();
      });

      await processHooksToCompletion({
        hooks: { onRetry: defineDurableHook(hookFn, { retryPolicy }) },
        namespace,
        internalFragment,
        handlerTx,
      });

      const result = await getHook(eventId!);
      assert(result?.status === "pending");
      assert(result.attempts === 3);
      assert(result.maxAttempts === 4);
      assert(result.lastAttemptAt && result.nextRetryAt);
      // The third failure backs off min(1000 * 2^2, 1500) ms, drawn from its upper half.
      const delayMs = result.nextRetryAt.getTime() - result.lastAttemptAt.getTime();
      expect(delayMs).toBeGreaterThanOrEqual(750);
      expect(delayMs).toBeLessThanOrEqual(1_500);
    });

    it("should fail a hook at once when its policy deems the error not retryable", async () => {
      const namespace = "test-hook-not-retryable";
      class InvalidPayloadError extends Error {}
      const hookFn = vi.fn().mockRejectedValue(new InvalidPayloadError("Payload is invalid"));
      const retryPolicy: DurableHookRetryPolicy = {
        ...defaultDurableHookRetryPolicy,
        isRetryable: (error) => !(error instanceof InvalidPayloadError),
      };
      const eventId = await createPendingHook(namespace, "onInvalid");

      await processHooksToCompletion({
        hooks: { onInvalid: defineDurableHook(hookFn, { retryPolicy }) },
        namespace,
        internalFragment,
        handlerTx,
      });

      expect(await getHook(eventId)).toMatchObject({
        status: "failed",
        attempts: 1,
        maxAttempts: defaultDurableHookRetryPolicy.maxAttempts,
        error: "Payload is invalid",
      });
    });

    it("should retry hooks missing from the hooks map", async () => {
      const namespace = "test-missing-hook";
      const hooks: HooksMap = {
        onExisting: defineDurableHook(vi.fn(), { retryPolicy: noRetries }),
      };

      let eventId: FragnoId;

      await internalFragment.inContext(async function () {
        const createdId = await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema);
            return uow.create("fragno_hooks", {
              namespace,
              hookName: "onMissing",
              payload: { data: "test" },
              status: "pending",
              attempts: 0,
              maxAttempts: 1,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "test-nonce",
            });
          })
          .execute();
        eventId = createdId;
      });

      await processHooksToCompletion({
        hooks,
        namespace,
        internalFragment,
        handlerTx,
      });

      const result = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHookById(eventId)] as const,
          )
          .transform(({ serviceResult: [event] }) => event)
          .execute();
      });

      // A later deploy may define the hook, so it retries under the default policy.
      assert(result?.status === "pending");
      assert(result?.attempts === 1);
      assert(result?.maxAttempts === defaultDurableHookRetryPolicy.maxAttempts);
      assert(result?.error === "Hook 'onMissing' not found in hooks map");
    });

    it("should re-queue stuck processing hooks and call the handler", async () => {
      const namespace = "test-stuck-processing";
      const order: string[] = [];
      const hookFn = vi.fn(() => {
        order.push("hook ran");
      });
      const hooks: HooksMap = {
        onStuck: defineDurableHook(hookFn),
      };
      const onStuckProcessingHooks = vi.fn();
      // A report delivered in the background would die with a runtime the hook takes down again.
      const observeStuckProcessingHooks = vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        order.push("stuck hooks reported");
      });

      let eventId: FragnoId;

      await internalFragment.inContext(async function () {
        const createdId = await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema);
            return uow.create("fragno_hooks", {
              namespace,
              hookName: "onStuck",
              payload: { ok: true },
              status: "processing",
              attempts: 0,
              maxAttempts: 5,
              lastAttemptAt: new Date(Date.now() - 20 * 60_000),
              nextRetryAt: null,
              error: null,
              nonce: "test-nonce",
            });
          })
          .execute();
        eventId = createdId;
      });

      await processHooksToCompletion({
        hooks,
        namespace,
        internalFragment,
        handlerTx,
        stuckProcessingTimeoutMinutes: 1,
        onStuckProcessingHooks,
        instrumentation: {
          captureContext: () => null,
          runAttempt: (_attempt, execute) => execute(),
          observeStuckProcessingHooks,
        },
      });

      expect(hookFn).toHaveBeenCalledOnce();
      expect(onStuckProcessingHooks).toHaveBeenCalledOnce();
      expect(onStuckProcessingHooks).toHaveBeenCalledWith(
        expect.objectContaining({
          namespace,
          timeoutMinutes: 1,
          events: [expect.objectContaining({ hookName: "onStuck" })],
        }),
      );
      expect(observeStuckProcessingHooks).toHaveBeenCalledExactlyOnceWith(
        onStuckProcessingHooks.mock.calls[0]?.[0],
      );
      expect(order).toEqual(["stuck hooks reported", "hook ran"]);

      const result = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHookById(eventId)] as const,
          )
          .transform(({ serviceResult: [event] }) => event)
          .execute();
      });

      assert(result?.status === "completed");
    });

    it("deletes completed hooks once they are older than the retention", async () => {
      const namespace = "test-completed-retention";
      const otherNamespace = "test-completed-retention-other";
      const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60_000);
      const hook = (
        hookNamespace: string,
        status: "completed" | "failed",
        lastAttemptAt: Date,
        nonce: string,
      ) => ({
        namespace: hookNamespace,
        hookName: "onDone",
        payload: { nonce },
        status,
        attempts: 1,
        maxAttempts: 5,
        lastAttemptAt,
        nextRetryAt: null,
        error: status === "failed" ? "boom" : null,
        nonce,
      });

      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema);
            uow.create("fragno_hooks", hook(namespace, "completed", hoursAgo(3), "expired"));
            uow.create("fragno_hooks", hook(namespace, "completed", hoursAgo(1), "retained"));
            uow.create("fragno_hooks", hook(namespace, "failed", hoursAgo(3), "failed"));
            uow.create("fragno_hooks", hook(otherNamespace, "completed", hoursAgo(3), "other"));
          })
          .execute();
      });
      const remainingNonces = async (hookNamespace: string) =>
        await internalFragment.inContext(async function () {
          return await this.handlerTx()
            .withServiceCalls(
              () =>
                [internalFragment.services.hookService.getHooksByNamespace(hookNamespace)] as const,
            )
            .transform(({ serviceResult: [events] }) => events.map((event) => event.nonce).sort())
            .execute();
        });

      await processHooksToCompletion({
        hooks: {},
        namespace,
        internalFragment,
        handlerTx,
        completedHookRetentionMinutes: false,
      });
      expect(await remainingNonces(namespace)).toEqual(["expired", "failed", "retained"]);

      await processHooksToCompletion({
        hooks: {},
        namespace,
        internalFragment,
        handlerTx,
        completedHookRetentionMinutes: 2 * 60,
      });
      expect(await remainingNonces(namespace)).toEqual(["failed", "retained"]);
      expect(await remainingNonces(otherNamespace)).toEqual(["other"]);
    });

    it("should process multiple hooks in parallel", async () => {
      const namespace = "test-parallel";
      const hook1 = vi.fn();
      const hook2 = vi.fn();
      const hook3 = vi.fn();
      const hooks: HooksMap = {
        onHook1: defineDurableHook(hook1),
        onHook2: defineDurableHook(hook2),
        onHook3: defineDurableHook(hook3),
      };

      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema);
            uow.create("fragno_hooks", {
              namespace,
              hookName: "onHook1",
              payload: { id: 1 },
              status: "pending",
              attempts: 0,
              maxAttempts: 5,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "nonce-1",
            });
            uow.create("fragno_hooks", {
              namespace,
              hookName: "onHook2",
              payload: { id: 2 },
              status: "pending",
              attempts: 0,
              maxAttempts: 5,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "nonce-2",
            });
            uow.create("fragno_hooks", {
              namespace,
              hookName: "onHook3",
              payload: { id: 3 },
              status: "pending",
              attempts: 0,
              maxAttempts: 5,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "nonce-3",
            });
          })
          .execute();
      });

      await processHooksToCompletion({
        hooks,
        namespace,
        internalFragment,
        handlerTx,
      });

      expect(hook1).toHaveBeenCalledWith({ id: 1 });
      expect(hook2).toHaveBeenCalledWith({ id: 2 });
      expect(hook3).toHaveBeenCalledWith({ id: 3 });

      // Verify all were marked as completed
      const events = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(namespace)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });

      const completed = events.filter((e) => e.status === "completed");
      expect(completed).toHaveLength(3);
    });

    it("should continue processing other hooks when one fails", async () => {
      const namespace = "test-partial-failure";
      const hook1 = vi.fn();
      const hook2 = vi.fn().mockRejectedValue(new Error("Hook 2 failed"));
      const hook3 = vi.fn();
      const hooks: HooksMap = {
        onHook1: defineDurableHook(hook1),
        onHook2: defineDurableHook(hook2),
        onHook3: defineDurableHook(hook3),
      };

      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema);
            uow.create("fragno_hooks", {
              namespace,
              hookName: "onHook1",
              payload: { id: 1 },
              status: "pending",
              attempts: 0,
              maxAttempts: 5,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "nonce-1",
            });
            uow.create("fragno_hooks", {
              namespace,
              hookName: "onHook2",
              payload: { id: 2 },
              status: "pending",
              attempts: 0,
              maxAttempts: 5,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "nonce-2",
            });
            uow.create("fragno_hooks", {
              namespace,
              hookName: "onHook3",
              payload: { id: 3 },
              status: "pending",
              attempts: 0,
              maxAttempts: 5,
              lastAttemptAt: null,
              nextRetryAt: null,
              error: null,
              nonce: "nonce-3",
            });
          })
          .execute();
      });

      await processHooksToCompletion({
        hooks,
        namespace,
        internalFragment,
        handlerTx,
      });

      expect(hook1).toHaveBeenCalledOnce();
      expect(hook2).toHaveBeenCalledOnce();
      expect(hook3).toHaveBeenCalledOnce();

      // Verify hook1 and hook3 were completed, hook2 was marked for retry
      const events = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(namespace)] as const,
          )
          .transform(({ serviceResult: [result] }) => result)
          .execute();
      });

      const completed = events.filter((e) => e.status === "completed");
      const pending = events.filter((e) => e.status === "pending" && e.attempts === 1);

      expect(completed).toHaveLength(2);
      expect(pending).toHaveLength(1);
      assert(pending[0]?.error === "Hook 2 failed");
    });

    it.each([
      ["SQLite", () => internalFragment],
      [
        "in-memory",
        () => {
          const databaseAdapter = new InMemoryAdapter();
          return instantiate(internalFragmentDef)
            .withConfig({ registry: getRegistryForAdapterSync(databaseAdapter) })
            .withOptions({ databaseAdapter, databaseNamespace: TEST_NS })
            .build();
        },
      ],
    ] as const)(
      "should order hooks by creation, even within a millisecond (%s)",
      async (_adapter, createFragment) => {
        const fragment = createFragment();
        const namespace = "test-order";
        const orders: Array<{ created: number; order: string }> = [];
        const hooks: HooksMap = {
          onOrdered: defineDurableHook(function (this: HookContext, payload: unknown) {
            orders.push({ created: (payload as { created: number }).created, order: this.order });
          }),
        };

        // Back-to-back transactions of two hooks each, so several share a millisecond.
        for (let transaction = 0; transaction < 6; transaction++) {
          await fragment.inContext(async function () {
            await this.handlerTx()
              .mutate(({ forSchema }) => {
                const uow = forSchema(internalSchema);
                for (const created of [transaction * 2, transaction * 2 + 1]) {
                  uow.create("fragno_hooks", {
                    namespace,
                    hookName: "onOrdered",
                    payload: { created },
                    status: "pending",
                    attempts: 0,
                    maxAttempts: 1,
                    lastAttemptAt: null,
                    nextRetryAt: null,
                    error: null,
                    nonce: `nonce-${created}`,
                  });
                }
              })
              .execute();
          });
        }

        await processHooksToCompletion({
          hooks,
          namespace,
          internalFragment: fragment,
          handlerTx,
        });

        expect(orders).toHaveLength(12);
        const byOrder = orders.toSorted((left, right) => (left.order < right.order ? -1 : 1));
        expect(byOrder.map(({ created }) => created)).toEqual([
          0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
        ]);
      },
    );

    it("should do nothing when no pending events exist", async () => {
      const namespace = "test-no-events";
      const hookFn = vi.fn();
      const hooks: HooksMap = {
        onTest: defineDurableHook(hookFn),
      };

      await processHooksToCompletion({
        hooks,
        namespace,
        internalFragment,
        handlerTx,
      });

      expect(hookFn).not.toHaveBeenCalled();
    });
  });

  describe("createDurableHooksRunner", () => {
    const enqueueHooks = async (namespace: string, fromSequence: number, toSequence: number) => {
      await internalFragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            const uow = forSchema(internalSchema);
            for (let sequence = fromSequence; sequence <= toSequence; sequence += 1) {
              uow.create("fragno_hooks", {
                namespace,
                hookName: "onQueued",
                payload: { sequence },
                status: "pending",
                attempts: 0,
                maxAttempts: 1,
                lastAttemptAt: null,
                nextRetryAt: null,
                error: null,
                nonce: `${namespace}-${sequence}`,
              });
            }
          })
          .execute();
      });
    };

    it("starts hooks that arrive while another run is active", async () => {
      const namespace = "test-runner-overlap";
      const firstHookStarted = Promise.withResolvers<void>();
      const releaseFirstHook = Promise.withResolvers<void>();
      const secondHookStarted = Promise.withResolvers<void>();
      const hookFn = vi.fn(async (payload: { sequence: number }) => {
        if (payload.sequence === 1) {
          firstHookStarted.resolve();
          await releaseFirstHook.promise;
          return;
        }
        secondHookStarted.resolve();
      });
      const enqueueHook = async (sequence: number) => {
        await internalFragment.inContext(async function () {
          await this.handlerTx()
            .mutate(({ forSchema }) => {
              forSchema(internalSchema).create("fragno_hooks", {
                namespace,
                hookName: "onQueued",
                payload: { sequence },
                status: "pending",
                attempts: 0,
                maxAttempts: 1,
                lastAttemptAt: null,
                nextRetryAt: null,
                error: null,
                nonce: `runner-overlap-${sequence}`,
              });
            })
            .execute();
        });
      };

      const runner = createDurableHooksRunner({
        hooks: { onQueued: defineDurableHook(hookFn) },
        namespace,
        internalFragment,
        handlerTx,
      });

      await enqueueHook(1);
      const firstRun = await runner.processDue();
      assert(firstRun.claimedCount === 1);
      await firstHookStarted.promise;

      await enqueueHook(2);
      const secondRun = await runner.processDue();
      assert(secondRun.claimedCount === 1);
      await secondHookStarted.promise;
      await expect(secondRun.completion).resolves.toBe(1);

      releaseFirstHook.resolve();
      await expect(firstRun.completion).resolves.toBe(1);
      expect(hookFn).toHaveBeenCalledTimes(2);
    });

    it("claims more hooks as soon as one hook of a full run finishes", async () => {
      const namespace = "test-runner-slot-per-hook";
      const quickHookStarted = Promise.withResolvers<void>();
      const releaseQuickHook = Promise.withResolvers<void>();
      const releaseOtherHooks = Promise.withResolvers<void>();
      const hookFn = vi.fn(async ({ sequence }: { sequence: number }) => {
        if (sequence === 1) {
          quickHookStarted.resolve();
          await releaseQuickHook.promise;
          return;
        }
        await releaseOtherHooks.promise;
      });

      await enqueueHooks(namespace, 1, 17);

      const runner = createDurableHooksRunner({
        hooks: { onQueued: defineDurableHook(hookFn) },
        namespace,
        internalFragment,
        handlerTx,
      });
      const fullRun = await runner.processDue();
      assert(fullRun.claimedCount === 16);
      await quickHookStarted.promise;

      // The next claim waits for a slot, which the quick hook frees while the other 15 still run.
      const nextRunPromise = runner.processDue();
      releaseQuickHook.resolve();
      const nextRun = await nextRunPromise;
      assert(nextRun.claimedCount === 1);

      releaseOtherHooks.resolve();
      await Promise.all([fullRun.completion, nextRun.completion]);
      expect(hookFn).toHaveBeenCalledTimes(17);
    });

    it("leaves excess hooks pending until an active run completes", async () => {
      const namespace = "test-runner-backpressure";
      const activeHooksStarted = Promise.withResolvers<void>();
      const releaseActiveHooks = Promise.withResolvers<void>();
      let startedCount = 0;
      const hookFn = vi.fn(async () => {
        startedCount += 1;
        if (startedCount === 16) {
          activeHooksStarted.resolve();
        }
        await releaseActiveHooks.promise;
      });

      const runner = createDurableHooksRunner({
        hooks: { onQueued: defineDurableHook(hookFn) },
        namespace,
        internalFragment,
        handlerTx,
      });

      await enqueueHooks(namespace, 1, 1);
      const firstRun = await runner.processDue();
      assert(firstRun.claimedCount === 1);

      await enqueueHooks(namespace, 2, 17);
      const secondRun = await runner.processDue();
      assert(secondRun.claimedCount === 15);

      let thirdRunStarted = false;
      const thirdRunPromise = runner.processDue().then((run) => {
        thirdRunStarted = true;
        return run;
      });
      await activeHooksStarted.promise;
      await Promise.resolve();

      assert(!thirdRunStarted);
      const eventsWhileSaturated = await internalFragment.inContext(async function () {
        return await this.handlerTx()
          .withServiceCalls(
            () => [internalFragment.services.hookService.getHooksByNamespace(namespace)] as const,
          )
          .transform(({ serviceResult: [events] }) => events)
          .execute();
      });
      expect(eventsWhileSaturated.filter((event) => event.status === "processing")).toHaveLength(
        16,
      );
      expect(eventsWhileSaturated.filter((event) => event.status === "pending")).toHaveLength(1);

      releaseActiveHooks.resolve();
      const thirdRun = await thirdRunPromise;
      assert(thirdRun.claimedCount === 1);
      await Promise.all([firstRun.completion, secondRun.completion, thirdRun.completion]);
      expect(hookFn).toHaveBeenCalledTimes(17);
    });
  });
});
