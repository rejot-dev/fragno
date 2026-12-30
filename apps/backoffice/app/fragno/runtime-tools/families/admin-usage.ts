import { backofficeApiV0 } from "@leyway/api/v0";
import { ACTION_HINTS } from "@leyway/api/v0/shared/action-hints";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";
import {
  backofficePublicScopeCodec,
  formatBackofficeScopeSegment,
  isBackofficeScopeParseError,
  type BackofficePublicScope,
} from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import { backofficePublicScopeFromPathSegment } from "@/backoffice-runtime/route-scope";
import { billingPeriodSchema } from "@/fragno/billing/contracts";
import { formatScopeUsageOutput } from "@/fragno/billing/usage-text";

import { defineCliArgsParser } from "../bash-cli";
import { defineBackofficeRuntimeTool } from "../runtime-tools";
import { requireSystemAdminRuntime, type AdminSystemToolContext } from "./admin-system-runtime";

// A ledger holds what its owner's people did, so reading it needs user management as well as
// organization management, as usage limits do.
const usagePermissions = [
  BACKOFFICE_PERMISSION.admin.organizationsManage,
  BACKOFFICE_PERMISSION.admin.usersManage,
] as const;

// Apps are installed by an organization or a person, and projects belong to an organization or to
// an app's workspace, so owners nest.
const SCOPE_FORMAT =
  "org:<slug>, user:<userId>, app:<org:<slug> | user:<userId>>:<appId>, or project:<org:<slug> | app:…>:<projectId>, such as project:app:user:<userId>:<appId>:<projectId>";

/** A scope as administrators name it, organizations by slug; System has no ledger. */
const publicScopeSchema = z
  .string()
  .trim()
  .min(1)
  .describe(SCOPE_FORMAT)
  .transform((scope, context) => {
    try {
      return backofficePublicScopeFromPathSegment(scope);
    } catch (error) {
      if (!isBackofficeScopeParseError(error)) {
        throw error;
      }
      context.addIssue({ code: "custom", message: error.message });
      return z.NEVER;
    }
  });

function scopeName(scope: BackofficePublicScope): string {
  return formatBackofficeScopeSegment(scope, backofficePublicScopeCodec);
}

const periodOption = {
  name: "period",
  required: true,
  valueRequired: true,
  valueName: "YYYY-MM",
  description: "The UTC month.",
};

const usageArgs = {
  scope: { kind: "string", required: true },
  period: { kind: "string", required: true },
} as const;

const scopeUsageTool = defineBackofficeRuntimeTool({
  id: "admin.usage.scope",
  namespace: "admin",
  name: "usageScope",
  activity: {
    label: "Read scope usage",
    target: ({ scope, period }) => `${scopeName(scope)} in ${period}`,
  },
  description:
    "Read what any scope used in a UTC month, from its owner's ledger: each meter's usage for work in the scope itself, not in its projects or apps, and what AI cost its costliest workflow files. Costs are in nano-USD.",
  hints: ACTION_HINTS.reads,
  requiredPermissions: usagePermissions,
  inputSchema: z.strictObject({
    scope: publicScopeSchema,
    period: billingPeriodSchema.describe("The UTC month, YYYY-MM."),
  }),
  outputSchema: backofficeApiV0.operations["billing.usage.scope"].output,
  execute: async (input, context: AdminSystemToolContext) =>
    await requireSystemAdminRuntime(context, "usage").getScopeUsage(input),
  adapters: {
    bash: {
      command: "admin.usage.scope",
      help: {
        summary: "Read what any scope used in a UTC month, and its workflows' cost.",
        options: [
          {
            name: "scope",
            required: true,
            valueRequired: true,
            valueName: "scope",
            description: SCOPE_FORMAT,
          },
          periodOption,
        ],
        examples: [
          "admin.usage.scope --scope org:acme --period 2026-12",
          "admin.usage.scope --scope project:org:acme:<projectId> --period 2026-12",
          "admin.usage.scope --scope app:user:<userId>:<appId> --period 2026-12",
          "admin.usage.scope --scope project:app:org:acme:<appId>:<projectId> --period 2026-12",
        ],
      },
      parse: defineCliArgsParser("admin.usage.scope", usageArgs),
      format: formatScopeUsageOutput,
    },
  },
});

export const adminUsageRuntimeTools = [scopeUsageTool] as const;
