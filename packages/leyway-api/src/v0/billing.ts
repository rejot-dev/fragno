import { z } from "zod";

import type { BackofficeApiOperation } from "../api";
import { ACTION_HINTS } from "./shared/action-hints";
import {
  BACKOFFICE_ALLOCATION_MAX_SEGMENTS,
  backofficeAllocationAxisSchema,
  backofficeAllocationSegmentSchema,
} from "./shared/allocation";
import { BACKOFFICE_PERMISSION } from "./shared/permissions";

/**
 * What AI cost, in nano-USD: the total, and the kind of work it paid for, which Backoffice records
 * with each charge. Each charge adds to the total and to one kind; usage recorded before kinds
 * existed is in the total only.
 */
export const BACKOFFICE_AI_COST_METERS = {
  total: "ai.cost.total",
  /** Agents' turns, such as a Pi agent answering a prompt. */
  agents: "ai.cost.agents",
  /** Model calls: classification, extraction, and image generation. */
  models: "ai.cost.models",
  workersAi: "ai.cost.workers-ai",
  webSearch: "ai.cost.web-search",
} as const;

/**
 * Speech-to-text, which Reson8 prices in euros: the audio transcribed, in milliseconds, and what it
 * cost at Reson8's price, in nano-EUR. It is no part of the AI cost in nano-USD.
 */
export const BACKOFFICE_TRANSCRIPTION_METERS = {
  audio: "transcription.audio",
  cost: "transcription.cost",
} as const;

const billingPeriodSchema = z
  .string()
  .regex(/^\d{4}-(?:0[1-9]|1[0-2])$/u, "A period is a UTC month: YYYY-MM.");

const billingPeriodsSchema = z
  .array(billingPeriodSchema)
  .min(1)
  .max(12)
  .refine((periods) => new Set(periods).size === periods.length, "Periods are distinct.");

/** A nano-USD amount: an integer that can outgrow JavaScript numbers. */
const nanoUsdSchema = z.string().regex(/^\d+$/u);

/**
 * What AI cost, in nano-USD, by the kind of work it paid for. `uncategorized` is what was charged
 * before Backoffice recorded kinds; the kinds and it add up to `total`. Transcription is priced in
 * euros, as Reson8 charges it, so it stands apart, in its own units.
 */
export const billingAiCostSchema = z.lazy(() =>
  z.object({
    total: nanoUsdSchema,
    agents: nanoUsdSchema.describe("Agents' turns, such as a Pi agent answering a prompt."),
    models: nanoUsdSchema.describe("Model calls: classification, extraction, image generation."),
    workersAi: nanoUsdSchema,
    webSearch: nanoUsdSchema,
    uncategorized: nanoUsdSchema.describe("Charged before Backoffice recorded kinds."),
    transcription: z
      .object({
        audioMs: z.string().regex(/^\d+$/u),
        nanoEur: z.string().regex(/^\d+$/u),
      })
      .describe(
        "Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`.",
      ),
  }),
);

export type BillingAiCost = z.output<typeof billingAiCostSchema>;

/** The most children one read of a node returns. */
export const BILLING_ALLOCATION_NODE_MAX_CHILDREN = 200;

export const billingAllocationBranchInputSchema = z.lazy(() =>
  z
    .object({
      axis: backofficeAllocationAxisSchema.describe("The axis whose tree to read, such as client."),
      path: z
        .array(backofficeAllocationSegmentSchema)
        .max(BACKOFFICE_ALLOCATION_MAX_SEGMENTS)
        .describe("The node's path on the axis, coarsest segment first; [] is the axis's root."),
      periods: billingPeriodsSchema.describe(
        "The UTC months, YYYY-MM, to read the node's cost in.",
      ),
      children: z
        .object({
          periods: billingPeriodsSchema.describe(
            "The UTC months, YYYY-MM, to read the children in, of those the node is read in; their cost in them, summed, ranks them.",
          ),
          limit: z.number().int().min(1).max(BILLING_ALLOCATION_NODE_MAX_CHILDREN),
        })
        .describe(
          "Which children to return: the costliest over their `periods`, at most `limit`; the rest are summed.",
        ),
    })
    .refine(
      (input) => input.children.periods.every((period) => input.periods.includes(period)),
      "Children are read in periods the node is read in.",
    ),
);

export const billingAllocationBranchOutputSchema = z.lazy(() =>
  z.object({
    periods: z
      .array(
        z.object({
          period: z.string(),
          cost: billingAiCostSchema.describe("The node's cost, everything under it included."),
        }),
      )
      .describe("Each period the node is read in, in order."),
    own: z
      .array(z.object({ period: z.string(), cost: billingAiCostSchema }))
      .describe(
        "The cost allocated to the node's path itself, in none of its children, in each period the children are read in, in order.",
      ),
    children: z
      .array(
        z.object({
          segment: z.string(),
          periods: z.array(z.object({ period: z.string(), cost: billingAiCostSchema })),
        }),
      )
      .describe(
        "The node's costliest children over the periods they are read in, costliest first, each with each of those periods.",
      ),
    otherChildren: z
      .object({
        count: z.number().int().nonnegative(),
        periods: z.array(z.object({ period: z.string(), cost: billingAiCostSchema })),
      })
      .describe(
        "The node's other children that cost anything in the periods they are read in: how many, and what they cost together in each.",
      ),
  }),
);

/**
 * `billing.allocations.node`'s input, deprecated for `billing.allocations.branch`'s: its children are
 * read in every period the node is, whichever rank them.
 */
export const billingAllocationNodeInputSchema = z.lazy(() =>
  z
    .object({
      axis: backofficeAllocationAxisSchema.describe("The axis whose tree to read, such as client."),
      path: z
        .array(backofficeAllocationSegmentSchema)
        .max(BACKOFFICE_ALLOCATION_MAX_SEGMENTS)
        .describe("The node's path on the axis, coarsest segment first; [] is the axis's root."),
      periods: billingPeriodsSchema.describe("The UTC months, YYYY-MM."),
      children: z
        .object({
          rankedBy: z
            .array(billingPeriodSchema)
            .min(1)
            .refine((periods) => new Set(periods).size === periods.length, "Periods are distinct.")
            .describe("The periods whose cost, summed, ranks the children."),
          limit: z.number().int().min(1).max(BILLING_ALLOCATION_NODE_MAX_CHILDREN),
        })
        .describe(
          "Which children to return: the costliest over `rankedBy`, at most `limit`; the rest are summed.",
        ),
    })
    .refine(
      (input) => input.children.rankedBy.every((period) => input.periods.includes(period)),
      "Children are ranked by periods read.",
    ),
);

export const billingAllocationNodeOutputSchema = z.lazy(() =>
  z.object({
    periods: z
      .array(
        z.object({
          period: z.string(),
          cost: billingAiCostSchema.describe("The node's cost, everything under it included."),
          own: billingAiCostSchema.describe(
            "The cost allocated to the node's path itself, in none of its children.",
          ),
        }),
      )
      .describe("Each period asked for, in order."),
    children: z
      .array(
        z.object({
          segment: z.string(),
          periods: z.array(z.object({ period: z.string(), cost: billingAiCostSchema })),
        }),
      )
      .describe(
        "The node's costliest children in the ranking period, costliest first, each with every period asked for.",
      ),
    otherChildren: z
      .object({
        count: z.number().int().nonnegative(),
        periods: z.array(z.object({ period: z.string(), cost: billingAiCostSchema })),
      })
      .describe(
        "The node's other children that cost anything in the periods: how many, and what they cost together.",
      ),
  }),
);

const billingUsageInputSchema = z.lazy(() =>
  z.object({ period: billingPeriodSchema.describe("The UTC month, YYYY-MM.") }),
);

/** What a ledger recorded on one meter in a period. */
const billingMeterUsageSchema = z.lazy(() =>
  z.object({
    meter: z.string().describe("Such as ai.cost.total, codemode.executions, or email.sent."),
    unit: z.string().describe("Such as nano-usd for costs, ms, second, or email."),
    quantity: z.string().describe("An integer in the unit, which can outgrow JavaScript numbers."),
    eventCount: z.string().describe("How many usage events recorded it."),
    firstOccurredAt: z.string(),
    lastOccurredAt: z.string(),
  }),
);

const billingScopeUsageOutputSchema = z.lazy(() =>
  z.object({
    period: z.string(),
    meters: z
      .array(billingMeterUsageSchema)
      .describe("Usage recorded for work in this scope itself, not in its projects or apps."),
    workflows: z
      .object({
        files: z
          .array(z.object({ path: z.string(), cost: billingAiCostSchema }))
          .describe("The costliest workflow files, costliest first."),
        otherFiles: z
          .object({ count: z.number().int().nonnegative(), cost: billingAiCostSchema })
          .describe("The other workflow files that cost anything: how many, and their cost."),
      })
      .describe(
        "What AI cost each workflow file in the scope, as recorded since Backoffice labelled workflow usage.",
      ),
  }),
);

export type BillingScopeUsage = z.output<typeof billingScopeUsageOutputSchema>;

export const billingOperations = {
  "billing.allocations.branch": {
    description:
      "Read what AI cost at one node of the tree an installed app allocates its usage on with the Leyway-Allocation header, in the ledger of the organization or user that owns the current scope, which paid for it: the node's cost in each period it is read in; and in each period its children are read in, which may be fewer, such as only the latest of a history, what of it is allocated to the node itself and what its costliest children over those periods cost, the rest summed; all by kind of work, in nano-USD. Reading a child's path reads that child in turn. Only an installed app's credential reads it, and only its own allocations.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.billing.readAllocations],
    input: billingAllocationBranchInputSchema,
    output: billingAllocationBranchOutputSchema,
  },
  "billing.allocations.node": {
    description:
      "Deprecated: use billing.allocations.branch, which reads a node's children in fewer periods than the node. Read what AI cost at one node of the tree an installed app allocates its usage on with the Leyway-Allocation header, in the ledger of the organization or user that owns the current scope, which paid for it: for each period, the node's cost, what of it is allocated to the node itself, and the cost of its costliest children over the periods that rank them, the rest summed, all by kind of work, in nano-USD. Reading a child's path reads that child in turn. Only an installed app's credential reads it, and only its own allocations.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.billing.readAllocations],
    input: billingAllocationNodeInputSchema,
    output: billingAllocationNodeOutputSchema,
  },
  "billing.usage.scope": {
    description:
      "Read what the current scope used in a UTC month, from the ledger of the organization or person that owns it and pays for it: each meter's usage for work in this scope itself, not in its projects or apps, and what AI cost its costliest workflow files. Costs are in nano-USD. Read another scope's usage through its scoped context. Summing the scopes a caller reads totals only those: usage in scopes it cannot read or list, such as deleted projects, is in none of them.",
    hints: ACTION_HINTS.reads,
    permissions: [BACKOFFICE_PERMISSION.billing.readUsage],
    input: billingUsageInputSchema,
    output: billingScopeUsageOutputSchema,
  },
} as const satisfies Record<string, BackofficeApiOperation>;
