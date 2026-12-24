import { assert, describe, expect, test } from "vitest";

import {
  hasPiBillingUsage,
  piBillingCountersFromUsage,
  subtractPiBillingCounters,
  type PiBillingUsageInput,
} from "./usage-counters";

const usage: PiBillingUsageInput = {
  input: 100,
  output: 25,
  cacheRead: 50,
  cacheWrite: 10,
  totalTokens: 185,
  cost: {
    input: 0.0003,
    output: 0.000375,
    cacheRead: 0.000015,
    cacheWrite: 0.0000375,
    total: 0.0007275,
  },
};

describe("durable Pi billing counters", () => {
  test("normalizes cumulative usage before calculating an integer delta", () => {
    const through = piBillingCountersFromUsage([
      usage,
      {
        input: 20,
        output: 5,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 25,
        cost: {
          input: 0.000_000_000_6,
          output: 0.000_000_000_4,
          cacheRead: 0,
          cacheWrite: 0,
          total: 0.000_000_001,
        },
      },
    ]);
    const delivered = piBillingCountersFromUsage([usage]);
    const delta = subtractPiBillingCounters(through, delivered);

    expect(delta).toEqual({
      inputTokens: 20,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 25,
      inputNanoUsd: 1,
      outputNanoUsd: 0,
      cacheReadNanoUsd: 0,
      cacheWriteNanoUsd: 0,
      totalNanoUsd: 1,
    });
    assert(hasPiBillingUsage(delta));
    expect(() => subtractPiBillingCounters(delivered, through)).toThrow(
      "PI_BILLING_COUNTER_REGRESSION:inputTokens:120:100",
    );
  });
});
