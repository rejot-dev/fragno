import type { Marker } from "../markers.ts";
import {
  alt,
  loop,
  noEffect,
  par,
  seq,
  type Effect,
  type LazyEffect,
  type Site,
} from "../model.ts";
import type { CallSite, Evaluation, EvaluationContext, Recognizer } from "../recognizer.ts";
import {
  child,
  children,
  dottedName,
  isFunction,
  keyName,
  stringProperty,
  unwrapExpression,
  type AstNode,
} from "../source/ast.ts";
import type { Project, Resolution } from "../source/project.ts";
import { emptyAnnotations, Scope, type ExportEntry, type ModuleRecord } from "./scope.ts";
import {
  httpRequestOf,
  isLibraryValue,
  mergeValues,
  nativeValue,
  stringValue,
  unknownValue,
  urlPath,
  type ClassValue,
  type FunctionValue,
  type InstanceValue,
  type ObjectValue,
  type RequestValue,
  type Value,
} from "./values.ts";

export const WAIT_UNTIL_CHANNEL = "platform.wait-until";
export const FIRE_AND_FORGET_CHANNEL = "platform.fire-and-forget";

type Summary = { effect: Effect; returns: Value };

type Frame = {
  thisValue: Value;
  returns: Value[];
  depth: number;
  /** Annotations of the calls that led here, for code defined outside the annotated callback. */
  dynamic: ReadonlyMap<string, Value>;
};

/**
 * How a statement ends: it falls through, returns, throws, or breaks out of its loop or switch.
 */
type Completion = "normal" | "return" | "throw" | "break";

type TryParts = {
  block: { effect: Effect; completion: Completion };
  handler: { effect: Effect; completion: Completion } | null;
  finalizer: Effect;
};

/** A `try` whose `catch`, if it runs, may follow any part of the block, and then carries on. */
function tryInPlace(parts: TryParts, out: Effect[]): Completion {
  out.push(parts.block.effect);
  let completion = parts.block.completion;
  if (parts.handler) {
    out.push(alt([parts.handler.effect, noEffect]));
    completion =
      completion === "return" && parts.handler.completion === "return" ? "return" : "normal";
  }
  out.push(parts.finalizer);
  return completion;
}

const MAX_DEPTH = 48;
const MAX_CONTEXT_SENSITIVE_INVOCATIONS = 500_000;

const ROOT_FRAME: Frame = {
  thisValue: unknownValue,
  returns: [],
  depth: 0,
  dynamic: emptyAnnotations,
};
const MAX_STRING_COMBINATIONS = 16;

/** Array methods that call their callback once per element. */
const PROMISE_METHODS = new Set(["then", "catch", "finally"]);

/** String methods whose result the analysis computes, as normalizing a base URL does. */
const STRING_METHODS = new Set([
  "replace",
  "replaceAll",
  "trim",
  "trimStart",
  "trimEnd",
  "toLowerCase",
  "toUpperCase",
]);

const ITERATING_METHODS = new Set([
  "map",
  "flatMap",
  "forEach",
  "filter",
  "reduce",
  "reduceRight",
  "some",
  "every",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "sort",
  "toSorted",
]);

/** Top-level statements a module declares lazily instead of running. */
const DECLARATION_TYPES = new Set([
  "FunctionDeclaration",
  "TSDeclareFunction",
  "ClassDeclaration",
  "VariableDeclaration",
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
  "TSEnumDeclaration",
  "TSModuleDeclaration",
]);

const PROMISE_COMBINATORS = new Set(["all", "allSettled", "race", "any"]);

const TYPE_WRAPPERS = new Set([
  "Promise",
  "PromiseLike",
  "Awaited",
  "Readonly",
  "Partial",
  "Required",
  "NonNullable",
  "Pick",
  "Omit",
]);

/**
 * Evaluates the analyzed code abstractly: it follows values far enough to tell where calls go, and
 * returns what each function does as an {@link Effect}. Branches become `alt`, loops `loop`, and
 * `Promise.all` `par`; everything else runs in order. Unknown calls are local computation.
 */
export class Interpreter {
  readonly project: Project;
  readonly #recognizers: readonly Recognizer[];
  readonly #markers: ReadonlyMap<AstNode, Marker>;
  readonly #modules = new Map<string, ModuleRecord | null>();
  readonly #summaries = new Map<AstNode, Map<string, Summary | "pending">>();
  readonly #pendingFunctions = new Map<AstNode, number>();
  readonly #instances = new Map<AstNode, InstanceValue>();
  readonly #fieldValues = new Map<string, Value>();
  /** Instances `new` made, by class and arguments. */
  readonly #constructions = new Map<string, InstanceValue>();
  /** Instances the platform constructs, like Durable Objects', and whether their constructor ran. */
  readonly #platformConstructed = new WeakMap<InstanceValue, boolean>();
  readonly #typeDeclarations = new Map<AstNode, Value | "pending">();
  readonly #identities = new WeakMap<WeakKey, number>();
  /** Calls whose promise is awaited or returned where they are made. */
  readonly #awaited = new WeakSet<AstNode>();
  /** Calls a function that is not async returns: a promise it hands on, or a plain value. */
  readonly #returnedSync = new WeakSet<AstNode>();
  /** Whether each function being run is async, innermost last. */
  readonly #asyncFunctions: boolean[] = [];
  #nextIdentity = 1;
  #depthCutoffs = 0;
  #invocations = 0;

  constructor(options: {
    project: Project;
    recognizers: readonly Recognizer[];
    markers: ReadonlyMap<AstNode, Marker>;
  }) {
    this.project = options.project;
    this.#recognizers = options.recognizers;
    this.#markers = options.markers;
  }

  get depthCutoffs(): number {
    return this.#depthCutoffs;
  }

  get modules(): ModuleRecord[] {
    return [...this.#modules.values()].filter((module): module is ModuleRecord => module !== null);
  }

  // ---------------------------------------------------------------------------------------------
  // Modules

  module(requestedPath: string): ModuleRecord | null {
    const path = this.project.canonical(requestedPath);
    if (this.#modules.has(path)) {
      return this.#modules.get(path) ?? null;
    }
    this.#modules.set(path, null);
    const file = this.project.file(path);
    if (!file) {
      return null;
    }
    const scope = new Scope(null, null, emptyAnnotations);
    const module: ModuleRecord = {
      path,
      file,
      scope,
      exports: new Map(),
      starExports: [],
      dependencies: [],
      topLevelStatements: [],
      evaluated: false,
    };
    scope.attach(module);
    this.#modules.set(path, module);
    this.#declareModule(module);
    return module;
  }

  /** Evaluates a module's top level, which is where Fragments, routes, and classes get defined. */
  evaluateModule(module: ModuleRecord): void {
    if (module.evaluated) {
      return;
    }
    module.evaluated = true;
    const frame: Frame = {
      thisValue: unknownValue,
      returns: [],
      depth: 0,
      dynamic: emptyAnnotations,
    };
    for (const statement of module.topLevelStatements) {
      this.#execute(statement, module.scope, frame, []);
    }
    for (const name of module.scope.values.keys()) {
      this.#lookup(module.scope, name);
    }
  }

  resolveImport(module: ModuleRecord, specifier: string): Resolution {
    return this.project.resolve(module.path, specifier);
  }

  exportValue(module: ModuleRecord, name: string, seen = new Set<string>()): Value {
    const key = `${module.path}\0${name}`;
    if (seen.has(key)) {
      return unknownValue;
    }
    seen.add(key);
    const entry = module.exports.get(name);
    if (entry) {
      return this.#exportEntryValue(module, entry, seen);
    }
    if (name !== "default") {
      for (const resolution of module.starExports) {
        if (resolution.kind !== "source") {
          continue;
        }
        const target = this.module(resolution.path);
        if (target && this.#hasExport(target, name, new Set())) {
          return this.exportValue(target, name, seen);
        }
      }
    }
    return unknownValue;
  }

  /** The value a name has at a module's top level. */
  moduleValue(module: ModuleRecord, name: string): Value {
    return this.#lookup(module.scope, name);
  }

  exportNames(module: ModuleRecord): string[] {
    return [...module.exports.keys()];
  }

  #hasExport(module: ModuleRecord, name: string, seen: Set<string>): boolean {
    if (seen.has(module.path)) {
      return false;
    }
    seen.add(module.path);
    if (module.exports.has(name)) {
      return true;
    }
    return module.starExports.some((resolution) => {
      if (resolution.kind !== "source") {
        return false;
      }
      const target = this.module(resolution.path);
      return target !== null && this.#hasExport(target, name, seen);
    });
  }

  #exportEntryValue(module: ModuleRecord, entry: ExportEntry, seen: Set<string>): Value {
    if (entry.kind === "local") {
      return this.#lookup(module.scope, entry.name);
    }
    return this.#importedValue(entry.resolution, entry.name, seen);
  }

  #importedValue(resolution: Resolution, name: string, seen = new Set<string>()): Value {
    if (resolution.kind === "library") {
      return { kind: "library", specifier: resolution.specifier, path: name === "*" ? [] : [name] };
    }
    const target = this.module(resolution.path);
    if (!target) {
      return unknownValue;
    }
    if (name === "*") {
      return { kind: "namespace", module: target };
    }
    return this.exportValue(target, name, seen);
  }

  #exportType(module: ModuleRecord, name: string, seen = new Set<string>()): Value {
    const key = `${module.path}\0${name}`;
    if (seen.has(key)) {
      return unknownValue;
    }
    seen.add(key);
    const entry = module.exports.get(name);
    if (entry?.kind === "local") {
      return this.#lookupType(module.scope, entry.name, [], 0);
    }
    if (entry?.kind === "import") {
      if (entry.resolution.kind !== "source") {
        return unknownValue;
      }
      const target = this.module(entry.resolution.path);
      return target ? this.#exportType(target, entry.name, seen) : unknownValue;
    }
    for (const resolution of module.starExports) {
      if (resolution.kind !== "source") {
        continue;
      }
      const target = this.module(resolution.path);
      if (target && this.#hasExport(target, name, new Set())) {
        return this.#exportType(target, name, seen);
      }
    }
    return unknownValue;
  }

  #declareModule(module: ModuleRecord): void {
    const scope = module.scope;
    for (const statement of children(module.file.program, "body")) {
      switch (statement.type) {
        case "ImportDeclaration": {
          const source = stringProperty(child(statement, "source") ?? statement, "value");
          if (!source) {
            break;
          }
          const resolution = this.resolveImport(module, source);
          if (statement["importKind"] !== "type") {
            module.dependencies.push(source);
          }
          for (const specifier of children(statement, "specifiers")) {
            const local = stringProperty(child(specifier, "local") ?? specifier, "name");
            if (!local) {
              continue;
            }
            const imported =
              specifier.type === "ImportDefaultSpecifier"
                ? "default"
                : specifier.type === "ImportNamespaceSpecifier"
                  ? "*"
                  : (keyName(child(specifier, "imported") ?? specifier, false) ?? local);
            scope.values.set(local, {
              kind: "lazy",
              compute: () => this.#importedValue(resolution, imported),
            });
            scope.types.set(local, { kind: "import", resolution, name: imported });
          }
          break;
        }
        case "ExportNamedDeclaration": {
          const declaration = child(statement, "declaration");
          const source = child(statement, "source");
          if (declaration) {
            for (const name of this.#declare(declaration, scope)) {
              module.exports.set(name, { kind: "local", name });
            }
          }
          const resolution = source
            ? this.resolveImport(module, stringProperty(source, "value") ?? "")
            : null;
          if (resolution && statement["exportKind"] !== "type") {
            module.dependencies.push(stringProperty(source ?? statement, "value") ?? "");
          }
          for (const specifier of children(statement, "specifiers")) {
            const local = keyName(child(specifier, "local") ?? specifier, false);
            const exported = keyName(child(specifier, "exported") ?? specifier, false);
            if (!local || !exported) {
              continue;
            }
            module.exports.set(
              exported,
              resolution
                ? { kind: "import", resolution, name: local }
                : { kind: "local", name: local },
            );
          }
          break;
        }
        case "ExportAllDeclaration": {
          const sourceText = stringProperty(child(statement, "source") ?? statement, "value") ?? "";
          const resolution = this.resolveImport(module, sourceText);
          module.dependencies.push(sourceText);
          const exported = child(statement, "exported");
          const exportedName = exported ? keyName(exported, false) : null;
          if (exportedName) {
            module.exports.set(exportedName, { kind: "import", resolution, name: "*" });
          } else {
            module.starExports.push(resolution);
          }
          break;
        }
        case "ExportDefaultDeclaration": {
          const declaration = child(statement, "declaration");
          if (!declaration) {
            break;
          }
          if (
            (declaration.type === "FunctionDeclaration" ||
              declaration.type === "ClassDeclaration") &&
            child(declaration, "id")
          ) {
            const [name] = this.#declare(declaration, scope);
            module.exports.set("default", { kind: "local", name });
          } else if (isFunction(declaration) || declaration.type === "ClassDeclaration") {
            const value = isFunction(declaration)
              ? this.#functionValue(declaration, scope, unknownValue, "default")
              : this.#classValue(declaration, scope, "default");
            scope.declare("*default*", value);
            module.exports.set("default", { kind: "local", name: "*default*" });
          } else {
            const frame: Frame = {
              thisValue: unknownValue,
              returns: [],
              depth: 0,
              dynamic: emptyAnnotations,
            };
            scope.values.set("*default*", {
              kind: "lazy",
              compute: () => this.#evaluate(declaration, scope, frame, []),
            });
            module.exports.set("default", { kind: "local", name: "*default*" });
          }
          break;
        }
        case "TSExportAssignment":
          break;
        default:
          this.#declare(statement, scope);
          if (!DECLARATION_TYPES.has(statement.type)) {
            module.topLevelStatements.push(statement);
          }
      }
    }
    // Dynamic imports with a literal specifier, such as lazily loaded implementations.
    const visit = (node: AstNode) => {
      if (node.type === "ImportExpression") {
        const source = child(node, "source");
        if (source?.type === "Literal" && typeof source["value"] === "string") {
          module.dependencies.push(source["value"]);
        }
      }
      for (const key in node) {
        const value = node[key];
        if (Array.isArray(value)) {
          for (const item of value) {
            if (item && typeof item === "object" && typeof item.type === "string") {
              visit(item as AstNode);
            }
          }
        } else if (
          value &&
          typeof value === "object" &&
          typeof (value as AstNode).type === "string"
        ) {
          visit(value as AstNode);
        }
      }
    };
    visit(module.file.program);
  }

  /**
   * Declares a top-level statement's names lazily, so modules can refer to each other in any order.
   * Returns the declared value names.
   */
  #declare(statement: AstNode, scope: Scope): string[] {
    const frame: Frame = {
      thisValue: unknownValue,
      returns: [],
      depth: 0,
      dynamic: emptyAnnotations,
    };
    switch (statement.type) {
      case "FunctionDeclaration":
      case "TSDeclareFunction": {
        const name = stringProperty(child(statement, "id") ?? statement, "name");
        if (!name) {
          return [];
        }
        if (statement.type === "FunctionDeclaration") {
          scope.declare(name, this.#functionValue(statement, scope, unknownValue, name));
        }
        return [name];
      }
      case "ClassDeclaration": {
        const name = stringProperty(child(statement, "id") ?? statement, "name");
        if (!name) {
          return [];
        }
        scope.declare(name, this.#classValue(statement, scope, name));
        return [name];
      }
      case "VariableDeclaration": {
        const names: string[] = [];
        for (const declarator of children(statement, "declarations")) {
          const id = child(declarator, "id");
          const init = child(declarator, "init");
          if (!id) {
            continue;
          }
          let cached: Value | null = null;
          const computeInit = () => {
            cached ??= init ? this.#evaluate(init, scope, frame, []) : unknownValue;
            if (cached.kind === "unknown") {
              const annotation = child(id, "typeAnnotation");
              if (annotation) {
                cached = this.typeValue(annotation, scope);
              }
            }
            if (
              cached.kind === "function" &&
              cached.name === "anonymous" &&
              id.type === "Identifier"
            ) {
              cached.name = stringProperty(id, "name") ?? cached.name;
            }
            return cached;
          };
          for (const [name, extract] of this.#patternExtractors(id, scope, frame)) {
            names.push(name);
            scope.values.set(name, { kind: "lazy", compute: () => extract(computeInit()) });
          }
        }
        return names;
      }
      case "TSTypeAliasDeclaration":
      case "TSInterfaceDeclaration": {
        const name = stringProperty(child(statement, "id") ?? statement, "name");
        if (name) {
          scope.types.set(name, { kind: "declaration", node: statement, scope });
        }
        return name ? [name] : [];
      }
      case "TSEnumDeclaration":
      case "TSModuleDeclaration": {
        const name = stringProperty(child(statement, "id") ?? statement, "name");
        if (name) {
          scope.declare(name, unknownValue);
        }
        return name ? [name] : [];
      }
      default:
        return [];
    }
  }

  /** For each name a binding pattern declares, how to get its value from the bound value. */
  #patternExtractors(
    pattern: AstNode,
    scope: Scope,
    frame: Frame,
  ): Array<[string, (value: Value) => Value]> {
    switch (pattern.type) {
      case "Identifier": {
        const name = stringProperty(pattern, "name");
        return name ? [[name, (value) => value]] : [];
      }
      case "AssignmentPattern": {
        const left = child(pattern, "left");
        const right = child(pattern, "right");
        if (!left) {
          return [];
        }
        return this.#patternExtractors(left, scope, frame).map(([name, extract]) => [
          name,
          (value) =>
            extract(
              value.kind === "unknown" && right ? this.#evaluate(right, scope, frame, []) : value,
            ),
        ]);
      }
      case "ObjectPattern":
        return children(pattern, "properties").flatMap(
          (property): Array<[string, (value: Value) => Value]> => {
            if (property.type === "RestElement") {
              const argument = child(property, "argument");
              return argument ? this.#patternExtractors(argument, scope, frame) : [];
            }
            const key = child(property, "key");
            const valuePattern = child(property, "value");
            const name = key ? keyName(key, property["computed"] === true) : null;
            if (!valuePattern) {
              return [];
            }
            return this.#patternExtractors(valuePattern, scope, frame).map(([bound, extract]) => [
              bound,
              (value) =>
                extract(
                  name
                    ? this.#member(value, name, property, property, scope, frame, [])
                    : unknownValue,
                ),
            ]);
          },
        );
      case "ArrayPattern":
        return children(pattern, "elements").flatMap((element, index) =>
          this.#patternExtractors(element, scope, frame).map(
            ([name, extract]): [string, (value: Value) => Value] => [
              name,
              (value) => extract(arrayElement(value, index)),
            ],
          ),
        );
      case "RestElement": {
        const argument = child(pattern, "argument");
        return argument ? this.#patternExtractors(argument, scope, frame) : [];
      }
      case "TSParameterProperty": {
        const parameter = child(pattern, "parameter");
        return parameter ? this.#patternExtractors(parameter, scope, frame) : [];
      }
      default:
        return [];
    }
  }

  #bindPattern(pattern: AstNode, value: Value, scope: Scope, frame: Frame): void {
    for (const [name, extract] of this.#patternExtractors(pattern, scope, frame)) {
      let bound = extract(value);
      if (bound.kind === "unknown" && pattern.type === "Identifier") {
        const annotation = child(pattern, "typeAnnotation");
        if (annotation) {
          bound = this.typeValue(annotation, scope);
        }
      }
      scope.declare(name, bound);
    }
  }

  #lookup(scope: Scope, name: string): Value {
    for (let current: Scope | null = scope; current; current = current.parent) {
      const binding = current.values.get(name);
      if (!binding) {
        continue;
      }
      if (binding.kind === "value") {
        return binding.value;
      }
      if (binding.kind === "computing") {
        return unknownValue;
      }
      current.values.set(name, { kind: "computing" });
      const value = binding.compute();
      current.values.set(name, { kind: "value", value });
      return value;
    }
    return { kind: "library", specifier: "global", path: [name] };
  }

  #assign(scope: Scope, name: string, value: Value): void {
    for (let current: Scope | null = scope; current; current = current.parent) {
      if (current.values.has(name)) {
        current.values.set(name, { kind: "value", value });
        return;
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Functions and classes

  #functionValue(node: AstNode, scope: Scope, thisValue: Value, name: string): FunctionValue {
    return {
      kind: "function",
      node,
      name: stringProperty(child(node, "id") ?? node, "name") ?? name,
      module: scope.module,
      scope,
      boundThis: node.type === "ArrowFunctionExpression" ? thisValue : null,
    };
  }

  #classValue(node: AstNode, scope: Scope, name: string): ClassValue {
    return {
      kind: "class",
      node,
      name: stringProperty(child(node, "id") ?? node, "name") ?? name,
      module: scope.module,
      scope,
    };
  }

  /**
   * The instance the platform constructs, like a Durable Object: its constructor runs with unknown
   * arguments for the fields its methods use. Other instances the analysis did not see constructed,
   * like a field's declared type, keep unknown fields: their real arguments are elsewhere.
   */
  constructedByPlatform(classValue: ClassValue): InstanceValue {
    const instance = this.instanceOf(classValue);
    if (!this.#platformConstructed.has(instance)) {
      this.#platformConstructed.set(instance, false);
    }
    return instance;
  }

  instanceOf(classValue: ClassValue): InstanceValue {
    let instance = this.#instances.get(classValue.node);
    if (!instance) {
      instance = { kind: "instance", class: classValue, fields: new Map() };
      this.#instances.set(classValue.node, instance);
    }
    return instance;
  }

  superClass(classValue: ClassValue): Value {
    const superClass = child(classValue.node, "superClass");
    if (!superClass) {
      return unknownValue;
    }
    return this.#evaluate(
      superClass,
      classValue.scope,
      { thisValue: unknownValue, returns: [], depth: 0, dynamic: emptyAnnotations },
      [],
    );
  }

  /** The methods of a class's instances, nearest class first. */
  instanceMethods(classValue: ClassValue): Map<string, FunctionValue> {
    const methods = new Map<string, FunctionValue>();
    const seen = new Set<AstNode>();
    for (let current: Value = classValue; current.kind === "class" && !seen.has(current.node); ) {
      seen.add(current.node);
      for (const member of children(child(current.node, "body") ?? current.node, "body")) {
        if (
          member.type !== "MethodDefinition" ||
          member["static"] === true ||
          member["kind"] !== "method"
        ) {
          continue;
        }
        const key = child(member, "key");
        const value = child(member, "value");
        const name = key ? keyName(key, member["computed"] === true) : null;
        if (name && value && !methods.has(name)) {
          methods.set(name, this.#functionValue(value, current.scope, unknownValue, name));
        }
      }
      current = this.superClass(current);
    }
    return methods;
  }

  #instanceMember(instance: InstanceValue, property: string, frame: Frame, out: Effect[]): Value {
    const seen = new Set<AstNode>();
    for (
      let current: Value = instance.class;
      current.kind === "class" && !seen.has(current.node);
    ) {
      seen.add(current.node);
      const body = children(child(current.node, "body") ?? current.node, "body");
      for (const member of body) {
        if (member["static"] === true) {
          continue;
        }
        const key = child(member, "key");
        const name = key ? keyName(key, member["computed"] === true) : null;
        if (name !== property) {
          continue;
        }
        if (member.type === "MethodDefinition") {
          const value = child(member, "value");
          if (!value) {
            continue;
          }
          const method = this.#functionValue(value, current.scope, unknownValue, property);
          if (member["kind"] === "get") {
            const summary = this.#invoke(method, instance, [], emptyAnnotations, frame);
            out.push(summary.effect);
            return summary.returns;
          }
          if (member["kind"] === "method") {
            return method;
          }
          continue;
        }
        if (member.type === "PropertyDefinition") {
          return this.#fieldValue(current, member, instance, frame);
        }
      }
      // Constructor parameter properties: `constructor(private readonly host: Host)`.
      const constructor = body.find(
        (member) => member.type === "MethodDefinition" && member["kind"] === "constructor",
      );
      const parameters = constructor
        ? children(child(constructor, "value") ?? constructor, "params")
        : [];
      for (const parameter of parameters) {
        const inner =
          parameter.type === "TSParameterProperty" ? child(parameter, "parameter") : null;
        if (inner && stringProperty(inner, "name") === property) {
          const annotation = child(inner, "typeAnnotation");
          return annotation ? this.typeValue(annotation, current.scope) : unknownValue;
        }
      }
      current = this.superClass(current);
    }
    // A field no class declares, assigned in the constructor, as plain JavaScript does.
    return this.#assignedField(instance, property, frame);
  }

  /**
   * A returned call is waited for by whoever awaits the function; a function that is not async may
   * as well return a value it made, like a client from an SDK's factory.
   */
  #markReturned(node: AstNode): void {
    const unwrapped = unwrapExpression(node);
    this.#awaited.add(unwrapped);
    if (this.#asyncFunctions.at(-1) !== true) {
      this.#returnedSync.add(unwrapped);
    }
  }

  /**
   * Runs a class's constructor for an instance with what it assigns to fields; what it does besides
   * is no endpoint's effect.
   */
  #runConstructor(instance: InstanceValue, args: readonly Value[], frame: Frame): void {
    const classValue = instance.class;
    const constructor = children(child(classValue.node, "body") ?? classValue.node, "body").find(
      (member) => member.type === "MethodDefinition" && member["kind"] === "constructor",
    );
    const value = constructor ? child(constructor, "value") : null;
    if (value) {
      const fn = this.#functionValue(value, classValue.scope, unknownValue, "constructor");
      this.#invoke(fn, instance, args, emptyAnnotations, frame);
    }
  }

  /** The instance `new` makes with these arguments. */
  #construct(classValue: ClassValue, args: readonly Value[], frame: Frame): InstanceValue {
    const key = `${this.#identity(classValue.node)}(${args.map((arg) => this.#valueKey(arg, 2)).join(",")})`;
    let instance = this.#constructions.get(key);
    if (!instance) {
      instance = { kind: "instance", class: classValue, fields: new Map() };
      this.#constructions.set(key, instance);
      this.#runConstructor(instance, args, frame);
    }
    return instance;
  }

  /** A field the constructor or a method assigns. */
  #assignedField(instance: InstanceValue, name: string, frame: Frame): Value {
    if (this.#platformConstructed.get(instance) === false) {
      this.#platformConstructed.set(instance, true);
      this.#runConstructor(instance, [], frame);
    }
    return instance.fields.get(name) ?? unknownValue;
  }

  #fieldValue(
    classValue: ClassValue,
    member: AstNode,
    instance: InstanceValue,
    frame: Frame,
  ): Value {
    const key = `${this.#identity(instance)}:${this.#identity(classValue.node)}:${member.start}`;
    const cached = this.#fieldValues.get(key);
    if (cached) {
      return cached;
    }
    this.#fieldValues.set(key, unknownValue);
    const initializer = child(member, "value");
    let value: Value = initializer
      ? this.#evaluate(
          initializer,
          classValue.scope,
          { thisValue: instance, returns: [], depth: frame.depth + 1, dynamic: frame.dynamic },
          [],
        )
      : unknownValue;
    if (value.kind === "unknown") {
      const keyNode = child(member, "key");
      const name = keyNode ? keyName(keyNode, member["computed"] === true) : null;
      value = name ? this.#assignedField(instance, name, frame) : unknownValue;
    }
    if (value.kind === "unknown") {
      const annotation = child(member, "typeAnnotation");
      if (annotation) {
        value = this.typeValue(annotation, classValue.scope);
      }
    }
    this.#fieldValues.set(key, value);
    return value;
  }

  /** What calling a function value does and returns. */
  summarize(callee: Value, args: readonly Value[], thisValue: Value | null): Summary {
    return this.#call(callee, args, thisValue, emptyAnnotations, ROOT_FRAME);
  }

  #call(
    callee: Value,
    args: readonly Value[],
    thisValue: Value | null,
    annotations: ReadonlyMap<string, Value>,
    caller: Frame,
  ): Summary {
    if (callee.kind === "function") {
      return this.#invoke(callee, thisValue ?? unknownValue, args, annotations, caller);
    }
    if (callee.kind === "native") {
      return { effect: noEffect, returns: callee.call(args) };
    }
    return { effect: noEffect, returns: unknownValue };
  }

  #invoke(
    fn: FunctionValue,
    thisValue: Value,
    args: readonly Value[],
    annotations: ReadonlyMap<string, Value>,
    caller: Frame,
  ): Summary {
    const depth = caller.depth + 1;
    if (depth > MAX_DEPTH) {
      this.#depthCutoffs += 1;
      return { effect: noEffect, returns: unknownValue };
    }
    const effectiveThis = fn.boundThis ?? thisValue;
    this.#invocations += 1;
    // Past the budget, functions are summarized once each, whatever they are called with, so that
    // evaluation ends on any code base.
    const sensitive = this.#invocations <= MAX_CONTEXT_SENSITIVE_INVOCATIONS;
    const passedArgs = args.map((arg) => (sensitive && isInteresting(arg, 2) ? arg : unknownValue));
    const key = [
      this.#identity(fn.scope),
      this.#valueKey(effectiveThis, 1),
      ...passedArgs.map((arg) => this.#valueKey(arg, 2)),
      ...[...annotations].map(([name, value]) => `${name}=${this.#valueKey(value, 1)}`),
      ...[...caller.dynamic].map(([name, value]) => `^${name}=${this.#valueKey(value, 1)}`),
    ].join("|");
    let byKey = this.#summaries.get(fn.node);
    if (!byKey) {
      byKey = new Map();
      this.#summaries.set(fn.node, byKey);
    }
    const cached = byKey.get(key);
    if (cached === "pending") {
      return { effect: noEffect, returns: unknownValue };
    }
    if (cached) {
      return cached;
    }
    // Polymorphic recursion evaluates a function with ever new arguments; cut it off.
    const pending = this.#pendingFunctions.get(fn.node) ?? 0;
    if (pending >= 2) {
      return { effect: noEffect, returns: unknownValue };
    }
    byKey.set(key, "pending");
    this.#pendingFunctions.set(fn.node, pending + 1);

    const scope = new Scope(fn.scope, null, annotations);
    const dynamic =
      annotations.size === 0 ? caller.dynamic : new Map([...caller.dynamic, ...annotations]);
    const frame: Frame = { thisValue: effectiveThis, returns: [], depth, dynamic };
    const out: Effect[] = [];
    children(fn.node, "params").forEach((parameter, index) => {
      if (parameter.type === "RestElement") {
        const argument = child(parameter, "argument");
        if (argument) {
          this.#bindPattern(
            argument,
            { kind: "array", elements: passedArgs.slice(index) },
            scope,
            frame,
          );
        }
        return;
      }
      this.#bindPattern(parameter, passedArgs[index] ?? unknownValue, scope, frame);
    });
    const body = child(fn.node, "body");
    this.#asyncFunctions.push(fn.node["async"] === true);
    if (body?.type === "BlockStatement") {
      this.#hoist(children(body, "body"), scope, frame);
      this.#executeStatements(children(body, "body"), scope, frame, out);
    } else if (body) {
      this.#markReturned(body);
      frame.returns.push(this.#evaluate(body, scope, frame, out));
    }
    this.#asyncFunctions.pop();
    let returns = mergeValues(frame.returns);
    if (returns.kind === "unknown") {
      const returnType = child(fn.node, "returnType");
      if (returnType) {
        returns = this.typeValue(returnType, fn.scope);
      }
    }
    const summary: Summary = { effect: seq(out), returns };
    byKey.set(key, summary);
    this.#pendingFunctions.set(fn.node, pending);
    return summary;
  }

  #identity(value: WeakKey): number {
    let identity = this.#identities.get(value);
    if (identity === undefined) {
      identity = this.#nextIdentity;
      this.#nextIdentity += 1;
      this.#identities.set(value, identity);
    }
    return identity;
  }

  /** A memo key: structural for strings and small objects, by identity for the rest. */
  #valueKey(value: Value, depth: number): string {
    switch (value.kind) {
      case "unknown":
        return "_";
      case "string":
        return `s:${value.values.join(",")}`;
      case "prefix":
        return `p:${value.prefixes.join(",")}`;
      case "request":
        return `r:${value.method.of === "request" ? value.method.method : "url"}:${value.path}:${this.#valueKey(value.href, depth)}`;
      case "object":
        return depth > 0
          ? `{${[...value.properties].map(([name, property]) => `${name}:${this.#valueKey(property, depth - 1)}`).join(",")}}`
          : `#${this.#identity(value)}`;
      case "array":
        return depth > 0
          ? `[${value.elements.map((element) => this.#valueKey(element, depth - 1)).join(",")}]`
          : `#${this.#identity(value)}`;
      case "library":
        return `l:${value.specifier}:${value.path.join(".")}`;
      case "instance":
        return `i:${this.#identity(value)}`;
      case "function":
        return `f:${this.#identity(value.node)}:${this.#identity(value.scope)}`;
      case "custom":
        // Recognizers create custom values afresh; the same data is the same value.
        return typeof value.data === "object" && value.data !== null
          ? `c:${value.recognizer}:${value.tag}:${this.#identity(value.data)}`
          : `c:${value.recognizer}:${value.tag}:${String(value.data)}`;
      case "class":
      case "namespace":
      case "native":
        break;
    }
    return `#${this.#identity(value)}`;
  }

  // ---------------------------------------------------------------------------------------------
  // Statements

  #hoist(statements: readonly AstNode[], scope: Scope, frame: Frame): void {
    for (const statement of statements) {
      const declaration =
        statement.type === "ExportNamedDeclaration" ? child(statement, "declaration") : statement;
      if (declaration?.type === "FunctionDeclaration") {
        const name = stringProperty(child(declaration, "id") ?? declaration, "name");
        if (name) {
          scope.declare(name, this.#functionValue(declaration, scope, frame.thisValue, name));
        }
      }
    }
  }

  /**
   * Runs statements in order. When one branch of an `if` leaves the block, the statements after it
   * continue only the other branch; a branch that throws is an error path and is not followed.
   */
  #executeStatements(
    statements: readonly AstNode[],
    scope: Scope,
    frame: Frame,
    out: Effect[],
  ): Completion {
    for (let index = 0; index < statements.length; index += 1) {
      const statement = statements[index];
      if (statement.type === "TryStatement" && !this.#isReplaced(statement)) {
        const parts = this.#tryParts(statement, scope, frame);
        const leaves = parts.handler !== null && parts.handler.completion !== "normal";
        if (parts.block.completion === "normal" && parts.handler && leaves) {
          // A `catch` that leaves the block ends its path there: the statements after the `try`
          // continue only the path where nothing threw. A rethrow is an error path, not followed.
          out.push(parts.block.effect);
          const restOut: Effect[] = [];
          const rest = this.#executeStatements(statements.slice(index + 1), scope, frame, restOut);
          const continued = seq([parts.finalizer, seq(restOut)]);
          if (parts.handler.completion === "throw") {
            out.push(continued);
            return rest;
          }
          out.push(alt([seq([parts.handler.effect, parts.finalizer]), continued]));
          return rest === "throw" ? parts.handler.completion : "normal";
        }
        const completion = tryInPlace(parts, out);
        if (completion !== "normal") {
          return completion;
        }
        continue;
      }
      if (statement.type === "IfStatement" && !this.#isReplaced(statement)) {
        return this.#executeIf(statement, statements.slice(index + 1), scope, frame, out);
      }
      const completion = this.#execute(statement, scope, frame, out);
      if (completion !== "normal") {
        return completion;
      }
    }
    return "normal";
  }

  /** Runs an `if` and the statements after it, which continue only the branches that stay. */
  #executeIf(
    statement: AstNode,
    following: readonly AstNode[],
    scope: Scope,
    frame: Frame,
    out: Effect[],
  ): Completion {
    const test = child(statement, "test");
    if (test) {
      this.#evaluate(test, scope, frame, out);
    }
    const [consequent, alternate] = [
      child(statement, "consequent"),
      child(statement, "alternate"),
    ].map((branch) => {
      const branchOut: Effect[] = [];
      const completion: Completion = branch
        ? this.#execute(branch, scope.child(), frame, branchOut)
        : "normal";
      return { effect: seq(branchOut), completion };
    });
    if (consequent.completion === "normal" && alternate.completion === "normal") {
      out.push(alt([consequent.effect, alternate.effect]));
      return this.#executeStatements(following, scope, frame, out);
    }
    if (consequent.completion !== "normal" && alternate.completion !== "normal") {
      const leaving = [consequent, alternate].filter((branch) => branch.completion !== "throw");
      out.push(alt(leaving.map((branch) => branch.effect)));
      return leaving.length === 0 ? "throw" : (leaving[0]?.completion ?? "return");
    }
    const [staying, leaving] =
      consequent.completion === "normal" ? [consequent, alternate] : [alternate, consequent];
    const restOut: Effect[] = [];
    const rest = this.#executeStatements(following, scope, frame, restOut);
    const continued = seq([staying.effect, seq(restOut)]);
    if (leaving.completion === "throw") {
      out.push(continued);
      return rest;
    }
    out.push(alt([leaving.effect, continued]));
    return rest === "throw" ? leaving.completion : "normal";
  }

  /** Whether a marker says what the statement does, instead of its code. */
  #isReplaced(statement: AstNode): boolean {
    const marker = this.#markers.get(statement);
    return marker !== undefined && isReplacingMarker(marker);
  }

  /** A `try` statement's block, its `catch` handler if it has one, and its `finally` block. */
  #tryParts(statement: AstNode, scope: Scope, frame: Frame): TryParts {
    const run = (node: AstNode | null, nodeScope: Scope) => {
      const nodeOut: Effect[] = [];
      const completion: Completion = node
        ? this.#execute(node, nodeScope, frame, nodeOut)
        : "normal";
      return { effect: seq(nodeOut), completion };
    };
    const block = run(child(statement, "block"), scope);
    const handlerNode = child(statement, "handler");
    let handler: { effect: Effect; completion: Completion } | null = null;
    if (handlerNode) {
      const handlerScope = scope.child();
      const parameter = child(handlerNode, "param");
      if (parameter) {
        this.#bindPattern(parameter, unknownValue, handlerScope, frame);
      }
      handler = run(child(handlerNode, "body"), handlerScope);
    }
    return { block, handler, finalizer: run(child(statement, "finalizer"), scope).effect };
  }

  #execute(statement: AstNode, scope: Scope, frame: Frame, out: Effect[]): Completion {
    const marker = this.#markers.get(statement);
    if (marker && isReplacingMarker(marker)) {
      this.#executeUnmarked(statement, scope, frame, []);
      out.push(this.#markerEffect(marker, statement, scope));
      return "normal";
    }
    return this.#executeUnmarked(statement, scope, frame, out);
  }

  #executeUnmarked(statement: AstNode, scope: Scope, frame: Frame, out: Effect[]): Completion {
    switch (statement.type) {
      case "ExpressionStatement": {
        const expression = child(statement, "expression");
        if (expression) {
          this.#evaluate(expression, scope, frame, out);
        }
        return "normal";
      }
      case "VariableDeclaration":
        for (const declarator of children(statement, "declarations")) {
          const id = child(declarator, "id");
          const init = child(declarator, "init");
          if (!id) {
            continue;
          }
          const value = init ? this.#evaluate(init, scope, frame, out) : unknownValue;
          if (value.kind === "function" && value.name === "anonymous" && id.type === "Identifier") {
            value.name = stringProperty(id, "name") ?? value.name;
          }
          this.#bindPattern(id, value, scope, frame);
        }
        return "normal";
      case "FunctionDeclaration": {
        // Hoisted when its block was entered; at the top level, declared by the module.
        const name = stringProperty(child(statement, "id") ?? statement, "name");
        if (name && !scope.values.has(name)) {
          scope.declare(name, this.#functionValue(statement, scope, frame.thisValue, name));
        }
        return "normal";
      }
      case "ClassDeclaration": {
        const name = stringProperty(child(statement, "id") ?? statement, "name");
        if (name && !scope.values.has(name)) {
          scope.declare(name, this.#classValue(statement, scope, name));
        }
        return "normal";
      }
      case "ReturnStatement": {
        const argument = child(statement, "argument");
        if (argument) {
          this.#markReturned(argument);
        }
        frame.returns.push(argument ? this.#evaluate(argument, scope, frame, out) : unknownValue);
        return "return";
      }
      case "ThrowStatement": {
        const argument = child(statement, "argument");
        if (argument) {
          this.#evaluate(argument, scope, frame, out);
        }
        return "throw";
      }
      case "BreakStatement":
      case "ContinueStatement":
        return "break";
      case "BlockStatement":
      case "StaticBlock": {
        const blockScope = scope.child();
        const statements = children(statement, "body");
        this.#hoist(statements, blockScope, frame);
        return this.#executeStatements(statements, blockScope, frame, out);
      }
      case "IfStatement":
        return this.#executeIf(statement, [], scope, frame, out);
      case "SwitchStatement": {
        const discriminant = child(statement, "discriminant");
        if (discriminant) {
          this.#evaluate(discriminant, scope, frame, out);
        }
        const caseScope = scope.child();
        const completions: Completion[] = [];
        const cases = children(statement, "cases").map((switchCase) => {
          const caseOut: Effect[] = [];
          completions.push(
            this.#executeStatements(children(switchCase, "consequent"), caseScope, frame, caseOut),
          );
          return seq(caseOut);
        });
        const hasDefault = children(statement, "cases").some(
          (switchCase) => !child(switchCase, "test"),
        );
        out.push(alt(hasDefault ? cases : [...cases, noEffect]));
        const leaves =
          hasDefault &&
          completions.every((completion) => completion === "return" || completion === "throw");
        return leaves ? (completions.includes("return") ? "return" : "throw") : "normal";
      }
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement":
      case "WhileStatement":
      case "DoWhileStatement": {
        const loopScope = scope.child();
        const init = child(statement, "init");
        if (init) {
          if (init.type === "VariableDeclaration") {
            this.#execute(init, loopScope, frame, out);
          } else {
            this.#evaluate(init, loopScope, frame, out);
          }
        }
        const right = child(statement, "right");
        // `for await` waits for what it iterates, like a stream a call returns.
        if (right && statement["await"] === true) {
          this.#awaited.add(unwrapExpression(right));
        }
        const iterated = right ? this.#evaluate(right, loopScope, frame, out) : unknownValue;
        const left = child(statement, "left");
        if (left) {
          const element =
            statement.type === "ForOfStatement" ? arrayElement(iterated, 0) : unknownValue;
          const pattern =
            left.type === "VariableDeclaration"
              ? child(children(left, "declarations")[0] ?? left, "id")
              : left;
          if (pattern) {
            this.#bindPattern(pattern, element, loopScope, frame);
          }
        }
        const bodyOut: Effect[] = [];
        const test = child(statement, "test");
        if (test) {
          this.#evaluate(test, loopScope, frame, bodyOut);
        }
        const body = child(statement, "body");
        if (body) {
          this.#execute(body, loopScope, frame, bodyOut);
        }
        const update = child(statement, "update");
        if (update) {
          this.#evaluate(update, loopScope, frame, bodyOut);
        }
        // A loop marked `once`, like a retry, runs its body once unless something fails.
        out.push(
          this.#markers.get(statement)?.kind === "once"
            ? seq(bodyOut)
            : loop("sequential", seq(bodyOut), this.#site(statement, scope)),
        );
        return "normal";
      }
      case "TryStatement":
        return tryInPlace(this.#tryParts(statement, scope, frame), out);
      case "LabeledStatement": {
        const body = child(statement, "body");
        return body ? this.#execute(body, scope, frame, out) : "normal";
      }
      case "ExportNamedDeclaration":
      case "ExportDefaultDeclaration": {
        const declaration = child(statement, "declaration");
        if (declaration) {
          this.#execute(declaration, scope, frame, out);
        }
        return "normal";
      }
      default:
        return "normal";
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Expressions

  #evaluate(node: AstNode, scope: Scope, frame: Frame, out: Effect[]): Value {
    const marker = this.#markers.get(node);
    if (marker && isReplacingMarker(marker)) {
      const value = this.#evaluateUnmarked(node, scope, frame, []);
      out.push(this.#markerEffect(marker, node, scope));
      return value;
    }
    return this.#evaluateUnmarked(node, scope, frame, out);
  }

  #evaluateUnmarked(node: AstNode, scope: Scope, frame: Frame, out: Effect[]): Value {
    switch (node.type) {
      case "Literal":
        return typeof node["value"] === "string" ? stringValue([node["value"]]) : unknownValue;
      case "TemplateLiteral":
        return this.#templateValue(node, scope, frame, out);
      case "Identifier":
        return this.#lookup(scope, stringProperty(node, "name") ?? "");
      case "ThisExpression":
        return frame.thisValue;
      case "ParenthesizedExpression":
      case "TSNonNullExpression":
      case "TSInstantiationExpression":
      case "ChainExpression":
      case "AwaitExpression": {
        const inner = child(node, "expression") ?? child(node, "argument");
        if (inner && node.type === "AwaitExpression") {
          this.#awaited.add(unwrapExpression(inner));
        }
        return inner ? this.#evaluate(inner, scope, frame, out) : unknownValue;
      }
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSTypeAssertion": {
        const inner = child(node, "expression");
        const value = inner ? this.#evaluate(inner, scope, frame, out) : unknownValue;
        const annotation = child(node, "typeAnnotation");
        return value.kind === "unknown" && annotation ? this.typeValue(annotation, scope) : value;
      }
      case "MemberExpression":
        return this.#evaluateMember(node, scope, frame, out);
      case "CallExpression":
        return this.#evaluateCall(node, scope, frame, out, false);
      case "NewExpression":
        return this.#evaluateCall(node, scope, frame, out, true);
      case "ArrowFunctionExpression":
      case "FunctionExpression":
        return this.#functionValue(node, scope, frame.thisValue, "anonymous");
      case "ClassExpression":
        return this.#classValue(node, scope, "anonymous");
      case "ObjectExpression":
        return this.#objectValue(node, scope, frame, out);
      case "ArrayExpression": {
        const elements: Value[] = [];
        for (const element of children(node, "elements")) {
          if (element.type === "SpreadElement") {
            const spread = this.#evaluate(child(element, "argument") ?? element, scope, frame, out);
            if (spread.kind === "array") {
              elements.push(...spread.elements);
            } else {
              elements.push(arrayElement(spread, 0));
            }
            continue;
          }
          elements.push(this.#evaluate(element, scope, frame, out));
        }
        return { kind: "array", elements };
      }
      case "ConditionalExpression": {
        const test = child(node, "test");
        if (test) {
          this.#evaluate(test, scope, frame, out);
        }
        const values: Value[] = [];
        const branches = [child(node, "consequent"), child(node, "alternate")].map((branch) => {
          const branchOut: Effect[] = [];
          if (branch) {
            values.push(this.#evaluate(branch, scope, frame, branchOut));
          }
          return seq(branchOut);
        });
        out.push(alt(branches));
        return mergeValues(values);
      }
      case "LogicalExpression": {
        const left = child(node, "left");
        const right = child(node, "right");
        const leftValue = left ? this.#evaluate(left, scope, frame, out) : unknownValue;
        const rightOut: Effect[] = [];
        const rightValue = right ? this.#evaluate(right, scope, frame, rightOut) : unknownValue;
        out.push(alt([seq(rightOut), noEffect]));
        return mergeValues([leftValue, rightValue]);
      }
      case "BinaryExpression": {
        const left = child(node, "left");
        const right = child(node, "right");
        const leftValue = left ? this.#evaluate(left, scope, frame, out) : unknownValue;
        const rightValue = right ? this.#evaluate(right, scope, frame, out) : unknownValue;
        if (node["operator"] === "+" && leftValue.kind === "string") {
          if (rightValue.kind === "string") {
            return concatenate([leftValue.values, rightValue.values]);
          }
          return prefixOf([
            leftValue.values,
            ...(rightValue.kind === "prefix" ? [rightValue.prefixes] : []),
          ]);
        }
        if (node["operator"] === "+" && leftValue.kind === "prefix") {
          return leftValue;
        }
        return unknownValue;
      }
      case "UnaryExpression": {
        const argument = child(node, "argument");
        if (!argument) {
          return unknownValue;
        }
        if (node["operator"] === "void") {
          const backgroundOut: Effect[] = [];
          this.#evaluate(argument, scope, frame, backgroundOut);
          out.push(
            this.#background(FIRE_AND_FORGET_CHANNEL, "void", seq(backgroundOut), node, scope),
          );
          return unknownValue;
        }
        this.#evaluate(argument, scope, frame, out);
        return unknownValue;
      }
      case "AssignmentExpression": {
        const right = child(node, "right");
        const left = child(node, "left");
        const value = right ? this.#evaluate(right, scope, frame, out) : unknownValue;
        if (left?.type === "Identifier" && node["operator"] === "=") {
          this.#assign(scope, stringProperty(left, "name") ?? "", value);
        } else if (left?.type === "ObjectPattern" || left?.type === "ArrayPattern") {
          for (const [name, extract] of this.#patternExtractors(left, scope, frame)) {
            this.#assign(scope, name, extract(value));
          }
        } else if (left?.type === "MemberExpression") {
          const object = child(left, "object");
          const target = object ? this.#evaluate(object, scope, frame, out) : unknownValue;
          const propertyNode = child(left, "property");
          const name = propertyNode ? keyName(propertyNode, left["computed"] === true) : null;
          if (target.kind === "instance" && name && node["operator"] === "=") {
            target.fields.set(name, mergeValues([target.fields.get(name) ?? unknownValue, value]));
          }
          // `url.pathname = "/api/x"` moves a URL; what else is set changes no path.
          if (target.kind === "request" && name === "pathname" && node["operator"] === "=") {
            target.path =
              value.kind === "string" && value.values.length === 1 ? value.values[0] : null;
          }
        }
        return value;
      }
      case "SequenceExpression": {
        let value: Value = unknownValue;
        for (const expression of children(node, "expressions")) {
          value = this.#evaluate(expression, scope, frame, out);
        }
        return value;
      }
      case "TaggedTemplateExpression": {
        const quasi = child(node, "quasi");
        if (quasi) {
          this.#templateValue(quasi, scope, frame, out);
        }
        return unknownValue;
      }
      case "YieldExpression": {
        const argument = child(node, "argument");
        if (argument) {
          this.#evaluate(argument, scope, frame, out);
        }
        return unknownValue;
      }
      case "ImportExpression": {
        const source = child(node, "source");
        const specifier = source ? this.strings(source, scope) : null;
        if (specifier?.length === 1) {
          return this.#importedValue(this.resolveImport(scope.module, specifier[0]), "*");
        }
        return unknownValue;
      }
      default:
        return unknownValue;
    }
  }

  #templateValue(node: AstNode, scope: Scope, frame: Frame, out: Effect[]): Value {
    const quasis = children(node, "quasis").map((quasi) => {
      const value = quasi["value"] as { cooked?: string | null; raw?: string } | undefined;
      return value?.cooked ?? value?.raw ?? "";
    });
    const parts: Array<readonly string[]> = [];
    // The parts before the first unknown one: what the string is known to start with.
    let leading: Array<readonly string[]> | null = null;
    children(node, "expressions").forEach((expression, index) => {
      parts.push([quasis[index]]);
      const value = this.#evaluate(expression, scope, frame, out);
      if (value.kind === "string") {
        parts.push(value.values);
      } else {
        leading ??= value.kind === "prefix" ? [...parts, value.prefixes] : [...parts];
      }
    });
    parts.push([quasis[quasis.length - 1] ?? ""]);
    return leading === null ? concatenate(parts) : prefixOf(leading);
  }

  #objectValue(node: AstNode, scope: Scope, frame: Frame, out: Effect[]): ObjectValue {
    const object: ObjectValue = { kind: "object", properties: new Map() };
    for (const property of children(node, "properties")) {
      if (property.type === "SpreadElement") {
        const spread = this.#evaluate(child(property, "argument") ?? property, scope, frame, out);
        if (spread.kind === "object") {
          for (const [name, value] of spread.properties) {
            object.properties.set(name, value);
          }
        }
        continue;
      }
      const key = child(property, "key");
      const valueNode = child(property, "value");
      if (!key || !valueNode) {
        continue;
      }
      const computed = property["computed"] === true;
      let name = keyName(key, computed);
      if (computed) {
        const strings = this.strings(key, scope);
        name = strings?.length === 1 ? strings[0] : null;
      }
      if (property["kind"] === "get" || property["kind"] === "set") {
        continue;
      }
      const value = this.#evaluate(valueNode, scope, frame, out);
      if (value.kind === "function" && value.name === "anonymous" && name) {
        value.name = name;
      }
      if (name) {
        object.properties.set(name, value);
      }
    }
    return object;
  }

  #evaluateMember(node: AstNode, scope: Scope, frame: Frame, out: Effect[]): Value {
    const objectNode = child(node, "object");
    const propertyNode = child(node, "property");
    if (!objectNode || !propertyNode) {
      return unknownValue;
    }
    if (objectNode.type === "Super") {
      return unknownValue;
    }
    const object = this.#evaluate(objectNode, scope, frame, out);
    const computed = node["computed"] === true;
    let property = keyName(propertyNode, computed);
    if (computed) {
      const value = this.#evaluate(propertyNode, scope, frame, out);
      property = value.kind === "string" && value.values.length === 1 ? value.values[0] : null;
    }
    if (property === null) {
      return object.kind === "array" ? arrayElement(object, 0) : unknownValue;
    }
    return this.#member(object, property, node, objectNode, scope, frame, out);
  }

  #member(
    object: Value,
    property: string,
    node: AstNode,
    objectNode: AstNode,
    scope: Scope,
    frame: Frame,
    out: Effect[],
  ): Value {
    const context = this.#context(scope, frame);
    for (const recognizer of this.#recognizers) {
      const value = recognizer.member({ node, object, objectNode, property }, context);
      if (value) {
        return value;
      }
    }
    switch (object.kind) {
      case "object":
        return object.properties.get(property) ?? unknownValue;
      case "array":
        return /^\d+$/.test(property) ? arrayElement(object, Number(property)) : unknownValue;
      case "namespace":
        return this.exportValue(object.module, property);
      case "library":
        return { kind: "library", specifier: object.specifier, path: [...object.path, property] };
      case "instance":
        return this.#instanceMember(object, property, frame, out);
      case "class":
        return this.#staticMember(object, property, frame);
      case "request":
        return requestMember(object, property);
      case "custom":
      case "function":
      case "native":
      case "prefix":
      case "string":
      case "unknown":
        break;
    }
    return unknownValue;
  }

  #staticMember(classValue: ClassValue, property: string, frame: Frame): Value {
    for (const member of children(child(classValue.node, "body") ?? classValue.node, "body")) {
      if (member["static"] !== true) {
        continue;
      }
      const key = child(member, "key");
      if (!key || keyName(key, member["computed"] === true) !== property) {
        continue;
      }
      const value = child(member, "value");
      if (!value) {
        return unknownValue;
      }
      if (member.type === "MethodDefinition") {
        return this.#functionValue(value, classValue.scope, unknownValue, property);
      }
      return this.#evaluate(
        value,
        classValue.scope,
        { thisValue: classValue, returns: [], depth: frame.depth + 1, dynamic: frame.dynamic },
        [],
      );
    }
    return unknownValue;
  }

  #evaluateArgs(argNodes: readonly AstNode[], scope: Scope, frame: Frame, out: Effect[]): Value[] {
    const args: Value[] = [];
    for (const argNode of argNodes) {
      if (argNode.type === "SpreadElement") {
        const spread = this.#evaluate(child(argNode, "argument") ?? argNode, scope, frame, out);
        if (spread.kind === "array") {
          args.push(...spread.elements);
        }
        continue;
      }
      args.push(this.#evaluate(argNode, scope, frame, out));
    }
    return args;
  }

  #evaluateCall(
    node: AstNode,
    scope: Scope,
    frame: Frame,
    out: Effect[],
    construct: boolean,
  ): Value {
    const calleeNode = child(node, "callee");
    if (!calleeNode) {
      return unknownValue;
    }
    const argNodes = children(node, "arguments");
    if (calleeNode.type === "Super") {
      this.#evaluateArgs(argNodes, scope, frame, out);
      return unknownValue;
    }

    let receiver: Value | null = null;
    let receiverNode: AstNode | null = null;
    let property: string | null = null;
    let callee: Value;
    const unwrappedCallee = unwrapCallee(calleeNode);
    if (unwrappedCallee.type === "MemberExpression") {
      receiverNode = child(unwrappedCallee, "object");
      const propertyNode = child(unwrappedCallee, "property");
      if (receiverNode?.type === "Super") {
        callee = this.#superMethod(frame, propertyNode, unwrappedCallee);
        receiver = frame.thisValue;
      } else {
        const computed = unwrappedCallee["computed"] === true;
        property = propertyNode ? keyName(propertyNode, computed) : null;
        // `call().then(...)` waits for the call as `await call()` does.
        if (receiverNode && property && PROMISE_METHODS.has(property)) {
          this.#awaited.add(unwrapExpression(receiverNode));
        }
        receiver = receiverNode ? this.#evaluate(receiverNode, scope, frame, out) : unknownValue;
        if (computed && propertyNode) {
          const value = this.#evaluate(propertyNode, scope, frame, out);
          property = value.kind === "string" && value.values.length === 1 ? value.values[0] : null;
        }
        callee =
          property === null
            ? unknownValue
            : this.#member(
                receiver,
                property,
                unwrappedCallee,
                receiverNode ?? unwrappedCallee,
                scope,
                frame,
                out,
              );
      }
    } else {
      callee = this.#evaluate(calleeNode, scope, frame, out);
    }

    const builtin = this.#builtinBeforeArgs(node, callee, property, argNodes, scope, frame, out);
    if (builtin) {
      return builtin;
    }

    const args = this.#evaluateArgs(argNodes, scope, frame, out);
    if (
      property === "bind" &&
      receiver &&
      (receiver.kind === "function" || receiver.kind === "native" || receiver.kind === "custom")
    ) {
      return receiver.kind === "function"
        ? { ...receiver, boundThis: args[0] ?? unknownValue }
        : receiver;
    }
    const site: CallSite = {
      node,
      callee,
      receiver,
      receiverNode,
      property,
      args,
      argNodes,
      construct,
    };
    const context = this.#context(scope, frame);
    for (const recognizer of this.#recognizers) {
      const evaluation = recognizer.call(site, context);
      if (evaluation) {
        out.push(evaluation.effect);
        return evaluation.value;
      }
    }

    if (receiver?.kind === "string" && property && STRING_METHODS.has(property)) {
      return stringMethod(receiver.values, property, argNodes, args);
    }
    if (callee.kind === "function") {
      if (construct) {
        return unknownValue;
      }
      const summary = this.#invoke(callee, receiver ?? unknownValue, args, emptyAnnotations, frame);
      out.push(summary.effect);
      return summary.returns;
    }
    if (callee.kind === "native") {
      return callee.call(args);
    }
    if (callee.kind === "class") {
      if (!construct) {
        return unknownValue;
      }
      return this.#construct(callee, args, frame);
    }

    const afterArgs = this.#builtinAfterArgs(node, callee, property, args, scope, frame, out);
    if (afterArgs) {
      return afterArgs;
    }

    // An unknown function awaited with inline callbacks, such as a tracing span, calls them before
    // it resolves. One that is not awaited may keep them for later, like a plugin's handlers.
    if (!this.#awaited.has(node)) {
      return unknownValue;
    }
    for (const [index, arg] of args.entries()) {
      if (arg.kind === "function" && argNodes[index] && isFunction(argNodes[index])) {
        out.push(this.#invoke(arg, unknownValue, [], emptyAnnotations, frame).effect);
      }
    }
    return unknownValue;
  }

  #superMethod(frame: Frame, propertyNode: AstNode | null, node: AstNode): Value {
    const name = propertyNode ? keyName(propertyNode, node["computed"] === true) : null;
    if (!name || frame.thisValue.kind !== "instance") {
      return unknownValue;
    }
    // The method of the class above the one defining the calling method is not tracked; look it up
    // from the instance's class's parent, which covers the common single-level case.
    const parent = this.superClass(frame.thisValue.class);
    if (parent.kind !== "class") {
      return unknownValue;
    }
    return this.instanceMethods(parent).get(name) ?? unknownValue;
  }

  /** Calls whose arguments the analysis evaluates in a particular way. */
  #builtinBeforeArgs(
    node: AstNode,
    callee: Value,
    property: string | null,
    argNodes: readonly AstNode[],
    scope: Scope,
    frame: Frame,
    out: Effect[],
  ): Value | null {
    if (callee.kind === "library" && callee.specifier === "global" && callee.path.length === 2) {
      const [object, method] = callee.path;
      if (object === "Promise" && PROMISE_COMBINATORS.has(method) && argNodes.length === 1) {
        return this.#promiseCombinator(argNodes[0], scope, frame, out);
      }
    }
    if (callee.kind === "function" || callee.kind === "native") {
      return null;
    }
    if (property === "waitUntil" && argNodes.length === 1) {
      const backgroundOut: Effect[] = [];
      this.#evaluate(argNodes[0], scope, frame, backgroundOut);
      out.push(this.#background(WAIT_UNTIL_CHANNEL, "waitUntil", seq(backgroundOut), node, scope));
      return unknownValue;
    }
    return null;
  }

  #promiseCombinator(argNode: AstNode, scope: Scope, frame: Frame, out: Effect[]): Value {
    const unwrapped = unwrapExpression(argNode);
    if (unwrapped.type === "ArrayExpression") {
      const branches: Effect[] = [];
      const elements: Value[] = [];
      for (const element of children(unwrapped, "elements")) {
        this.#awaited.add(unwrapExpression(child(element, "argument") ?? element));
        const branchOut: Effect[] = [];
        const value = this.#evaluate(
          element.type === "SpreadElement" ? (child(element, "argument") ?? element) : element,
          scope,
          frame,
          branchOut,
        );
        elements.push(element.type === "SpreadElement" ? arrayElement(value, 0) : value);
        branches.push(
          seq(branchOut).kind === "loop" ? parallelLoop(seq(branchOut)) : seq(branchOut),
        );
      }
      out.push(par(branches));
      return { kind: "array", elements };
    }
    const argOut: Effect[] = [];
    const value = this.#evaluate(argNode, scope, frame, argOut);
    out.push(...argOut.map(parallelLoop));
    return value;
  }

  #builtinAfterArgs(
    node: AstNode,
    callee: Value,
    property: string | null,
    args: readonly Value[],
    scope: Scope,
    frame: Frame,
    out: Effect[],
  ): Value | null {
    const callbacks = args.filter((arg) => arg.kind === "function");
    if (property && ITERATING_METHODS.has(property) && callbacks.length > 0) {
      const callback = callbacks[0];
      const summary = this.#invoke(callback, unknownValue, [unknownValue], emptyAnnotations, frame);
      const parallel =
        (property === "map" || property === "flatMap" || property === "forEach") &&
        callback.node["async"] === true;
      out.push(loop(parallel ? "parallel" : "sequential", summary.effect, this.#site(node, scope)));
      return property === "map" || property === "flatMap" || property === "filter"
        ? { kind: "array", elements: [summary.returns] }
        : unknownValue;
    }
    if (
      (property === "then" || property === "catch" || property === "finally") &&
      callbacks.length > 0
    ) {
      const effects = callbacks.map((callback) =>
        this.#invoke(callback, unknownValue, [unknownValue], emptyAnnotations, frame),
      );
      out.push(
        property === "catch"
          ? alt([seq(effects.map((summary) => summary.effect)), noEffect])
          : seq(effects.map((summary) => summary.effect)),
      );
      return property === "then" ? (effects[0]?.returns ?? unknownValue) : unknownValue;
    }
    if (isLibraryValue(callee, "global", ["URL"])) {
      const path = args[0] ?? unknownValue;
      const href = urlValue(path, args[1] ?? null);
      return {
        kind: "request",
        href,
        path: urlPath(href) ?? urlPath(path),
        method: { of: "url" },
      };
    }
    if (isLibraryValue(callee, "global", ["Request"])) {
      const input = args[0] ?? unknownValue;
      const request = httpRequestOf(input, args[1] ?? null);
      return {
        kind: "request",
        href: input.kind === "request" ? input.href : input,
        path: request?.path ?? null,
        method: { of: "request", method: request?.method ?? null },
      };
    }
    if (
      isLibraryValue(callee, "global", ["setTimeout"]) ||
      isLibraryValue(callee, "global", ["setInterval"]) ||
      isLibraryValue(callee, "global", ["queueMicrotask"])
    ) {
      const effects = callbacks.map(
        (callback) => this.#invoke(callback, unknownValue, [], emptyAnnotations, frame).effect,
      );
      out.push(this.#background(FIRE_AND_FORGET_CHANNEL, "timer", seq(effects), node, scope));
      return unknownValue;
    }
    return null;
  }

  #background(channel: string, name: string, body: Effect, node: AstNode, scope: Scope): Effect {
    if (body.kind === "none") {
      return noEffect;
    }
    return {
      kind: "send",
      channel,
      target: { locus: "self", name, body: { resolve: () => body } },
      site: this.#site(node, scope),
    };
  }

  #markerEffect(marker: Marker, node: AstNode, scope: Scope): Effect {
    const site = this.#site(node, scope);
    switch (marker.kind) {
      case "call":
        return {
          kind: "call",
          channel: "marker.call",
          target: { locus: marker.locus, endpoint: marker.endpoint, request: null },
          site,
        };
      case "send":
        return {
          kind: "send",
          channel: marker.channel,
          target: { locus: marker.locus, name: marker.name, body: null },
          site,
        };
      case "external":
        return { kind: "external", system: marker.system, operation: marker.operation, site };
      case "allow":
      case "budget":
      case "endpoint":
      case "ignore":
      case "once":
      case "invalid":
        break;
    }
    return noEffect;
  }

  // ---------------------------------------------------------------------------------------------
  // Types

  typeValue(node: AstNode, scope: Scope, depth = 0): Value {
    if (depth > 6) {
      return unknownValue;
    }
    switch (node.type) {
      case "TSTypeAnnotation":
      case "TSParenthesizedType": {
        const inner = child(node, "typeAnnotation");
        return inner ? this.typeValue(inner, scope, depth) : unknownValue;
      }
      case "TSTypeReference": {
        const typeName = child(node, "typeName");
        const name = typeName ? dottedName(typeName) : null;
        if (!name) {
          return unknownValue;
        }
        const typeArguments = children(child(node, "typeArguments") ?? node, "params");
        const context = this.#context(scope, {
          thisValue: unknownValue,
          returns: [],
          depth,
          dynamic: emptyAnnotations,
        });
        for (const recognizer of this.#recognizers) {
          const value = recognizer.type({ node, name, typeArguments }, context);
          if (value) {
            return value;
          }
        }
        if (TYPE_WRAPPERS.has(name) && typeArguments[0]) {
          return this.typeValue(typeArguments[0], scope, depth + 1);
        }
        if (name === "ReturnType" && typeArguments[0]?.type === "TSTypeQuery") {
          const callee = this.typeValue(typeArguments[0], scope, depth + 1);
          return this.summarize(callee, [], null).returns;
        }
        return this.#lookupType(scope, name, typeArguments, depth + 1);
      }
      case "TSTypeQuery": {
        const exprName = child(node, "exprName");
        const name = exprName ? dottedName(exprName) : null;
        if (!name) {
          return unknownValue;
        }
        const [first, ...rest] = name.split(".");
        let value = this.#lookup(scope, first);
        for (const segment of rest) {
          value = this.#member(
            value,
            segment,
            node,
            node,
            scope,
            { thisValue: unknownValue, returns: [], depth, dynamic: emptyAnnotations },
            [],
          );
        }
        // `typeof fetch` types any function shaped like a global, such as one a caller passes in;
        // only the analyzed code's own values stand for themselves.
        return value.kind === "library" && value.specifier === "global" ? unknownValue : value;
      }
      case "TSUnionType":
      case "TSIntersectionType": {
        for (const member of children(node, "types")) {
          const value = this.typeValue(member, scope, depth + 1);
          if (value.kind !== "unknown") {
            return value;
          }
        }
        return unknownValue;
      }
      case "TSTypeLiteral":
        return this.#typeMembersValue(children(node, "members"), scope, depth);
      case "TSArrayType": {
        const elementType = child(node, "elementType");
        return {
          kind: "array",
          elements: [elementType ? this.typeValue(elementType, scope, depth + 1) : unknownValue],
        };
      }
      default:
        return unknownValue;
    }
  }

  #typeMembersValue(members: readonly AstNode[], scope: Scope, depth: number): Value {
    const object: ObjectValue = { kind: "object", properties: new Map() };
    for (const member of members) {
      if (member.type !== "TSPropertySignature") {
        continue;
      }
      const key = child(member, "key");
      const annotation = child(member, "typeAnnotation");
      const name = key ? keyName(key, member["computed"] === true) : null;
      if (!name || !annotation) {
        continue;
      }
      const value = this.typeValue(annotation, scope, depth + 1);
      if (value.kind !== "unknown") {
        object.properties.set(name, value);
      }
    }
    return object.properties.size > 0 ? object : unknownValue;
  }

  #lookupType(
    scope: Scope,
    name: string,
    _typeArguments: readonly AstNode[],
    depth: number,
  ): Value {
    const [first, ...rest] = name.split(".");
    if (rest.length > 0) {
      const namespace = this.#lookup(scope, first);
      if (namespace.kind === "namespace") {
        return this.#exportType(namespace.module, rest.join("."));
      }
      return unknownValue;
    }
    for (let current: Scope | null = scope; current; current = current.parent) {
      const binding = current.types.get(name);
      if (binding?.kind === "declaration") {
        return this.#typeDeclarationValue(binding.node, binding.scope, depth);
      }
      if (binding?.kind === "import") {
        if (binding.resolution.kind !== "source") {
          return unknownValue;
        }
        const target = this.module(binding.resolution.path);
        return target ? this.#exportType(target, binding.name) : unknownValue;
      }
      const value = current.values.get(name);
      if (value) {
        const resolved = this.#lookup(current, name);
        return resolved.kind === "class" ? this.instanceOf(resolved) : unknownValue;
      }
    }
    return unknownValue;
  }

  #typeDeclarationValue(node: AstNode, scope: Scope, depth: number): Value {
    const cached = this.#typeDeclarations.get(node);
    if (cached === "pending") {
      return unknownValue;
    }
    if (cached) {
      return cached;
    }
    this.#typeDeclarations.set(node, "pending");
    let value: Value = unknownValue;
    if (node.type === "TSTypeAliasDeclaration") {
      const annotation = child(node, "typeAnnotation");
      value = annotation ? this.typeValue(annotation, scope, depth) : unknownValue;
    } else if (node.type === "TSInterfaceDeclaration") {
      value = this.#typeMembersValue(children(child(node, "body") ?? node, "body"), scope, depth);
    }
    this.#typeDeclarations.set(node, value);
    return value;
  }

  // ---------------------------------------------------------------------------------------------
  // Helpers

  strings(node: AstNode, scope: Scope): readonly string[] | null {
    const value = this.#evaluate(
      node,
      scope,
      { thisValue: unknownValue, returns: [], depth: 0, dynamic: emptyAnnotations },
      [],
    );
    return value.kind === "string" ? value.values : null;
  }

  #site(node: AstNode, scope: Scope): Site {
    return this.project.site(scope.module.file, node.start);
  }

  siteIn(module: ModuleRecord, node: AstNode): Site {
    return this.project.site(module.file, node.start);
  }

  lazy(compute: () => Effect): LazyEffect {
    let effect: Effect | null = null;
    return {
      resolve: () => {
        effect ??= compute();
        return effect;
      },
    };
  }

  #context(scope: Scope, frame: Frame): EvaluationContext {
    return {
      site: (node) => this.#site(node, scope),
      annotation: (key) => scope.annotation(key) ?? frame.dynamic.get(key) ?? null,
      awaited: (node) => this.#awaited.has(node) && !this.#returnedSync.has(node),
      invoke: (callee, args, thisValue, annotations): Evaluation => {
        const summary = this.#call(callee, args, thisValue, annotations, frame);
        return { value: summary.returns, effect: summary.effect };
      },
      annotate: (value, annotations) =>
        value.kind === "function"
          ? { ...value, scope: new Scope(value.scope, null, annotations) }
          : value,
      strings: (node) => this.strings(node, scope),
      typeValue: (node) => this.typeValue(node, scope),
      typeName: (node) => {
        if (node.type !== "TSTypeReference") {
          return null;
        }
        const typeName = child(node, "typeName");
        return typeName ? dottedName(typeName) : null;
      },
      lazy: (compute) => this.lazy(compute),
    };
  }
}

function isReplacingMarker(marker: Marker): boolean {
  return (
    marker.kind === "call" ||
    marker.kind === "send" ||
    marker.kind === "external" ||
    marker.kind === "ignore"
  );
}

function unwrapCallee(node: AstNode): AstNode {
  let current = node;
  while (
    current.type === "ParenthesizedExpression" ||
    current.type === "TSNonNullExpression" ||
    current.type === "ChainExpression" ||
    current.type === "TSAsExpression"
  ) {
    const inner = child(current, "expression");
    if (!inner) {
      break;
    }
    current = inner;
  }
  return current;
}

function arrayElement(value: Value, index: number): Value {
  if (value.kind !== "array") {
    return unknownValue;
  }
  return value.elements[index] ?? mergeValues(value.elements);
}

function isInteresting(value: Value, depth: number): boolean {
  switch (value.kind) {
    case "unknown":
      return false;
    case "object":
      return (
        depth > 0 &&
        [...value.properties.values()].some((property) => isInteresting(property, depth - 1))
      );
    case "array":
      return depth > 0 && value.elements.some((element) => isInteresting(element, depth - 1));
    case "class":
    case "custom":
    case "function":
    case "instance":
    case "library":
    case "namespace":
    case "native":
    case "prefix":
    case "request":
    case "string":
      break;
  }
  return true;
}

function parallelLoop(effect: Effect): Effect {
  return effect.kind === "loop" ? { ...effect, mode: "parallel" } : effect;
}

/**
 * `new URL(path, base)`, as its `href`: computed when both are known, and otherwise known to start
 * with the base's origin, or with the path when it has none.
 */
function urlValue(pathOrUrl: Value, baseOrUrl: Value | null): Value {
  const path = pathOrUrl.kind === "request" ? pathOrUrl.href : pathOrUrl;
  const base = baseOrUrl?.kind === "request" ? baseOrUrl.href : baseOrUrl;
  const resolve = (relative: string, against: string | undefined): string | null => {
    try {
      return new URL(relative, against).href;
    } catch {
      return null;
    }
  };
  if (path.kind === "string" && (base === null || base.kind === "string")) {
    const hrefs = path.values.flatMap((relative) =>
      (base?.values ?? [undefined]).map((against) => resolve(relative, against)),
    );
    return hrefs.every((href) => href !== null) ? stringValue(hrefs) : unknownValue;
  }
  if (base?.kind === "string") {
    const origins = base.values.map((against) => resolve("/", against));
    return origins.every((origin) => origin !== null)
      ? { kind: "prefix", prefixes: [...new Set(origins)] }
      : unknownValue;
  }
  return path.kind === "prefix" && base === null ? path : unknownValue;
}

/** What a `URL` or `Request` has of what the analysis knows: its URL, path, and method. */
function requestMember(request: RequestValue, property: string): Value {
  switch (property) {
    case "href":
    case "url":
      return request.href;
    case "toString":
      // The URL itself, as its string: what is known of it, like its path, carries on.
      return nativeValue("toString", () => request);
    case "pathname":
      return request.path === null ? unknownValue : stringValue([request.path]);
    case "method":
      return request.method.of === "request" && request.method.method !== null
        ? stringValue([request.method.method])
        : unknownValue;
    default:
      return unknownValue;
  }
}

/** A string method on known strings, with arguments that are known strings or regex literals. */
function stringMethod(
  values: readonly string[],
  method: string,
  argNodes: readonly AstNode[],
  args: readonly Value[],
): Value {
  const choices: Array<ReadonlyArray<string | RegExp>> = [];
  for (const [index, arg] of args.entries()) {
    const argNode = argNodes[index];
    const regex = (argNode ? unwrapExpression(argNode)["regex"] : undefined) as
      | { pattern: string; flags: string }
      | undefined;
    if (regex) {
      choices.push([new RegExp(regex.pattern, regex.flags)]);
    } else if (arg.kind === "string") {
      choices.push(arg.values);
    } else {
      return unknownValue;
    }
  }
  let combinations: Array<Array<string | RegExp>> = [[]];
  for (const choice of choices) {
    combinations = combinations.flatMap((combination) =>
      choice.map((option) => [...combination, option]),
    );
  }
  if (values.length * combinations.length > MAX_STRING_COMBINATIONS) {
    return unknownValue;
  }
  const apply = String.prototype[method as "trim"] as (...methodArgs: unknown[]) => unknown;
  const results = values.flatMap((value) =>
    combinations.map((combination) => apply.apply(value, combination)),
  );
  return results.every((result) => typeof result === "string")
    ? stringValue(results)
    : unknownValue;
}

/** A string that starts with the parts, in order; nothing known when they make no start. */
function prefixOf(parts: ReadonlyArray<readonly string[]>): Value {
  const start = concatenate(parts);
  if (start.kind !== "string" || start.values.every((value) => value === "")) {
    return unknownValue;
  }
  return { kind: "prefix", prefixes: start.values };
}

function concatenate(parts: ReadonlyArray<readonly string[]>): Value {
  let results = [""];
  for (const part of parts) {
    const next: string[] = [];
    for (const prefix of results) {
      for (const suffix of part) {
        next.push(prefix + suffix);
      }
    }
    if (next.length > MAX_STRING_COMBINATIONS) {
      return unknownValue;
    }
    results = next;
  }
  return stringValue(results);
}
