// What the AWS account used on Bedrock over the last days (30 unless given), through the AWS CLI
// with the caller's credentials: tokens per inference profile Backoffice calls, from CloudWatch in
// the region it calls each from, and Bedrock's cost from Cost Explorer, with what credits covered.
//
//   pnpm --filter @fragno-apps/infra bedrock:usage [days]
//
// The account's figures, not Leyway's alone: CloudWatch and Cost Explorer cannot tell Backoffice's
// calls from anyone else's on the same profiles, such as a developer's own agent or a console
// playground.
//
// Needs cloudwatch:GetMetricData in those regions and ce:GetCostAndUsage, which costs $0.01 a page.
import { spawnSync } from "node:child_process";

import { claudeProfiles } from "../src/bedrock-models.ts";

const METRICS = {
  calls: "Invocations",
  input: "InputTokenCount",
  output: "OutputTokenCount",
  cacheRead: "CacheReadInputTokenCount",
  cacheWrite: "CacheWriteInputTokenCount",
} as const;
type Measure = keyof typeof METRICS;

const days = Number(process.argv[2] ?? 30);
if (!Number.isInteger(days) || days < 1 || days > 455) {
  throw new Error("Give the number of days as a whole number from 1 to 455.");
}
const DAY_MS = 86_400_000;
const end = new Date(Math.ceil(Date.now() / DAY_MS) * DAY_MS);
const start = new Date(end.getTime() - days * DAY_MS);

function aws(args: string[]): unknown {
  const result = spawnSync("aws", [...args, "--output", "json"], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`aws ${args.slice(0, 2).join(" ")} failed: ${result.stderr || result.error}`);
  }
  return JSON.parse(result.stdout);
}

type MetricDataResult = {
  Id: string;
  Values: number[];
  StatusCode: "Complete" | "PartialData" | "Forbidden" | "InternalError";
};

/**
 * The sums of each measure for `profileIds` in `region`. Each series is named exactly, by the
 * ModelId dimension alone: a search would only find series with data in the last two weeks.
 */
function tokensIn(region: string, profileIds: string[]): Map<string, Record<Measure, number>> {
  const measures = Object.keys(METRICS) as Measure[];
  const queries = profileIds.flatMap((profileId, profile) =>
    measures.map((measure) => ({
      Id: `p${profile}_${measure}`,
      MetricStat: {
        Metric: {
          Namespace: "AWS/Bedrock",
          MetricName: METRICS[measure],
          Dimensions: [{ Name: "ModelId", Value: profileId }],
        },
        Period: 86_400,
        Stat: "Sum",
      },
    })),
  );
  const sums = new Map<string, number>();
  // A page ends a series with PartialData when the next page continues it.
  const statuses = new Map<string, MetricDataResult["StatusCode"]>();
  let nextToken: string | undefined;
  do {
    const page = aws([
      "cloudwatch",
      "get-metric-data",
      "--region",
      region,
      "--start-time",
      start.toISOString(),
      "--end-time",
      end.toISOString(),
      "--metric-data-queries",
      JSON.stringify(queries),
      ...(nextToken ? ["--next-token", nextToken] : []),
    ]) as { MetricDataResults: MetricDataResult[]; NextToken?: string };
    for (const result of page.MetricDataResults) {
      sums.set(
        result.Id,
        (sums.get(result.Id) ?? 0) + result.Values.reduce((total, value) => total + value, 0),
      );
      statuses.set(result.Id, result.StatusCode);
    }
    nextToken = page.NextToken;
  } while (nextToken);

  // A series CloudWatch did not return at all is as incomplete as one it cut short; one that came
  // back Complete without datapoints is a real zero.
  const incomplete = queries.flatMap(({ Id }) => {
    const status = statuses.get(Id);
    return status === "Complete" ? [] : [[Id, status ?? "missing"] as const];
  });
  if (incomplete.length > 0) {
    throw new Error(
      `CloudWatch did not return every series in ${region}: ${incomplete.map(([id, status]) => `${id} ${status}`).join(", ")}`,
    );
  }
  return new Map(
    profileIds.map((profileId, profile) => [
      profileId,
      Object.fromEntries(
        measures.map((measure) => [measure, sums.get(`p${profile}_${measure}`) ?? 0]),
      ) as Record<Measure, number>,
    ]),
  );
}

type CostGroup = { Keys: [string, string]; Metrics: { UnblendedCost: { Amount: string } } };

/** Bedrock's cost per service, which names each model for third-party ones, and record type. */
function bedrockCost(): Map<string, Map<string, number>> {
  const byService = new Map<string, Map<string, number>>();
  let nextPageToken: string | undefined;
  do {
    const page = aws([
      "ce",
      "get-cost-and-usage",
      "--region",
      "us-east-1",
      "--time-period",
      `Start=${start.toISOString().slice(0, 10)},End=${end.toISOString().slice(0, 10)}`,
      "--granularity",
      "MONTHLY",
      "--metrics",
      "UnblendedCost",
      "--group-by",
      "Type=DIMENSION,Key=SERVICE",
      "Type=DIMENSION,Key=RECORD_TYPE",
      ...(nextPageToken ? ["--next-page-token", nextPageToken] : []),
    ]) as { ResultsByTime: { Groups: CostGroup[] }[]; NextPageToken?: string };
    for (const { Groups } of page.ResultsByTime) {
      for (const { Keys, Metrics } of Groups) {
        const [service, recordType] = Keys;
        // Anthropic's models bill through AWS Marketplace as "Claude … (Amazon Bedrock Edition)".
        if (!/bedrock/i.test(service)) {
          continue;
        }
        const types = byService.get(service) ?? new Map<string, number>();
        types.set(recordType, (types.get(recordType) ?? 0) + Number(Metrics.UnblendedCost.Amount));
        byService.set(service, types);
      }
    }
    nextPageToken = page.NextPageToken;
  } while (nextPageToken);
  return byService;
}

const count = new Intl.NumberFormat("en-US");
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

console.log(
  `The AWS account's Bedrock usage from ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}, Leyway's and anyone else's\n`,
);
const profilesByRegion = Map.groupBy(claudeProfiles(), ({ region }) => region);
const rows = [...profilesByRegion].flatMap(([region, profiles]) =>
  [
    ...tokensIn(
      region,
      profiles.map(({ profileId }) => profileId),
    ),
  ].map(([profileId, sums]) => ({
    region,
    profile: profileId,
    calls: count.format(sums.calls),
    input: count.format(sums.input),
    output: count.format(sums.output),
    "cache read": count.format(sums.cacheRead),
    "cache write": count.format(sums.cacheWrite),
  })),
);
console.table(rows);

const costs = [...bedrockCost()].map(([service, types]) => ({
  service,
  usage: usd.format(types.get("Usage") ?? 0),
  credits: usd.format(types.get("Credit") ?? 0),
  charged: usd.format([...types.values()].reduce((total, amount) => total + amount, 0)),
}));
console.log("\nCost (Cost Explorer lags by up to a day)");
if (costs.length === 0) {
  console.log("No Bedrock cost.");
} else {
  console.table(costs);
}
