import * as testWorker from "./vitest-env";

/** A Durable Object of the test worker, which Workers calls `alarm()` on. */
type AlarmObject = { alarm(...args: unknown[]): Promise<unknown> };

/*
 * Workers never run an object's alarm beside one already running: an alarm that comes due waits
 * for the handler to return. `runDurableObjectAlarm` from `cloudflare:test` calls `alarm()`
 * directly instead, beside any alarm Miniflare's scheduler is running, such as one an object sets
 * for itself as it wakes. Queueing each object's alarm calls gives tests the deployed behavior.
 */
const queued = Symbol("queued alarm");
const running = new WeakMap<AlarmObject, Promise<unknown>>();
for (const exported of Object.values(testWorker)) {
  const prototype: unknown = typeof exported === "function" ? exported.prototype : undefined;
  if (
    typeof prototype !== "object" ||
    prototype === null ||
    !("alarm" in prototype) ||
    typeof prototype.alarm !== "function" ||
    queued in prototype.alarm
  ) {
    continue;
  }
  const alarm = prototype.alarm as (...args: unknown[]) => Promise<unknown>;
  const queuedAlarm = function (this: AlarmObject, ...args: unknown[]) {
    const run = () => alarm.apply(this, args);
    const next = (running.get(this) ?? Promise.resolve()).then(run, run);
    running.set(this, next);
    return next;
  };
  Object.assign(prototype, { alarm: Object.assign(queuedAlarm, { [queued]: true }) });
}
