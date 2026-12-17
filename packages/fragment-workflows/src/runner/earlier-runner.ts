// Compatibility with the hooks the earlier runner queued.
//
// TODO: Delete this file once this runner is deployed everywhere and no hook the earlier runner
// queued is left, then fix what no longer compiles: `enqueueTick` queues its payload unmarked, and
// ticks drop `queuedByEarlierRunner`.

import type { WorkflowEnqueuedHookPayload } from "../workflow";

/**
 * Marks a hook this runner queues. The earlier runner also marked an instance waiting when its
 * code went on in a new tick, so the tick of a hook without this mark runs the code whatever the
 * instance's status says.
 */
export function markQueuedByThisRunner(
  payload: WorkflowEnqueuedHookPayload,
): WorkflowEnqueuedHookPayload {
  return { ...payload, runnerVersion: 2 } as WorkflowEnqueuedHookPayload;
}

/** Whether the earlier runner queued the hook; see `markQueuedByThisRunner`. */
export function queuedByEarlierRunner(payload: WorkflowEnqueuedHookPayload): boolean {
  return (payload as { runnerVersion?: unknown }).runnerVersion === undefined;
}
