import type {
  billingAiCostSchema,
  billingAllocationBranchInputSchema as billingAllocationBranchApiInputSchema,
  billingAllocationBranchOutputSchema,
  billingAllocationNodeInputSchema as billingAllocationNodeApiInputSchema,
  billingAllocationNodeOutputSchema,
} from "@fragno-dev/backoffice-api/v0/billing";
import {
  type BackofficeAllocationOwner,
  storedBackofficeAllocationSchema,
} from "@fragno-dev/backoffice-api/v0/shared/allocation";
import {
  type BackofficeContextScope,
  backofficeContextScopeSchema,
} from "@fragno-dev/backoffice-api/v0/shared/scope";
import { z } from "zod";

export const billingMeterSchema = z.string().trim().min(1).max(100);

export const billingMeasurementInputSchema = z.object({
  meter: billingMeterSchema,
  unit: z.string().trim().min(1).max(50),
  quantity: z.number().int().nonnegative(),
});

export type BillingMeasurementInput = z.infer<typeof billingMeasurementInputSchema>;

export const billingEventInputSchema = z
  .object({
    id: z.string().trim().min(1).max(128),
    scope: backofficeContextScopeSchema,
    // Events Pi stored for delivery before Backoffice labelled usage hold an older shape.
    allocation: storedBackofficeAllocationSchema,
    source: z.string().trim().min(1).max(100),
    eventType: z.string().trim().min(1).max(100),
    occurredAt: z.iso.datetime(),
    measurements: z.array(billingMeasurementInputSchema).min(1).max(50),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine(({ measurements }, context) => {
    const meters = new Set<string>();
    for (const measurement of measurements) {
      if (meters.has(measurement.meter)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate billing meter ${measurement.meter}.`,
          path: ["measurements"],
        });
      }
      meters.add(measurement.meter);
    }
  });

export type BillingEventInput = z.infer<typeof billingEventInputSchema>;

export type BillingRecordEventResult = {
  accepted: boolean;
  eventId: string;
};

export const billingPeriodSchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/u);

export const BILLING_TRACKER_DEFAULT_PAGE_SIZE = 25;
export const BILLING_TRACKER_MAX_PAGE_SIZE = 100;

export const billingTrackerPageInputSchema = z.object({
  scope: backofficeContextScopeSchema,
  period: billingPeriodSchema,
  pageSize: z
    .number()
    .int()
    .min(1)
    .max(BILLING_TRACKER_MAX_PAGE_SIZE)
    .default(BILLING_TRACKER_DEFAULT_PAGE_SIZE),
  cursor: z.string().trim().min(1).optional(),
  summaryMeter: billingMeterSchema.optional(),
});

export type BillingTrackerPageInput = {
  scope: BackofficeContextScope;
  period: string;
  pageSize?: number;
  cursor?: string;
  summaryMeter?: string;
};

export type BillingTracker = {
  scope: BackofficeContextScope;
  period: string;
  meter: string;
  unit: string;
  quantity: string;
  eventCount: string;
  firstOccurredAt: string;
  lastOccurredAt: string;
  updatedAt: string;
};

export type BillingTrackerPage = {
  trackers: BillingTracker[];
  nextCursor?: string;
  hasNextPage: boolean;
  summaryTracker: BillingTracker | null;
};

export const billingStatementInputSchema = z.object({
  period: billingPeriodSchema,
});

export type BillingStatementInput = z.infer<typeof billingStatementInputSchema>;

export type BillingStatementTracker = Omit<BillingTracker, "scope" | "period">;

export type BillingStatement = {
  period: string;
  trackers: BillingStatementTracker[];
};

/** A node of an owner's tree on one axis. Validated where it arrives, by the API. */
export type BillingAllocationBranchInput = { owner: BackofficeAllocationOwner } & z.output<
  typeof billingAllocationBranchApiInputSchema
>;

export type BillingAllocationBranch = z.output<typeof billingAllocationBranchOutputSchema>;

/**
 * A node of an owner's tree as `billing.allocations.node` reads it, its children in every period it
 * is read in. Deprecated for `BillingAllocationBranchInput`; validated where it arrives, by the API.
 */
export type BillingAllocationNodeInput = { owner: BackofficeAllocationOwner } & z.output<
  typeof billingAllocationNodeApiInputSchema
>;

/** What `billing.allocations.node` answers: each period with the node's own cost in it. */
export type BillingAllocationNode = z.output<typeof billingAllocationNodeOutputSchema>;

/** The root of one owner's axis, and what was allocated on it in a period. */
export type BillingAllocationRoot = {
  owner: BackofficeAllocationOwner;
  axis: string;
  cost: z.output<typeof billingAiCostSchema>;
};
