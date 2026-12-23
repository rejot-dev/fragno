import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";

import {
  findNodeAtLocation,
  parse as parseJsonc,
  parseTree as parseJsoncTree,
  type Node as JsoncNode,
} from "jsonc-parser";

import {
  FIRE_AND_FORGET_CHANNEL,
  Interpreter,
  WAIT_UNTIL_CHANNEL,
} from "../interpret/interpreter.ts";
import type { ModuleRecord } from "../interpret/scope.ts";
import { stringValue, type Value } from "../interpret/values.ts";
import { readMarkers, type Marker } from "../markers.ts";
import type {
  Budget,
  ChannelDeclaration,
  HttpRoute,
  LazyEffect,
  Site,
  StoreDeclaration,
} from "../model.ts";
import {
  LOCUS_ANNOTATION,
  type EndpointTrigger,
  type FinishContext,
  type SetupContext,
} from "../recognizer.ts";
import { child, children, isFunction, type AstNode } from "../source/ast.ts";
import { globToRegExp, Project } from "../source/project.ts";
import type { TopologyDefinition } from "../topology.ts";
import { declarationSites, type DeclarationSites } from "./declaration-sites.ts";
import { Expander, visitExpanded } from "./expand.ts";
import { externalPackages } from "./external-packages.ts";
import { measurerFor } from "./metrics.ts";
import type { AnalyzedEndpoint, ChannelInfo, Finding, LocusInfo, Report } from "./report.ts";
import { checkEndpoints, Findings } from "./rules.ts";

type EndpointEntry = {
  locus: string;
  name: string;
  trigger: EndpointTrigger;
  site: Site;
  body: LazyEffect;
  functionNode: AstNode | null;
  route: HttpRoute | null;
  group: string | null;
  budget: Budget | null;
};

const BUILTIN_CHANNELS: Record<string, ChannelDeclaration> = {
  [WAIT_UNTIL_CHANNEL]: {
    mode: "send",
    durability: "ephemeral",
    delivery: "at-most-once",
    ordering: "none",
    enqueue: "standalone",
    description: "Work the platform keeps running after the response, such as `ctx.waitUntil`.",
  },
  [FIRE_AND_FORGET_CHANNEL]: {
    mode: "send",
    durability: "ephemeral",
    delivery: "at-most-once",
    ordering: "none",
    enqueue: "standalone",
    description: "A promise nothing waits for, such as `void work()` or a timer.",
  },
  "marker.call": {
    mode: "call",
    durability: "ephemeral",
    delivery: "at-most-once",
    ordering: "none",
    enqueue: "standalone",
    description: "A call a `@topology call` marker declares.",
  },
};

/** Statements a `once` marker may precede. */
const LOOP_STATEMENTS = new Set([
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);

/**
 * Evaluates the code a topology describes and checks it. `topologyFile` is the file that defines
 * it: paths in the definition are relative to its directory, the analyzed root.
 */
export function analyzeTopology(definition: TopologyDefinition, topologyFile: string): Report {
  const started = performance.now();
  const root = realpathSync(dirname(topologyFile));
  const findings = new Findings();
  const loci = new Map<string, LocusInfo>();
  const aliases = new Map<string, string>();
  const channels = new Map<string, ChannelInfo>();
  const stores = new Map<string, StoreDeclaration>();

  for (const [id, declaration] of Object.entries(BUILTIN_CHANNELS)) {
    channels.set(id, { id, declaration, origin: "builtin", declaredAt: null });
  }

  // SDKs of external systems first: their packages are not any other recognizer's.
  const recognizers = [externalPackages(definition.externals), ...definition.recognizers];

  const project = new Project({
    root,
    tsconfig: definition.tsconfig,
    libraries: recognizers.flatMap((recognizer) => recognizer.libraries),
    ignore: definition.ignore,
  });
  const declared = declarationSites(project, join(root, basename(topologyFile)));

  const resolveLocus = (idOrAlias: string): string | null =>
    loci.has(idOrAlias) ? idOrAlias : (aliases.get(idOrAlias) ?? null);

  // Files recognizers read besides the modules, such as Wrangler configs: inputs of the report too.
  const readFiles = new Set<string>();
  const read = (path: string) => {
    const file = absolute(root, path);
    readFiles.add(file);
    return readFileSync(file, "utf8");
  };
  const jsoncTrees = new Map<string, { text: string; tree: JsoncNode | undefined }>();
  const jsoncSite = (path: string, at: readonly (string | number)[]): Site => {
    let parsed = jsoncTrees.get(path);
    if (!parsed) {
      const text = read(path);
      parsed = { text, tree: parseJsoncTree(text) };
      jsoncTrees.set(path, parsed);
    }
    const node = parsed.tree ? findNodeAtLocation(parsed.tree, [...at]) : undefined;
    // A property's value node; its key, one line up at most, is where it is written.
    const offset = node?.parent?.type === "property" ? node.parent.offset : (node?.offset ?? 0);
    const before = parsed.text.slice(0, offset);
    const line = before.split("\n").length;
    return { file: path, line, column: offset - before.lastIndexOf("\n") };
  };
  for (const recognizer of recognizers) {
    const context: SetupContext = {
      root,
      readJsonc: (path) => parseJsonc(read(path)) as unknown,
      readText: read,
      jsoncSite,
      declareLocus: (id, declaration, locusAliases, declaredAt) => {
        const existing = loci.get(id);
        loci.set(id, {
          id,
          declaration: existing?.declaration ?? declaration,
          aliases: [...new Set([...(existing?.aliases ?? []), ...locusAliases])],
          origin: existing?.origin ?? recognizer.name,
          declaredAt: existing?.declaredAt ?? declaredAt,
        });
        for (const alias of locusAliases) {
          aliases.set(alias, id);
        }
      },
      declareChannel: (id, declaration) => {
        channels.set(id, { id, declaration, origin: recognizer.name, declaredAt: null });
      },
    };
    recognizer.setup(context);
  }
  for (const [id, declaration] of Object.entries(definition.loci)) {
    loci.set(id, {
      id,
      declaration,
      aliases: loci.get(id)?.aliases ?? [],
      origin: "topology",
      declaredAt: declared.loci.get(id) ?? null,
    });
  }
  for (const [id, declaration] of Object.entries(definition.channels)) {
    channels.set(id, {
      id,
      declaration,
      origin: "topology",
      declaredAt: declared.channels.get(id) ?? null,
    });
  }
  for (const [idOrAlias, description] of Object.entries(definition.descriptions)) {
    const locus = loci.get(resolveLocus(idOrAlias) ?? "");
    if (locus) {
      loci.set(locus.id, { ...locus, declaration: { ...locus.declaration, description } });
    } else {
      findings.add(
        {
          rule: "drift",
          severity: "error",
          message: `The topology describes \`${idOrAlias}\`, which no recognizer or topology declares.`,
          site: declared.descriptions.get(idOrAlias) ?? null,
        },
        null,
      );
    }
  }

  const files = project.sourceFiles(definition.sources);

  const markers: Marker[] = [];
  for (const path of files) {
    const file = project.file(path);
    if (file) {
      markers.push(...readMarkers(project, file));
    }
  }
  const markersByNode = new Map<AstNode, Marker>();
  for (const marker of markers) {
    if (marker.node) {
      markersByNode.set(marker.node, marker);
    }
  }

  const interpreter = new Interpreter({
    project,
    recognizers,
    markers: markersByNode,
  });
  const modules: ModuleRecord[] = [];
  const seen = new Set<string>();
  const enqueue = (path: string) => {
    if (seen.has(path)) {
      return;
    }
    seen.add(path);
    const module = interpreter.module(path);
    if (module) {
      modules.push(module);
    }
  };
  files.forEach(enqueue);
  for (let index = 0; index < modules.length; index += 1) {
    const module = modules[index];
    for (const specifier of module.dependencies) {
      const resolution = project.resolve(module.path, specifier);
      if (resolution.kind === "source" && !project.isIgnored(resolution.path)) {
        enqueue(resolution.path);
      }
    }
  }
  for (const module of modules) {
    interpreter.evaluateModule(module);
  }

  const registry = new Map<string, Map<string, EndpointEntry>>();
  const declareEndpoint = (entry: EndpointEntry) => {
    const locus = resolveLocus(entry.locus);
    if (!locus) {
      findings.add(
        {
          rule: "unknown-locus",
          severity: "error",
          message: `Endpoint \`${entry.name}\` is declared in \`${entry.locus}\`, which no recognizer or topology declares.`,
          site: entry.site,
        },
        null,
      );
      return;
    }
    let byName = registry.get(locus);
    if (!byName) {
      byName = new Map();
      registry.set(locus, byName);
    }
    byName.set(entry.name, { ...entry, locus });
  };

  const finishContext: FinishContext = {
    root,
    moduleExports: (path) => {
      const module = interpreter.module(absolute(root, path));
      if (!module) {
        return null;
      }
      interpreter.evaluateModule(module);
      return new Map(
        interpreter
          .exportNames(module)
          .map((name) => [name, interpreter.exportValue(module, name)]),
      );
    },
    instanceMethods: (value) =>
      value.kind === "class" ? interpreter.instanceMethods(value) : new Map<string, Value>(),
    instantiate: (value, locus) =>
      value.kind === "class"
        ? interpreter.constructedByPlatform(
            value,
            new Map([[LOCUS_ANNOTATION, stringValue([locus])]]),
          )
        : value,
    summarize: (callee, args, thisValue) => interpreter.summarize(callee, args, thisValue).effect,
    site: (node, modulePath) => {
      const module = interpreter.module(absolute(root, modulePath));
      return module ? interpreter.siteIn(module, node) : { file: modulePath, line: 0, column: 0 };
    },
    functionSite: (value) =>
      value.kind === "function" || value.kind === "class"
        ? interpreter.siteIn(value.module, value.node)
        : null,
    lazy: (compute) => interpreter.lazy(compute),
    locus: resolveLocus,
    declareEndpoint: (endpoint) => {
      declareEndpoint({ ...endpoint, budget: null });
    },
    partitionLocus: (idOrAlias, partitioning) => {
      const id = resolveLocus(idOrAlias);
      const locus = id ? loci.get(id) : undefined;
      if (locus) {
        loci.set(locus.id, { ...locus, declaration: { ...locus.declaration, partitioning } });
      }
    },
    declareStore: (id, store) => {
      stores.set(id, store);
    },
  };
  for (const recognizer of recognizers) {
    recognizer.finish(finishContext);
  }

  applyMarkers(markers, {
    interpreter,
    resolveLocus,
    channels,
    externals: definition.externals,
    registry,
    declareEndpoint,
    findings,
  });

  const budgetPatterns = Object.entries(definition.budgets).map(([glob, budget]) => ({
    glob,
    pattern: globToRegExp(glob),
    budget,
    matched: false,
  }));

  const expander = new Expander({
    locus: resolveLocus,
    body: (locus, name) => registry.get(locus)?.get(name)?.body ?? null,
    routes: (locus) =>
      [...(registry.get(locus)?.values() ?? [])].flatMap(({ name, route }) =>
        route ? [{ name, route }] : [],
      ),
  });
  const measurer = measurerFor(loci);
  const endpoints: AnalyzedEndpoint[] = [];
  for (const byName of registry.values()) {
    for (const entry of byName.values()) {
      const id = `${entry.locus} ${entry.name}`;
      let budget = entry.budget;
      for (const candidate of budgetPatterns) {
        if (candidate.pattern.test(id)) {
          candidate.matched = true;
          budget ??= candidate.budget;
        }
      }
      const tree = expander.endpoint(entry.locus, entry.name);
      endpoints.push({
        id,
        locus: entry.locus,
        name: entry.name,
        trigger: entry.trigger,
        group: entry.group,
        route: entry.route,
        site: entry.site,
        budget,
        tree,
        metrics: measurer.measure(tree),
      });
    }
  }
  endpoints.sort((a, b) => a.id.localeCompare(b.id));

  checkEndpoints(
    endpoints,
    {
      measurer,
      loci,
      replicas: definition.replicas,
      stores,
      endpointSite: (locus, name) => registry.get(locus)?.get(name)?.site ?? null,
      resolveLocus,
    },
    findings,
  );

  for (const candidate of budgetPatterns) {
    if (!candidate.matched) {
      findings.add(
        {
          rule: "drift",
          severity: "error",
          message: `The budget \`${candidate.glob}\` matches no endpoint.`,
          site: null,
        },
        null,
      );
    }
  }
  checkReplicas(definition, declared, resolveLocus, channels, stores, findings);
  checkUnusedDeclarations(definition, declared, endpoints, markers, findings);

  return {
    root,
    loci,
    channels,
    stores,
    externals: new Map(
      Object.entries(definition.externals).map(([name, declaration]) => [
        name,
        { name, declaration, declaredAt: declared.externals.get(name) ?? null },
      ]),
    ),
    replicas: definition.replicas.map((replica, index) => ({
      ...replica,
      declaredAt: declared.replicas[index] ?? null,
    })),
    endpoints,
    findings: allowFindings(findings.all(), markers, project, root),
    inputs: [...readFiles, ...modules.map((module) => module.path)],
    stats: {
      modules: modules.length,
      endpoints: endpoints.length,
      durationMs: Math.round(performance.now() - started),
      depthCutoffs: interpreter.depthCutoffs,
    },
  };
}

/**
 * Drops the findings `allow` markers accept: those of the marker's rule whose site is inside the
 * code the marker precedes. A marker that accepts nothing is drift, like a fixed finding's.
 */
function allowFindings(
  findings: readonly Finding[],
  markers: readonly Marker[],
  project: Project,
  root: string,
): Finding[] {
  const allows = markers.flatMap((marker) => {
    const file = marker.node ? project.file(absolute(root, marker.site.file)) : null;
    if (marker.kind !== "allow" || !marker.node || !file) {
      return [];
    }
    const end = project.site(file, marker.node.end);
    return [
      { marker, rule: marker.rule, file: marker.site.file, from: marker.site.line, to: end.line },
    ];
  });
  const used = new Set<Marker>();
  const kept = findings.filter((finding) => {
    const allow = allows.find(
      (candidate) =>
        candidate.rule === finding.rule &&
        finding.site?.file === candidate.file &&
        finding.site.line >= candidate.from &&
        finding.site.line <= candidate.to,
    );
    if (allow) {
      used.add(allow.marker);
    }
    return !allow;
  });
  const unused = allows
    .filter(({ marker }) => !used.has(marker))
    .map(
      ({ marker }): Finding => ({
        rule: "drift",
        severity: "warning",
        message: `\`${marker.text}\` allows no finding; remove it, or check the rule's name.`,
        site: marker.site,
        endpoints: [],
      }),
    );
  return [...kept, ...unused];
}

function absolute(root: string, path: string): string {
  return isAbsolute(path) ? path : join(root, path);
}

function applyMarkers(
  markers: readonly Marker[],
  context: {
    interpreter: Interpreter;
    resolveLocus: (idOrAlias: string) => string | null;
    channels: ReadonlyMap<string, ChannelInfo>;
    externals: TopologyDefinition["externals"];
    registry: Map<string, Map<string, EndpointEntry>>;
    declareEndpoint: (entry: EndpointEntry) => void;
    findings: Findings;
  },
) {
  const { findings } = context;
  const error = (marker: Marker, message: string) => {
    findings.add({ rule: "marker", severity: "error", message, site: marker.site }, null);
  };

  for (const marker of markers) {
    if (marker.kind === "invalid") {
      error(marker, marker.message);
      continue;
    }
    if (!marker.node) {
      error(marker, `\`${marker.text}\` precedes no code.`);
      continue;
    }
    switch (marker.kind) {
      case "call":
        if (!context.resolveLocus(marker.locus)) {
          error(
            marker,
            `\`${marker.text}\` names \`${marker.locus}\`, which no recognizer or topology declares.`,
          );
        }
        break;
      case "send":
        if (!context.channels.has(marker.channel)) {
          error(
            marker,
            `\`${marker.text}\` names the channel \`${marker.channel}\`, which no recognizer or topology declares.`,
          );
        }
        if (!context.resolveLocus(marker.locus)) {
          error(
            marker,
            `\`${marker.text}\` names \`${marker.locus}\`, which no recognizer or topology declares.`,
          );
        }
        break;
      case "external":
        if (!(marker.system in context.externals)) {
          error(
            marker,
            `\`${marker.text}\` names the external system \`${marker.system}\`; declare it in the topology's externals.`,
          );
        }
        break;
      case "endpoint": {
        const value = topLevelFunction(context.interpreter, marker);
        if (!value) {
          error(marker, `\`${marker.text}\` must precede a top-level function.`);
          break;
        }
        context.declareEndpoint({
          locus: marker.locus,
          name: marker.name,
          trigger: "rpc",
          site: marker.site,
          body: context.interpreter.lazy(
            () => context.interpreter.summarize(value, [], null).effect,
          ),
          functionNode: value.kind === "function" ? value.node : null,
          route: null,
          group: null,
          budget: null,
        });
        break;
      }
      case "once":
        if (!LOOP_STATEMENTS.has(marker.node.type)) {
          error(marker, `\`${marker.text}\` must precede a \`for\`, \`while\`, or \`do\` loop.`);
        }
        break;
      case "allow":
      case "budget":
      case "ignore":
        break;
    }
  }

  // Budgets attach to endpoints after every endpoint, including marked ones, is declared.
  for (const marker of markers) {
    if (marker.kind !== "budget" || !marker.node) {
      continue;
    }
    const functionNode = functionOf(marker.node);
    let attached = false;
    for (const byName of context.registry.values()) {
      for (const [name, entry] of byName) {
        if (functionNode && entry.functionNode === functionNode) {
          byName.set(name, {
            ...entry,
            budget: {
              hops: marker.hops ?? Number.POSITIVE_INFINITY,
              phases: marker.phases ?? Number.POSITIVE_INFINITY,
            },
          });
          attached = true;
        }
      }
    }
    if (!attached) {
      error(marker, `\`${marker.text}\` precedes no endpoint.`);
    }
  }
}

/** The function a declaration, export, method, or property defines. */
function functionOf(node: AstNode): AstNode | null {
  if (isFunction(node)) {
    return node;
  }
  switch (node.type) {
    case "ExportNamedDeclaration":
    case "ExportDefaultDeclaration": {
      const declaration = child(node, "declaration");
      return declaration ? functionOf(declaration) : null;
    }
    case "VariableDeclaration": {
      const init = child(children(node, "declarations")[0] ?? node, "init");
      return init ? functionOf(init) : null;
    }
    case "MethodDefinition":
    case "PropertyDefinition":
    case "Property": {
      const value = child(node, "value");
      return value ? functionOf(value) : null;
    }
    case "TSAsExpression":
    case "TSSatisfiesExpression": {
      const expression = child(node, "expression");
      return expression ? functionOf(expression) : null;
    }
    default:
      return null;
  }
}

function topLevelFunction(interpreter: Interpreter, marker: Marker): Value | null {
  const node = marker.node;
  if (!node) {
    return null;
  }
  const declaration = node.type === "ExportNamedDeclaration" ? child(node, "declaration") : node;
  if (!declaration) {
    return null;
  }
  let name: string | null = null;
  if (declaration.type === "FunctionDeclaration") {
    name = (child(declaration, "id")?.["name"] as string | undefined) ?? null;
  } else if (declaration.type === "VariableDeclaration") {
    const id = child(children(declaration, "declarations")[0] ?? declaration, "id");
    name = (id?.["name"] as string | undefined) ?? null;
  }
  if (!name) {
    return null;
  }
  const module = interpreter.modules.find(
    (candidate) => candidate.file.relativePath === marker.site.file,
  );
  if (!module) {
    return null;
  }
  const value = interpreter.moduleValue(module, name);
  return value.kind === "function" ? value : null;
}

function checkReplicas(
  definition: TopologyDefinition,
  declared: DeclarationSites,
  resolveLocus: (idOrAlias: string) => string | null,
  channels: ReadonlyMap<string, ChannelInfo>,
  stores: ReadonlyMap<string, StoreDeclaration>,
  findings: Findings,
) {
  for (const [index, replica] of definition.replicas.entries()) {
    const label = `The replica of \`${replica.source.store}\` from \`${replica.source.locus}\` to \`${replica.target}\``;
    const problems: string[] = [];
    if (!resolveLocus(replica.source.locus)) {
      problems.push(`its source locus \`${replica.source.locus}\` is not declared`);
    }
    if (!resolveLocus(replica.target)) {
      problems.push(`its target locus \`${replica.target}\` is not declared`);
    }
    if (!channels.has(replica.channel)) {
      problems.push(`its channel \`${replica.channel}\` is not declared`);
    }
    const store = stores.get(replica.source.store);
    if (stores.size > 0 && !store) {
      problems.push(`no recognizer declares the store \`${replica.source.store}\``);
    }
    if (store && replica.source.entities !== "all") {
      for (const entity of replica.source.entities) {
        if (!store.entities.has(entity)) {
          problems.push(`the store has no entity \`${entity}\``);
        }
      }
    }
    if (problems.length > 0) {
      findings.add(
        {
          rule: "drift",
          severity: "error",
          message: `${label} is wrong: ${problems.join("; ")}.`,
          site: declared.replicas[index] ?? null,
        },
        null,
      );
    }
  }
}

function checkUnusedDeclarations(
  definition: TopologyDefinition,
  declared: DeclarationSites,
  endpoints: readonly AnalyzedEndpoint[],
  markers: readonly Marker[],
  findings: Findings,
) {
  const usedChannels = new Set(definition.replicas.map((replica) => replica.channel));
  const usedExternals = new Set(
    markers.flatMap((marker) => (marker.kind === "external" ? [marker.system] : [])),
  );
  for (const endpoint of endpoints) {
    visitExpanded(endpoint.tree, (node) => {
      if (node.kind === "hop" || node.kind === "background") {
        usedChannels.add(node.channel);
      }
      if (node.kind === "external") {
        usedExternals.add(node.system);
      }
    });
  }
  for (const id of Object.keys(definition.channels)) {
    if (!usedChannels.has(id)) {
      findings.add(
        {
          rule: "drift",
          severity: "warning",
          message: `The channel \`${id}\` is declared, but nothing uses it.`,
          site: declared.channels.get(id) ?? null,
        },
        null,
      );
    }
  }
  for (const id of Object.keys(definition.externals)) {
    if (!usedExternals.has(id)) {
      findings.add(
        {
          rule: "drift",
          severity: "warning",
          message: `The external system \`${id}\` is declared, but the analysis reaches no call to it.`,
          site: declared.externals.get(id) ?? null,
        },
        null,
      );
    }
  }
}
