import {
  BACKOFFICE_AI_COST_METERS,
  BACKOFFICE_TRANSCRIPTION_METERS,
  BILLING_ALLOCATION_NODE_MAX_CHILDREN,
  type BillingAiCost,
  type BillingScopeUsage,
} from "@leyway/api/v0/billing";
import {
  backofficeAllocationsEqual,
  storedBackofficeAllocationSchema,
} from "@leyway/api/v0/shared/allocation";
import {
  backofficeScopePathSegment,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";

import { defineFragment } from "@fragno-dev/core";
import { withDatabase } from "@fragno-dev/db";

import {
  allocationNodeRange,
  allocationRoot,
  allocationTrackerNodes,
  lastAllocationSegment,
} from "./allocation-paths";
import {
  billingEventInputSchema,
  billingPeriodSchema,
  billingStatementInputSchema,
  billingTrackerPageInputSchema,
  type BillingAllocationBranch,
  type BillingAllocationRoot,
  type BillingAllocationBranchInput,
  type BillingEventInput,
  type BillingRecordEventResult,
  type BillingStatement,
  type BillingStatementInput,
  type BillingStatementTracker,
  type BillingTracker,
  type BillingTrackerPage,
  type BillingTrackerPageInput,
} from "./contracts";
import { BILLING_TRACKER_INDEX_NAME, decodeBillingTrackerCursor } from "./pagination";
import {
  BILLING_ALLOCATION_TRACKER_INDEX_NAME,
  BILLING_LIMIT_METER_INDEX_NAME,
  BILLING_STATEMENT_TRACKER_INDEX_NAME,
  billingFragmentSchema,
} from "./schema";
import {
  usageLimitedMeterSchema,
  usageLimitsReachedBy,
  usageLimitStatuses,
  type ExhaustedUsageLimit,
  type UsageLimitSetting,
  type UsageLimitedMeter,
  type UsageLimits,
} from "./usage-limits";
import { workflowsAllocationNode } from "./workflow-allocation";

/** A recorded event, with the limits it used up in its period for its owner's monitoring. */
type RecordedBillingEvent = BillingRecordEventResult & {
  period: string;
  reachedLimits: ExhaustedUsageLimit[];
};

const billingPeriodForDate = (date: Date) => date.toISOString().slice(0, 7);

const timestampToIsoString = (value: unknown): string => {
  if (value instanceof Date) {
    return value.toISOString();
  }
  const parsed = new Date(value as string | number);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Billing record contains an invalid timestamp.");
  }
  return parsed.toISOString();
};

const sameTimestamp = (left: unknown, right: Date) =>
  timestampToIsoString(left) === right.toISOString();

const assertIdempotentEventMatches = (
  existing: {
    scopeKey: string;
    source: string;
    eventType: string;
    period: string;
    occurredAt: unknown;
    measurements: unknown;
    metadata: unknown;
    allocation: unknown;
  },
  input: BillingEventInput,
  scopeKey: string,
  period: string,
  occurredAt: Date,
) => {
  const matches =
    existing.scopeKey === scopeKey &&
    existing.source === input.source &&
    existing.eventType === input.eventType &&
    existing.period === period &&
    sameTimestamp(existing.occurredAt, occurredAt) &&
    JSON.stringify(existing.measurements) === JSON.stringify(input.measurements) &&
    JSON.stringify(existing.metadata ?? null) === JSON.stringify(input.metadata ?? null) &&
    backofficeAllocationsEqual(
      storedBackofficeAllocationSchema.parse(existing.allocation),
      input.allocation,
    );

  if (!matches) {
    throw new Error(`BILLING_EVENT_IDEMPOTENCY_CONFLICT:${input.id}`);
  }
};

type StoredBillingTracker = {
  scope: BillingTracker["scope"];
  period: string;
  meter: string;
  unit: string;
  quantity: bigint;
  eventCount: bigint;
  firstOccurredAt: unknown;
  lastOccurredAt: unknown;
  updatedAt: unknown;
};

const normalizeTracker = (tracker: StoredBillingTracker): BillingTracker => ({
  scope: tracker.scope,
  period: tracker.period,
  meter: tracker.meter,
  unit: tracker.unit,
  quantity: tracker.quantity.toString(),
  eventCount: tracker.eventCount.toString(),
  firstOccurredAt: timestampToIsoString(tracker.firstOccurredAt),
  lastOccurredAt: timestampToIsoString(tracker.lastOccurredAt),
  updatedAt: timestampToIsoString(tracker.updatedAt),
});

const aggregateStatementTrackers = (
  trackers: StoredBillingTracker[],
): BillingStatementTracker[] => {
  const aggregates = new Map<
    string,
    {
      meter: string;
      unit: string;
      quantity: bigint;
      eventCount: bigint;
      firstOccurredAt: string;
      lastOccurredAt: string;
      updatedAt: string;
    }
  >();

  for (const tracker of trackers) {
    const firstOccurredAt = timestampToIsoString(tracker.firstOccurredAt);
    const lastOccurredAt = timestampToIsoString(tracker.lastOccurredAt);
    const updatedAt = timestampToIsoString(tracker.updatedAt);
    const aggregate = aggregates.get(tracker.meter);

    if (!aggregate) {
      aggregates.set(tracker.meter, {
        meter: tracker.meter,
        unit: tracker.unit,
        quantity: tracker.quantity,
        eventCount: tracker.eventCount,
        firstOccurredAt,
        lastOccurredAt,
        updatedAt,
      });
      continue;
    }

    if (aggregate.unit !== tracker.unit) {
      throw new Error(
        `BILLING_STATEMENT_METER_UNIT_CONFLICT:${tracker.meter}:${aggregate.unit}:${tracker.unit}`,
      );
    }

    aggregate.quantity += tracker.quantity;
    aggregate.eventCount += tracker.eventCount;
    if (firstOccurredAt < aggregate.firstOccurredAt) {
      aggregate.firstOccurredAt = firstOccurredAt;
    }
    if (lastOccurredAt > aggregate.lastOccurredAt) {
      aggregate.lastOccurredAt = lastOccurredAt;
    }
    if (updatedAt > aggregate.updatedAt) {
      aggregate.updatedAt = updatedAt;
    }
  }

  return [...aggregates.values()]
    .sort((left, right) => left.meter.localeCompare(right.meter))
    .map((tracker) => ({
      ...tracker,
      quantity: tracker.quantity.toString(),
      eventCount: tracker.eventCount.toString(),
    }));
};

/**
 * What allocation trackers keep, by the meter each comes from: what AI cost and the kind of work it
 * paid for, in nano-USD, and transcription's audio and its cost in nano-EUR, priced as Reson8
 * prices it.
 */
const ALLOCATED_AMOUNT_METERS = {
  ...BACKOFFICE_AI_COST_METERS,
  transcriptionAudioMs: BACKOFFICE_TRANSCRIPTION_METERS.audio,
  transcriptionNanoEur: BACKOFFICE_TRANSCRIPTION_METERS.cost,
} as const;

type AllocatedAmountField = keyof typeof ALLOCATED_AMOUNT_METERS;

const ALLOCATED_AMOUNT_FIELDS = Object.keys(ALLOCATED_AMOUNT_METERS) as AllocatedAmountField[];

/** The meters allocation trackers keep. */
const ALLOCATED_METERS = new Set<string>(Object.values(ALLOCATED_AMOUNT_METERS));

type AllocatedAmounts = Record<AllocatedAmountField, bigint>;

const FIELD_OF_METER = new Map<string, AllocatedAmountField>(
  ALLOCATED_AMOUNT_FIELDS.map((field) => [ALLOCATED_AMOUNT_METERS[field], field]),
);

function noAmounts(): AllocatedAmounts {
  return Object.fromEntries(
    ALLOCATED_AMOUNT_FIELDS.map((field) => [field, 0n]),
  ) as AllocatedAmounts;
}

function addAmounts(sum: AllocatedAmounts, amounts: AllocatedAmounts) {
  for (const field of ALLOCATED_AMOUNT_FIELDS) {
    sum[field] += amounts[field];
  }
}

function aiCost(amounts: AllocatedAmounts): BillingAiCost {
  const { total, agents, models, workersAi, webSearch } = amounts;
  return {
    total: total.toString(),
    agents: agents.toString(),
    models: models.toString(),
    workersAi: workersAi.toString(),
    webSearch: webSearch.toString(),
    // Each charge adds to the total and one kind, but those before kinds to the total alone.
    uncategorized: (total - agents - models - workersAi - webSearch).toString(),
    transcription: {
      audioMs: amounts.transcriptionAudioMs.toString(),
      nanoEur: amounts.transcriptionNanoEur.toString(),
    },
  };
}

type AllocationTrackerAmount = { period: string; path: string; meter: string; quantity: bigint };

/** The columns reads sum trackers from; the others are not read. */
const ALLOCATION_TRACKER_AMOUNT_COLUMNS = ["period", "path", "meter", "quantity"] as const;

/** Tracker rows' amounts by path, then period. */
function amountsByPath(trackers: readonly AllocationTrackerAmount[]) {
  const byPath = new Map<string, Map<string, AllocatedAmounts>>();
  for (const tracker of trackers) {
    const byPeriod = byPath.get(tracker.path) ?? new Map<string, AllocatedAmounts>();
    byPath.set(tracker.path, byPeriod);
    const amounts = byPeriod.get(tracker.period) ?? noAmounts();
    byPeriod.set(tracker.period, amounts);
    amounts[FIELD_OF_METER.get(tracker.meter)!] += tracker.quantity;
  }
  return byPath;
}

/**
 * A node's cost in its periods, and its children's in theirs, from tracker rows, which hold
 * everything under them: the costliest children over `rankChildrenBy`, and the rest summed. Every
 * child is read and ranked, but only those returned are built.
 */
function allocationNode(
  input: BillingAllocationBranchInput,
  rankChildrenBy: readonly string[],
  node: { path: string },
  nodeTrackers: readonly AllocationTrackerAmount[],
  childTrackers: readonly AllocationTrackerAmount[],
): BillingAllocationBranch {
  const nodeAmounts = amountsByPath(nodeTrackers).get(node.path);
  const nodeAt = (period: string) => nodeAmounts?.get(period) ?? noAmounts();
  const byChild = amountsByPath(childTrackers);
  const childAt = (path: string, period: string) => byChild.get(path)?.get(period) ?? noAmounts();
  const { periods: childPeriods, limit } = input.children;
  const children = [...byChild.keys()]
    .map((path) => ({
      path,
      ranking: rankChildrenBy.reduce((sum, period) => sum + childAt(path, period).total, 0n),
    }))
    .sort((left, right) =>
      left.ranking === right.ranking
        ? left.path.localeCompare(right.path)
        : left.ranking > right.ranking
          ? -1
          : 1,
    );
  const shown = children.slice(0, limit);
  const others = children.slice(limit);
  const sumAt = (paths: readonly { path: string }[], period: string) => {
    const sum = noAmounts();
    for (const { path } of paths) {
      addAmounts(sum, childAt(path, period));
    }
    return sum;
  };
  return {
    periods: input.periods.map((period) => ({ period, cost: aiCost(nodeAt(period)) })),
    own: childPeriods.map((period) => {
      const cost = nodeAt(period);
      const inChildren = sumAt(children, period);
      const own = noAmounts();
      for (const field of ALLOCATED_AMOUNT_FIELDS) {
        own[field] = cost[field] - inChildren[field];
      }
      return { period, cost: aiCost(own) };
    }),
    children: shown.map(({ path }) => ({
      segment: lastAllocationSegment(path),
      periods: childPeriods.map((period) => ({ period, cost: aiCost(childAt(path, period)) })),
    })),
    otherChildren: {
      count: others.length,
      periods: childPeriods.map((period) => ({ period, cost: aiCost(sumAt(others, period)) })),
    },
  };
}

function allocationRoots(
  trackers: readonly { path: string; meter: string; quantity: bigint }[],
): BillingAllocationRoot[] {
  const byPath = new Map<string, AllocatedAmounts>();
  for (const tracker of trackers) {
    const amounts = byPath.get(tracker.path) ?? noAmounts();
    byPath.set(tracker.path, amounts);
    amounts[FIELD_OF_METER.get(tracker.meter)!] += tracker.quantity;
  }
  return [...byPath]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([path, amounts]) => ({ ...allocationRoot(path), cost: aiCost(amounts) }));
}

export const billingFragmentDefinition = defineFragment("billing")
  .extend(withDatabase(billingFragmentSchema))
  .providesBaseService(({ defineService }) =>
    defineService({
      recordEvent: function (rawInput: BillingEventInput) {
        const input = billingEventInputSchema.parse(rawInput);
        const occurredAt = new Date(input.occurredAt);
        const period = billingPeriodForDate(occurredAt);
        const scopeKey = backofficeScopePathSegment(input.scope);
        const allocationNodes = allocationTrackerNodes(input.allocation);
        const allocatedMeasurements = input.measurements.filter(({ meter }) =>
          ALLOCATED_METERS.has(meter),
        );

        return this.serviceTx(billingFragmentSchema, { name: "billing.recordEvent" })
          .retrieve((uow) =>
            uow
              .findFirst("billing_event", (b) =>
                b.whereIndex("primary", (eb) => eb("id", "=", input.id)),
              )
              .find("billing_tracker", (b) =>
                b.whereIndex(BILLING_TRACKER_INDEX_NAME, (eb) =>
                  eb.and(eb("scopeKey", "=", scopeKey), eb("period", "=", period)),
                ),
              )
              .find("billing_limit", (b) => b.whereIndex(BILLING_LIMIT_METER_INDEX_NAME))
              .find("billing_tracker", (b) =>
                b.whereIndex(BILLING_STATEMENT_TRACKER_INDEX_NAME, (eb) =>
                  eb.and(
                    eb("period", "=", period),
                    eb("meter", "in", usageLimitedMeterSchema.options),
                  ),
                ),
              )
              .find("billing_allocation_tracker", (b) =>
                b.whereIndex(BILLING_ALLOCATION_TRACKER_INDEX_NAME, (eb) =>
                  eb.and(
                    eb("period", "=", period),
                    eb("depth", "in", [...new Set(allocationNodes.map(({ depth }) => depth))]),
                    eb(
                      "path",
                      "in",
                      allocationNodes.map(({ path }) => path),
                    ),
                  ),
                ),
              ),
          )
          .mutate(
            ({
              uow,
              retrieveResult: [
                existingEvent,
                existingTrackers,
                customLimits,
                limitedTrackers,
                allocationTrackers,
              ],
            }) => {
              if (existingEvent) {
                assertIdempotentEventMatches(existingEvent, input, scopeKey, period, occurredAt);
                return {
                  accepted: false,
                  eventId: input.id,
                  period,
                  reachedLimits: [],
                } satisfies RecordedBillingEvent;
              }

              const now = uow.now();
              // Concurrent writers race to create the same event or a meter's first tracker; the loser
              // retries against the winner's row instead of failing.
              const retryOnUniqueConflict = { retryOnUniqueConflict: () => true };
              uow.create(
                "billing_event",
                {
                  id: input.id,
                  scopeKey,
                  scope: input.scope,
                  source: input.source,
                  eventType: input.eventType,
                  period,
                  occurredAt,
                  measurements: input.measurements,
                  metadata: input.metadata ?? null,
                  allocation: input.allocation,
                  createdAt: now,
                },
                retryOnUniqueConflict,
              );

              // Each node on the allocation's paths adds what the event cost.
              const allocationTrackersByKey = new Map(
                allocationTrackers.map(
                  (tracker) => [JSON.stringify([tracker.path, tracker.meter]), tracker] as const,
                ),
              );
              for (const node of allocationNodes) {
                for (const measurement of allocatedMeasurements) {
                  const existingTracker = allocationTrackersByKey.get(
                    JSON.stringify([node.path, measurement.meter]),
                  );
                  if (existingTracker) {
                    uow.update("billing_allocation_tracker", existingTracker.id, (b) =>
                      b
                        .set({
                          quantity: existingTracker.quantity + BigInt(measurement.quantity),
                          updatedAt: now,
                        })
                        .check(),
                    );
                  } else {
                    uow.create(
                      "billing_allocation_tracker",
                      {
                        period,
                        depth: node.depth,
                        path: node.path,
                        meter: measurement.meter,
                        quantity: BigInt(measurement.quantity),
                        updatedAt: now,
                      },
                      retryOnUniqueConflict,
                    );
                  }
                }
              }

              const trackersByMeter = new Map(
                existingTrackers.map((tracker) => [tracker.meter, tracker] as const),
              );

              for (const measurement of input.measurements) {
                const existingTracker = trackersByMeter.get(measurement.meter);
                if (existingTracker) {
                  if (existingTracker.unit !== measurement.unit) {
                    throw new Error(
                      `BILLING_METER_UNIT_CONFLICT:${measurement.meter}:${existingTracker.unit}:${measurement.unit}`,
                    );
                  }

                  const existingFirstOccurredAt = new Date(existingTracker.firstOccurredAt);
                  const existingLastOccurredAt = new Date(existingTracker.lastOccurredAt);
                  uow.update("billing_tracker", existingTracker.id, (b) =>
                    b
                      .set({
                        quantity: existingTracker.quantity + BigInt(measurement.quantity),
                        eventCount: existingTracker.eventCount + 1n,
                        firstOccurredAt:
                          existingFirstOccurredAt.getTime() > occurredAt.getTime()
                            ? occurredAt
                            : existingTracker.firstOccurredAt,
                        lastOccurredAt:
                          existingLastOccurredAt.getTime() < occurredAt.getTime()
                            ? occurredAt
                            : existingTracker.lastOccurredAt,
                        updatedAt: now,
                      })
                      .check(),
                  );
                  continue;
                }

                uow.create(
                  "billing_tracker",
                  {
                    scopeKey,
                    scope: input.scope,
                    period,
                    meter: measurement.meter,
                    unit: measurement.unit,
                    quantity: BigInt(measurement.quantity),
                    eventCount: 1n,
                    firstOccurredAt: occurredAt,
                    lastOccurredAt: occurredAt,
                    createdAt: now,
                    updatedAt: now,
                  },
                  retryOnUniqueConflict,
                );
              }

              return {
                accepted: true,
                eventId: input.id,
                period,
                reachedLimits: usageLimitsReachedBy(
                  usageLimitStatuses({ customLimits, trackers: limitedTrackers }),
                  input.measurements,
                ),
              } satisfies RecordedBillingEvent;
            },
          )
          .build();
      },

      getStatement: function (rawInput: BillingStatementInput) {
        const input = billingStatementInputSchema.parse(rawInput);

        return this.serviceTx(billingFragmentSchema)
          .retrieve((uow) =>
            uow.find("billing_tracker", (b) =>
              b
                .whereIndex(BILLING_STATEMENT_TRACKER_INDEX_NAME, (eb) =>
                  eb("period", "=", input.period),
                )
                .orderByIndex(BILLING_STATEMENT_TRACKER_INDEX_NAME, "asc"),
            ),
          )
          .transformRetrieve(
            ([trackers]) =>
              ({
                period: input.period,
                trackers: aggregateStatementTrackers(trackers),
              }) satisfies BillingStatement,
          )
          .build();
      },

      /** The owner's limits and what it used of them in `period`, across all of its scopes. */
      getUsageLimits: function ({ period }: { period: string }) {
        return this.serviceTx(billingFragmentSchema)
          .retrieve((uow) =>
            uow
              .find("billing_limit", (b) => b.whereIndex(BILLING_LIMIT_METER_INDEX_NAME))
              .find("billing_tracker", (b) =>
                b.whereIndex(BILLING_STATEMENT_TRACKER_INDEX_NAME, (eb) =>
                  eb.and(
                    eb("period", "=", period),
                    eb("meter", "in", usageLimitedMeterSchema.options),
                  ),
                ),
              ),
          )
          .transformRetrieve(
            ([customLimits, trackers]) =>
              ({
                period,
                limits: usageLimitStatuses({ customLimits, trackers }),
              }) satisfies UsageLimits,
          )
          .build();
      },

      /** Sets the owner's limit on `meter`, answering its limits as they are afterwards. */
      setUsageLimit: function ({
        meter,
        setting,
        period,
      }: {
        meter: UsageLimitedMeter;
        setting: UsageLimitSetting;
        period: string;
      }) {
        return this.serviceTx(billingFragmentSchema)
          .retrieve((uow) =>
            uow
              .find("billing_limit", (b) => b.whereIndex(BILLING_LIMIT_METER_INDEX_NAME))
              .find("billing_tracker", (b) =>
                b.whereIndex(BILLING_STATEMENT_TRACKER_INDEX_NAME, (eb) =>
                  eb.and(
                    eb("period", "=", period),
                    eb("meter", "in", usageLimitedMeterSchema.options),
                  ),
                ),
              ),
          )
          .mutate(({ uow, retrieveResult: [customLimits, trackers] }) => {
            const existing = customLimits.find((limit) => limit.meter === meter);
            if (setting.kind === "default") {
              if (existing) {
                uow.delete("billing_limit", existing.id, (b) => b.check());
              }
            } else if (existing) {
              uow.update("billing_limit", existing.id, (b) =>
                b.set({ limit: setting, updatedAt: uow.now() }).check(),
              );
            } else {
              uow.create("billing_limit", { meter, limit: setting, updatedAt: uow.now() });
            }
            const otherLimits = customLimits.filter((limit) => limit.meter !== meter);
            return {
              period,
              limits: usageLimitStatuses({
                customLimits:
                  setting.kind === "default"
                    ? otherLimits
                    : [...otherLimits, { meter, limit: setting }],
                trackers,
              }),
            } satisfies UsageLimits;
          })
          .build();
      },

      /**
       * The root of every owner's axis that was allocated anything in `period`, by owner and axis:
       * the period's rows at depth 0, one per root and cost meter.
       */
      getAllocationRoots: function (period: string) {
        return this.serviceTx(billingFragmentSchema)
          .retrieve((uow) =>
            uow.find("billing_allocation_tracker", (b) =>
              b.whereIndex(BILLING_ALLOCATION_TRACKER_INDEX_NAME, (eb) =>
                eb.and(eb("period", "=", period), eb("depth", "=", 0)),
              ),
            ),
          )
          .transformRetrieve(([trackers]) => allocationRoots(trackers))
          .build();
      },

      /**
       * What AI cost at a node of an owner's tree on one axis, and at each of its children: the
       * node's rows in its periods, and its children's in theirs, one range of the index one
       * deeper, one row per period, node, and cost meter. Grandchildren and deeper are in the
       * range but not read. Children rank by what they cost in `rankChildrenBy`, of the periods
       * they are read in: all of them, but for `billing.allocations.node`'s older reads.
       */
      getAllocationBranch: function (
        input: BillingAllocationBranchInput,
        rankChildrenBy: readonly string[],
      ) {
        const node = allocationNodeRange(input);
        return this.serviceTx(billingFragmentSchema)
          .retrieve((uow) =>
            uow
              .find("billing_allocation_tracker", (b) =>
                b
                  .whereIndex(BILLING_ALLOCATION_TRACKER_INDEX_NAME, (eb) =>
                    eb.and(
                      eb("period", "in", input.periods),
                      eb("depth", "=", node.depth),
                      eb("path", "=", node.path),
                    ),
                  )
                  .select(ALLOCATION_TRACKER_AMOUNT_COLUMNS),
              )
              .find("billing_allocation_tracker", (b) =>
                b
                  .whereIndex(BILLING_ALLOCATION_TRACKER_INDEX_NAME, (eb) =>
                    eb.and(
                      eb("period", "in", input.children.periods),
                      eb("depth", "=", node.depth + 1),
                      eb("path", ">", node.path),
                      eb("path", "<", node.end),
                    ),
                  )
                  .select(ALLOCATION_TRACKER_AMOUNT_COLUMNS),
              ),
          )
          .transformRetrieve(([nodeTrackers, childTrackers]) =>
            allocationNode(input, rankChildrenBy, node, nodeTrackers, childTrackers),
          )
          .build();
      },

      /**
       * What `scope` used in `period`, in one read: its own meters, which exclude its projects' and
       * apps', each a scope of its own, and its costliest workflow files.
       */
      getScopeUsage: function ({
        scope,
        period,
      }: {
        scope: BackofficeContextScope;
        period: string;
      }) {
        const scopeKey = backofficeScopePathSegment(scope);
        const workflows = {
          ...workflowsAllocationNode(scope),
          periods: [period],
          children: { periods: [period], limit: BILLING_ALLOCATION_NODE_MAX_CHILDREN },
        };
        const node = allocationNodeRange(workflows);
        return this.serviceTx(billingFragmentSchema)
          .retrieve((uow) =>
            uow
              .find("billing_tracker", (b) =>
                b
                  .whereIndex(BILLING_TRACKER_INDEX_NAME, (eb) =>
                    eb.and(eb("scopeKey", "=", scopeKey), eb("period", "=", period)),
                  )
                  .orderByIndex(BILLING_TRACKER_INDEX_NAME, "asc"),
              )
              .find("billing_allocation_tracker", (b) =>
                b
                  .whereIndex(BILLING_ALLOCATION_TRACKER_INDEX_NAME, (eb) =>
                    eb.and(
                      eb("period", "=", period),
                      eb("depth", "=", node.depth),
                      eb("path", "=", node.path),
                    ),
                  )
                  .select(ALLOCATION_TRACKER_AMOUNT_COLUMNS),
              )
              .find("billing_allocation_tracker", (b) =>
                b
                  .whereIndex(BILLING_ALLOCATION_TRACKER_INDEX_NAME, (eb) =>
                    eb.and(
                      eb("period", "=", period),
                      eb("depth", "=", node.depth + 1),
                      eb("path", ">", node.path),
                      eb("path", "<", node.end),
                    ),
                  )
                  .select(ALLOCATION_TRACKER_AMOUNT_COLUMNS),
              ),
          )
          .transformRetrieve(([trackers, nodeTrackers, fileTrackers]): BillingScopeUsage => {
            const files = allocationNode(
              workflows,
              workflows.children.periods,
              node,
              nodeTrackers,
              fileTrackers,
            );
            return {
              period,
              meters: trackers.map(normalizeTracker).map((tracker) => ({
                meter: tracker.meter,
                unit: tracker.unit,
                quantity: tracker.quantity,
                eventCount: tracker.eventCount,
                firstOccurredAt: tracker.firstOccurredAt,
                lastOccurredAt: tracker.lastOccurredAt,
              })),
              workflows: {
                files: files.children.map(({ segment, periods: [{ cost }] }) => ({
                  path: segment,
                  cost,
                })),
                otherFiles: {
                  count: files.otherChildren.count,
                  cost: files.otherChildren.periods[0].cost,
                },
              },
            };
          })
          .build();
      },

      getTrackers: function (rawInput: BillingTrackerPageInput) {
        const input = billingTrackerPageInputSchema.parse(rawInput);
        const period = billingPeriodSchema.parse(input.period);
        const scopeKey = backofficeScopePathSegment(input.scope);
        const cursor = decodeBillingTrackerCursor({
          encodedCursor: input.cursor,
          scope: input.scope,
          period,
        });
        const effectivePageSize = cursor?.pageSize ?? input.pageSize;
        const summaryMeter = input.summaryMeter ?? "";

        return this.serviceTx(billingFragmentSchema)
          .retrieve((uow) =>
            uow
              .findWithCursor("billing_tracker", (b) => {
                const query = b
                  .whereIndex(BILLING_TRACKER_INDEX_NAME, (eb) =>
                    eb.and(eb("scopeKey", "=", scopeKey), eb("period", "=", period)),
                  )
                  .orderByIndex(BILLING_TRACKER_INDEX_NAME, "asc")
                  .pageSize(effectivePageSize);

                return cursor ? query.after(cursor) : query;
              })
              .findFirst("billing_tracker", (b) =>
                b.whereIndex(BILLING_TRACKER_INDEX_NAME, (eb) =>
                  eb.and(
                    eb("scopeKey", "=", scopeKey),
                    eb("period", "=", period),
                    eb("meter", "=", summaryMeter),
                  ),
                ),
              ),
          )
          .transformRetrieve(
            ([page, summaryTracker]) =>
              ({
                trackers: page.items.map(normalizeTracker),
                ...(page.cursor ? { nextCursor: page.cursor.encode() } : {}),
                hasNextPage: page.hasNextPage,
                summaryTracker: summaryTracker ? normalizeTracker(summaryTracker) : null,
              }) satisfies BillingTrackerPage,
          )
          .build();
      },
    }),
  )
  .build();
