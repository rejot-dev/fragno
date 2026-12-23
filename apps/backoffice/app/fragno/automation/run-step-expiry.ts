import type { DatabaseHandlerTx, DatabaseServiceContext } from "@fragno-dev/db";

import type { AutomationWorkflowsService } from "./definition";
import { isPassOf } from "./event-expiry";
import type { AutomationInternalHooks } from "./internal-hooks";
import { automationFragmentSchema, type RunStepExpiryPass } from "./schema";

/**
 * 30 days after a workflow run finished, as events 30 days after they were stored, its steps,
 * events, and step emissions are deleted, and browsers drop the run with them: their sync history
 * is deleted, so browsers stop downloading them. The run itself stays on the server, with its
 * status, output, and error: its ID still keeps a keyed route from starting it again, and it still
 * names the program it ran. Restarting it brings it back to browsers.
 *
 * The object starts a sweep when it starts or wakes for its hooks, once a day has passed since the
 * last one, as `event-expiry` does. Runs stay once their steps are gone, so each sweep covers only
 * the runs that finished between the previous sweep's cutoff and its own. Passes delete only where
 * the `run-expiry` flag is on. A pass that finds it off does nothing, so its sweep counts as
 * abandoned a day later, and the next one covers its runs again.
 */
const RUN_STEP_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * The `run_step_expiry` row's ID. Sweeps once only deleted steps, under the ID `finished-runs`;
 * a new ID has the first sweep that drops runs from browsers cover the runs those sweeps passed.
 */
const RUN_STEP_EXPIRY_ID = "expired-runs";

/**
 * Expires part of the steps of the sweep's next run and queues the next pass, if any run or row is
 * left. The expiry row names the pass it expects, so a hook that runs again after its pass
 * committed moves nothing; the steps it expires again were expired already, or are due anyway.
 */
export async function expireRunSteps(
  pass: RunStepExpiryPass,
  handlerTx: DatabaseHandlerTx<AutomationInternalHooks>,
  workflows: AutomationWorkflowsService,
) {
  await handlerTx({ name: "automations.expireRunSteps" })
    .withServiceCalls(
      () =>
        [
          workflows.expireRunSteps({
            finishedFrom: pass.from === null ? null : new Date(pass.from),
            finishedBefore: new Date(pass.before),
            cursor: pass.cursor,
          }),
        ] as const,
    )
    .retrieve(({ forSchema }) =>
      forSchema(automationFragmentSchema).findFirst("run_step_expiry", (b) =>
        b.whereIndex("primary", (eb) => eb("id", "=", RUN_STEP_EXPIRY_ID)),
      ),
    )
    .mutate(({ forSchema, retrieveResult: [expiry], serviceIntermediateResult: [expired] }) => {
      if (!expiry || !isPassOf(expiry.sweep, pass)) {
        return;
      }
      const uow = forSchema(automationFragmentSchema);
      if (expired.next !== null) {
        const next = { ...pass, cursor: expired.next.cursor };
        uow.update("run_step_expiry", expiry.id, (b) =>
          b.set({ sweep: { status: "sweeping", ...next } }).check(),
        );
        uow.triggerHook("internalExpireRunSteps", next);
        return;
      }
      uow.update("run_step_expiry", expiry.id, (b) =>
        b.set({ sweep: { status: "swept", sweepAt: pass.sweepAt, before: pass.before } }).check(),
      );
    })
    .execute();
}

export function createRunStepExpiryServices(
  defineService: <TService>(
    service: TService & ThisType<DatabaseServiceContext<AutomationInternalHooks>>,
  ) => TService,
  workflows: AutomationWorkflowsService,
) {
  return defineService({
    /**
     * Starts a sweep of expired run steps once a day has passed since the last one started, if a
     * run finished between the last sweep's cutoff and this one's, so scopes with nothing to expire
     * run no pass. A sweep still sweeping by then was abandoned, as a pass of it failed for good or
     * found expiry turned off, so a new one covers its runs again; the old pass, should it run
     * again, no longer names the sweep and moves nothing.
     */
    sweepExpiredRunStepsWhenDue({ now }: { now: Date }) {
      const finishedBefore = new Date(now.getTime() - RUN_STEP_RETENTION_MS);
      return this.serviceTx(automationFragmentSchema)
        .withServiceCalls(() => [workflows.lastRunFinishedBefore(finishedBefore)] as const)
        .retrieve((uow) =>
          uow.findFirst("run_step_expiry", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", RUN_STEP_EXPIRY_ID)),
          ),
        )
        .mutate(
          ({ uow, retrieveResult: [expiry], serviceIntermediateResult: [lastFinishedAt] }) => {
            const due =
              !expiry || Date.parse(expiry.sweep.sweepAt) + SWEEP_INTERVAL_MS <= now.getTime();
            const from = !expiry
              ? null
              : expiry.sweep.status === "swept"
                ? expiry.sweep.before
                : expiry.sweep.from;
            if (
              !due ||
              lastFinishedAt === null ||
              (from !== null && lastFinishedAt.getTime() < Date.parse(from))
            ) {
              return;
            }
            const first = {
              sweepAt: now.toISOString(),
              from,
              before: finishedBefore.toISOString(),
              cursor: null,
            };
            const sweep = { status: "sweeping", ...first } as const;
            if (expiry) {
              // Checked, so of two wakes that find the sweep due, one starts it.
              uow.update("run_step_expiry", expiry.id, (b) => b.set({ sweep }).check());
            } else {
              uow.create(
                "run_step_expiry",
                { id: RUN_STEP_EXPIRY_ID, sweep },
                { retryOnUniqueConflict: () => true },
              );
            }
            uow.triggerHook("internalExpireRunSteps", first);
          },
        )
        .build();
    },
  });
}
