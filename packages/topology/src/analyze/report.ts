import type {
  Budget,
  ChannelDeclaration,
  LocusDeclaration,
  HttpRoute,
  ReplicaDeclaration,
  Site,
  StoreDeclaration,
} from "../model.ts";
import type { EndpointTrigger } from "../recognizer.ts";
import type { ExternalDeclaration } from "../topology.ts";
import type { Expanded } from "./expand.ts";
import type { Metrics } from "./metrics.ts";

export type LocusInfo = {
  id: string;
  aliases: readonly string[];
  declaration: LocusDeclaration;
  /** The recognizer that derived it, or `topology` when the topology file declares it. */
  origin: string;
  /** Null when the topology file declares it where the analysis cannot find, as by a spread. */
  declaredAt: Site | null;
};

/** `declaredAt` is null for channels a recognizer or the analysis itself brings. */
export type ChannelInfo = {
  id: string;
  declaration: ChannelDeclaration;
  origin: string;
  declaredAt: Site | null;
};

export type ExternalInfo = {
  name: string;
  declaration: ExternalDeclaration;
  declaredAt: Site | null;
};

export type ReplicaInfo = ReplicaDeclaration & { declaredAt: Site | null };

export type AnalyzedEndpoint = {
  /** `<locus> <name>`. */
  id: string;
  locus: string;
  name: string;
  trigger: EndpointTrigger;
  /** What it is part of within its locus, like a Fragment. */
  group: string | null;
  /** The HTTP route it serves. */
  route: HttpRoute | null;
  site: Site;
  budget: Budget | null;
  tree: Expanded;
  metrics: Metrics;
};

export type Severity = "error" | "warning" | "info";

export type Finding = {
  rule: string;
  severity: Severity;
  message: string;
  site: Site | null;
  /** The endpoints the finding was seen on. */
  endpoints: readonly string[];
};

export type Report = {
  root: string;
  loci: ReadonlyMap<string, LocusInfo>;
  channels: ReadonlyMap<string, ChannelInfo>;
  stores: ReadonlyMap<string, StoreDeclaration>;
  externals: ReadonlyMap<string, ExternalInfo>;
  replicas: readonly ReplicaInfo[];
  endpoints: readonly AnalyzedEndpoint[];
  findings: readonly Finding[];
  /** Absolute paths of the files the report was made from: the modules and the files recognizers read. */
  inputs: readonly string[];
  stats: { modules: number; endpoints: number; durationMs: number; depthCutoffs: number };
};
