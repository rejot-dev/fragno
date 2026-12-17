import { afterEach, describe, expect, it, vi, assert } from "vitest";

import { DurableHooksLogger } from "../../hooks/durable-hooks-logger";
import {
  createDurableHooksProcessorGroupFromProcessors,
  type DurableHooksProcessor,
} from "../../hooks/durable-hooks-processor";
import { createDurableHooksDispatcherDurableObject } from "./dispatcher";

const completedRun = (count = 0) => ({
  claimedCount: count,
  claimLimitReached: false,
  attempts: [],
  nextDueAt: null,
  completion: Promise.resolve(count),
});

describe("createDurableHooksDispatcherDurableObject", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("should schedule an initial alarm during explicit initialization", async () => {
    const processDue = vi.fn().mockResolvedValue(completedRun());
    const getNextWakeAt = vi.fn().mockResolvedValue({ nextWakeAt: new Date(), complete: true });
    const drain = vi.fn().mockResolvedValue(undefined);
    const setAlarm = vi.fn().mockResolvedValue(undefined);

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt,
        drain,
        namespace: "test",
      }),
    });

    const handler = handlerFactory({ storage: { setAlarm } }, {});

    await handler.initialize?.();
    expect(setAlarm).toHaveBeenCalledTimes(1);
    expect(processDue).not.toHaveBeenCalled();
  });

  it("should reject initialization when the initial alarm cannot be scheduled", async () => {
    const scheduleFailure = new Error("initial alarm unavailable");
    const onProcessError = vi.fn().mockResolvedValue(undefined);
    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue: vi.fn().mockResolvedValue(completedRun()),
        getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: new Date(), complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
      onProcessError,
    });
    const handler = handlerFactory(
      { storage: { setAlarm: vi.fn().mockRejectedValue(scheduleFailure) } },
      {},
    );

    await expect(handler.initialize?.()).rejects.toBe(scheduleFailure);
    expect(onProcessError).toHaveBeenCalledWith(scheduleFailure);
  });

  it("should expose hook draining to in-memory runtimes", async () => {
    const drain = vi.fn().mockResolvedValue(undefined);
    const setBackgroundDrain = vi.fn();
    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue: vi.fn().mockResolvedValue(completedRun()),
        getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true }),
        drain,
        namespace: "test",
      }),
    });

    const handler = handlerFactory(
      { storage: { setAlarm: vi.fn().mockResolvedValue(undefined) }, setBackgroundDrain },
      {},
    );

    expect(setBackgroundDrain).toHaveBeenCalledTimes(1);
    const [backgroundDrain] = setBackgroundDrain.mock.calls[0] as [() => Promise<void>];
    await backgroundDrain();
    await handler.drain?.();

    expect(drain).toHaveBeenCalledTimes(2);
  });

  it("should leave the alarm unchanged when no pending hooks exist", async () => {
    const processDue = vi.fn().mockResolvedValue(completedRun());
    const getNextWakeAt = vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true });
    const drain = vi.fn().mockResolvedValue(undefined);
    const setAlarm = vi.fn().mockResolvedValue(undefined);

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt,
        drain,
        namespace: "test",
      }),
    });

    const handler = handlerFactory({ storage: { setAlarm } }, {});

    await handler.initialize?.();
    expect(getNextWakeAt).toHaveBeenCalledTimes(1);

    await handler.alarm?.();

    expect(processDue).toHaveBeenCalledTimes(1);
    expect(setAlarm).not.toHaveBeenCalled();
  });

  it("should resolve notify only after alarm scheduling completes", async () => {
    const processDue = vi.fn().mockResolvedValue(completedRun());
    const getNextWakeAt = vi
      .fn()
      .mockResolvedValue({ nextWakeAt: new Date("2024-01-01T00:00:00Z"), complete: true });
    const drain = vi.fn().mockResolvedValue(undefined);
    const notifyAlarmScheduling = Promise.withResolvers<void>();
    const setAlarm = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(async () => await notifyAlarmScheduling.promise);

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt,
        drain,
        namespace: "test",
      }),
    });

    const handler = handlerFactory({ storage: { setAlarm } }, {});
    await handler.initialize?.();
    expect(setAlarm).toHaveBeenCalledTimes(1);

    const notification = handler.notify?.({ source: "request", dueAt: null });
    assert(notification);
    let notificationCompleted = false;
    const notificationCompletion = notification.then(() => {
      notificationCompleted = true;
    });

    await vi.waitFor(() => expect(setAlarm).toHaveBeenCalledTimes(2));
    assert(!notificationCompleted);
    expect(processDue).not.toHaveBeenCalled();

    notifyAlarmScheduling.resolve();
    await notificationCompletion;
    assert(notificationCompleted);
  });

  it("should not postpone an existing due alarm", async () => {
    vi.useFakeTimers();
    const now = new Date("2024-01-01T00:00:00Z");
    vi.setSystemTime(now);

    const processDue = vi.fn().mockResolvedValue(completedRun());
    const getNextWakeAt = vi
      .fn()
      .mockResolvedValue({ nextWakeAt: new Date(now.getTime() + 60000), complete: true });
    const drain = vi.fn().mockResolvedValue(undefined);
    const getAlarm = vi.fn().mockResolvedValue(now.getTime() - 1);
    const setAlarm = vi.fn().mockResolvedValue(undefined);

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt,
        drain,
        namespace: "test",
      }),
    });

    const handler = handlerFactory({ storage: { getAlarm, setAlarm } }, {});

    await handler.initialize?.();
    expect(getAlarm).toHaveBeenCalledTimes(1);
    expect(setAlarm).not.toHaveBeenCalled();
  });

  it("should replace and report a lost alarm without claiming it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2024-01-01T00:00:00Z");
    vi.setSystemTime(now);
    // Scheduled by other work sharing the object's alarm, before the dispatcher existed.
    const lostAlarmAt = now.getTime() - 10 * 60_000;
    let alarmTimestamp: number | null = lostAlarmAt;
    let nextWakeAt: Date | null = now;
    const setAlarm = vi.fn(async (timestamp: number | Date) => {
      alarmTimestamp = timestamp instanceof Date ? timestamp.getTime() : timestamp;
    });
    const deleteAlarm = vi.fn(async () => {
      alarmTimestamp = null;
    });
    const onLostAlarm = vi.fn();

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue: vi.fn().mockResolvedValue(completedRun()),
        getNextWakeAt: async () => ({ nextWakeAt, complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
      onLostAlarm,
    });
    const handler = handlerFactory(
      { storage: { getAlarm: async () => alarmTimestamp, setAlarm, deleteAlarm } },
      {},
    );

    await handler.notify?.({ source: "request", dueAt: null });

    assert(alarmTimestamp === now.getTime());
    expect(onLostAlarm).toHaveBeenCalledExactlyOnceWith({ scheduledAt: new Date(lostAlarmAt) });

    // Processing the hooks leaves none, which the next notification reads.
    nextWakeAt = null;
    await handler.drain?.();
    await handler.notify?.({ source: "request", dueAt: null });

    expect(deleteAlarm).not.toHaveBeenCalled();
    assert(alarmTimestamp === now.getTime());
  });

  it("should answer notifications from the schedule it read until hooks are processed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2024-01-01T00:00:00Z").getTime();
    vi.setSystemTime(now);
    const getNextWakeAt = vi.fn(async () => ({
      nextWakeAt: new Date(now + 60_000),
      complete: true,
    }));
    let alarmTimestamp: number | null = null;
    const setAlarm = vi.fn(async (timestamp: number | Date) => {
      alarmTimestamp = timestamp instanceof Date ? timestamp.getTime() : timestamp;
    });
    const deleteAlarm = async () => {
      alarmTimestamp = null;
    };

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue: vi.fn().mockResolvedValue(completedRun()),
        getNextWakeAt,
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    });
    const handler = handlerFactory(
      { storage: { getAlarm: async () => alarmTimestamp, setAlarm, deleteAlarm } },
      {},
    );

    await handler.initialize?.();
    await handler.notify?.({ source: "request", dueAt: null });
    expect(setAlarm).toHaveBeenCalledOnce();

    await handler.notify?.({ source: "request", dueAt: new Date(now + 10_000) });
    assert(alarmTimestamp === now + 10_000);

    // Cloudflare dropped the alarm; the next request restores it from the schedule.
    await deleteAlarm();
    await handler.notify?.({ source: "request", dueAt: null });
    assert(alarmTimestamp === now + 10_000);
    expect(getNextWakeAt).toHaveBeenCalledOnce();

    await handler.alarm?.();
    expect(getNextWakeAt).toHaveBeenCalledTimes(2);
  });

  it("should read again after a fragment failed its read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2024-01-01T00:00:00Z").getTime();
    vi.setSystemTime(now);
    const pendingRead = vi
      .fn()
      .mockRejectedValueOnce(new Error("read failed"))
      .mockResolvedValue({ nextWakeAt: new Date(now + 60_000), complete: true });
    const fragment = (
      namespace: string,
      getNextWakeAt: DurableHooksProcessor["getNextWakeAt"],
    ) => ({
      processDue: vi.fn().mockResolvedValue(completedRun()),
      getNextWakeAt,
      drain: vi.fn().mockResolvedValue(undefined),
      namespace,
    });
    let alarmTimestamp: number | null = null;

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () =>
        createDurableHooksProcessorGroupFromProcessors([
          fragment("idle", async () => ({ nextWakeAt: null, complete: true })),
          fragment("pending", pendingRead),
        ]),
    });
    const handler = handlerFactory(
      {
        storage: {
          getAlarm: async () => alarmTimestamp,
          setAlarm: async (timestamp: number | Date) => {
            alarmTimestamp = timestamp instanceof Date ? timestamp.getTime() : timestamp;
          },
          deleteAlarm: async () => {
            alarmTimestamp = null;
          },
        },
      },
      {},
    );

    await handler.initialize?.();
    assert(alarmTimestamp === null);

    await handler.notify?.({ source: "request", dueAt: null });
    assert(alarmTimestamp === now + 60_000);

    // The complete read is the schedule now.
    await handler.notify?.({ source: "request", dueAt: null });
    expect(pendingRead).toHaveBeenCalledTimes(2);
  });

  it("should wake a hook announced during a refresh whose read a fragment failed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2024-01-01T00:00:00Z").getTime();
    vi.setSystemTime(now);
    const dueAt = new Date(now + 60_000);
    const pendingRead = vi
      .fn()
      .mockResolvedValueOnce({ nextWakeAt: null, complete: true })
      .mockRejectedValueOnce(new Error("read failed"))
      .mockResolvedValue({ nextWakeAt: dueAt, complete: true });
    const fragment = (
      namespace: string,
      getNextWakeAt: DurableHooksProcessor["getNextWakeAt"],
    ) => ({
      processDue: vi.fn().mockResolvedValue(completedRun()),
      getNextWakeAt,
      drain: vi.fn().mockResolvedValue(undefined),
      namespace,
    });
    let alarmTimestamp: number | null = null;

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () =>
        createDurableHooksProcessorGroupFromProcessors([
          fragment("idle", async () => ({ nextWakeAt: null, complete: true })),
          fragment("pending", pendingRead),
        ]),
    });
    const handler = handlerFactory(
      {
        storage: {
          getAlarm: async () => alarmTimestamp,
          setAlarm: async (timestamp: number | Date) => {
            alarmTimestamp = timestamp instanceof Date ? timestamp.getTime() : timestamp;
          },
          deleteAlarm: async () => {
            alarmTimestamp = null;
          },
        },
      },
      {},
    );
    await handler.initialize?.();
    assert(alarmTimestamp === null);

    // The hook's own announcement waits for the refresh a request started, and reads again.
    await Promise.all([
      handler.notify?.({ source: "request", dueAt: null }),
      handler.notify?.({ source: "request", dueAt }),
    ]);
    expect(pendingRead).toHaveBeenCalledTimes(2);
    assert(alarmTimestamp === dueAt.getTime());

    // The failed read left the schedule unknown, so the next request reads again.
    await handler.notify?.({ source: "request", dueAt: null });
    expect(pendingRead).toHaveBeenCalledTimes(3);
  });

  it("should not keep a schedule it read while hooks were processed", async () => {
    const reads: PromiseWithResolvers<Date | null>[] = [];
    const getNextWakeAt = vi.fn(async () => {
      const read = Promise.withResolvers<Date | null>();
      reads.push(read);
      return { nextWakeAt: await read.promise, complete: true };
    });

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue: vi.fn().mockResolvedValue(completedRun()),
        getNextWakeAt,
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    });
    const handler = handlerFactory(
      { storage: { getAlarm: async () => null, setAlarm: vi.fn(), deleteAlarm: vi.fn() } },
      {},
    );

    const notification = handler.notify?.({ source: "request", dueAt: null });
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    // The drain schedules a retry the read did not see.
    await handler.drain?.();
    reads[0].resolve(null);
    await notification;

    const nextNotification = handler.notify?.({ source: "request", dueAt: null });
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    reads[1].resolve(null);
    await nextNotification;
  });

  it("should keep an alarm held back by its running alarm handler", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = new Date("2024-01-01T00:00:00Z");
    vi.setSystemTime(start);
    const completion = Promise.withResolvers<number>();
    const processDue = vi.fn().mockResolvedValue(completedRun()).mockResolvedValueOnce({
      claimedCount: 1,
      claimLimitReached: false,
      attempts: [],
      nextDueAt: null,
      completion: completion.promise,
    });
    let nextWakeAt: Date | null = null;
    // An outbox retry the host scheduled before handing its alarm to the dispatcher.
    const retryAt = start.getTime() + 30_000;
    let alarmTimestamp: number | null = retryAt;
    const setAlarm = vi.fn(async (timestamp: number | Date) => {
      alarmTimestamp = timestamp instanceof Date ? timestamp.getTime() : timestamp;
    });
    const deleteAlarm = vi.fn(async () => {
      alarmTimestamp = null;
    });
    const onLostAlarm = vi.fn();

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt: async () => ({ nextWakeAt, complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
      onLostAlarm,
    });
    const handler = handlerFactory(
      { storage: { getAlarm: async () => alarmTimestamp, setAlarm, deleteAlarm } },
      {},
    );

    const alarm = handler.alarm?.();
    assert(alarm);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledOnce());

    // A request queues a hook while the alarm's hooks still run, long after the retry was due.
    vi.setSystemTime(start.getTime() + 10 * 60_000);
    nextWakeAt = new Date();
    await handler.notify?.({ source: "request", dueAt: null });

    expect(setAlarm).not.toHaveBeenCalled();
    expect(onLostAlarm).not.toHaveBeenCalled();

    nextWakeAt = null;
    completion.resolve(1);
    await alarm;

    expect(deleteAlarm).not.toHaveBeenCalled();
    assert(alarmTimestamp === retryAt);
  });

  it("should claim hooks notified during an alarm while earlier hooks still run", async () => {
    const slowCompletion = Promise.withResolvers<number>();
    const processDue = vi
      .fn()
      .mockResolvedValue(completedRun())
      .mockResolvedValueOnce({
        claimedCount: 1,
        claimLimitReached: false,
        attempts: [],
        nextDueAt: null,
        completion: slowCompletion.promise,
      })
      .mockResolvedValueOnce(completedRun(1));
    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    });
    const handler = handlerFactory(
      { storage: { setAlarm: vi.fn().mockResolvedValue(undefined) } },
      {},
    );
    await handler.initialize?.();

    let alarmCompleted = false;
    const alarm = handler.alarm?.().then(() => {
      alarmCompleted = true;
    });
    assert(alarm);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(1));

    await handler.notify?.({ source: "hook", dueAt: null });
    await vi.waitFor(() => expect(processDue.mock.calls.length).toBeGreaterThanOrEqual(2));
    assert(!alarmCompleted);

    slowCompletion.resolve(1);
    await alarm;
  });

  it("should leave alarm scheduling for work notified during an alarm to that alarm", async () => {
    const slowCompletion = Promise.withResolvers<number>();
    const processDue = vi.fn().mockResolvedValue(completedRun()).mockResolvedValueOnce({
      claimedCount: 1,
      claimLimitReached: false,
      attempts: [],
      nextDueAt: null,
      completion: slowCompletion.promise,
    });
    // The notified hook is due later, so the alarm cannot claim it and must schedule it.
    const laterWakeAt = new Date(Date.now() + 60_000);
    const getNextWakeAt = vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true });
    const setAlarm = vi.fn().mockResolvedValue(undefined);
    const handler = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt,
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    })({ storage: { getAlarm: vi.fn().mockResolvedValue(null), setAlarm } }, {});
    await handler.initialize?.();

    const alarm = handler.alarm?.();
    assert(alarm);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(1));
    getNextWakeAt.mockResolvedValue({ nextWakeAt: laterWakeAt, complete: true });
    await handler.notify?.({ source: "hook", dueAt: laterWakeAt });
    expect(getNextWakeAt).toHaveBeenCalledTimes(1);

    slowCompletion.resolve(1);
    await alarm;
    expect(setAlarm).toHaveBeenCalledWith(laterWakeAt);
  });

  it.each([
    { claimLimitReached: false, claims: 1 },
    { claimLimitReached: true, claims: 2 },
  ])(
    "should claim again after a hook finishes only if its claim left no capacity (%o)",
    async ({ claimLimitReached, claims }) => {
      const completion = Promise.withResolvers<number>();
      const processDue = vi
        .fn()
        .mockResolvedValue(completedRun())
        .mockResolvedValueOnce({
          claimedCount: 1,
          claimLimitReached,
          attempts: [completion.promise.then(() => null)],
          nextDueAt: null,
          completion: completion.promise,
        });
      const handler = createDurableHooksDispatcherDurableObject({
        createProcessor: () => ({
          processDue,
          getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true }),
          drain: vi.fn().mockResolvedValue(undefined),
          namespace: "test",
        }),
      })({ storage: { setAlarm: vi.fn().mockResolvedValue(undefined) } }, {});

      const alarm = handler.alarm?.();
      assert(alarm);
      await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(1));
      completion.resolve(1);
      await alarm;

      expect(processDue).toHaveBeenCalledTimes(claims);
    },
  );

  it("should claim again as soon as one hook of a full claim finishes, while the rest run", async () => {
    const firstAttempt = Promise.withResolvers<Date | null>();
    const hanging = Promise.withResolvers<Date | null>();
    const completion = Promise.withResolvers<number>();
    const processDue = vi
      .fn()
      .mockResolvedValue(completedRun())
      .mockResolvedValueOnce({
        claimedCount: 16,
        claimLimitReached: true,
        attempts: [firstAttempt.promise, ...Array.from({ length: 15 }, () => hanging.promise)],
        nextDueAt: null,
        completion: completion.promise,
      });
    const handler = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    })({ storage: { setAlarm: vi.fn().mockResolvedValue(undefined) } }, {});

    const alarm = handler.alarm?.();
    assert(alarm);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(1));
    firstAttempt.resolve(null);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(2));

    hanging.resolve(null);
    completion.resolve(16);
    await alarm;
  });

  it("should claim a hook that an attempt deferred while another claimed with it runs", async () => {
    const deferred = Promise.withResolvers<Date | null>();
    const hanging = Promise.withResolvers<Date | null>();
    const completion = Promise.withResolvers<number>();
    const processDue = vi
      .fn()
      .mockResolvedValue(completedRun())
      .mockResolvedValueOnce({
        claimedCount: 2,
        claimLimitReached: false,
        attempts: [deferred.promise, hanging.promise],
        nextDueAt: null,
        completion: completion.promise,
      });
    const handler = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    })({ storage: { setAlarm: vi.fn().mockResolvedValue(undefined) } }, {});

    const alarm = handler.alarm?.();
    assert(alarm);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(1));
    // The hook went back to pending, due at once, and nothing announces it.
    deferred.resolve(new Date());
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(2));

    hanging.resolve(null);
    completion.resolve(2);
    await alarm;
  });

  it("should stop waking for due hooks once its alarm stops claiming", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const hanging = Promise.withResolvers<Date | null>();
    const completion = Promise.withResolvers<number>();
    const processDue = vi
      .fn()
      .mockResolvedValue(completedRun())
      .mockResolvedValueOnce({
        claimedCount: 1,
        claimLimitReached: false,
        attempts: [hanging.promise],
        // Due just before the alarm stops claiming.
        nextDueAt: new Date(Date.now() + 29_999),
        completion: completion.promise,
      });
    const handler = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    })({ storage: { setAlarm: vi.fn().mockResolvedValue(undefined) } }, {});

    const alarm = handler.alarm?.();
    assert(alarm);
    await vi.advanceTimersByTimeAsync(0);
    expect(processDue).toHaveBeenCalledTimes(1);
    // The wake fires late, once the alarm stopped claiming.
    vi.setSystemTime(Date.now() + 1_000);
    await vi.advanceTimersByTimeAsync(29_999);
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    await vi.advanceTimersByTimeAsync(40);

    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(processDue).toHaveBeenCalledTimes(1);
    hanging.resolve(null);
    completion.resolve(1);
    await alarm;
  });

  it("should claim a hook that falls due while the claimed hooks run", async () => {
    const completion = Promise.withResolvers<number>();
    const processDue = vi
      .fn()
      .mockResolvedValue(completedRun())
      .mockResolvedValueOnce({
        claimedCount: 1,
        claimLimitReached: false,
        attempts: [completion.promise.then(() => null)],
        nextDueAt: new Date(Date.now() + 20),
        completion: completion.promise,
      });
    const handler = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    })({ storage: { setAlarm: vi.fn().mockResolvedValue(undefined) } }, {});

    const alarm = handler.alarm?.();
    assert(alarm);
    // No notification announces it: it was queued before the alarm, to fall due later.
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(2));

    completion.resolve(1);
    await alarm;
  });

  it("should claim again when any hook finishes while capacity is exhausted", async () => {
    const partialCompletion = Promise.withResolvers<number>();
    const fillingCompletion = Promise.withResolvers<number>();
    const processDue = vi
      .fn()
      .mockResolvedValue(completedRun())
      .mockResolvedValueOnce({
        claimedCount: 1,
        claimLimitReached: false,
        attempts: [partialCompletion.promise.then(() => null)],
        nextDueAt: null,
        completion: partialCompletion.promise,
      })
      .mockResolvedValueOnce({
        claimedCount: 15,
        claimLimitReached: true,
        attempts: Array.from({ length: 15 }, () => fillingCompletion.promise.then(() => null)),
        nextDueAt: null,
        completion: fillingCompletion.promise,
      });
    const handler = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    })({ storage: { setAlarm: vi.fn().mockResolvedValue(undefined) } }, {});

    const alarm = handler.alarm?.();
    assert(alarm);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(1));
    await handler.notify?.({ source: "hook", dueAt: null });
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(2));

    // The hook that frees a slot was not the one whose claim ran out of capacity.
    partialCompletion.resolve(1);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(3));

    fillingCompletion.resolve(15);
    await alarm;
  });

  it("should wake for a hook announced during an alarm even when the final read fails", async () => {
    const slowCompletion = Promise.withResolvers<number>();
    const processDue = vi.fn().mockResolvedValue(completedRun()).mockResolvedValueOnce({
      claimedCount: 1,
      claimLimitReached: false,
      attempts: [],
      nextDueAt: null,
      completion: slowCompletion.promise,
    });
    const laterDueAt = new Date(Date.now() + 60_000);
    // A fragment fails its read once the alarm's hooks are done.
    const getNextWakeAt = vi.fn().mockResolvedValue({ nextWakeAt: null, complete: false });
    let alarmTimestamp: number | null = null;
    const setAlarm = vi.fn(async (timestamp: number | Date) => {
      alarmTimestamp = timestamp instanceof Date ? timestamp.getTime() : timestamp;
    });
    const handler = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt,
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    })({ storage: { getAlarm: async () => alarmTimestamp, setAlarm } }, {});

    const alarm = handler.alarm?.();
    assert(alarm);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(1));
    await handler.notify?.({ source: "request", dueAt: laterDueAt });
    slowCompletion.resolve(1);
    await alarm;

    assert(alarmTimestamp === laterDueAt.getTime());
  });

  it("should keep another owner's alarm it replaced for a hook that was already processed", async () => {
    const slowCompletion = Promise.withResolvers<number>();
    const processDue = vi.fn().mockResolvedValue(completedRun()).mockResolvedValueOnce({
      claimedCount: 1,
      claimLimitReached: false,
      attempts: [],
      nextDueAt: null,
      completion: slowCompletion.promise,
    });
    // An outbox retry, due in a minute, holds the object's alarm.
    const outboxRetryAt = Date.now() + 60_000;
    let alarmTimestamp: number | null = outboxRetryAt;
    const setAlarm = vi.fn(async (timestamp: number | Date) => {
      alarmTimestamp = timestamp instanceof Date ? timestamp.getTime() : timestamp;
    });
    const deleteAlarm = vi.fn(async () => {
      alarmTimestamp = null;
    });
    const handler = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        // The announced hook was claimed during the alarm, so none is left.
        getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    })({ storage: { getAlarm: async () => alarmTimestamp, setAlarm, deleteAlarm } }, {});

    const alarm = handler.alarm?.();
    assert(alarm);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(1));
    await handler.notify?.({ source: "request", dueAt: new Date() });
    slowCompletion.resolve(1);
    await alarm;

    assert(alarmTimestamp === outboxRetryAt);
  });

  it("should stop claiming for notifications once the alarm's claim window closed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2024-01-01T00:00:00Z"));
    const slowCompletion = Promise.withResolvers<number>();
    const processDue = vi.fn().mockResolvedValue(completedRun()).mockResolvedValueOnce({
      claimedCount: 1,
      claimLimitReached: false,
      attempts: [],
      nextDueAt: null,
      completion: slowCompletion.promise,
    });
    const handler = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    })({ storage: { setAlarm: vi.fn().mockResolvedValue(undefined) } }, {});

    const alarm = handler.alarm?.();
    assert(alarm);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(1));
    vi.setSystemTime(new Date("2024-01-01T00:01:00Z"));
    for (let notification = 0; notification < 3; notification += 1) {
      await handler.notify?.({ source: "hook", dueAt: new Date() });
    }
    slowCompletion.resolve(1);
    await alarm;

    expect(processDue).toHaveBeenCalledTimes(1);
  });

  it("should delete the processing-timeout alarm after the last hook completes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-01T00:00:00Z"));
    const completion = Promise.withResolvers<number>();
    const wakeAt = new Date("2024-01-01T00:10:00Z");
    const processDue = vi.fn().mockResolvedValue(completedRun()).mockResolvedValueOnce({
      claimedCount: 1,
      claimLimitReached: false,
      attempts: [],
      nextDueAt: null,
      completion: completion.promise,
    });
    const getNextWakeAt = vi
      .fn()
      .mockResolvedValueOnce({ nextWakeAt: wakeAt, complete: true })
      .mockResolvedValueOnce({ nextWakeAt: null, complete: true });
    const drain = vi.fn().mockResolvedValue(undefined);
    let alarmTimestamp: number | null = null;
    const getAlarm = vi.fn(async () => alarmTimestamp);
    const setAlarm = vi.fn(async (timestamp: number | Date) => {
      alarmTimestamp = timestamp instanceof Date ? timestamp.getTime() : timestamp;
    });
    const deleteAlarm = vi.fn(async () => {
      alarmTimestamp = null;
    });

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt,
        drain,
        namespace: "test",
      }),
    });
    const handler = handlerFactory({ storage: { getAlarm, setAlarm, deleteAlarm } }, {});
    await handler.initialize?.();
    assert(alarmTimestamp === wakeAt.getTime());

    const alarm = handler.alarm?.();
    assert(alarm);
    await vi.waitFor(() => expect(processDue).toHaveBeenCalledTimes(1));
    assert(alarmTimestamp === wakeAt.getTime());

    completion.resolve(1);
    await alarm;

    expect(deleteAlarm).toHaveBeenCalledTimes(1);
    assert(alarmTimestamp === null);
  });

  it("should not delete an alarm that was not scheduled by the hook dispatcher", async () => {
    const existingAlarm = new Date("2024-01-01T00:10:00Z").getTime();
    const deleteAlarm = vi.fn().mockResolvedValue(undefined);
    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue: vi.fn().mockResolvedValue(completedRun()),
        getNextWakeAt: vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true }),
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
    });

    const handler = handlerFactory(
      {
        storage: {
          getAlarm: vi.fn().mockResolvedValue(existingAlarm),
          setAlarm: vi.fn().mockResolvedValue(undefined),
          deleteAlarm,
        },
      },
      {},
    );
    await handler.initialize?.();

    expect(deleteAlarm).not.toHaveBeenCalled();
  });

  it("should schedule alarm using max(nextWakeAt, now)", async () => {
    vi.useFakeTimers();
    const now = new Date("2024-01-01T00:00:00Z");
    vi.setSystemTime(now);

    const processDue = vi.fn().mockResolvedValue(completedRun());
    const getNextWakeAt = vi
      .fn()
      .mockResolvedValue({ nextWakeAt: new Date(now.getTime() - 10000), complete: true });
    const drain = vi.fn().mockResolvedValue(undefined);
    const setAlarm = vi.fn().mockResolvedValue(undefined);

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt,
        drain,
        namespace: "test",
      }),
    });

    const handler = handlerFactory({ storage: { setAlarm } }, {});

    await handler.initialize?.();
    expect(setAlarm).toHaveBeenCalledTimes(1);

    await handler.alarm?.();

    expect(setAlarm.mock.calls.length).toBeGreaterThanOrEqual(1);
    for (const [scheduledAt] of setAlarm.mock.calls) {
      expect(scheduledAt.getTime()).toBeGreaterThanOrEqual(now.getTime());
    }
    vi.useRealTimers();
  });

  it("should await async process error reporting before completing the alarm", async () => {
    const processFailure = new Error("process failed");
    const errorReporting = Promise.withResolvers<void>();
    const processDue = vi.fn().mockRejectedValue(processFailure);
    const getNextWakeAt = vi.fn().mockResolvedValue({ nextWakeAt: null, complete: true });
    const onProcessError = vi.fn(async () => await errorReporting.promise);

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt,
        drain: vi.fn().mockResolvedValue(undefined),
        namespace: "test",
      }),
      onProcessError,
    });

    const handler = handlerFactory(
      { storage: { setAlarm: vi.fn().mockResolvedValue(undefined) } },
      {},
    );
    await handler.initialize?.();

    let alarmCompleted = false;
    const alarm = handler.alarm?.().then(() => {
      alarmCompleted = true;
    });
    assert(alarm);
    await vi.waitFor(() => expect(onProcessError).toHaveBeenCalledWith(processFailure));
    assert(!alarmCompleted);

    errorReporting.resolve();
    await alarm;
    assert(alarmCompleted);
  });

  it("should recover alarm processing when async onProcessError rejects", async () => {
    const processFailure = new Error("process failed");
    const processDue = vi
      .fn()
      .mockRejectedValueOnce(processFailure)
      .mockResolvedValueOnce(completedRun());
    const getNextWakeAt = vi
      .fn()
      .mockResolvedValue({ nextWakeAt: new Date("2024-01-01T00:00:00Z"), complete: true });
    const drain = vi.fn().mockResolvedValue(undefined);
    const setAlarm = vi.fn().mockResolvedValue(undefined);
    const onProcessError = vi.fn(async () => {
      throw new Error("callback failed");
    });
    const errorSpy = vi.spyOn(DurableHooksLogger, "error").mockImplementation(() => {});

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt,
        drain,
        namespace: "test",
      }),
      onProcessError,
    });

    const handler = handlerFactory({ storage: { setAlarm } }, {});
    await handler.initialize?.();

    await handler.alarm?.();
    await handler.alarm?.();
    await Promise.resolve();

    expect(processDue).toHaveBeenCalledTimes(2);
    expect(onProcessError).toHaveBeenCalledWith(processFailure);
    assert(
      errorSpy.mock.calls.some(
        ([message]) => message === "Durable hooks dispatcher onProcessError callback failed",
      ),
    );
  });

  it("should reject notify when alarm scheduling fails", async () => {
    const scheduleFailure = new Error("schedule failed");
    const processDue = vi.fn().mockResolvedValue(completedRun());
    const getNextWakeAt = vi
      .fn()
      .mockResolvedValue({ nextWakeAt: new Date("2024-01-01T00:00:00Z"), complete: true });
    const drain = vi.fn().mockResolvedValue(undefined);
    const setAlarm = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(scheduleFailure);
    const onProcessError = vi.fn(async () => {
      throw new Error("callback failed");
    });
    const errorSpy = vi.spyOn(DurableHooksLogger, "error").mockImplementation(() => {});

    const handlerFactory = createDurableHooksDispatcherDurableObject({
      createProcessor: () => ({
        processDue,
        getNextWakeAt,
        drain,
        namespace: "test",
      }),
      onProcessError,
    });

    const handler = handlerFactory({ storage: { setAlarm } }, {});
    await handler.initialize?.();

    await expect(handler.notify?.({ source: "request", dueAt: null })).rejects.toBe(
      scheduleFailure,
    );

    expect(onProcessError).toHaveBeenCalledWith(scheduleFailure);
    assert(
      errorSpy.mock.calls.some(
        ([message]) => message === "Durable hooks dispatcher onProcessError callback failed",
      ),
    );
  });
});
