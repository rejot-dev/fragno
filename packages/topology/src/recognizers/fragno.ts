import {
  customValue,
  mergeValues,
  nativeValue,
  objectValue,
  unknownValue,
  type CustomValue,
  type Value,
} from "../interpret/values.ts";
import { noEffect, seq, type Effect, type Site } from "../model.ts";
import {
  defineRecognizer,
  LOCUS_ANNOTATION,
  type CallSite,
  type EvaluationContext,
  type Recognizer,
} from "../recognizer.ts";
import {
  child,
  children,
  isNode,
  keyName,
  trailingName,
  walk,
  type AstNode,
} from "../source/ast.ts";

const NAME = "fragno";
const FRAGMENT_ANNOTATION = "fragno.fragment";
export const DURABLE_HOOK_CHANNEL = "fragno.durable-hook";

type SchemaData = {
  name: string;
  entities: Map<string, { indexes: string[]; uniqueIndexes: string[] }>;
  declaredAt: Site;
};

type FragmentData = {
  name: string;
  schema: SchemaData | null;
  services: Map<string, Value>;
  namedServices: Map<string, Map<string, Value>>;
  hooks: Map<string, Value>;
  /** What `withDependencies` provides, as services, routes, and hooks see it in `deps`. */
  deps: Value;
  /**
   * What the Fragment is configured with, as far as it is known, by the locus that instantiates it;
   * null for code that belongs to no locus. Several loci may run the same Fragment.
   */
  configs: Map<string | null, Map<string, Value>>;
  /** The locus its routes and hooks run in; null until known, and for Fragments placed nowhere. */
  locus: string | null;
};

type TxData = {
  schema: SchemaData | null;
  fragment: FragmentData | null;
  retrieve: Effect;
  mutate: Effect;
  children: TxData[];
};

type UowData = { schema: SchemaData | null; fragment: FragmentData | null };

type ServicesData = { fragment: FragmentData | null; hint: string | null };

type RouteData = { fragment: FragmentData; method: string; path: string; handler: Value };

/** What `createRouteCaller` was given: how it sends requests, and its mount route's name. */
type RouteCallerData = { fetch: Value; hint: string | null };

const TX_FACTORIES = {
  handlerTx: { kind: "handlerTx" },
  serviceTx: { kind: "serviceTx" },
} as const;

const READS = new Set(["find", "findFirst", "findWithCursor"]);
const WRITES = new Set(["create", "update", "delete", "deleteMany", "updateMany", "upsert"]);

export type FragnoOptions = {
  /** The locus each Fragment's routes and hooks run in, by Fragment name. */
  placement: Readonly<Record<string, string>>;
};

/**
 * Fragno Fragments: their schemas become stores, a transaction (`handlerTx`, `callServices`)
 * becomes one unit of work with one retrieve and one mutate phase, and `triggerHook` sends to the
 * hook through the durable hook outbox.
 */
export function fragno(options: FragnoOptions): Recognizer {
  const fragments: FragmentData[] = [];
  const schemas = new Map<string, SchemaData>();
  const routes: RouteData[] = [];

  const is = (value: Value, tag: string): boolean =>
    value.kind === "custom" && value.recognizer === NAME && value.tag === tag;
  const custom = (value: Value, tag: string): unknown =>
    value.kind === "custom" && is(value, tag) ? value.data : null;

  const currentFragment = (context: EvaluationContext): FragmentData | null => {
    const annotation = context.annotation(FRAGMENT_ANNOTATION);
    return annotation ? (custom(annotation, "definition") as FragmentData | null) : null;
  };

  const fragmentAnnotations = (fragment: FragmentData) =>
    new Map<string, Value>([[FRAGMENT_ANNOTATION, customValue(NAME, "definition", fragment)]]);

  const servicesValue = (fragment: FragmentData | null, hint: string | null): CustomValue =>
    customValue(NAME, "services", { fragment, hint } satisfies ServicesData);

  const findService = (data: ServicesData, name: string): Value | null => {
    const candidates = data.fragment ? [data.fragment] : rankByHint(fragments, data.hint);
    for (const fragment of candidates) {
      const service = fragment.services.get(name);
      if (service) {
        return service;
      }
      const named = fragment.namedServices.get(name);
      if (named) {
        return { kind: "object", properties: new Map(named) };
      }
    }
    if (!data.fragment) {
      const fragment = fragments.find((candidate) => candidate.name === name);
      if (fragment) {
        return servicesValue(fragment, name);
      }
    }
    return null;
  };

  const collectTxs = (value: Value): TxData[] => {
    const tx = custom(value, "tx") ?? custom(value, "tx-builder");
    if (tx) {
      return [tx as TxData];
    }
    if (value.kind === "array") {
      return value.elements.flatMap(collectTxs);
    }
    return [];
  };

  const unitOfWork = (txs: readonly TxData[], site: Site, before: Effect): Effect => {
    const flatten = (tx: TxData): TxData[] => [tx, ...tx.children.flatMap(flatten)];
    const all = txs.flatMap(flatten);
    if (all.length === 0) {
      return before;
    }
    return seq([
      before,
      {
        kind: "unit-of-work",
        retrieve: seq(all.map((tx) => tx.retrieve)),
        mutate: seq(all.map((tx) => tx.mutate)),
        site,
      },
    ]);
  };

  const invokeCallback = (
    callee: Value | undefined,
    args: readonly Value[],
    context: EvaluationContext,
    fragment: FragmentData | null,
  ) =>
    callee
      ? context.invoke(callee, args, null, fragment ? fragmentAnnotations(fragment) : new Map())
      : { value: unknownValue, effect: noEffect };

  const access = (site: CallSite, context: EvaluationContext, uow: UowData) => {
    const method = site.property ?? "";
    const tables = site.argNodes[0] ? context.strings(site.argNodes[0]) : null;
    const store = uow.schema?.name ?? uow.fragment?.schema?.name ?? "?";
    const operation = READS.has(method) ? ("read" as const) : ("write" as const);
    const { index, orderIndex } =
      operation === "read"
        ? readIndexes(site.argNodes[1], context)
        : { index: null, orderIndex: null };
    return seq(
      (tables ?? ["?"]).map((entity) => ({
        kind: "access" as const,
        access: { operation, store, entity, method, index, orderIndex },
        site: context.site(site.node),
      })),
    );
  };

  /**
   * A route caller's call reaches the Fragment route of its method and path, through the `fetch`
   * the caller was made with: the generic `fetch` endpoint that `fetch` calls is that route.
   */
  const callRoute = (site: CallSite, context: EvaluationContext, caller: RouteCallerData) => {
    const [method] = site.argNodes[0] ? (context.strings(site.argNodes[0]) ?? []) : [];
    const [path] = site.argNodes[1] ? (context.strings(site.argNodes[1]) ?? []) : [];
    const sent = context.invoke(caller.fetch, [unknownValue], null, new Map());
    const fragment = rankByHint(fragments, caller.hint).find((candidate) =>
      routes.some(
        (route) => route.fragment === candidate && route.method === method && route.path === path,
      ),
    );
    return {
      value: unknownValue,
      effect: fragment
        ? retarget(sent.effect, `${fragment.name} ${method} ${path}`, context.site(site.node))
        : sent.effect,
    };
  };

  const call = (site: CallSite, context: EvaluationContext) => {
    const { callee, receiver, property, args } = site;
    const unresolved = callee.kind !== "function" && callee.kind !== "native";

    const caller = custom(callee, "route-caller") as RouteCallerData | null;
    if (caller) {
      return callRoute(site, context, caller);
    }

    if (callee.kind === "library" && callee.specifier.startsWith("@fragno-dev/")) {
      const name = callee.path[callee.path.length - 1];
      if (name === "schema" && callee.path.length === 1) {
        const [schemaName] = site.argNodes[0]
          ? (context.strings(site.argNodes[0]) ?? ["?"])
          : ["?"];
        const schema: SchemaData = {
          name: schemaName,
          entities: readEntities(site.argNodes[1], context),
          declaredAt: context.site(site.node),
        };
        schemas.set(schemaName, schema);
        return { value: customValue(NAME, "schema", schema), effect: noEffect };
      }
      if (name === "createRouteCaller") {
        const config = args[0];
        const mount = config?.kind === "object" ? config.properties.get("mountRoute") : undefined;
        const caller: RouteCallerData = {
          fetch:
            config?.kind === "object"
              ? (config.properties.get("fetch") ?? unknownValue)
              : unknownValue,
          // The mount route names the Fragment, like `/api/workflows`.
          hint:
            mount?.kind === "string"
              ? (mount.values[0]?.split("/").filter(Boolean).at(-1) ?? null)
              : null,
        };
        return { value: customValue(NAME, "route-caller", caller), effect: noEffect };
      }
      if (name === "withDatabase") {
        return {
          value: customValue(NAME, "with-database", custom(args[0] ?? unknownValue, "schema")),
          effect: noEffect,
        };
      }
      if (name === "defineFragment") {
        const [fragmentName] = site.argNodes[0]
          ? (context.strings(site.argNodes[0]) ?? ["?"])
          : ["?"];
        const fragment: FragmentData = {
          name: fragmentName,
          schema: null,
          services: new Map(),
          namedServices: new Map(),
          hooks: new Map(),
          deps: unknownValue,
          configs: new Map(),
          locus: null,
        };
        fragments.push(fragment);
        return { value: customValue(NAME, "definition", fragment), effect: noEffect };
      }
      if (name === "instantiate") {
        const fragment = custom(args[0] ?? unknownValue, "definition");
        return {
          value: fragment ? customValue(NAME, "instantiation", fragment) : unknownValue,
          effect: noEffect,
        };
      }
      // The host creates the Fragment when its object starts, which is where it gets its config.
      if (name === "createFragmentDurableObjectHost" && args[0]?.kind === "object") {
        const createRuntime = args[0].properties.get("createRuntime");
        if (createRuntime) {
          context.invoke(createRuntime, [], null, new Map());
        }
        return { value: unknownValue, effect: noEffect };
      }
      if (name === "defineRoutes") {
        return {
          value: customValue(NAME, "routes-builder", custom(args[0] ?? unknownValue, "definition")),
          effect: noEffect,
        };
      }
    }

    const instantiated = receiver
      ? (custom(receiver, "instantiation") as FragmentData | null)
      : null;
    if (instantiated && property === "withConfig") {
      const config = args[0];
      if (config?.kind === "object") {
        const annotation = context.annotation(LOCUS_ANNOTATION);
        const locus = annotation?.kind === "string" ? annotation.values[0] : null;
        const known = instantiated.configs.get(locus) ?? new Map<string, Value>();
        for (const [name, value] of config.properties) {
          known.set(name, mergeValues([known.get(name) ?? unknownValue, value]));
        }
        instantiated.configs.set(locus, known);
      }
      return { value: unknownValue, effect: noEffect };
    }

    const definition = receiver ? (custom(receiver, "definition") as FragmentData | null) : null;
    if (definition && property) {
      const value = customValue(NAME, "definition", definition);
      const callbackArg = args.find((arg) => arg.kind === "function");
      if (property === "withDependencies") {
        definition.deps = invokeCallback(
          callbackArg,
          [objectValue({ config: configValue(definition) })],
          context,
          definition,
        ).value;
      }
      if (property === "extend") {
        const schema = custom(args[0] ?? unknownValue, "with-database") as SchemaData | null;
        if (schema) {
          definition.schema = schema;
        }
      } else if (
        property === "providesBaseService" ||
        property === "providesService" ||
        property === "providesPrivateService"
      ) {
        const provided = invokeCallback(
          callbackArg,
          [serviceContext(definition)],
          context,
          definition,
        ).value;
        if (provided.kind === "object") {
          if (property === "providesBaseService") {
            for (const [name, service] of provided.properties) {
              definition.services.set(
                name,
                context.annotate(service, fragmentAnnotations(definition)),
              );
            }
          } else {
            const [serviceName] = site.argNodes[0] ? (context.strings(site.argNodes[0]) ?? []) : [];
            if (serviceName) {
              definition.namedServices.set(
                serviceName,
                new Map(
                  [...provided.properties].map(([name, service]) => [
                    name,
                    context.annotate(service, fragmentAnnotations(definition)),
                  ]),
                ),
              );
            }
          }
        }
      } else if (property === "provideHooks") {
        const provided = invokeCallback(
          callbackArg,
          [serviceContext(definition)],
          context,
          definition,
        ).value;
        if (provided.kind === "object") {
          for (const [name, hook] of provided.properties) {
            definition.hooks.set(name, context.annotate(hook, fragmentAnnotations(definition)));
          }
        }
      }
      return { value, effect: noEffect };
    }

    const routesFragment = receiver
      ? (custom(receiver, "routes-builder") as FragmentData | null)
      : null;
    if (receiver && is(receiver, "routes-builder") && property === "create") {
      const fragment = routesFragment;
      const defineRoute = nativeValue("defineRoute", ([config]) => {
        if (fragment && config?.kind === "object") {
          const method = config.properties.get("method");
          const path = config.properties.get("path");
          routes.push({
            fragment,
            method: method?.kind === "string" ? method.values[0] : "?",
            path: path?.kind === "string" ? path.values[0] : "?",
            handler: config.properties.get("handler") ?? unknownValue,
          });
        }
        return config ?? unknownValue;
      });
      const routeContext = objectValue({
        defineRoute,
        services: servicesValue(fragment, fragment?.name ?? null),
        serviceDeps: customValue(NAME, "service-deps", null),
        privateServices: servicesValue(fragment, fragment?.name ?? null),
        deps: fragment?.deps ?? unknownValue,
        config: fragment ? configValue(fragment) : unknownValue,
      });
      invokeCallback(args[0], [routeContext], context, fragment);
      return { value: unknownValue, effect: noEffect };
    }

    const factory = custom(callee, "tx-factory") as { kind: "serviceTx" | "handlerTx" } | null;
    if (factory || (unresolved && (property === "serviceTx" || property === "handlerTx"))) {
      const kind = factory?.kind ?? property;
      const fragment = currentFragment(context);
      const schema =
        kind === "serviceTx"
          ? (custom(args[0] ?? unknownValue, "schema") as SchemaData | null)
          : null;
      const tx: TxData = {
        schema: schema ?? fragment?.schema ?? null,
        fragment,
        retrieve: noEffect,
        mutate: noEffect,
        children: [],
      };
      return { value: customValue(NAME, "tx-builder", tx), effect: noEffect };
    }

    const builder = receiver ? (custom(receiver, "tx-builder") as TxData | null) : null;
    if (builder && property) {
      const self = { value: customValue(NAME, "tx-builder", builder), effect: noEffect };
      const uow = customValue(NAME, "uow", {
        schema: builder.schema,
        fragment: builder.fragment,
      } satisfies UowData);
      switch (property) {
        case "retrieve": {
          const evaluation = invokeCallback(args[0], [uow], context, builder.fragment);
          builder.retrieve = seq([builder.retrieve, evaluation.effect]);
          return self;
        }
        case "mutate":
        case "transform":
        case "transformRetrieve": {
          const evaluation = invokeCallback(args[0], [uow], context, builder.fragment);
          builder.mutate = seq([builder.mutate, evaluation.effect]);
          return self;
        }
        case "withServiceCalls": {
          const evaluation = invokeCallback(args[0], [], context, builder.fragment);
          builder.children.push(...collectTxs(evaluation.value));
          builder.retrieve = seq([evaluation.effect, builder.retrieve]);
          return self;
        }
        case "build":
          return { value: customValue(NAME, "tx", builder), effect: noEffect };
        case "execute":
          return {
            value: unknownValue,
            effect: unitOfWork([builder], context.site(site.node), noEffect),
          };
        default:
          return self;
      }
    }

    if (unresolved && property === "callServices" && args[0]) {
      const evaluation = invokeCallback(args[0], [], context, null);
      return {
        value: unknownValue,
        effect: unitOfWork(
          collectTxs(evaluation.value),
          context.site(site.node),
          evaluation.effect,
        ),
      };
    }

    const uowData = receiver ? (custom(receiver, "uow") as UowData | null) : null;
    const forSchema = custom(callee, "for-schema") as UowData | null;
    if (forSchema) {
      const schema = custom(args[0] ?? unknownValue, "schema") as SchemaData | null;
      return { value: customValue(NAME, "uow", { ...forSchema, schema }), effect: noEffect };
    }
    if (uowData && property) {
      const self = { value: customValue(NAME, "uow", uowData), effect: noEffect };
      if (READS.has(property) || WRITES.has(property)) {
        return { value: self.value, effect: access(site, context, uowData) };
      }
      if (property === "forSchema") {
        const schema = custom(args[0] ?? unknownValue, "schema") as SchemaData | null;
        return { value: customValue(NAME, "uow", { ...uowData, schema }), effect: noEffect };
      }
      if (property === "triggerHook") {
        const [hookName] = site.argNodes[0] ? (context.strings(site.argNodes[0]) ?? ["?"]) : ["?"];
        const fragment = uowData.fragment;
        const effect: Effect = {
          kind: "send",
          channel: DURABLE_HOOK_CHANNEL,
          target: {
            locus: "self",
            name: `${fragment?.name ?? "?"} hook ${hookName}`,
            body: context.lazy(() => {
              const owner = fragment?.hooks.has(hookName)
                ? fragment
                : fragments.find((candidate) => candidate.hooks.has(hookName));
              const hook = owner?.hooks.get(hookName);
              return hook
                ? invokeCallback(hook, [unknownValue], context, owner ?? null).effect
                : noEffect;
            }),
          },
          site: context.site(site.node),
        };
        return { value: unknownValue, effect };
      }
      return { value: unknownValue, effect: noEffect };
    }

    return null;
  };

  return defineRecognizer({
    name: NAME,
    libraries: ["@fragno-dev/core", "@fragno-dev/db"],
    setup(context) {
      context.declareChannel(DURABLE_HOOK_CHANNEL, {
        mode: "send",
        durability: "durable",
        delivery: "at-least-once",
        ordering: "none",
        enqueue: "transactional",
        description:
          "A Fragno durable hook: queued with the unit of work that triggers it, run after it commits.",
      });
    },
    member(site) {
      const { object, property } = site;
      const uow = custom(object, "uow") as UowData | null;
      if (uow) {
        if (property === "uow") {
          return object;
        }
        if (property === "forSchema") {
          return customValue(NAME, "for-schema", uow);
        }
        return null;
      }
      const services = custom(object, "services") as ServicesData | null;
      if (services) {
        return findService(services, property);
      }
      const configured = custom(object, "config") as FragmentData | null;
      if (configured) {
        const { configs, locus } = configured;
        // Other loci that run the Fragment say nothing of the one it is placed in.
        const applicable = configs.has(locus) ? new Set([locus, null]) : new Set(configs.keys());
        const known = [...applicable].flatMap(
          (candidate) => configs.get(candidate)?.get(property) ?? [],
        );
        return known.length > 0 ? mergeValues(known) : null;
      }
      if (is(object, "route-caller") && property === "raw") {
        return object;
      }
      if (is(object, "service-deps")) {
        return servicesValue(
          fragments.find((fragment) => fragment.name === property) ?? null,
          property,
        );
      }
      if (object.kind === "unknown" && (property === "handlerTx" || property === "serviceTx")) {
        return customValue(NAME, "tx-factory", TX_FACTORIES[property]);
      }
      if (object.kind === "unknown" && property === "services") {
        return servicesValue(null, trailingName(site.objectNode));
      }
      return null;
    },
    call,
    finish(context) {
      for (const fragment of fragments) {
        const placement = options.placement[fragment.name];
        fragment.locus = placement ? context.locus(placement) : null;
      }
      for (const schema of schemas.values()) {
        context.declareStore(schema.name, {
          entities: schema.entities,
          declaredAt: schema.declaredAt,
        });
      }
      for (const route of routes) {
        const locus = options.placement[route.fragment.name];
        if (!locus) {
          continue;
        }
        context.declareEndpoint({
          locus,
          name: `${route.fragment.name} ${route.method} ${route.path}`,
          trigger: route.method === "GET" ? "http" : "submission",
          site: context.functionSite(route.handler) ?? { file: "?", line: 0, column: 0 },
          body: context.lazy(() => context.summarize(route.handler, [], null)),
          functionNode: route.handler.kind === "function" ? route.handler.node : null,
          route: { method: route.method, path: route.path, mount: route.fragment.name },
          group: route.fragment.name,
        });
      }
      for (const fragment of fragments) {
        const locus = options.placement[fragment.name];
        if (!locus) {
          continue;
        }
        for (const [name, hook] of fragment.hooks) {
          context.declareEndpoint({
            locus,
            name: `${fragment.name} hook ${name}`,
            trigger: "message",
            site: context.functionSite(hook) ?? { file: "?", line: 0, column: 0 },
            body: context.lazy(() => context.summarize(hook, [unknownValue], null)),
            functionNode: hook.kind === "function" ? hook.node : null,
            route: null,
            group: fragment.name,
          });
        }
      }
    },
  });

  function serviceContext(fragment: FragmentData): Value {
    const identity = nativeValue("identity", ([value]) => value ?? unknownValue);
    return objectValue({
      defineService: identity,
      defineHook: identity,
      services: servicesValue(fragment, fragment.name),
      privateServices: servicesValue(fragment, fragment.name),
      serviceDeps: customValue(NAME, "service-deps", null),
      deps: fragment.deps,
      config: configValue(fragment),
    });
  }

  /**
   * A Fragment's `config`, read when code uses it: definitions are evaluated before the code that
   * instantiates them.
   */
  function configValue(fragment: FragmentData): Value {
    return customValue(NAME, "config", fragment);
  }
}

/**
 * An effect whose calls to a locus' generic `fetch` endpoint reach the named endpoint instead, from
 * the route caller's call: where the code names the route.
 */
function retarget(effect: Effect, endpoint: string, site: Site): Effect {
  switch (effect.kind) {
    case "call":
      return effect.target.endpoint === "fetch"
        ? { ...effect, target: { ...effect.target, endpoint }, site }
        : effect;
    case "seq":
    case "par":
    case "alt":
      return { ...effect, items: effect.items.map((item) => retarget(item, endpoint, site)) };
    case "loop":
      return { ...effect, body: retarget(effect.body, endpoint, site) };
    case "unit-of-work":
      return {
        ...effect,
        retrieve: retarget(effect.retrieve, endpoint, site),
        mutate: retarget(effect.mutate, endpoint, site),
      };
    case "access":
    case "external":
    case "none":
    case "opaque":
    case "send":
      break;
  }
  return effect;
}

/** The Fragments to search for a service, the ones whose name matches the receiver's first. */
function rankByHint(fragments: readonly FragmentData[], hint: string | null): FragmentData[] {
  if (!hint) {
    return [...fragments];
  }
  const normalizedHint = hint.toLowerCase().replace(/fragment$/, "");
  const score = (fragment: FragmentData) => {
    const name = fragment.name.toLowerCase().replace(/[-_]/g, "");
    if (name === normalizedHint) {
      return 0;
    }
    return name.startsWith(normalizedHint) || normalizedHint.startsWith(name) ? 1 : 2;
  };
  return [...fragments].sort((a, b) => score(a) - score(b));
}

/** The tables of a `schema(...)` callback and their indexes, read from the code. */
function readEntities(
  callback: AstNode | undefined,
  context: EvaluationContext,
): SchemaData["entities"] {
  const entities: SchemaData["entities"] = new Map();
  if (!callback) {
    return entities;
  }
  walk(callback, (node) => {
    if (node.type !== "CallExpression") {
      return;
    }
    const callee = child(node, "callee");
    const property = callee?.type === "MemberExpression" ? child(callee, "property") : null;
    const name = property ? keyName(property, false) : null;
    if (name !== "addTable" && name !== "alterTable") {
      return;
    }
    const [tableNode, builder] = children(node, "arguments");
    const table = staticString(tableNode, context);
    if (!table || !builder) {
      return;
    }
    const entity = entities.get(table) ?? { indexes: [], uniqueIndexes: [] };
    walk(builder, (inner) => {
      if (inner.type !== "CallExpression") {
        return;
      }
      const innerCallee = child(inner, "callee");
      const innerProperty =
        innerCallee?.type === "MemberExpression" ? child(innerCallee, "property") : null;
      const innerName = innerProperty ? keyName(innerProperty, false) : null;
      if (innerName === "createIndex" || innerName === "createUniqueIndex") {
        const [indexNode, , optionsNode] = children(inner, "arguments");
        const index = staticString(indexNode, context);
        if (index && !entity.indexes.includes(index)) {
          entity.indexes.push(index);
          if (innerName === "createUniqueIndex" || (optionsNode && isUniqueOptions(optionsNode))) {
            entity.uniqueIndexes.push(index);
          }
        }
      }
    });
    entities.set(table, entity);
  });
  return entities;
}

/** `{ unique: true }`. */
function isUniqueOptions(node: AstNode): boolean {
  return (
    node.type === "ObjectExpression" &&
    children(node, "properties").some((property) => {
      const key = child(property, "key");
      const value = child(property, "value");
      return (
        key !== null &&
        keyName(key, false) === "unique" &&
        value?.type === "Literal" &&
        value["value"] === true
      );
    })
  );
}

/** A literal, or a constant like `ACCESS_CODE_ORDER_INDEX`, that is one string. */
function staticString(node: AstNode | undefined, context: EvaluationContext): string | null {
  if (!node) {
    return null;
  }
  if (node.type === "Literal") {
    return typeof node["value"] === "string" ? node["value"] : null;
  }
  const strings = context.strings(node);
  return strings?.length === 1 ? strings[0] : null;
}

/** The indexes a find's builder reads through (its `whereIndex`) and orders by. */
function readIndexes(
  builder: AstNode | undefined,
  context: EvaluationContext,
): { index: string | null; orderIndex: string | null } {
  if (!builder) {
    return { index: null, orderIndex: null };
  }
  if (builder.type !== "ArrowFunctionExpression" && builder.type !== "FunctionExpression") {
    return { index: "?", orderIndex: null };
  }
  let whereIndex: string | null = null;
  let orderIndex: string | null = null;
  walk(builder, (node) => {
    if (node.type !== "CallExpression") {
      return;
    }
    const callee = child(node, "callee");
    const property = callee?.type === "MemberExpression" ? child(callee, "property") : null;
    const name = property ? keyName(property, false) : null;
    if (name !== "whereIndex" && name !== "orderByIndex") {
      return;
    }
    const argument = children(node, "arguments")[0];
    const strings = isNode(argument) ? context.strings(argument) : null;
    const index = strings?.length === 1 ? strings[0] : "?";
    if (name === "whereIndex") {
      whereIndex ??= index;
    } else {
      orderIndex ??= index;
    }
  });
  return {
    index: whereIndex ?? orderIndex,
    orderIndex: whereIndex && orderIndex !== whereIndex ? orderIndex : null,
  };
}
