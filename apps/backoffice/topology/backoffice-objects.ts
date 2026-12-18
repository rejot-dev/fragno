import {
  customValue,
  defineRecognizer,
  httpRequestOf,
  noEffect,
  unknownValue,
  type Effect,
  type Recognizer,
  type Value,
} from "@fragno-dev/topology";

const NAME = "backoffice-objects";
const REGISTRY_MODULE = "app/backoffice-runtime/object-registry.ts";

type Registry = {
  /** Registry key (`automations`) to Durable Object binding (`AUTOMATIONS`). */
  bindings: Map<string, string>;
  /** Commands type (`AutomationsCommands`) to binding. */
  commandTypes: Map<string, string>;
  /** Binding to the scope kinds its objects are named by. */
  scopes: Map<string, string[]>;
};

/**
 * Backoffice's object registry: `runtime.objects.<key>.for(scope)` is a handle on a Durable Object,
 * and its `commands` and `http` call the object.
 */
export function backofficeObjects(): Recognizer {
  const registry: Registry = { bindings: new Map(), commandTypes: new Map(), scopes: new Map() };

  const data = (value: Value, tag: string): { binding: string } | null =>
    value.kind === "custom" && value.recognizer === NAME && value.tag === tag
      ? (value.data as { binding: string })
      : null;
  const is = (value: Value, tag: string) =>
    value.kind === "custom" && value.recognizer === NAME && value.tag === tag;

  return defineRecognizer({
    name: NAME,
    setup(context) {
      const source = context.readText(REGISTRY_MODULE);
      // The registry's keys bind typed commands: `automations: scoped(factory, binding<AutomationsCommands>("AUTOMATIONS"))`.
      for (const match of source.matchAll(
        /(\w+): scoped\(\s*factory,\s*binding<(\w+)>\("(\w+)"\),?\s*\)/g,
      )) {
        const [, key, commandsType, binding] = match;
        registry.bindings.set(key, binding);
        registry.commandTypes.set(commandsType, binding);
      }
      const policy =
        /backofficeObjectScopePolicy = \{([\s\S]*?)\} satisfies/.exec(source)?.[1] ?? "";
      for (const match of policy.matchAll(/^\s+(\w+): \[([^\]]*)\]/gm)) {
        const [, binding, kinds] = match;
        registry.scopes.set(
          binding,
          kinds
            .split(",")
            .map((kind) => kind.trim().replace(/"/g, ""))
            .filter(Boolean),
        );
      }
    },
    member(site) {
      const { object, property } = site;
      // The runtime's `objects`, known or not: the registry's own code builds the same handles, but
      // reading it here keeps each call's site at its caller.
      if ((object.kind === "unknown" || object.kind === "object") && property === "objects") {
        return customValue(NAME, "registry", null);
      }
      if (is(object, "registry")) {
        const binding = registry.bindings.get(property);
        if (binding) {
          return customValue(NAME, "scoped", { binding });
        }
        return null;
      }
      const handle = data(object, "handle");
      if (handle && property === "commands") {
        return customValue(NAME, "commands", handle);
      }
      if (handle && property === "http") {
        return customValue(NAME, "http", handle);
      }
      return null;
    },
    call(site, context) {
      const { receiver, property } = site;
      if (!receiver || !property) {
        return null;
      }
      if (is(receiver, "registry") && property === "piAgent") {
        return { value: customValue(NAME, "http", { binding: "PI" }), effect: noEffect };
      }
      const scoped = data(receiver, "scoped");
      if (scoped && (property === "for" || property === "singleton" || property === "forName")) {
        return { value: customValue(NAME, "handle", scoped), effect: noEffect };
      }
      const commands = data(receiver, "commands");
      const http = data(receiver, "http");
      const target = commands ?? http;
      if (target) {
        const effect: Effect = {
          kind: "call",
          channel: "cloudflare.rpc",
          target: {
            locus: target.binding,
            endpoint: commands ? property : "fetch",
            request: commands
              ? null
              : httpRequestOf(site.args[0] ?? unknownValue, site.args[1] ?? null),
          },
          site: context.site(site.node),
        };
        return { value: unknownValue, effect };
      }
      return null;
    },
    type(site, context) {
      if (site.name === "BackofficeObjectRegistry") {
        return customValue(NAME, "registry", null);
      }
      if (site.name === "BackofficeObjectHandle" && site.typeArguments[0]) {
        const commandsType = context.typeName(site.typeArguments[0]);
        const binding = commandsType ? registry.commandTypes.get(commandsType) : undefined;
        return binding ? customValue(NAME, "handle", { binding }) : null;
      }
      const binding = registry.commandTypes.get(site.name);
      return binding ? customValue(NAME, "commands", { binding }) : null;
    },
    finish(context) {
      for (const [binding, kinds] of registry.scopes) {
        context.partitionLocus(binding, { kind: "keyed", by: kinds });
      }
    },
  });
}
