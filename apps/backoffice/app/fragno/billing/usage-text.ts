import type { BillingScopeUsage } from "@fragno-dev/backoffice-api/v0/billing";

import type {
  AutomationCommandExecutionResult,
  AutomationCommandOutputOptions,
} from "@/fragno/runtime-tools/automation-types";

import { formatNanoUsd } from "./nano-usd";

const INTEGER_FORMATTER = new Intl.NumberFormat("en-US");

/** A meter's quantity in its unit: costs as dollars, anything else counted. */
function formatQuantity(quantity: string, unit: string): string {
  return unit === "nano-usd"
    ? formatNanoUsd(quantity)
    : `${INTEGER_FORMATTER.format(BigInt(quantity))} ${unit}`;
}

function formatEvents(count: string): string {
  return `${INTEGER_FORMATTER.format(BigInt(count))} ${count === "1" ? "event" : "events"}`;
}

/** Rows of left-aligned columns, as the terminal shows tables. */
function columns(rows: readonly (readonly string[])[]): string[] {
  const widths = rows[0].map((_, index) => Math.max(...rows.map((row) => row[index].length)));
  return rows.map((row) =>
    `  ${row.map((cell, index) => cell.padEnd(widths[index])).join("  ")}`.trimEnd(),
  );
}

function meterLines(meters: BillingScopeUsage["meters"]): string[] {
  return meters.length === 0
    ? ["  No usage recorded."]
    : columns(
        meters.map(({ meter, quantity, unit, eventCount }) => [
          meter,
          formatQuantity(quantity, unit),
          formatEvents(eventCount),
        ]),
      );
}

function scopeUsageText({ period, meters, workflows }: BillingScopeUsage): string {
  const { files, otherFiles } = workflows;
  const workflowRows = [
    ...files.map(({ path, cost }) => [path, formatNanoUsd(cost.total)]),
    ...(otherFiles.count > 0
      ? [
          [
            `${otherFiles.count} other ${otherFiles.count === 1 ? "file" : "files"}`,
            formatNanoUsd(otherFiles.cost.total),
          ],
        ]
      : []),
  ];
  return [
    `Usage in ${period}:`,
    ...meterLines(meters),
    "Workflows by AI cost:",
    ...(workflowRows.length === 0 ? ["  No workflow cost recorded."] : columns(workflowRows)),
  ].join("\n");
}

/** A scope's usage, as `billing.usage.scope` and `admin.usage.scope` print it. */
export function formatScopeUsageOutput(
  usage: BillingScopeUsage,
  options: AutomationCommandOutputOptions,
): AutomationCommandExecutionResult {
  return options.format === "json" || options.print
    ? { data: usage }
    : { data: usage, stdout: `${scopeUsageText(usage)}\n` };
}
