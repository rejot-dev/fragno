import type { DurableHookCommands } from "@/backoffice-runtime/object-registry";

import type { DurableHookQueueEntry } from "./durable-hooks";

/**
 * An object's queued hooks of one name, each read with its payload, which the queue leaves out.
 * For Automations' queues, pass `durableHookObjectCommands`'s commands.
 */
export async function queuedHooksWithPayloads(
  commands: Pick<DurableHookCommands, "getDurableHookQueue" | "getDurableHook">,
  hookName: string,
): Promise<DurableHookQueueEntry[]> {
  const queue = await commands.getDurableHookQueue({ pageSize: 200 });
  const hooks = await Promise.all(
    queue.items
      .filter((hook) => hook.hookName === hookName)
      .map(async (hook) => await commands.getDurableHook(hook.id)),
  );
  return hooks.filter((hook) => hook !== null);
}
