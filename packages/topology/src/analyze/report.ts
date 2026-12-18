import type {
  Budget,
  ChannelDeclaration,
  LocusDeclaration,
  ReplicaDeclaration,
  Site,
  StoreDeclaration,
} from "../model.ts";
import type { EndpointTrigger } from "../recognizer.ts";
import type { Expanded } from "./expand.ts";
import type { Metrics } from "./metrics.ts";

export type LocusInfo = {
  id: string;
  aliases: readonly string[];
  declaration: LocusDeclaration;
  /** The recognizer that derived it, or `topology` when the topology file declares it. */
  origin: string;
};

export type ChannelInfo = { id: string; declaration: ChannelDeclaration; origin: string };

export type AnalyzedEndpoint = {
  /** `<locus> <name>`. */
  id: string;
  locus: string;
  name: string;
  trigger: EndpointTrigger;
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
  replicas: readonly ReplicaDeclaration[];
  endpoints: readonly AnalyzedEndpoint[];
  findings: readonly Finding[];
  /** Absolute paths of the files the report was made from: the modules and the files recognizers read. */
  inputs: readonly string[];
  stats: { modules: number; endpoints: number; durationMs: number; depthCutoffs: number };
};
