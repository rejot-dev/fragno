import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import {
  isBackofficeObjectAvailableInContext,
  type BackofficeObjectBindingName,
  type BackofficeObjectRegistry,
  type DurableHookCommands,
} from "@/backoffice-runtime/object-registry";

/**
 * The objects whose durable hooks administrators inspect. Workflows keep their hooks in a second
 * queue of the Automations object, beside its own, so both name the Automations object.
 */
export const DURABLE_HOOK_OBJECTS = [
  { id: "api", binding: "API", label: "API" },
  { id: "auth", binding: "AUTH", label: "Auth" },
  { id: "automations", binding: "AUTOMATIONS", label: "Automations" },
  { id: "telegram", binding: "TELEGRAM", label: "Telegram" },
  { id: "otp", binding: "OTP", label: "OTP" },
  { id: "resend", binding: "RESEND", label: "Resend" },
  { id: "mcp", binding: "MCP", label: "MCP" },
  { id: "upload", binding: "UPLOAD", label: "Upload" },
  { id: "github", binding: "GITHUB", label: "GitHub" },
  { id: "workflows", binding: "AUTOMATIONS", label: "Workflows" },
  { id: "codemode", binding: "CODEMODE", label: "Codemode" },
  { id: "blobs", binding: "BLOBS", label: "Blobs" },
] as const satisfies readonly {
  id: string;
  binding: BackofficeObjectBindingName;
  label: string;
}[];

export type DurableHookObjectId = (typeof DURABLE_HOOK_OBJECTS)[number]["id"];

export const DURABLE_HOOK_OBJECT_IDS = DURABLE_HOOK_OBJECTS.map(({ id }) => id) as [
  DurableHookObjectId,
  ...DurableHookObjectId[],
];

export function durableHookObject(objectId: DurableHookObjectId) {
  return DURABLE_HOOK_OBJECTS.find(({ id }) => id === objectId)!;
}

/** Whether a scope has the object at all; Auth, for one, exists only in the system scope. */
export function isDurableHookObjectInScope(
  objectId: DurableHookObjectId,
  scope: BackofficeContextScope,
): boolean {
  return isBackofficeObjectAvailableInContext(durableHookObject(objectId).binding, scope);
}

/** The hook commands of one object in a scope the object exists in. */
export function durableHookObjectCommands(
  objects: BackofficeObjectRegistry,
  objectId: DurableHookObjectId,
  scope: BackofficeContextScope,
): DurableHookCommands {
  switch (objectId) {
    case "api":
      return objects.api.for(scope).commands;
    case "auth":
      return objects.auth.for(scope).commands;
    case "codemode":
      return objects.codemode.for(scope).commands;
    case "telegram":
      return objects.telegram.for(scope).commands;
    case "otp":
      return objects.otp.for(scope).commands;
    case "resend":
      return objects.resend.for(scope).commands;
    case "mcp":
      return objects.mcp.for(scope).commands;
    case "upload":
      return objects.upload.for(scope).commands;
    case "github":
      return objects.github.for(scope).commands;
    case "blobs":
      return objects.blobs.for(scope).commands;
    case "automations":
    case "workflows": {
      const automations = objects.automations.for(scope).commands;
      const fragment = objectId === "automations" ? "automation" : "workflows";
      return {
        getDurableHookQueue: async (options) =>
          await automations.getDurableHookQueue(fragment, options),
        getDurableHook: async (hookId) => await automations.getDurableHook(fragment, hookId),
        failDurableHook: async (hookId) => await automations.failDurableHook(fragment, hookId),
        wakeDurableHooks: async () => {
          await automations.wakeDurableHooks();
        },
      };
    }
  }
  throw new Error("Unsupported durable hook object.", { cause: objectId satisfies never });
}
