import { instantiate } from "@fragno-dev/core";
import type { FragnoPublicConfigWithDatabase } from "@fragno-dev/db";

import { billingFragmentDefinition } from "./definition";

export const createBillingFragment = (options: FragnoPublicConfigWithDatabase) =>
  instantiate(billingFragmentDefinition).withConfig({}).withRoutes([]).withOptions(options).build();

export type BillingFragment = ReturnType<typeof createBillingFragment>;

export type {
  BillingAllocationBranch,
  BillingAllocationBranchInput,
  BillingAllocationNode,
  BillingAllocationNodeInput,
  BillingAllocationRoot,
  BillingEventInput,
  BillingMeasurementInput,
  BillingRecordEventResult,
  BillingStatement,
  BillingStatementInput,
  BillingStatementTracker,
  BillingTracker,
  BillingTrackerPage,
  BillingTrackerPageInput,
} from "./contracts";
export {
  BILLING_TRACKER_DEFAULT_PAGE_SIZE,
  BILLING_TRACKER_MAX_PAGE_SIZE,
  billingEventInputSchema,
  billingPeriodSchema,
  billingStatementInputSchema,
  billingTrackerPageInputSchema,
} from "./contracts";
