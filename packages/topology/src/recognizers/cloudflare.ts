import { dirname, join, relative } from "node:path";

import { customValue, httpRequestOf, unknownValue, type Value } from "../interpret/values.ts";
import { noEffect, type ChannelDeclaration, type Effect, type LocusDeclaration } from "../model.ts";
import { defineRecognizer, type EndpointTrigger, type Recognizer } from "../recognizer.ts";
import { child, keyName, stringProperty, unwrapExpression, type AstNode } from "../source/ast.ts";

const NAME = "cloudflare";
export const RPC_CHANNEL = "cloudflare.rpc";
export const QUEUE_CHANNEL = "cloudflare.queue";
export const ALARM_CHANNEL = "cloudflare.alarm";

type WranglerConfig = {
  name?: string;
  main?: string;
  durable_objects?: {
    bindings?: Array<{ name: string; class_name: string; script_name?: string }>;
  };
  services?: Array<{ binding: string; service: string; entrypoint?: string }>;
  queues?: {
    producers?: Array<{ binding: string; queue: string }>;
    consumers?: Array<{ queue: string }>;
  };
  r2_buckets?: Array<{ binding: string; bucket_name?: string }>;
  kv_namespaces?: Array<{ binding: string; id?: string }>;
  d1_databases?: Array<{ binding: string; database_name?: string }>;
  ai?: { binding: string };
};

type Binding =
  | { kind: "durable-object"; locus: string }
  | { kind: "service"; locus: string }
  | { kind: "queue"; queue: string }
  | { kind: "storage"; system: string };

type Stub = { locus: string };

const ACTOR: Omit<LocusDeclaration, "description"> = {
  kind: "actor",
  placement: "pinned",
  partitioning: { kind: "keyed", by: ["name"] },
  concurrency: "serial",
  storage: "colocated",
};

const WORKER: Omit<LocusDeclaration, "description"> = {
  kind: "stateless",
  placement: "edge",
  partitioning: { kind: "none" },
  concurrency: "parallel",
  storage: "none",
};

const CHANNELS: Record<string, ChannelDeclaration> = {
  [RPC_CHANNEL]: {
    mode: "call",
    durability: "ephemeral",
    delivery: "at-most-once",
    ordering: "none",
    enqueue: "standalone",
    description: "A call to a Durable Object or a service binding.",
  },
  [QUEUE_CHANNEL]: {
    mode: "send",
    durability: "durable",
    delivery: "at-least-once",
    ordering: "none",
    enqueue: "standalone",
    description: "A Cloudflare Queue: sent apart from any storage write.",
  },
  [ALARM_CHANNEL]: {
    mode: "send",
    durability: "durable",
    delivery: "at-least-once",
    ordering: "per-key",
    enqueue: "transactional",
    description: "A Durable Object alarm: set with the object's storage writes.",
  },
};

/** Endpoint triggers of Durable Object and Worker handler methods; other methods are RPC. */
const HANDLER_TRIGGERS: Record<string, EndpointTrigger> = {
  fetch: "http",
  alarm: "schedule",
  scheduled: "schedule",
  queue: "message",
  webSocketMessage: "message",
  webSocketClose: "message",
  webSocketError: "message",
  email: "message",
};

export type CloudflareOptions = {
  /** Wrangler configuration files, relative to the topology file. */
  workers: readonly string[];
};

/**
 * Cloudflare Workers and Durable Objects, from their Wrangler configuration: each Worker and each
 * Durable Object class is a locus, and `env.<BINDING>` reaches them, queues, and storage.
 */
export function cloudflare(options: CloudflareOptions): Recognizer {
  const bindings = new Map<string, Binding>();
  const durableObjects: Array<{ locus: string; className: string; main: string }> = [];
  const workers: Array<{ locus: string; main: string }> = [];

  const custom = (value: Value, tag: string): unknown =>
    value.kind === "custom" && value.recognizer === NAME && value.tag === tag ? value.data : null;

  return defineRecognizer({
    name: NAME,
    libraries: ["cloudflare:workers", "cloudflare:email", "cloudflare:sockets"],
    setup(context) {
      for (const [id, declaration] of Object.entries(CHANNELS)) {
        context.declareChannel(id, declaration);
      }
      const configs = options.workers.map((path) => ({
        path,
        config: context.readJsonc(path) as WranglerConfig,
      }));
      for (const { path, config } of configs) {
        if (!config.name) {
          continue;
        }
        const locus = `worker:${config.name}`;
        context.declareLocus(
          locus,
          { ...WORKER, description: `The \`${config.name}\` Worker.` },
          [config.name],
          context.jsoncSite(path, ["name"]),
        );
        if (config.main) {
          workers.push({
            locus,
            main: relative(context.root, join(context.root, dirname(path), config.main)),
          });
        }
      }
      for (const { path, config } of configs) {
        for (const [index, binding] of (config.durable_objects?.bindings ?? []).entries()) {
          const locus = `durable-object:${binding.class_name}`;
          context.declareLocus(
            locus,
            { ...ACTOR, description: `The \`${binding.class_name}\` Durable Object.` },
            [binding.name],
            context.jsoncSite(path, ["durable_objects", "bindings", index]),
          );
          bindings.set(binding.name, { kind: "durable-object", locus });
          const host = binding.script_name
            ? configs.find(({ config: candidate }) => candidate.name === binding.script_name)
            : { path, config };
          if (host?.config.main && !durableObjects.some((object) => object.locus === locus)) {
            durableObjects.push({
              locus,
              className: binding.class_name,
              main: relative(
                context.root,
                join(context.root, dirname(host.path), host.config.main),
              ),
            });
          }
        }
        for (const [index, service] of (config.services ?? []).entries()) {
          const locus = `worker:${service.service}`;
          context.declareLocus(
            locus,
            { ...WORKER, description: `The \`${service.service}\` Worker.` },
            [service.service],
            context.jsoncSite(path, ["services", index]),
          );
          bindings.set(service.binding, { kind: "service", locus });
        }
        for (const producer of config.queues?.producers ?? []) {
          bindings.set(producer.binding, { kind: "queue", queue: producer.queue });
        }
        for (const bucket of config.r2_buckets ?? []) {
          bindings.set(bucket.binding, {
            kind: "storage",
            system: `r2:${bucket.bucket_name ?? bucket.binding}`,
          });
        }
        for (const namespace of config.kv_namespaces ?? []) {
          bindings.set(namespace.binding, { kind: "storage", system: `kv:${namespace.binding}` });
        }
        for (const database of config.d1_databases ?? []) {
          bindings.set(database.binding, {
            kind: "storage",
            system: `d1:${database.database_name ?? database.binding}`,
          });
        }
        if (config.ai) {
          bindings.set(config.ai.binding, { kind: "storage", system: "workers-ai" });
        }
      }
    },
    member(site) {
      const binding = bindings.get(site.property);
      if (binding && isEnvironment(site.objectNode)) {
        return customValue(NAME, "binding", binding);
      }
      return null;
    },
    call(site, context) {
      const { receiver, property } = site;
      if (!receiver || !property) {
        return null;
      }
      // A Durable Object runs this callback before it takes requests, usually in its constructor.
      if (property === "blockConcurrencyWhile" && site.args[0]?.kind === "function") {
        return context.invoke(site.args[0], [], null, new Map());
      }
      const binding = custom(receiver, "binding") as Binding | null;
      if (binding?.kind === "durable-object") {
        if (property === "get" || property === "getByName") {
          return {
            value: customValue(NAME, "stub", { locus: binding.locus } satisfies Stub),
            effect: noEffect,
          };
        }
        return { value: unknownValue, effect: noEffect };
      }
      const stub =
        (custom(receiver, "stub") as Stub | null) ??
        (binding?.kind === "service" ? { locus: binding.locus } : null);
      if (stub) {
        const effect: Effect = {
          kind: "call",
          channel: RPC_CHANNEL,
          target: {
            locus: stub.locus,
            endpoint: property,
            request:
              property === "fetch"
                ? httpRequestOf(site.args[0] ?? unknownValue, site.args[1] ?? null)
                : null,
          },
          site: context.site(site.node),
        };
        return { value: unknownValue, effect };
      }
      if (binding?.kind === "queue" && (property === "send" || property === "sendBatch")) {
        const effect: Effect = {
          kind: "send",
          channel: QUEUE_CHANNEL,
          target: { locus: "self", name: `queue ${binding.queue}`, body: null },
          site: context.site(site.node),
        };
        return { value: unknownValue, effect };
      }
      if (binding?.kind === "storage") {
        if (property === "prepare" || property === "bind") {
          return { value: customValue(NAME, "binding", binding), effect: noEffect };
        }
        return {
          value: unknownValue,
          effect: {
            kind: "external",
            system: binding.system,
            operation: property,
            site: context.site(site.node),
          },
        };
      }
      if (property === "setAlarm" && receiver.kind === "unknown" && isStorage(site.receiverNode)) {
        return {
          value: unknownValue,
          effect: {
            kind: "send",
            channel: ALARM_CHANNEL,
            target: { locus: "self", name: "alarm", body: null },
            site: context.site(site.node),
          },
        };
      }
      return null;
    },
    finish(context) {
      for (const object of durableObjects) {
        const exports = context.moduleExports(object.main);
        const classValue = exports?.get(object.className);
        if (classValue?.kind !== "class") {
          continue;
        }
        const instance = context.instantiate(classValue, object.locus);
        for (const [name, method] of context.instanceMethods(classValue)) {
          if (name === "constructor" || name.startsWith("#")) {
            continue;
          }
          declareHandler(context, object.locus, name, method, instance);
        }
      }
      for (const worker of workers) {
        const handler = context.moduleExports(worker.main)?.get("default");
        if (handler?.kind === "object") {
          for (const [name, method] of handler.properties) {
            if (name in HANDLER_TRIGGERS) {
              declareHandler(context, worker.locus, name, method, handler);
            }
          }
        }
      }
    },
  });
}

function declareHandler(
  context: Parameters<Recognizer["finish"]>[0],
  locus: string,
  name: string,
  method: Value,
  thisValue: Value,
) {
  context.declareEndpoint({
    locus,
    name,
    trigger: HANDLER_TRIGGERS[name] ?? "rpc",
    site: context.functionSite(method) ?? { file: "?", line: 0, column: 0 },
    body: context.lazy(() => context.summarize(method, [], thisValue)),
    functionNode: method.kind === "function" ? method.node : null,
    route: null,
    group: null,
  });
}

/** `env`, `this.env`, `context.cloudflare.env`: where Workers keep their bindings. */
function isEnvironment(node: AstNode): boolean {
  const unwrapped = unwrapExpression(node);
  if (unwrapped.type === "Identifier") {
    return stringProperty(unwrapped, "name") === "env";
  }
  if (unwrapped.type === "MemberExpression") {
    const property = child(unwrapped, "property");
    return property !== null && keyName(property, unwrapped["computed"] === true) === "env";
  }
  return false;
}

/** `ctx.storage`, `this.ctx.storage`, `state.storage`. */
function isStorage(node: AstNode | null): boolean {
  if (!node) {
    return false;
  }
  const unwrapped = unwrapExpression(node);
  if (unwrapped.type !== "MemberExpression") {
    return false;
  }
  const property = child(unwrapped, "property");
  return property !== null && keyName(property, false) === "storage";
}
