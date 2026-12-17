// Shared utilities for runner helpers.

import { isSystemEventActor } from "../system-events";
import type { AnyTxResult } from "../workflow";
import { NonRetryableError } from "../workflow";
import type { WorkflowEventRecord } from "./types";

/**
 * Normalize thrown values into a real Error instance.
 * Bigger picture: runner persists errors consistently regardless of throw type.
 */
export function toError(error: unknown): Error {
  return error instanceof Error
    ? error
    : new Error(typeof error === "string" ? error : "UNKNOWN_ERROR");
}

/**
 * Detect errors that should bypass step retries.
 * Bigger picture: NonRetryableError stops step retry loops for explicit user intent.
 */
export function isNonRetryableError(error: unknown): boolean {
  if (error instanceof NonRetryableError) {
    return true;
  }
  if (error && typeof error === "object" && "name" in error) {
    return (error as { name?: unknown }).name === "NonRetryableError";
  }
  return false;
}

/**
 * Check that a TxResult and any nested service calls are mutate-only.
 * Bigger picture: the runner does a single retrieve, so extra retrieve phases are forbidden.
 */
export function isMutateOnlyTx(tx: AnyTxResult): boolean {
  const { callbacks, serviceCalls } = tx._internal;
  if (callbacks.retrieve || callbacks.retrieveSuccess) {
    return false;
  }
  return !serviceCalls || serviceCalls.every(isMutateOnlyTx);
}

/**
 * Whether `event` resumes a wait for events of `type` whose deadline is `deadline`: a wait takes
 * only an unconsumed event sent no later than its deadline. Ticks and the checks that decide
 * whether a tick has work both apply it, so the two never disagree.
 */
export function resumesWait(
  event: WorkflowEventRecord,
  wait: { type: string; deadline: Date | null },
): boolean {
  return (
    !isSystemEventActor(event.actor) &&
    !event.consumedByStepKey &&
    event.type === wait.type &&
    (wait.deadline === null || event.createdAt <= wait.deadline)
  );
}
