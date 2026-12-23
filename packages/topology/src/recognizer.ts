import type { Value } from "./interpret/values.ts";
import type {
  ChannelDeclaration,
  Effect,
  HttpRoute,
  LazyEffect,
  LocusDeclaration,
  Partitioning,
  Site,
  StoreDeclaration,
} from "./model.ts";
import type { AstNode } from "./source/ast.ts";

/** The annotation that names the locus a platform constructs an object for, while it does. */
export const LOCUS_ANNOTATION = "locus";

export type Evaluation = { value: Value; effect: Effect };

export type CallSite = {
  /** The `CallExpression` or `NewExpression`. */
  node: AstNode;
  callee: Value;
  /** For `a.b(...)`, the value of `a`. */
  receiver: Value | null;
  receiverNode: AstNode | null;
  /** For `a.b(...)`, `b`. */
  property: string | null;
  args: readonly Value[];
  argNodes: readonly AstNode[];
  construct: boolean;
};

export type MemberSite = {
  node: AstNode;
  object: Value;
  objectNode: AstNode;
  property: string;
};

export type TypeSite = {
  node: AstNode;
  /** `Foo` or `Namespace.Foo`. */
  name: string;
  typeArguments: readonly AstNode[];
};

/** What a recognizer can ask while code is evaluated. */
export type EvaluationContext = {
  site(node: AstNode): Site;
  /** An annotation of the scope being evaluated, set by a recognizer that invoked the code. */
  annotation(key: string): Value | null;
  /**
   * Whether the code waits for a call's result: awaits, returns, or iterates it with `for await`,
   * chains `.then`, or hands it to `Promise.all`.
   */
  awaited(node: AstNode): boolean;
  /** Calls a function value, with annotations for the code it runs. */
  invoke(
    callee: Value,
    args: readonly Value[],
    thisValue: Value | null,
    annotations: ReadonlyMap<string, Value>,
  ): Evaluation;
  /**
   * A function value whose code sees the annotations, wherever it is called from, like a service
   * that belongs to its Fragment.
   */
  annotate(value: Value, annotations: ReadonlyMap<string, Value>): Value;
  /** The strings an expression can statically be, or null. */
  strings(node: AstNode): readonly string[] | null;
  /** The value a type annotation describes. */
  typeValue(node: AstNode): Value;
  /** The name of a type reference, like `AutomationsCommands`. */
  typeName(node: AstNode): string | null;
  lazy(compute: () => Effect): LazyEffect;
};

export type EndpointTrigger = "http" | "navigation" | "submission" | "rpc" | "message" | "schedule";

export type EndpointDeclaration = {
  locus: string;
  name: string;
  trigger: EndpointTrigger;
  site: Site;
  body: LazyEffect;
  /** The function implementing the endpoint, to attach budget markers to. */
  functionNode: AstNode | null;
  /** The HTTP route it serves, which requests to its locus reach it by. */
  route: HttpRoute | null;
  /** What it is part of within its locus, like a Fragment; null when it stands alone. */
  group: string | null;
};

export type SetupContext = {
  root: string;
  readJsonc(path: string): unknown;
  readText(path: string): string;
  /** Where a value is in a JSONC file, by its path of keys and indexes, like a binding in a config. */
  jsoncSite(path: string, at: readonly (string | number)[]): Site;
  /** `declaredAt` is where the locus is declared, like its binding in a config. */
  declareLocus(
    id: string,
    declaration: LocusDeclaration,
    aliases: readonly string[],
    declaredAt: Site,
  ): void;
  declareChannel(id: string, declaration: ChannelDeclaration): void;
};

export type FinishContext = {
  root: string;
  /** The exported values of a module, by path relative to the root; null when it does not parse. */
  moduleExports(path: string): ReadonlyMap<string, Value> | null;
  /** The methods of a class value's instances, by name, including inherited ones. */
  instanceMethods(value: Value): ReadonlyMap<string, Value>;
  /**
   * The instance of a class the platform constructs, like a Durable Object, to call its methods on.
   * The code its constructor runs sees the locus it is in as `LOCUS_ANNOTATION`.
   */
  instantiate(value: Value, locus: string): Value;
  /** The effect of calling a function value. */
  summarize(callee: Value, args: readonly Value[], thisValue: Value | null): Effect;
  site(node: AstNode, modulePath: string): Site;
  functionSite(value: Value): Site | null;
  lazy(compute: () => Effect): LazyEffect;
  /** The ID of a locus, given its ID or one of its aliases. */
  locus(idOrAlias: string): string | null;
  declareEndpoint(endpoint: EndpointDeclaration): void;
  partitionLocus(idOrAlias: string, partitioning: Partitioning): void;
  declareStore(id: string, store: StoreDeclaration): void;
};

/**
 * Teaches the analysis one technology: which loci and channels it brings, and which code crosses
 * them. Return null from a hook to leave a site to the next recognizer.
 *
 * Name-based matches (a `.callServices(...)` on any receiver) must leave calls alone whose callee is
 * a function of the analyzed code: that code says what it does.
 */
export type Recognizer = {
  name: string;
  /** Import specifiers whose modules the analysis does not read; their values reach the hooks. */
  libraries: readonly string[];
  setup(context: SetupContext): void;
  member(site: MemberSite, context: EvaluationContext): Value | null;
  call(site: CallSite, context: EvaluationContext): Evaluation | null;
  type(site: TypeSite, context: EvaluationContext): Value | null;
  /** Runs after every module was evaluated, to declare endpoints. */
  finish(context: FinishContext): void;
};

export function defineRecognizer(
  recognizer: Pick<Recognizer, "name"> & Partial<Omit<Recognizer, "name">>,
): Recognizer {
  return {
    libraries: [],
    setup: () => {},
    member: () => null,
    call: () => null,
    type: () => null,
    finish: () => {},
    ...recognizer,
  };
}
