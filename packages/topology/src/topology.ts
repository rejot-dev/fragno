import type { Budget, ChannelDeclaration, LocusDeclaration, ReplicaDeclaration } from "./model.ts";
import type { Recognizer } from "./recognizer.ts";
import type { TraceDefinition } from "./traces/observe.ts";

/**
 * What the code cannot say about a system: the loci, channels, and replicas recognizers do not
 * derive, and the budgets its endpoints keep. Everything a recognizer derives stays in the code.
 */
export type TopologyDefinition = {
  /** Directories and files, relative to the topology file, whose modules are evaluated. */
  sources: readonly string[];
  /** Globs, relative to the topology file, of files to leave out, such as tests. */
  ignore: readonly string[];
  /** The tsconfig whose paths resolve imports, relative to the topology file. */
  tsconfig: string;
  recognizers: readonly Recognizer[];
  loci: Readonly<Record<string, LocusDeclaration>>;
  /**
   * What loci recognizers derive are for, by locus ID or alias, in place of the description they
   * derive, which names only the technology.
   */
  descriptions: Readonly<Record<string, string>>;
  channels: Readonly<Record<string, ChannelDeclaration>>;
  /** External systems, by name: what `@topology external` markers name, and how code calls them. */
  externals: Readonly<Record<string, ExternalDeclaration>>;
  replicas: readonly ReplicaDeclaration[];
  /** Budgets by endpoint glob, matched against `<locus> <endpoint>`. */
  budgets: Readonly<Record<string, Budget>>;
  /** Recorded requests, to hold what the analysis predicts against. Findings never depend on them. */
  traces: TraceDefinition;
};

export type ExternalDeclaration = {
  description: string;
  /** npm packages of the system's SDK; calls the code waits for on their clients are round trips. */
  packages: readonly string[];
  /** Hosts the system serves, and their subdomains; `fetch` to them is a round trip to it. */
  hosts: readonly string[];
  /** SDK operations that stay in the process, like `webhooks.verify`, by their path from a client. */
  local: readonly string[];
};

export function defineTopology(definition: TopologyDefinition): TopologyDefinition {
  return definition;
}

export { defineRecognizer } from "./recognizer.ts";
export type {
  CallSite,
  EndpointDeclaration,
  EndpointTrigger,
  Evaluation,
  EvaluationContext,
  FinishContext,
  MemberSite,
  Recognizer,
  SetupContext,
  TypeSite,
} from "./recognizer.ts";
export type {
  Access,
  Budget,
  ChannelDeclaration,
  Effect,
  EntityDeclaration,
  HttpRequest,
  HttpRoute,
  LazyEffect,
  LocusDeclaration,
  Partitioning,
  ReplicaDeclaration,
  Site,
  StoreDeclaration,
} from "./model.ts";
export type {
  Observation,
  RecordedTrace,
  Span,
  SpanReader,
  Trace,
  TraceSource,
  TraceWindow,
} from "./traces/trace.ts";
export { alt, loop, noEffect, par, seq } from "./model.ts";
export type { Value } from "./interpret/values.ts";
export {
  customValue,
  httpRequestOf,
  isLibraryValue,
  nativeValue,
  objectValue,
  stringValue,
  unknownValue,
} from "./interpret/values.ts";
export type { AstNode } from "./source/ast.ts";
