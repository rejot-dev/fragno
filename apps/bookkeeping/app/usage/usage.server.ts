import { BILLING_ALLOCATION_NODE_MAX_CHILDREN, type BillingAiCost } from "@leyway/api/v0/billing";
import { BackofficeApiRequestError, BackofficeApiUnreachableError } from "@leyway/api/v0/client";
import { env } from "cloudflare:workers";

import {
  connectAsInstallation,
  isBackofficeUnavailable,
  isBookkeepingNotInstalled,
} from "../../workers/backoffice/client";
import { CLIENT_AXIS } from "../../workers/backoffice/usage";
import { monthsUntil } from "./month";

/**
 * One level of the tree Bookkeeping allocates usage on, in one ledger: what a node, a client or one
 * of its administrations, cost in a month, by the child it was in, a segment of null being the
 * node's own, the costliest children only and the rest summed; and the node's cost in each of the
 * months up to it. Unavailable while Bookkeeping cannot reach the ledger.
 */
export type UsageLevel =
  | { status: "unavailable" }
  | {
      status: "read";
      segments: (BillingAiCost & { segment: string | null })[];
      /** The other children: how many, and what they cost in the month. Null when there are none. */
      rest: (BillingAiCost & { count: number }) | null;
      months: (BillingAiCost & { month: string })[];
    };

/** How many clients or administrations a level names; the rest are summed. */
export const NAMED_SHOWN = BILLING_ALLOCATION_NODE_MAX_CHILDREN;

/** How many pieces of work a level names, the costliest first; the rest are summed. */
export const WORK_SHOWN = 50;

/** Months of history a usage level shows, the month asked for included. */
const HISTORY_MONTHS = 6;

/** Whether reading failed for a while, not for good: Backoffice was away or busy. */
function isUnavailable(error: unknown): boolean {
  return (
    isBackofficeUnavailable(error) ||
    error instanceof BackofficeApiUnreachableError ||
    (error instanceof BackofficeApiRequestError && (error.status >= 500 || error.status === 429))
  );
}

/**
 * Reads the node at `path` on Bookkeeping's client axis in the ledger of `organizationId`, the
 * organization that paid, with its `limit` costliest children in `month`: one read of `month` and
 * the months before it, as Bookkeeping itself. Unavailable also where Bookkeeping is not installed,
 * whether known before reading or found by the read; any other failure is thrown.
 */
export async function readUsageLevel(
  organizationId: string,
  month: string,
  path: string[],
  limit: number,
): Promise<UsageLevel> {
  const scope = { kind: "org" as const, orgId: organizationId, jurisdiction: null };
  try {
    const backoffice = await connectAsInstallation(env, scope);
    // The node's history, but its children in the month shown only: a level lists those.
    const node = await backoffice.call(scope, "billing.allocations.branch", {
      axis: CLIENT_AXIS,
      path,
      periods: monthsUntil(month, HISTORY_MONTHS),
      children: { periods: [month], limit },
    });
    const [{ cost: own }] = node.own;
    return {
      status: "read",
      // What cost anything; transcription is priced in euros, apart from the dollar total.
      segments: [
        ...node.children.map(({ segment, periods: [{ cost }] }) => ({ segment, ...cost })),
        { segment: null, ...own },
      ].filter(({ total, transcription }) => total !== "0" || transcription.nanoEur !== "0"),
      rest:
        node.otherChildren.count === 0
          ? null
          : { count: node.otherChildren.count, ...node.otherChildren.periods[0].cost },
      months: node.periods.map(({ period, cost }) => ({ month: period, ...cost })),
    };
  } catch (error) {
    if (isBookkeepingNotInstalled(error)) {
      return { status: "unavailable" };
    }
    if (!isUnavailable(error)) {
      throw error;
    }
    console.warn("Bookkeeping could not read allocated usage.", error);
    return { status: "unavailable" };
  }
}
