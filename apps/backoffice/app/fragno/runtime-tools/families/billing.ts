import type { backofficeApiV0 } from "@fragno-dev/backoffice-api/v0";
import type { z } from "zod";

import {
  backofficeApiOperationToolFields,
  defineBackofficeRuntimeTool,
  defineBackofficeRuntimeToolFamily,
  type BackofficeToolContext,
} from "../runtime-tools";

type Operations = typeof backofficeApiV0.operations;

/** What an installed app's allocated work cost, in the ledger of the scope's root owner. */
export type BillingRuntime = {
  allocationBranch(
    input: z.output<Operations["billing.allocations.branch"]["input"]>,
  ): Promise<z.output<Operations["billing.allocations.branch"]["output"]>>;
  /** Deprecated for `allocationBranch`. */
  allocationNode(
    input: z.output<Operations["billing.allocations.node"]["input"]>,
  ): Promise<z.output<Operations["billing.allocations.node"]["output"]>>;
};

type BillingToolContext = BackofficeToolContext<{ billing?: BillingRuntime }>;

function getBillingRuntime(context: BillingToolContext): BillingRuntime {
  const runtime = context.runtimes.billing;
  if (!runtime) {
    throw new Error(
      "Only an installed app reads what its work cost, in the scope of the organization or person that paid.",
    );
  }
  return runtime;
}

export const billingToolFamily = defineBackofficeRuntimeToolFamily({
  namespace: "billing",
  tools: [
    defineBackofficeRuntimeTool({
      ...backofficeApiOperationToolFields("billing.allocations.branch"),
      namespace: "billing",
      name: "allocationBranch",
      activity: {
        label: "Read allocated cost",
        target: (input) => [input.axis, ...input.path].join(" / "),
      },
      execute: async (input, context: BillingToolContext) =>
        await getBillingRuntime(context).allocationBranch(input),
    }),
    defineBackofficeRuntimeTool({
      ...backofficeApiOperationToolFields("billing.allocations.node"),
      namespace: "billing",
      name: "allocationNode",
      activity: {
        label: "Read allocated cost",
        target: (input) => [input.axis, ...input.path].join(" / "),
      },
      execute: async (input, context: BillingToolContext) =>
        await getBillingRuntime(context).allocationNode(input),
    }),
  ],
  isAvailable: (context: BillingToolContext) => !!context.runtimes.billing,
});
