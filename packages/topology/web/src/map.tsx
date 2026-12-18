import { Checkbox } from "@leyway/design-system/controls/checkbox";
import { Panel } from "@leyway/design-system/layout/panel";
import ELK from "elkjs/lib/elk.bundled.js";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";

import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";

import type { ExplorerReport, LocusView, MapEdge } from "../../src/explore/view.ts";
import { useReport } from "./data.tsx";
import { Cost, EndpointLink, LocusName, SiteLink, Tag, endpointPath } from "./parts.tsx";

const NODE_WIDTH = 240;
const NODE_HEIGHT = 72;
const ENDPOINTS_SHOWN = 12;

const EDGE_KINDS = [
  { kind: "call", label: "Calls", hint: "The caller waits." },
  { kind: "send", label: "Background", hint: "The caller continues." },
  { kind: "replica", label: "Replicas", hint: "Data copied to another locus." },
  { kind: "external", label: "External", hint: "Calls to systems outside." },
] as const;

const EDGE_STYLES: Record<MapEdge["kind"], { stroke: string; dash: string | undefined }> = {
  call: { stroke: "var(--bo-blue-2)", dash: undefined },
  send: { stroke: "var(--bo-violet)", dash: "6 4" },
  replica: { stroke: "var(--bo-live)", dash: "2 4" },
  external: { stroke: "var(--bo-muted-2)", dash: "1 4" },
};

/** A map node: a locus, or an external system the code calls. */
type MapNodeData = {
  id: string;
  locus: LocusView | null;
  selected: boolean;
  dimmed: boolean;
};

type MapNode = Node<MapNodeData, "locus">;

const nodeTypes = { locus: LocusNode };

const elk = new ELK();

type Selection = { kind: "node"; id: string } | { kind: "edge"; id: string } | null;

/** The system's schematic: loci and the channels between them, counted by the code behind them. */
export function MapPage() {
  const report = useReport();
  const [params, setParams] = useSearchParams();
  const hidden = new Set(params.getAll("hide"));
  const showIsolated = params.has("isolated");
  const selection = parseSelection(params.get("select"));

  const edges = report.edges.filter((edge) => !hidden.has(edge.kind));
  const nodeIds = mapNodeIds(report, edges, showIsolated);
  const layout = useLayout(nodeIds, edges);

  const adjacent = new Set<string>();
  if (selection?.kind === "node") {
    adjacent.add(selection.id);
    for (const edge of edges) {
      if (edge.from === selection.id || edge.to === selection.id) {
        adjacent.add(edge.from);
        adjacent.add(edge.to);
      }
    }
  }
  const selectedEdge =
    selection?.kind === "edge" ? (edges.find((edge) => edge.id === selection.id) ?? null) : null;
  if (selectedEdge) {
    adjacent.add(selectedEdge.from);
    adjacent.add(selectedEdge.to);
  }

  const loci = new Map(report.loci.map((locus) => [locus.id, locus]));
  const flowNodes: MapNode[] = layout
    ? nodeIds.map((id) => ({
        id,
        type: "locus",
        position: layout.get(id) ?? { x: 0, y: 0 },
        data: {
          id,
          locus: loci.get(id) ?? null,
          selected: selection?.kind === "node" && selection.id === id,
          dimmed: adjacent.size > 0 && !adjacent.has(id),
        },
      }))
    : [];
  const flowEdges: Edge[] = edges.map((edge) => {
    const style = EDGE_STYLES[edge.kind];
    const related =
      adjacent.size === 0 ||
      (selection?.kind === "node" && (edge.from === selection.id || edge.to === selection.id)) ||
      selectedEdge?.id === edge.id;
    const callers = new Set(edge.calls.map((call) => call.caller)).size;
    return {
      id: edge.id,
      source: edge.from,
      target: edge.to,
      label: edge.kind === "replica" ? "replica" : String(callers),
      animated: edge.kind === "replica",
      markerEnd: { type: MarkerType.ArrowClosed, color: style.stroke },
      style: {
        stroke: style.stroke,
        strokeDasharray: style.dash,
        strokeWidth: selectedEdge?.id === edge.id ? 3 : 1 + Math.min(3, Math.log10(1 + callers)),
        opacity: related ? 1 : 0.15,
      },
    };
  });

  const update = (change: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(params);
    change(next);
    setParams(next, { replace: true });
  };
  const select = (value: string | null) => {
    update((next) => {
      if (value === null) {
        next.delete("select");
      } else {
        next.set("select", value);
      }
    });
  };

  return (
    <div className="gap-space-150 flex flex-col">
      <div className="gap-gutter flex flex-wrap items-center">
        <h1 className="mr-space-200 text-2xl font-semibold tracking-tight">Map</h1>
        {EDGE_KINDS.map(({ kind, label, hint }) => (
          <span key={kind} title={hint} className="gap-space-050 inline-flex items-center">
            <span
              aria-hidden="true"
              className="inline-block h-0 w-5 border-t-2"
              style={{
                borderColor: EDGE_STYLES[kind].stroke,
                borderStyle: EDGE_STYLES[kind].dash ? "dashed" : "solid",
              }}
            />
            <Checkbox
              checked={!hidden.has(kind)}
              onCheckedChange={(checked) => {
                update((next) => {
                  const rest = next.getAll("hide").filter((entry) => entry !== kind);
                  next.delete("hide");
                  for (const entry of checked ? rest : [...rest, kind]) {
                    next.append("hide", entry);
                  }
                });
              }}
            >
              {label}
            </Checkbox>
          </span>
        ))}
        <Checkbox
          checked={showIsolated}
          onCheckedChange={(checked) => {
            update((next) => {
              if (checked) {
                next.set("isolated", "1");
              } else {
                next.delete("isolated");
              }
            });
          }}
        >
          Unconnected loci
        </Checkbox>
      </div>
      <div className="gap-space-300 grid xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="h-[calc(100svh-12rem)] min-h-96 overflow-hidden rounded-[6px] border border-[color:var(--bo-border)]">
          {layout ? (
            <ReactFlow
              // A new layout is a new picture; fit it again.
              key={[...layout.keys()].join(" ")}
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              fitView
              minZoom={0.1}
              nodesConnectable={false}
              nodesDraggable
              onNodeClick={(_, node) => {
                select(`node:${node.id}`);
              }}
              onEdgeClick={(_, edge) => {
                select(`edge:${edge.id}`);
              }}
              onPaneClick={() => {
                select(null);
              }}
              proOptions={{ hideAttribution: true }}
            >
              <Background />
              <Controls showInteractive={false} />
            </ReactFlow>
          ) : (
            <p className="p-space-200 text-sm text-[var(--bo-muted)]">Laying out…</p>
          )}
        </div>
        <aside className="min-w-0">
          {selection?.kind === "node" ? (
            <NodePanel report={report} id={selection.id} edges={edges} select={select} />
          ) : selectedEdge ? (
            <EdgePanel edge={selectedEdge} />
          ) : (
            <p className="text-sm text-[var(--bo-muted)]">
              Select a locus or an edge to see the endpoints and code behind it. An edge's number
              counts the endpoints that use it.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

function parseSelection(value: string | null): Selection {
  if (value?.startsWith("node:")) {
    return { kind: "node", id: value.slice("node:".length) };
  }
  if (value?.startsWith("edge:")) {
    return { kind: "edge", id: value.slice("edge:".length) };
  }
  return null;
}

/** Loci and systems to draw: those with edges, or every locus when isolated ones are wanted. */
function mapNodeIds(
  report: ExplorerReport,
  edges: readonly MapEdge[],
  showIsolated: boolean,
): string[] {
  const connected = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
  const loci = report.loci
    .map((locus) => locus.id)
    .filter((id) => showIsolated || connected.has(id));
  const systems = [...connected].filter((id) => !report.loci.some((locus) => locus.id === id));
  return [...loci, ...systems].sort();
}

/** Positions from ELK's layered layout, computed again when the nodes or edges change. */
function useLayout(
  nodeIds: readonly string[],
  edges: readonly MapEdge[],
): Map<string, { x: number; y: number }> | null {
  const key = `${nodeIds.join("\n")}\n\n${edges.map((edge) => edge.id).join("\n")}`;
  const graph = useMemo(
    () => ({
      id: "root",
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": "RIGHT",
        "elk.spacing.nodeNode": "32",
        "elk.layered.spacing.nodeNodeBetweenLayers": "120",
        "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      },
      children: nodeIds.map((id) => ({ id, width: NODE_WIDTH, height: NODE_HEIGHT })),
      edges: edges.map((edge) => ({ id: edge.id, sources: [edge.from], targets: [edge.to] })),
    }),
    // The key captures the inputs; the arrays themselves are rebuilt on every render.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  const [layout, setLayout] = useState<{
    key: string;
    positions: Map<string, { x: number; y: number }>;
  } | null>(null);

  useEffect(() => {
    let current = true;
    void elk.layout(graph).then((result) => {
      if (current) {
        setLayout({
          key,
          positions: new Map(
            (result.children ?? []).map((child) => [
              child.id,
              { x: child.x ?? 0, y: child.y ?? 0 },
            ]),
          ),
        });
      }
    });
    return () => {
      current = false;
    };
  }, [graph, key]);

  return layout?.key === key ? layout.positions : null;
}

const KIND_LABELS: Record<LocusView["declaration"]["kind"], string> = {
  client: "client",
  stateless: "stateless",
  actor: "actor",
  external: "external",
};

function LocusNode({ data }: NodeProps<MapNode>) {
  const { locus, id, selected, dimmed } = data;
  const accent =
    locus === null
      ? "var(--bo-muted-2)"
      : locus.declaration.kind === "actor"
        ? "var(--bo-blue-2)"
        : locus.declaration.kind === "client"
          ? "var(--bo-live)"
          : locus.declaration.kind === "external"
            ? "var(--bo-muted-2)"
            : "var(--bo-violet)";
  return (
    <div
      style={{
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        borderLeftColor: accent,
        opacity: dimmed ? 0.3 : 1,
      }}
      className={`gap-space-025 px-space-150 flex flex-col justify-center rounded-[6px] border border-l-4 bg-[var(--bo-panel)] shadow-[var(--bo-control-shadow)] ${selected ? "border-[color:var(--bo-fg)]" : "border-[color:var(--bo-border)]"}`}
    >
      <Handle type="target" position={Position.Left} className="!invisible" />
      <p className="text-[10px] tracking-[0.16em] text-[var(--bo-muted-2)] uppercase">
        {locus
          ? `${KIND_LABELS[locus.declaration.kind]} · ${locus.declaration.storage === "none" ? "no storage" : `${locus.declaration.storage} storage`}`
          : "external system"}
      </p>
      <p className="truncate text-sm font-semibold">
        <LocusName id={id} />
      </p>
      {locus ? (
        <p className="truncate text-xs text-[var(--bo-muted)]">
          {locus.endpoints} endpoints
          {locus.stores.length > 0 ? ` · ${locus.stores.length} stores` : ""}
          {locus.findings > 0 ? ` · ${locus.findings} findings` : ""}
        </p>
      ) : null}
      <Handle type="source" position={Position.Right} className="!invisible" />
    </div>
  );
}

function NodePanel({
  report,
  id,
  edges,
  select,
}: {
  report: ExplorerReport;
  id: string;
  edges: readonly MapEdge[];
  select: (value: string) => void;
}) {
  const locus = report.loci.find((candidate) => candidate.id === id) ?? null;
  const endpoints = report.endpoints
    .filter((endpoint) => endpoint.locus === id)
    .toSorted((a, b) => b.metrics.roundTrips - a.metrics.roundTrips || a.id.localeCompare(b.id));
  const incoming = edges.filter((edge) => edge.to === id);
  const outgoing = edges.filter((edge) => edge.from === id);
  return (
    <div className="gap-space-300 flex flex-col">
      <div>
        <h2 className="text-lg font-semibold">
          <LocusName id={id} />
        </h2>
        {locus ? (
          <>
            <p className="mt-space-050 text-sm text-[var(--bo-muted)]">
              {locus.declaration.description}
            </p>
            <dl className="mt-space-150 gap-x-space-200 gap-y-space-050 grid grid-cols-[auto_1fr] text-xs">
              {[
                ["Kind", locus.declaration.kind],
                ["Placement", locus.declaration.placement],
                [
                  "Partitioning",
                  locus.declaration.partitioning.kind === "keyed"
                    ? `keyed by ${locus.declaration.partitioning.by.join(", ")}`
                    : "none",
                ],
                ["Concurrency", locus.declaration.concurrency],
                ["Storage", locus.declaration.storage],
                ["From", locus.origin],
                ...(locus.aliases.length > 0 ? [["Aliases", locus.aliases.join(", ")]] : []),
              ].map(([term, value]) => (
                <div key={term} className="contents">
                  <dt className="text-[var(--bo-muted-2)]">{term}</dt>
                  <dd className="font-mono">{value}</dd>
                </div>
              ))}
            </dl>
            {locus.stores.length > 0 ? (
              <p className="mt-space-150 gap-space-050 flex flex-wrap">
                {locus.stores.map((store) => (
                  <Link key={store} to={`/stores?store=${encodeURIComponent(store)}`}>
                    <Tag tone="muted" title="Store">
                      {store}
                    </Tag>
                  </Link>
                ))}
              </p>
            ) : null}
          </>
        ) : (
          <p className="mt-space-050 text-sm text-[var(--bo-muted)]">An external system.</p>
        )}
      </div>
      <EdgeList title="Called by" edges={incoming} end="from" select={select} />
      <EdgeList title="Calls" edges={outgoing} end="to" select={select} />
      {endpoints.length > 0 ? (
        <Panel
          title={`Endpoints (${endpoints.length})`}
          leading={null}
          footer={
            endpoints.length > ENDPOINTS_SHOWN ? (
              <Link
                to={`/endpoints?locus=${encodeURIComponent(id)}`}
                className="py-space-100 block text-xs font-semibold text-[var(--bo-muted)] hover:text-[var(--bo-fg)]"
              >
                All {endpoints.length}
              </Link>
            ) : null
          }
        >
          <ul className="divide-y divide-[color:var(--bo-border)]">
            {endpoints.slice(0, ENDPOINTS_SHOWN).map((endpoint) => (
              <li
                key={endpoint.id}
                className="gap-space-100 py-space-100 flex items-center justify-between text-sm"
              >
                <Link
                  to={endpointPath(endpoint.id)}
                  className="min-w-0 truncate font-semibold hover:underline"
                >
                  {endpoint.name}
                </Link>
                <Cost metrics={endpoint.metrics} quiet />
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

function EdgeList({
  title,
  edges,
  end,
  select,
}: {
  title: string;
  edges: readonly MapEdge[];
  end: "from" | "to";
  select: (value: string) => void;
}) {
  if (edges.length === 0) {
    return null;
  }
  return (
    <Panel title={title} leading={null} footer={null}>
      <ul className="divide-y divide-[color:var(--bo-border)]">
        {edges.map((edge) => (
          <li key={edge.id}>
            <button
              type="button"
              onClick={() => {
                select(`edge:${edge.id}`);
              }}
              className="gap-space-100 py-space-100 flex w-full items-center justify-between text-left text-sm hover:underline"
            >
              <LocusName id={edge[end]} />
              <span className="gap-space-100 inline-flex items-center">
                <Tag
                  tone={
                    edge.kind === "send" ? "violet" : edge.kind === "replica" ? "live" : "muted"
                  }
                  title="Channel"
                >
                  {edge.channels.join(", ")}
                </Tag>
                <span className="text-xs text-[var(--bo-muted)] tabular-nums">
                  {edge.kind === "replica"
                    ? ""
                    : new Set(edge.calls.map((call) => call.caller)).size}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function EdgePanel({ edge }: { edge: MapEdge }) {
  return (
    <div className="gap-space-200 flex flex-col">
      <div>
        <p className="text-xs text-[var(--bo-muted-2)]">
          {EDGE_KINDS.find(({ kind }) => kind === edge.kind)?.label} · {edge.channels.join(", ")}
        </p>
        <h2 className="mt-space-050 text-lg font-semibold">
          <LocusName id={edge.from} /> → <LocusName id={edge.to} />
        </h2>
      </div>
      {edge.kind === "replica" ? (
        <p className="text-sm text-[var(--bo-muted)]">
          Carries {edge.entities === "all" ? "every entity of its store" : edge.entities.join(", ")}
          .
        </p>
      ) : (
        <Panel title={`Calls (${edge.calls.length})`} leading={null} footer={null}>
          <ul className="divide-y divide-[color:var(--bo-border)]">
            {edge.calls.map((call) => (
              <li
                key={`${call.caller} ${call.site.file}:${call.site.line}:${call.site.column} ${call.target}`}
                className="gap-space-025 py-space-100 flex flex-col text-sm"
              >
                <EndpointLink id={call.caller} />
                <span className="text-xs text-[var(--bo-muted)]">
                  →{" "}
                  {call.target ? (
                    <Link to={endpointPath(call.target)} className="font-semibold hover:underline">
                      {call.target.slice(edge.to.length + 1)}
                    </Link>
                  ) : (
                    <span>{call.channel}</span>
                  )}
                </span>
                <SiteLink site={call.site} />
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
