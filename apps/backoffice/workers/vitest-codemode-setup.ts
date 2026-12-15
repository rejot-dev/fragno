import { listDurableObjectIds, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterAll } from "vitest";

import { env } from "cloudflare:workers";

import type { Automations } from "./automations.do";
import type { Codemode } from "./codemode.do";

// Run completion commits hooks, not their effects. Let those effects finish before Vitest closes
// its module-resolution RPC, including the Automations events emitted by non-workflow runs. An alarm
// that fires while Vitest closes the worker loads modules and fails the run.
afterAll(async function drainCodemodeRunHooks() {
  const namespaces: DurableObjectNamespace<Codemode | Automations>[] = [
    env.CODEMODE,
    env.AUTOMATIONS,
  ];
  for (const namespace of namespaces) {
    for (const id of await listDurableObjectIds(namespace)) {
      const stub = namespace.get(id);
      // Calling the handler also joins an alarm already running with no scheduled wake-up.
      await runInDurableObject(stub, async (object) => {
        await object.alarm();
      });
      // Workers removes an alarm before running its handler, so the handler arms the next one; a
      // bare `alarm()` call leaves a due alarm in place, which the handler keeps as it is earlier,
      // and the drain would never end. Alarms in the future, such as a run's tool-call expiry days
      // away, cannot fire before the worker closes, and running one early only re-arms it.
      while (await hasDueAlarm(stub)) {
        await runDurableObjectAlarm(stub);
      }
    }
  }
});

async function hasDueAlarm(stub: DurableObjectStub) {
  const alarm = await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());
  return alarm !== null && alarm <= Date.now();
}
