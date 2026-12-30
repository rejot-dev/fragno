import { ACTION_HINTS } from "@leyway/api/v0/shared/action-hints";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";
import {
  backofficePublicScopeCodec,
  formatBackofficeScopeSegment,
  isBackofficeScopeParseError,
  parseBackofficeScopeSegment,
  type BackofficePublicScope,
} from "@leyway/api/v0/shared/scope";
import { z } from "zod";

import {
  DURABLE_HOOK_OBJECT_IDS,
  DURABLE_HOOK_OBJECTS,
  type DurableHookObjectId,
} from "@/fragno/durable-hook-objects";

import { defineCliArgsParser, formatted } from "../bash-cli";
import { defineBackofficeRuntimeTool } from "../runtime-tools";
import { requireSystemAdminRuntime, type AdminSystemToolContext } from "./admin-system-runtime";

/** One object's durable hooks in one scope, as administrators name them. */
export type AdminDurableHooksAddress = {
  scope: BackofficePublicScope;
  object: DurableHookObjectId;
};

// Hook payloads carry whatever their object handles, people's data included, so reading them needs
// user management as well as organization management, as usage does.
const hookPermissions = [
  BACKOFFICE_PERMISSION.admin.organizationsManage,
  BACKOFFICE_PERMISSION.admin.usersManage,
] as const;

const SCOPE_FORMAT =
  "system, org:<slug>, user:<userId>, app:<org:<slug> | user:<userId>>:<appId>, or project:<org:<slug> | app:…>:<projectId>";
const OBJECT_FORMAT = `The object whose hooks to read: ${DURABLE_HOOK_OBJECTS.map(({ id }) => id).join(", ")}. automations and workflows are two separate queues of the Automations object: its event hooks, and its workflows' hooks; check both.`;
const HOOK_STATUSES = ["pending", "processing", "failed", "completed"] as const;

const publicScopeSchema = z
  .string()
  .trim()
  .min(1)
  .describe(SCOPE_FORMAT)
  .transform((scope, context) => {
    try {
      return parseBackofficeScopeSegment(scope, backofficePublicScopeCodec);
    } catch (error) {
      if (!isBackofficeScopeParseError(error)) {
        throw error;
      }
      context.addIssue({ code: "custom", message: error.message });
      return z.NEVER;
    }
  });

const addressFields = {
  scope: publicScopeSchema,
  object: z.enum(DURABLE_HOOK_OBJECT_IDS).describe(OBJECT_FORMAT),
};
const hookFields = { ...addressFields, hookId: z.string().trim().min(1) };

const hookSummaryFields = {
  id: z.string(),
  hookName: z.string(),
  status: z.enum(HOOK_STATUSES),
  attempts: z.number(),
  maxAttempts: z.number(),
  lastAttemptAt: z.string().nullable(),
  nextRetryAt: z.string().nullable(),
  createdAt: z.string().nullable(),
  error: z.string().nullable(),
};
const hookSummarySchema = z.strictObject(hookSummaryFields);
const hookSchema = z.strictObject({ ...hookSummaryFields, payload: z.unknown() });

const pageSchema = z.strictObject({
  items: z.array(hookSummarySchema),
  nextCursor: z.string().nullable(),
  hasNextPage: z.boolean(),
});

const scopeOption = {
  name: "scope",
  required: true,
  valueRequired: true,
  valueName: "scope",
  description: SCOPE_FORMAT,
};
const objectOption = {
  name: "object",
  required: true,
  valueRequired: true,
  valueName: "object",
  description: OBJECT_FORMAT,
};
const hookIdOption = {
  name: "hook-id",
  required: true,
  valueRequired: true,
  valueName: "id",
  description: "The hook's id, as admin.hooks.list shows it",
};
const addressArgs = {
  scope: { kind: "string", required: true },
  object: { kind: "string", required: true },
} as const;
const hookArgs = { ...addressArgs, hookId: { kind: "string", required: true } } as const;

function target({ scope, object }: AdminDurableHooksAddress) {
  return `${object} in ${formatBackofficeScopeSegment(scope, backofficePublicScopeCodec)}`;
}

function hookLine(hook: z.output<typeof hookSummarySchema>) {
  return `${hook.id}\t${hook.status}\t${hook.hookName}\tattempts=${hook.attempts}/${hook.maxAttempts}${hook.error ? `\t${hook.error}` : ""}`;
}

const admin = (context: AdminSystemToolContext) =>
  requireSystemAdminRuntime(context, "durable hooks");

const listHooksTool = defineBackofficeRuntimeTool({
  id: "admin.hooks.list",
  namespace: "admin",
  name: "hooksList",
  activity: { label: "List durable hooks", target },
  description:
    "List one object's durable hooks in any scope, without their payloads: all of them newest first, or those of one status most recently attempted first. Fails with `<Object> has no durable hooks in <scope>` for an object the scope does not have or has not set up.",
  hints: ACTION_HINTS.reads,
  requiredPermissions: hookPermissions,
  inputSchema: z.strictObject({
    ...addressFields,
    status: z.enum(HOOK_STATUSES).nullable().default(null),
    cursor: z.string().min(1).nullable().default(null),
    pageSize: z.number().int().min(1).max(200).default(50),
  }),
  outputSchema: pageSchema,
  execute: async (input, context: AdminSystemToolContext) =>
    await admin(context).listDurableHooks(input),
  adapters: {
    bash: {
      command: "admin.hooks.list",
      help: {
        summary: "List one object's durable hooks in a scope.",
        options: [
          scopeOption,
          objectOption,
          {
            name: "status",
            valueRequired: true,
            valueName: "status",
            description: `Only hooks of this status: ${HOOK_STATUSES.join(", ")}`,
          },
          {
            name: "cursor",
            valueRequired: true,
            valueName: "cursor",
            description: "Cursor from the previous page",
          },
          {
            name: "page-size",
            valueRequired: true,
            valueName: "number",
            description: "Hooks per page, at most 200; 50 by default",
          },
        ],
        examples: [
          "admin.hooks.list --scope user:<userId> --object upload --status processing",
          "admin.hooks.list --scope org:acme --object automations --status failed --format json",
        ],
      },
      parse: defineCliArgsParser("admin.hooks.list", {
        ...addressArgs,
        status: { kind: "string" },
        cursor: { kind: "string" },
        pageSize: { kind: "positiveInteger" },
      }),
      format: formatted((page: z.output<typeof pageSchema>) =>
        [
          ...(page.items.length === 0 ? ["No hooks."] : page.items.map(hookLine)),
          ...(page.nextCursor === null ? [] : [`Next page: --cursor ${page.nextCursor}`]),
        ].join("\n"),
      ),
    },
  },
});

const getHookTool = defineBackofficeRuntimeTool({
  id: "admin.hooks.get",
  namespace: "admin",
  name: "hooksGet",
  activity: { label: "Read durable hook", target: ({ hookId }) => hookId },
  description:
    "Read one durable hook, with its error and payload. An Automations ingest hook's payload is the event envelope, so the event's own payload is at payload.payload.",
  hints: ACTION_HINTS.reads,
  requiredPermissions: hookPermissions,
  inputSchema: z.strictObject(hookFields),
  outputSchema: hookSchema.nullable(),
  execute: async (input, context: AdminSystemToolContext) =>
    await admin(context).getDurableHook(input),
  adapters: {
    bash: {
      command: "admin.hooks.get",
      help: {
        summary: "Read one durable hook.",
        options: [scopeOption, objectOption, hookIdOption],
        examples: ["admin.hooks.get --scope user:<userId> --object upload --hook-id <hookId>"],
      },
      parse: defineCliArgsParser("admin.hooks.get", hookArgs),
      format: (hook, options) =>
        hook === null
          ? { stderr: "The hook is not in the queue.\n", exitCode: 1 }
          : formatted((found: z.output<typeof hookSchema>) =>
              [hookLine(found), JSON.stringify(found.payload, null, 2)].join("\n"),
            )(hook, options),
    },
  },
});

const failHookTool = defineBackofficeRuntimeTool({
  id: "admin.hooks.fail",
  namespace: "admin",
  name: "hooksFail",
  activity: { label: "Mark durable hook failed", target: ({ hookId }) => hookId },
  description:
    "Mark a pending or processing durable hook failed, so it never runs again, such as a hook that takes its object down whenever it runs. Its own failure handling does not run, and an attempt still running loses its outcome. Reports `failed`, `not_active` for a hook that already settled, or `not_found`.",
  hints: ACTION_HINTS.replaces,
  requiredPermissions: hookPermissions,
  inputSchema: z.strictObject(hookFields),
  outputSchema: z.strictObject({ result: z.enum(["failed", "not_active", "not_found"]) }),
  execute: async (input, context: AdminSystemToolContext) => {
    const result = await admin(context).failDurableHook(input);
    return { result };
  },
  adapters: {
    bash: {
      command: "admin.hooks.fail",
      help: {
        summary: "Mark a pending or processing durable hook failed.",
        options: [scopeOption, objectOption, hookIdOption],
        examples: ["admin.hooks.fail --scope user:<userId> --object upload --hook-id <hookId>"],
      },
      parse: defineCliArgsParser("admin.hooks.fail", hookArgs),
      format: formatted(({ result }: { result: string }) => result),
    },
  },
});

const wakeHooksTool = defineBackofficeRuntimeTool({
  id: "admin.hooks.wake",
  namespace: "admin",
  name: "hooksWake",
  activity: { label: "Wake durable hooks", target },
  description:
    "Fire an object's alarm now, which runs its due hooks and schedules its next alarm: recovers an object whose alarm was lost. Firing it early is harmless.",
  hints: ACTION_HINTS.ensures,
  requiredPermissions: hookPermissions,
  inputSchema: z.strictObject(addressFields),
  outputSchema: z.strictObject({ woke: z.literal(true) }),
  execute: async (input, context: AdminSystemToolContext) => {
    await admin(context).wakeDurableHooks(input);
    return { woke: true as const };
  },
  adapters: {
    bash: {
      command: "admin.hooks.wake",
      help: {
        summary: "Fire an object's alarm now, which runs its due hooks.",
        options: [scopeOption, objectOption],
        examples: ["admin.hooks.wake --scope org:acme --object automations"],
      },
      parse: defineCliArgsParser("admin.hooks.wake", addressArgs),
      format: formatted(() => "Woke."),
    },
  },
});

export const adminHooksRuntimeTools = [
  listHooksTool,
  getHookTool,
  failHookTool,
  wakeHooksTool,
] as const;
