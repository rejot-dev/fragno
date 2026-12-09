import {
  backofficeAllocationNodeSchema,
  type BackofficeAllocationOwner,
} from "@fragno-dev/backoffice-api/v0/shared/allocation";

import type { BillingCommands } from "@/backoffice-runtime/object-registry";
import type { BillingAllocationBranch, BillingAllocationRoot } from "@/fragno/billing";
import { ranksWorkflowRuns } from "@/fragno/billing/workflow-allocation";

/**
 * Where the usage explorer is in a ledger's allocation trees, for one month: at the roots, every
 * owner's axis that was allocated anything; or at a node of one of them, with its costliest
 * children.
 */
export type UsageExplorerView =
  | { kind: "roots"; roots: BillingAllocationRoot[] }
  | {
      kind: "node";
      owner: BackofficeAllocationOwner;
      axis: string;
      path: string[];
      node: BillingAllocationBranch;
    };

/** How many children of a node the explorer names; the rest are summed. */
const CHILDREN_SHOWN = 100;

/**
 * Reads the explorer's place from the page's `owner`, `axis`, and repeated `path` parameters: one
 * read of the ledger, of the roots or of one node. A workflow file's node is not one, as its runs
 * are too many to rank on a page view: its scope's Workflows tab reads them a run at a time.
 */
export async function readUsageExplorer(
  billing: BillingCommands,
  period: string,
  search: URLSearchParams,
): Promise<UsageExplorerView> {
  const owner = search.get("owner");
  if (owner === null) {
    return { kind: "roots", roots: await billing.getAllocationRoots(period) };
  }
  const place = backofficeAllocationNodeSchema.safeParse({
    owner,
    axis: search.get("axis"),
    path: search.getAll("path"),
  });
  if (!place.success || ranksWorkflowRuns(place.data)) {
    throw new Response("That is no node of an allocation tree the explorer opens.", {
      status: 400,
    });
  }
  const node = await billing.getAllocationBranch({
    ...place.data,
    periods: [period],
    children: { periods: [period], limit: CHILDREN_SHOWN },
  });
  return { kind: "node", ...place.data, node };
}
