import type { BackofficeAllocationRequest } from "@fragno-dev/backoffice-api/v0/shared/allocation";

/** The axis Bookkeeping allocates its work on: client, then administration, then task. */
export const CLIENT_AXIS = "client";

/**
 * Whom the work Bookkeeping starts in Backoffice is for: the client and the administration whose
 * books it keeps, and the task, the unit of work, such as the document a proposal books; null for
 * work of no task of its own, such as the questions asked in Ask. Backoffice labels the usage of
 * that work and of everything it starts with this allocation, so Bookkeeping reports what each
 * client, administration, and task cost, in the firm and in the client's own projects alike.
 */
export function administrationAllocation(
  administration: { clientId: string; id: string },
  task: string | null,
): BackofficeAllocationRequest {
  return {
    paths: {
      [CLIENT_AXIS]: [administration.clientId, administration.id, ...(task === null ? [] : [task])],
    },
  };
}
