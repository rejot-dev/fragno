import type { BillingScopeUsage } from "@fragno-dev/backoffice-api/v0/billing";

import { formatScopeUsageOutput } from "@/fragno/billing/usage-text";
import { defineCliArgsParser } from "@/fragno/runtime-tools/bash-cli";

import {
  backofficeApiOperationToolFields,
  defineBackofficeRuntimeTool,
  defineBackofficeRuntimeToolFamily,
  type BackofficeToolContext,
} from "../runtime-tools";

/** What a scope used, in the ledger of the root owner that pays for its work. */
export type BillingScopeUsageRuntime = {
  readScopeUsage(period: string): Promise<BillingScopeUsage>;
};

type ScopeUsageToolContext = BackofficeToolContext<{
  billingScopeUsage?: BillingScopeUsageRuntime;
}>;

const periodOption = {
  name: "period",
  required: true,
  valueRequired: true,
  valueName: "YYYY-MM",
  description: "The UTC month.",
};

export const billingScopeUsageToolFamily = defineBackofficeRuntimeToolFamily({
  namespace: "billing",
  tools: [
    defineBackofficeRuntimeTool({
      ...backofficeApiOperationToolFields("billing.usage.scope"),
      namespace: "billing",
      name: "scopeUsage",
      activity: { label: "Read scope usage", target: (input) => input.period },
      execute: async ({ period }, context: ScopeUsageToolContext) =>
        await context.runtimes.billingScopeUsage!.readScopeUsage(period),
      adapters: {
        bash: {
          command: "billing.usage.scope",
          help: {
            summary: "Read what the current scope used in a UTC month, and its workflows' cost.",
            options: [periodOption],
            examples: [
              "billing.usage.scope --period 2026-12",
              "billing.usage.scope --period 2026-12 --format json",
            ],
          },
          parse: defineCliArgsParser("billing.usage.scope", {
            period: { kind: "string", required: true },
          }),
          format: formatScopeUsageOutput,
        },
      },
    }),
  ],
  isAvailable: (context: ScopeUsageToolContext) => !!context.runtimes.billingScopeUsage,
});
