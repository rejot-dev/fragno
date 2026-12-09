import { backofficeAppAllocationOwner } from "@fragno-dev/backoffice-api/v0/shared/allocation";

import type { BillingCommands } from "@/backoffice-runtime/object-registry";

import type { BillingRuntime } from "./billing";

/**
 * Reads `appId`'s allocations from the ledger of the root owner that paid for them. The app comes
 * from the execution's credential, so an app reads only its own allocations.
 */
export function createBillingRuntime({
  billing,
  appId,
}: {
  billing: () => BillingCommands;
  appId: string;
}): BillingRuntime {
  const owner = backofficeAppAllocationOwner(appId);
  return {
    allocationBranch: async (input) => await billing().getAllocationBranch({ ...input, owner }),
    allocationNode: async (input) => await billing().getAllocationNode({ ...input, owner }),
  };
}
