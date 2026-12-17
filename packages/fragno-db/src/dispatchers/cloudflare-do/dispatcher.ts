import { DurableHooksLogger } from "../../hooks/durable-hooks-logger";
import type {
  DurableHooksErrorObserver,
  DurableHooksProcessor,
} from "../../hooks/durable-hooks-processor";
import type { HookNotifyContext, HookNotifySource } from "../../hooks/hooks";

/**
 * Cloudflare retries a failing alarm for about two and a half minutes. An alarm still reported this
 * long after its time is not going to fire, and keeping it would leave every hook of its object
 * pending, as an alarm that ran out of retries once did.
 */
const LOST_ALARM_AGE_MS = 5 * 60_000;

/**
 * An alarm the Durable Object still reported long after its time, which the dispatcher replaced. The
 * object has one alarm, so a lost alarm stalls every fragment whose hooks it hosts.
 */
export type DurableHooksLostAlarm = {
  /** When the lost alarm was due. */
  scheduledAt: Date;
};

type AlarmStorage = {
  getAlarm?: () => Promise<number | null>;
  setAlarm?: (timestamp: number | Date) => Promise<void>;
  deleteAlarm?: () => Promise<void>;
};

export type DurableHooksDispatcherDurableObjectState = {
  readonly storage: AlarmStorage;
  /** Allows in-memory runtimes to drain hook work that intentionally outlives an alarm. */
  setBackgroundDrain?: (drain: (() => Promise<void>) | null) => void;
};

export type DurableHooksDispatcherDurableObjectHandler = {
  fetch?: (request: Request) => Promise<Response>;
  /** Reconciles the initial durable hook alarm before the hosted runtime is exposed. */
  initialize?: () => Promise<void>;
  /**
   * Resolves once newly committed work is sure to run: the alarm has been reconciled for it, or a
   * running alarm will claim it or reconcile the alarm for it when it finishes.
   */
  notify?: (context: HookNotifyContext) => Promise<void>;
  /** Owns claimed durable hook processing and follow-up alarm reconciliation. */
  alarm?: () => Promise<void>;
  drain?: () => Promise<void>;
};

export type DurableHooksDispatcherDurableObjectFactory<TEnv = unknown> = (
  state: DurableHooksDispatcherDurableObjectState,
  env: TEnv,
) => DurableHooksDispatcherDurableObjectHandler;

export type DurableHooksDispatcherDurableObjectOptions<TEnv = unknown> = {
  createProcessor: (context: {
    state: DurableHooksDispatcherDurableObjectState;
    env: TEnv;
  }) => DurableHooksProcessor;
  onProcessError?: DurableHooksErrorObserver;
  /** Called after the dispatcher replaced an alarm that never fired. */
  onLostAlarm?: (alarm: DurableHooksLostAlarm) => void;
};

/**
 * How long one alarm keeps claiming hooks that become due while it runs. Past it, the alarm only
 * waits for its claimed hooks, and the follow-up alarm claims the rest, so a steady stream of work
 * cannot hold one alarm open indefinitely.
 */
const ALARM_CLAIM_WINDOW_MS = 30_000;

export function createDurableHooksDispatcherDurableObject<TEnv>(
  options: DurableHooksDispatcherDurableObjectOptions<TEnv>,
): DurableHooksDispatcherDurableObjectFactory<TEnv> {
  return (state, env) => {
    const processor = options.createProcessor({ state, env });
    const onProcessError =
      options.onProcessError ??
      ((error: unknown) => {
        DurableHooksLogger.error("Durable hooks dispatcher error", {
          namespace: processor.namespace,
          fields: { error: DurableHooksLogger.toErrorMessage(error) },
        });
      });
    const reportProcessError = async (error: unknown): Promise<void> => {
      try {
        await onProcessError(error);
      } catch (callbackError) {
        DurableHooksLogger.error("Durable hooks dispatcher onProcessError callback failed", {
          namespace: processor.namespace,
          fields: { error: DurableHooksLogger.toErrorMessage(callbackError) },
        });
      }
    };
    const reportLostAlarm = (scheduledAt: Date) => {
      DurableHooksLogger.warn("Durable hooks replaced a lost alarm", {
        namespace: processor.namespace,
        fields: { scheduledAt: scheduledAt.toISOString() },
      });
      try {
        options.onLostAlarm?.({ scheduledAt });
      } catch (callbackError) {
        DurableHooksLogger.error("Durable hooks dispatcher onLostAlarm callback failed", {
          namespace: processor.namespace,
          fields: { error: DurableHooksLogger.toErrorMessage(callbackError) },
        });
      }
    };
    const rawGetAlarm = state.storage.getAlarm;
    const rawSetAlarm = state.storage.setAlarm;
    const rawDeleteAlarm = state.storage.deleteAlarm;

    if (!rawSetAlarm) {
      throw new Error(
        "Durable hooks dispatcher requires state.storage.setAlarm to schedule alarms.",
      );
    }
    const getAlarm = rawGetAlarm?.bind(state.storage);
    const setAlarm = rawSetAlarm.bind(state.storage);
    const deleteAlarm = rawDeleteAlarm?.bind(state.storage);

    let processing: Promise<void> | undefined;
    let claimRequested = false;
    // Until when the running alarm claims hooks that become due; see ALARM_CLAIM_WINDOW_MS.
    let claimingUntil = 0;
    // Wakes the running alarm's loop, which then waits on a fresh signal; one signal at a time, so
    // notifications leave nothing attached to the hooks still running.
    let wakeProcessing: (() => void) | undefined;
    // The earliest due time announced while hooks were processed, which the alarm schedules by
    // when it finishes, even if its own read of the hooks fails.
    let announcedWhileProcessing: number | null = null;
    let alarmRefreshQueued = false;
    // The earliest due time announced by notifications that waited for a running refresh.
    let queuedDueAt: number | null = null;
    let alarmRefreshPromise: Promise<void> | undefined;
    let latestAlarmRefreshSource: HookNotifySource = "request";
    // When the next hook is due: read from the database, then moved earlier by each hook announced
    // since. Notifications compare the alarm against it instead of reading the hooks every request.
    // Processing changes hooks in ways only the database knows, so processing forgets it.
    let hookSchedule: { known: false } | { known: true; nextWakeAt: number | null } = {
      known: false,
    };
    // Counts processing starts and ends, so a read that overlapped one does not store what it read.
    let hookScheduleGeneration = 0;
    const forgetHookSchedule = () => {
      hookScheduleGeneration += 1;
      hookSchedule = { known: false };
    };
    let scheduledHookAlarm: number | null = null;
    // The earliest alarm of other work, such as an outbox retry, that a hook alarm replaced. The
    // object has one alarm, so the dispatcher sets it back whenever it would otherwise move the
    // alarm past it or delete it, until an alarm fires at or after its time.
    let displacedAlarm: number | null = null;
    // Cloudflare runs one alarm handler at a time and holds back alarms set during it, so while this
    // handler runs, an overdue alarm is waiting rather than lost.
    let activeAlarmHandlers = 0;

    const requestClaim = () => {
      claimRequested = true;
      if (Date.now() < claimingUntil) {
        wakeProcessing?.();
      }
    };

    const observeRun = async (claimedCount: number, completion: Promise<number>) => {
      const startedAt = Date.now();
      try {
        await completion;
      } catch (error) {
        DurableHooksLogger.error("Durable hooks run failed", {
          namespace: processor.namespace,
          fields: { error: DurableHooksLogger.toErrorMessage(error) },
        });
        await reportProcessError(error);
      }
      DurableHooksLogger.debug("Durable hooks run processed", {
        namespace: processor.namespace,
        fields: { claimed: claimedCount, ms: Date.now() - startedAt },
      });
    };

    /**
     * Claims due hooks without waiting for earlier ones to finish, so one long hook does not hold
     * back the rest. Cloudflare starts no other alarm while this one runs, so hooks notified
     * meanwhile, or left waiting for capacity, are claimed here.
     */
    const runProcess = (): Promise<void> => {
      if (processing) {
        requestClaim();
        return processing;
      }

      processing = (async () => {
        claimingUntil = Date.now() + ALARM_CLAIM_WINDOW_MS;
        const activeRuns = new Set<Promise<void>>();
        // Set by the latest claim: whether hooks may still be waiting for a free slot.
        let capacityExhausted = false;
        // When the earliest hook known to be pending falls due: as the latest claim read it, or as
        // an attempt left its hook since, deferred or retrying.
        let nextDueAt: number | null = null;
        // What attempts reported while a claim ran, which may have read the hooks before.
        let dueDuringClaim: number | null = null;
        let claiming = false;
        const earliest = (a: number | null, b: number | null) =>
          a === null ? b : b === null ? a : Math.min(a, b);
        const dueBy = (dueAt: number) => {
          nextDueAt = earliest(nextDueAt, dueAt);
          if (claiming) {
            dueDuringClaim = earliest(dueDuringClaim, dueAt);
          }
        };
        claimRequested = true;
        try {
          while (true) {
            if (claimRequested && Date.now() < claimingUntil) {
              claimRequested = false;
              try {
                claiming = true;
                dueDuringClaim = null;
                let run;
                try {
                  run = await processor.processDue();
                } finally {
                  claiming = false;
                }
                capacityExhausted = run.claimLimitReached;
                nextDueAt = earliest(
                  run.nextDueAt ? run.nextDueAt.getTime() : null,
                  dueDuringClaim,
                );
                for (const attempt of run.attempts) {
                  // Each hook frees its slot as it finishes, whatever the others claimed with it
                  // do. Work the hooks committed was notified, and work due later is woken for
                  // below, so only hooks still waiting for capacity need a claim.
                  void attempt.then((dueAgainAt) => {
                    if (capacityExhausted) {
                      claimRequested = true;
                    }
                    // A hook its attempt put back to pending sends no notification.
                    if (dueAgainAt !== null) {
                      dueBy(dueAgainAt.getTime());
                    }
                    wakeProcessing?.();
                  });
                }
                if (run.claimedCount > 0) {
                  const observed = observeRun(run.claimedCount, run.completion).finally(() => {
                    activeRuns.delete(observed);
                    wakeProcessing?.();
                  });
                  activeRuns.add(observed);
                }
              } catch (error) {
                DurableHooksLogger.error("Durable hooks alarm failed", {
                  namespace: processor.namespace,
                  fields: { error: DurableHooksLogger.toErrorMessage(error) },
                });
                await reportProcessError(error);
              }
              continue;
            }
            if (activeRuns.size === 0) {
              return;
            }
            let dueTimer: ReturnType<typeof setTimeout> | undefined;
            await new Promise<void>((resolve) => {
              wakeProcessing = resolve;
              // A hook that falls due while the claimed ones run sends no notification. Only while
              // the alarm still claims: once it stops, its final reconcile schedules the hook.
              const dueAt = nextDueAt;
              if (dueAt !== null && Date.now() < claimingUntil && dueAt < claimingUntil) {
                // At least a millisecond, so a database clock behind this one cannot spin the loop.
                dueTimer = setTimeout(
                  () => {
                    // The claim this starts reads the next one afresh.
                    nextDueAt = null;
                    claimRequested = true;
                    resolve();
                  },
                  Math.max(dueAt - Date.now(), 1),
                );
              }
            });
            clearTimeout(dueTimer);
            wakeProcessing = undefined;
          }
        } finally {
          wakeProcessing = undefined;
          claimingUntil = 0;
          processing = undefined;
        }
      })();

      return processing;
    };

    /** Sets the alarm back to the displaced alarm's time, unless an earlier alarm is set. */
    const restoreDisplacedAlarm = async (existingAlarm: number | null | undefined) => {
      const restored = displacedAlarm;
      if (restored === null) {
        return;
      }
      displacedAlarm = null;
      if (
        existingAlarm === undefined ||
        existingAlarm === null ||
        existingAlarm === scheduledHookAlarm ||
        existingAlarm > restored
      ) {
        await setAlarm(new Date(restored));
      }
      // Its owner's alarm, which an idle dispatcher must not delete.
      scheduledHookAlarm = null;
    };

    const scheduleAlarmBy = async (nextWakeAt: number, source: HookNotifySource) => {
      const now = Date.now();
      const existingAlarm = await getAlarm?.();
      if (displacedAlarm !== null && displacedAlarm <= nextWakeAt) {
        await restoreDisplacedAlarm(existingAlarm);
        return;
      }
      const scheduledAt = new Date(Math.max(nextWakeAt, now));
      const lostAlarm =
        activeAlarmHandlers === 0 &&
        existingAlarm !== undefined &&
        existingAlarm !== null &&
        existingAlarm <= now - LOST_ALARM_AGE_MS;
      if (
        existingAlarm === undefined ||
        existingAlarm === null ||
        existingAlarm > scheduledAt.getTime() ||
        lostAlarm
      ) {
        const foreignAlarm =
          existingAlarm !== undefined &&
          existingAlarm !== null &&
          existingAlarm !== scheduledHookAlarm
            ? existingAlarm
            : null;
        await setAlarm(scheduledAt);
        // The object shares its alarm with other work, such as an outbox retry. A lost alarm this
        // dispatcher did not schedule is replaced but not claimed, so going idle never deletes it:
        // an extra alarm finds nothing to do, while a deleted one strands its owner's work.
        scheduledHookAlarm =
          lostAlarm && existingAlarm !== scheduledHookAlarm ? null : scheduledAt.getTime();
        if (foreignAlarm !== null && !lostAlarm) {
          displacedAlarm =
            displacedAlarm === null ? foreignAlarm : Math.min(displacedAlarm, foreignAlarm);
        }
      }
      if (lostAlarm) {
        reportLostAlarm(new Date(existingAlarm));
      }
      DurableHooksLogger.debug("Durable hooks alarm scheduled", {
        namespace: processor.namespace,
        fields: {
          source,
          nextWakeAt: new Date(nextWakeAt).toISOString(),
          scheduledAt: scheduledAt.toISOString(),
        },
      });
    };

    const scheduleNextAlarm = async (source: HookNotifySource) => {
      DurableHooksLogger.debug("Durable hooks alarm schedule requested", {
        namespace: processor.namespace,
        fields: {
          source,
        },
      });
      const generation = hookScheduleGeneration;
      const { nextWakeAt, complete } = await processor.getNextWakeAt();
      // A fragment that failed its read may hold due hooks: the schedule becomes unknown, so the
      // next notification reads again, and the alarm stays, as those hooks may be what it is for.
      if (!complete) {
        forgetHookSchedule();
      } else if (generation === hookScheduleGeneration) {
        hookSchedule = { known: true, nextWakeAt: nextWakeAt?.getTime() ?? null };
      }
      if (!nextWakeAt) {
        if (!complete) {
          return;
        }
        const existingAlarm = await getAlarm?.();
        if (displacedAlarm !== null) {
          await restoreDisplacedAlarm(existingAlarm);
        } else if (existingAlarm !== null && existingAlarm === scheduledHookAlarm) {
          await deleteAlarm?.();
          scheduledHookAlarm = null;
        }
        DurableHooksLogger.debug("Durable hooks alarm idle", {
          namespace: processor.namespace,
          fields: {
            source,
          },
        });
        return;
      }

      await scheduleAlarmBy(nextWakeAt.getTime(), source);
    };

    // A known schedule wakes no later than a hook announced due at `dueAt`.
    const recordAnnouncedHook = (dueAt: number) => {
      if (hookSchedule.known) {
        const nextWakeAt = hookSchedule.nextWakeAt;
        hookSchedule = {
          known: true,
          nextWakeAt: nextWakeAt === null ? dueAt : Math.min(nextWakeAt, dueAt),
        };
      }
    };

    const checkAlarm = async (source: HookNotifySource, dueAt: Date | null) => {
      if (dueAt) {
        recordAnnouncedHook(dueAt.getTime());
      }
      if (!hookSchedule.known) {
        // Before the read, which may fail or miss a fragment: the announced hooks wake regardless.
        if (dueAt) {
          await scheduleAlarmBy(dueAt.getTime(), source);
        }
        await scheduleNextAlarm(source);
        return;
      }
      // Without due hooks, the dispatcher needs no alarm; the read that found none deleted its own.
      if (hookSchedule.nextWakeAt !== null) {
        await scheduleAlarmBy(hookSchedule.nextWakeAt, source);
      }
    };

    const refreshAlarm = (source: HookNotifySource, dueAt: Date | null): Promise<void> => {
      latestAlarmRefreshSource = source;
      if (alarmRefreshPromise) {
        // The running refresh may have read the hooks before this notification's were committed.
        alarmRefreshQueued = true;
        if (dueAt) {
          queuedDueAt =
            queuedDueAt === null ? dueAt.getTime() : Math.min(queuedDueAt, dueAt.getTime());
        }
        return alarmRefreshPromise;
      }

      alarmRefreshPromise = (async () => {
        await checkAlarm(source, dueAt);
        while (alarmRefreshQueued) {
          alarmRefreshQueued = false;
          const announcedDueAt = queuedDueAt;
          queuedDueAt = null;
          // Before the read, which may fail or miss a fragment: the announced hooks wake regardless.
          if (announcedDueAt !== null) {
            recordAnnouncedHook(announcedDueAt);
            await scheduleAlarmBy(announcedDueAt, latestAlarmRefreshSource);
          }
          await scheduleNextAlarm(latestAlarmRefreshSource);
        }
      })().finally(() => {
        alarmRefreshPromise = undefined;
      });

      return alarmRefreshPromise;
    };

    const reconcileHookAlarm = async (
      source: HookNotifySource,
      dueAt: Date | null,
    ): Promise<void> => {
      try {
        await refreshAlarm(source, dueAt);
      } catch (error) {
        DurableHooksLogger.error("Durable hooks alarm schedule failed", {
          namespace: processor.namespace,
          fields: { error: DurableHooksLogger.toErrorMessage(error) },
        });
        await reportProcessError(error);
        throw error;
      }
    };

    const drain = async () => {
      forgetHookSchedule();
      try {
        await processor.drain();
      } finally {
        forgetHookSchedule();
      }
    };
    state.setBackgroundDrain?.(drain);

    return {
      initialize: async () => {
        DurableHooksLogger.debug("Durable hooks dispatcher init", {
          namespace: processor.namespace,
        });
        await reconcileHookAlarm("alarm", null);
      },
      notify: async (context) => {
        // The running alarm reconciles once it finishes, after this notification's commit, so
        // reconciling for every notification during it would only repeat that work.
        if (processing) {
          if (context.dueAt) {
            const dueAt = context.dueAt.getTime();
            announcedWhileProcessing =
              announcedWhileProcessing === null ? dueAt : Math.min(announcedWhileProcessing, dueAt);
          }
          requestClaim();
          return;
        }
        await reconcileHookAlarm(context.source, context.dueAt);
      },
      alarm: async () => {
        // This alarm runs the displaced alarm's work too, once that is due.
        if (displacedAlarm !== null && displacedAlarm <= Date.now()) {
          displacedAlarm = null;
        }
        activeAlarmHandlers += 1;
        try {
          forgetHookSchedule();
          try {
            await runProcess();
          } finally {
            forgetHookSchedule();
          }
          const announced = announcedWhileProcessing;
          announcedWhileProcessing = null;
          await reconcileHookAlarm("alarm", announced === null ? null : new Date(announced));
        } finally {
          activeAlarmHandlers -= 1;
        }
      },
      drain,
    };
  };
}
