/** Where a node of the analyzed code is. Paths are relative to the topology's root. */
export type Site = {
  file: string;
  line: number;
  column: number;
};

export type Partitioning = { kind: "none" } | { kind: "keyed"; by: readonly string[] };

/** Where code runs. */
export type LocusDeclaration = {
  kind: "client" | "stateless" | "actor" | "external";
  placement: "user" | "edge" | "pinned" | "region";
  partitioning: Partitioning;
  concurrency: "serial" | "parallel";
  /** How the stores the locus writes relate to it: in its process, across the network, or none. */
  storage: "colocated" | "remote" | "none";
  description: string;
};

/** How work moves between loci. */
export type ChannelDeclaration = {
  /** `call`: the caller waits. `send`: the caller continues. `push`: the receiver is told. */
  mode: "call" | "send" | "push";
  durability: "ephemeral" | "durable";
  delivery: "at-most-once" | "at-least-once";
  ordering: "none" | "per-key" | "total";
  /** Whether enqueueing commits with the sender's store write, as an outbox does. */
  enqueue: "standalone" | "transactional";
  description: string;
};

/** Entities of a locus's store that are copied to another locus, such as a browser replica. */
export type ReplicaDeclaration = {
  source: { locus: string; store: string; entities: readonly string[] | "all" };
  target: string;
  channel: string;
};

/** The entities of a store and the indexes each can be read through. */
export type StoreDeclaration = {
  entities: ReadonlyMap<string, EntityDeclaration>;
  /** Where the code declares it, like a schema's definition. */
  declaredAt: Site;
};

export type EntityDeclaration = {
  indexes: readonly string[];
  /** Indexes that keep values unique, which are worth their writes without any read. */
  uniqueIndexes: readonly string[];
};

export type Budget = {
  /** Sequential cross-locus calls on the critical path. */
  hops: number;
  /** Sequential database phases (a retrieve or a mutate) on the critical path. */
  phases: number;
};

export type LazyEffect = { readonly resolve: () => Effect };

export type CallTarget = {
  /** A locus ID or alias. */
  locus: string;
  /** The endpoint called, or null when the analysis cannot tell which. */
  endpoint: string | null;
  /**
   * For an HTTP request to the locus, what is known of it: the call reaches the endpoint whose
   * route matches it, when one does.
   */
  request: HttpRequest | null;
};

/** An HTTP request's method, null when it may be any, and path, without its query. */
export type HttpRequest = { method: string | null; path: string };

/**
 * The HTTP route an endpoint serves. Its path is relative to where it is mounted, which code names
 * at runtime; `mount` is what that mount path likely contains, like the Fragment's name.
 */
export type HttpRoute = { method: string; path: string; mount: string };

export type SendTarget = {
  /** A locus ID or alias, or `self` for the sending locus. */
  locus: string;
  name: string;
  /** What the receiver does, when the analysis knows. */
  body: LazyEffect | null;
};

export type Access = {
  operation: "read" | "write";
  store: string;
  entity: string;
  /** Like `find`, `create`, or `deleteMany`. */
  method: string;
  /** The index the access goes through. `null` when it names none, `?` when it is not static. */
  index: string | null;
  /** The index a read orders by, when it is another one. */
  orderIndex: string | null;
};

/**
 * What evaluating code does, as far as round trips go. Local computation is `none`; only crossing
 * a boundary or touching a store is an effect.
 */
export type Effect =
  | { kind: "none" }
  | { kind: "seq"; items: readonly Effect[] }
  | { kind: "par"; items: readonly Effect[] }
  | { kind: "alt"; items: readonly Effect[] }
  | { kind: "loop"; mode: "sequential" | "parallel"; body: Effect; site: Site }
  | { kind: "call"; channel: string; target: CallTarget; site: Site }
  | { kind: "send"; channel: string; target: SendTarget; site: Site }
  | { kind: "unit-of-work"; retrieve: Effect; mutate: Effect; site: Site }
  | { kind: "access"; access: Access; site: Site }
  | { kind: "external"; system: string; operation: string; site: Site }
  | { kind: "opaque"; reason: string; site: Site };

export const noEffect: Effect = { kind: "none" };

export function seq(items: readonly Effect[]): Effect {
  const flat: Effect[] = [];
  for (const item of items) {
    if (item.kind === "none") {
      continue;
    }
    if (item.kind === "seq") {
      flat.push(...item.items);
      continue;
    }
    flat.push(item);
  }
  if (flat.length === 0) {
    return noEffect;
  }
  return flat.length === 1 ? flat[0] : { kind: "seq", items: flat };
}

export function par(items: readonly Effect[]): Effect {
  const flat = items.filter((item) => item.kind !== "none");
  if (flat.length === 0) {
    return noEffect;
  }
  return flat.length === 1 ? flat[0] : { kind: "par", items: flat };
}

/** One of the items happens. A `none` item stays: it is the branch that does nothing. */
export function alt(items: readonly Effect[]): Effect {
  const distinct: Effect[] = [];
  let hasNone = false;
  // Alternatives of alternatives are alternatives.
  const add = (item: Effect) => {
    if (item.kind === "none") {
      hasNone = true;
    } else if (item.kind === "alt") {
      item.items.forEach(add);
    } else {
      distinct.push(item);
    }
  };
  items.forEach(add);
  if (distinct.length === 0) {
    return noEffect;
  }
  if (distinct.length === 1 && !hasNone) {
    return distinct[0];
  }
  return { kind: "alt", items: hasNone ? [...distinct, noEffect] : distinct };
}

export function loop(mode: "sequential" | "parallel", body: Effect, site: Site): Effect {
  return body.kind === "none" ? noEffect : { kind: "loop", mode, body, site };
}
