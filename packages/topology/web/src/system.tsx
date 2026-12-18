import { PageHeading } from "@leyway/design-system/layout/page-heading";
import type { ReactNode } from "react";
import { Link } from "react-router";

import type {
  ExplorerReport,
  ExternalView,
  LocusView,
  MapEdge,
  ReplicaView,
} from "../../src/explore/view.ts";
import type { ChannelDeclaration, LocusDeclaration, Site } from "../../src/model.ts";
import { useReport } from "./data.tsx";
import { LocusName, SiteLink, Tag, TRIGGER_LABELS } from "./parts.tsx";

const KINDS: readonly {
  kind: LocusDeclaration["kind"];
  title: string;
  about: string;
}[] = [
  { kind: "client", title: "Clients", about: "Run where people are, like a browser tab." },
  {
    kind: "stateless",
    title: "Stateless services",
    about: "Any instance serves any request, and keeps nothing between them.",
  },
  {
    kind: "actor",
    title: "Actors",
    about: "One instance per key, which owns its storage: data lives with the code that serves it.",
  },
  { kind: "external", title: "External loci", about: "Run code the analysis does not see." },
];

/**
 * How the system fits together, without costs: what runs where, what each part holds, and how work
 * and data move between the parts. Each fact links to where it is declared.
 */
export function SystemPage() {
  const report = useReport();
  return (
    <div className="gap-space-500 flex flex-col">
      <PageHeading
        eyebrow="System"
        title="How it fits together"
        meta={`${report.loci.length} loci · ${report.stores.length} stores · ${report.channels.length} channels · ${report.externals.length} external systems`}
        actions={null}
      />
      <p className="-mt-space-300 max-w-3xl text-sm text-[var(--bo-muted)]">
        What runs where, what each part holds, and how work and data move between the parts. Code
        runs in loci; a call between loci is a hop, which its caller waits for, and a send is work
        it does not wait for. Each fact links to where it is declared.
      </p>
      {KINDS.map(({ kind, title, about }) => {
        const loci = report.loci
          .filter((locus) => locus.declaration.kind === kind)
          .toSorted((a, b) => b.endpoints - a.endpoints || a.id.localeCompare(b.id));
        return loci.length === 0 ? null : (
          <Section key={kind} title={title} about={about}>
            <div className="gap-space-200 grid md:grid-cols-2 xl:grid-cols-3">
              {loci.map((locus) => (
                <LocusCard key={locus.id} report={report} locus={locus} />
              ))}
            </div>
          </Section>
        );
      })}
      <Section
        title="Channels"
        about="How work moves between loci, and what each way of moving it promises."
      >
        <Channels report={report} />
      </Section>
      <Section
        title="Replicas"
        about="Data copied to where it is read, so reading it takes no hop: how background work reaches clients."
      >
        <Replicas replicas={report.replicas} />
      </Section>
      <Section
        title="External systems"
        about="Systems outside the code, which a call waits for like a hop."
      >
        <div className="gap-space-200 grid md:grid-cols-2 xl:grid-cols-3">
          {report.externals.map((system) => (
            <ExternalCard key={system.name} report={report} system={system} />
          ))}
        </div>
      </Section>
    </div>
  );
}

function Section({
  title,
  about,
  children,
}: {
  title: string;
  about: string;
  children: ReactNode;
}) {
  return (
    <section className="gap-space-150 flex flex-col">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-space-050 text-sm text-[var(--bo-muted)]">{about}</p>
      </div>
      {children}
    </section>
  );
}

/** Where on the page a locus' or an external system's card is: edges link to the other end's. */
function anchor(id: string): string {
  return `part-${id.replaceAll(/[^a-zA-Z0-9]+/g, "-")}`;
}

function Card({ id, children, footer }: { id: string; children: ReactNode; footer: ReactNode }) {
  return (
    <article
      id={anchor(id)}
      className="flex min-w-0 scroll-mt-20 flex-col rounded-[6px] border border-[color:var(--bo-border)] bg-[var(--bo-panel)] target:border-[color:var(--bo-fg)]"
    >
      <div className="gap-space-150 p-space-200 flex flex-1 flex-col">{children}</div>
      <div className="gap-space-100 px-space-200 py-space-100 flex flex-wrap items-center justify-between border-t border-[color:var(--bo-border)] text-xs text-[var(--bo-muted-2)]">
        {footer}
      </div>
    </article>
  );
}

/** A card's labelled lines: what a locus runs, holds, or calls. */
function Facts({ children }: { children: ReactNode }) {
  return (
    <dl className="gap-x-space-150 gap-y-space-050 grid grid-cols-[auto_1fr] items-baseline text-xs">
      {children}
    </dl>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="whitespace-nowrap text-[var(--bo-muted-2)]">{label}</dt>
      <dd className="gap-x-space-150 gap-y-space-025 flex min-w-0 flex-wrap items-baseline">
        {children}
      </dd>
    </div>
  );
}

/** A locus' name without its kind, which its card's section names; the whole ID on hover. */
function ShortName({ id }: { id: string }) {
  const colon = id.indexOf(":");
  return (
    <span className="font-mono" title={id}>
      {colon > 0 ? id.slice(colon + 1) : id}
    </span>
  );
}

const PLACEMENTS: Record<LocusDeclaration["placement"], string> = {
  user: "on the person's device",
  edge: "at the edge",
  pinned: "pinned to one place",
  region: "in a region",
};

function Declared({ site, origin }: { site: Site | null; origin: string }) {
  return (
    <>
      <span>{origin === "topology" ? "declared in the topology" : `from ${origin}`}</span>
      {site ? <SiteLink site={site} /> : null}
    </>
  );
}

function LocusCard({ report, locus }: { report: ExplorerReport; locus: LocusView }) {
  const { declaration } = locus;
  const endpoints = report.endpoints.filter((endpoint) => endpoint.locus === locus.id);
  const groups = countBy(endpoints.map((endpoint) => endpoint.group ?? ""));
  const triggers = countBy(endpoints.map((endpoint) => endpoint.trigger));
  const outgoing = report.edges.filter((edge) => edge.from === locus.id);
  const incoming = report.edges.filter((edge) => edge.to === locus.id && edge.kind !== "replica");
  const replicasIn = report.replicas.filter((replica) => replica.target === locus.id);
  const endpointsLink = `/endpoints?locus=${encodeURIComponent(locus.id)}`;

  return (
    <Card id={locus.id} footer={<Declared site={locus.declaredAt} origin={locus.origin} />}>
      <div>
        <h3 className="text-sm font-semibold">
          <LocusName id={locus.id} />
        </h3>
        <p className="mt-space-050 text-sm text-[var(--bo-muted)]">{declaration.description}</p>
      </div>
      <div className="gap-space-050 flex flex-wrap">
        {partitioningTags(declaration.partitioning).map((text) => (
          <Tag key={text} tone="muted" title="Which instance serves a request">
            {text}
          </Tag>
        ))}
        <Tag tone="muted" title="Where it runs">
          {PLACEMENTS[declaration.placement]}
        </Tag>
        <Tag tone="muted" title="How it relates to the stores it writes">
          {declaration.storage === "none" ? "no storage" : `${declaration.storage} storage`}
        </Tag>
        {declaration.concurrency === "serial" ? (
          <Tag tone="muted" title="It serves one request at a time">
            serial
          </Tag>
        ) : null}
      </div>
      <Facts>
        {endpoints.length > 0 ? (
          <Fact label="Serves">
            <Link to={endpointsLink} className="font-semibold hover:underline">
              {endpoints.length} {endpoints.length === 1 ? "endpoint" : "endpoints"}
            </Link>
            <span className="text-[var(--bo-muted)]">
              {[...triggers]
                .map(([trigger, count]) => `${count} ${TRIGGER_LABELS[trigger] ?? trigger}`)
                .join(" · ")}
            </span>
          </Fact>
        ) : null}
        {endpoints.length > 0 && (groups.size > 1 || !groups.has("")) ? (
          <Fact label="Runs">
            {[...groups].map(([group, count]) => (
              <span key={group} className="font-mono">
                {group === "" ? "its own" : group}{" "}
                <span className="text-[var(--bo-muted-2)] tabular-nums">{count}</span>
              </span>
            ))}
          </Fact>
        ) : null}
        {locus.stores.length > 0 ? (
          <Fact label={declaration.storage === "colocated" ? "Holds" : "Uses"}>
            {locus.stores.map((store) => (
              <Link
                key={store}
                to={`/stores?store=${encodeURIComponent(store)}`}
                className="font-mono hover:underline"
              >
                {store}
              </Link>
            ))}
          </Fact>
        ) : null}
        {replicasIn.length > 0 ? (
          <Fact label="Replicates">
            {replicasIn.map((replica) => (
              <span key={`${replica.source.locus} ${replica.source.store}`} className="font-mono">
                {replica.source.store}
              </span>
            ))}
          </Fact>
        ) : null}
        <EdgeFact label="Calls" edges={outgoing.filter((edge) => edge.kind === "call")} end="to" />
        <EdgeFact
          label="Sends to"
          edges={outgoing.filter((edge) => edge.kind === "send")}
          end="to"
        />
        <EdgeFact
          label="Reaches"
          edges={outgoing.filter((edge) => edge.kind === "external")}
          end="to"
        />
        <EdgeFact label="Called by" edges={incoming} end="from" />
      </Facts>
    </Card>
  );
}

/** The loci at the other end of some edges, each once. */
function EdgeFact({
  label,
  edges,
  end,
}: {
  label: string;
  edges: readonly MapEdge[];
  end: "from" | "to";
}) {
  const others = [...new Set(edges.map((edge) => edge[end]))].sort();
  if (others.length === 0) {
    return null;
  }
  return (
    <Fact label={label}>
      {others.map((other) => (
        <a key={other} href={`#${anchor(other)}`} className="hover:underline">
          <ShortName id={other} />
        </a>
      ))}
    </Fact>
  );
}

function Channels({ report }: { report: ExplorerReport }) {
  const channels = report.channels.toSorted((a, b) => a.id.localeCompare(b.id));
  return (
    <ul className="divide-y divide-[color:var(--bo-border)] border-y border-[color:var(--bo-border)]">
      {channels.map((channel) => {
        const { declaration } = channel;
        const pairs = [
          ...new Set(
            report.edges
              .filter((edge) => edge.channels.includes(channel.id))
              .map((edge) => `${edge.from}\0${edge.to}`),
          ),
        ].map((pair) => pair.split("\0"));
        return (
          <li key={channel.id} className="gap-space-050 py-space-150 flex flex-col">
            <div className="gap-space-100 flex flex-wrap items-baseline">
              <span className="font-mono text-sm font-semibold">{channel.id}</span>
              <span className="min-w-0 flex-1 text-sm text-[var(--bo-muted)]">
                {declaration.description}
              </span>
              <span className="gap-space-100 flex items-baseline text-xs text-[var(--bo-muted-2)]">
                <Declared site={channel.declaredAt} origin={channel.origin} />
              </span>
            </div>
            <div className="gap-space-050 flex flex-wrap">
              <Tag
                tone={declaration.mode === "call" ? "waiting" : "live"}
                title={MODES[declaration.mode]}
              >
                {declaration.mode}
              </Tag>
              <Tag tone="muted" title="Whether what is queued survives a restart">
                {declaration.durability}
              </Tag>
              <Tag tone="muted" title="How often a message arrives">
                {declaration.delivery}
              </Tag>
              <Tag tone="muted" title="In which order messages arrive">
                {declaration.ordering === "none" ? "unordered" : `${declaration.ordering} order`}
              </Tag>
              <Tag
                tone={declaration.enqueue === "transactional" ? "violet" : "muted"}
                title="Whether enqueueing commits with the sender's store write, as an outbox does"
              >
                {declaration.enqueue === "transactional" ? "outbox" : "standalone"}
              </Tag>
            </div>
            <p className="gap-x-space-200 gap-y-space-050 flex flex-wrap text-xs text-[var(--bo-muted)]">
              <span className="text-[var(--bo-muted-2)]">
                {channelUse(channel.sites, pairs.length)}
              </span>
              {pairs.slice(0, PAIRS_SHOWN).map(([from, to]) => (
                <span key={`${from} ${to}`}>
                  <LocusName id={from} /> → <LocusName id={to} />
                </span>
              ))}
              {pairs.length > PAIRS_SHOWN ? (
                <span>and {pairs.length - PAIRS_SHOWN} more</span>
              ) : null}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

const PAIRS_SHOWN = 8;

/** How a channel is used: at how many sites of the code, and whether between loci. */
function channelUse(sites: number, pairs: number): string {
  if (sites === 0) {
    // Only replicas, which the topology declares, use it then.
    return pairs > 0 ? "Replicas use it, between" : "Nothing uses it.";
  }
  const used = `Used at ${sites} ${sites === 1 ? "site" : "sites"}`;
  return pairs > 0 ? `${used}, between` : `${used}, each within its locus.`;
}

const MODES: Record<ChannelDeclaration["mode"], string> = {
  call: "The caller waits",
  send: "The caller continues",
  push: "The receiver is told",
};

function Replicas({ replicas }: { replicas: readonly ReplicaView[] }) {
  if (replicas.length === 0) {
    return <p className="text-sm text-[var(--bo-muted)]">The topology declares no replicas.</p>;
  }
  return (
    <ul className="divide-y divide-[color:var(--bo-border)] border-y border-[color:var(--bo-border)]">
      {replicas.map((replica) => (
        <li
          key={`${replica.source.locus} ${replica.source.store} ${replica.target}`}
          className="gap-space-100 py-space-150 flex flex-wrap items-baseline text-sm"
        >
          <Link
            to={`/stores?store=${encodeURIComponent(replica.source.store)}`}
            className="font-mono font-semibold hover:underline"
          >
            {replica.source.store}
          </Link>
          <span className="text-[var(--bo-muted)]">
            {replica.source.entities === "all"
              ? "every entity"
              : replica.source.entities.join(", ")}
          </span>
          <span className="min-w-0 flex-1">
            <LocusName id={replica.sourceLocus ?? replica.source.locus} /> →{" "}
            <LocusName id={replica.target} /> <span className="text-[var(--bo-muted)]">over</span>{" "}
            <span className="font-mono">{replica.channel}</span>
          </span>
          {replica.declaredAt ? <SiteLink site={replica.declaredAt} /> : null}
        </li>
      ))}
    </ul>
  );
}

function ExternalCard({ report, system }: { report: ExplorerReport; system: ExternalView }) {
  const callers = [
    ...new Set(
      report.edges
        .filter((edge) => edge.kind === "external" && edge.to === system.name)
        .map((edge) => edge.from),
    ),
  ].sort();
  const { declaration } = system;
  return (
    <Card
      id={system.name}
      footer={
        declaration ? (
          <Declared site={system.declaredAt} origin="topology" />
        ) : (
          <span>reached by a recognizer; the topology does not declare it</span>
        )
      }
    >
      <div>
        <h3 className="font-mono text-sm font-semibold">{system.name}</h3>
        <p className="mt-space-050 text-sm text-[var(--bo-muted)]">
          {declaration?.description ??
            (system.name === "http"
              ? "Hosts no declared system serves."
              : "A system a recognizer brings, like a platform binding.")}
        </p>
      </div>
      <Facts>
        <ListFact label="Packages" values={declaration?.packages ?? []} title={null} />
        <ListFact label="Hosts" values={declaration?.hosts ?? []} title={null} />
        <ListFact
          label="Local"
          values={declaration?.local ?? []}
          title="Runs in the process: no round trip"
        />
        {callers.length > 0 ? (
          <Fact label="Called by">
            {callers.map((caller) => (
              <a key={caller} href={`#${anchor(caller)}`} className="hover:underline">
                <ShortName id={caller} />
              </a>
            ))}
          </Fact>
        ) : null}
      </Facts>
      {callers.length === 0 ? (
        <p className="text-xs text-[var(--bo-waiting)]">The analysis reaches no call to it.</p>
      ) : null}
    </Card>
  );
}

function ListFact({
  label,
  values,
  title,
}: {
  label: string;
  values: readonly string[];
  title: string | null;
}) {
  return values.length === 0 ? null : (
    <Fact label={label}>
      {values.map((value) => (
        <span key={value} className="font-mono" title={title ?? undefined}>
          {value}
        </span>
      ))}
    </Fact>
  );
}

/** Which instance serves a request, as tags: by which keys, and whether one is shared. */
function partitioningTags(partitioning: LocusDeclaration["partitioning"]): string[] {
  if (partitioning.kind === "none") {
    return ["any instance"];
  }
  // A `singleton` key is the one instance besides those per key, like the system's own.
  const keys = partitioning.by.filter((key) => key !== "singleton");
  if (keys.length === 0) {
    return ["one instance"];
  }
  const per = `one per ${keys.join(" · ")}`;
  return keys.length < partitioning.by.length ? [per, "and a shared one"] : [per];
}

/** Counts of each value, most common first. */
function countBy(values: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return new Map([...counts].sort(([, a], [, b]) => b - a));
}
