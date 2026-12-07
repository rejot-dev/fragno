/**
 * Where an agent's inline workflows are named: each runs once, from a file of its own that is never
 * saved, apart from the workflow files saved in a scope's `/workspace`.
 */
export const INLINE_WORKFLOW_ROOT = "/pi/";

/** The file of the inline workflow an agent schedules in its task `taskId`. */
export function inlineWorkflowFilename(agentName: string, taskId: string): string {
  return `${INLINE_WORKFLOW_ROOT}${agentName}/${taskId}.workflow.js`;
}

/** Whether a workflow ran inline, from an agent's task, rather than from a saved file. */
export function isInlineWorkflowFilename(filename: string): boolean {
  return filename.startsWith(INLINE_WORKFLOW_ROOT);
}
