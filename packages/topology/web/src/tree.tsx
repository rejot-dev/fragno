import { Icon } from "@leyway/design-system/icon";
import { createContext, Suspense, use, useState, type ReactNode } from "react";
import { Link } from "react-router";

import type { AccessEntry } from "../../src/analyze/expand.ts";
import type { Metrics } from "../../src/analyze/metrics.ts";
import type { TreeNode } from "../../src/explore/view.ts";
import type { Site } from "../../src/model.ts";
import { endpointDetail, useReport } from "./data.tsx";
import { Cost, LocusName, SiteLink, Tag, endpointPath } from "./parts.tsx";

/** How far the tree opens by itself: calls up to a depth, and background work or not. */
export type TreeOptions = { followDepth: number; background: boolean };

const TreeOptionsContext = createContext<TreeOptions>({ followDepth: 1, background: false });

/**
 * What an endpoint does, step by step. Calls open into the endpoint they reach, fetched when
 * opened; `ancestors` are the endpoints already open above, which a call does not open again.
 */
export function EndpointTree({
  nodes,
  options,
  ancestors,
}: {
  nodes: readonly TreeNode[];
  options: TreeOptions;
  ancestors: readonly string[];
}) {
  return (
    <TreeOptionsContext value={options}>
      {nodes.length === 0 ? (
        <p className="text-sm text-[var(--bo-muted)]">
          Nothing the analysis sees: no calls, transactions, or background work.
        </p>
      ) : (
        <Steps nodes={nodes} depth={0} ancestors={ancestors} />
      )}
    </TreeOptionsContext>
  );
}

function Steps({
  nodes,
  depth,
  ancestors,
}: {
  nodes: readonly TreeNode[];
  depth: number;
  ancestors: readonly string[];
}) {
  return (
    <ul className="flex flex-col">
      {nodes.map((node, index) => (
        // A step's position in its sequence is its identity.
        // oxlint-disable-next-line no-array-index-key
        <li key={index}>
          <Step node={node} depth={depth} ancestors={ancestors} />
        </li>
      ))}
    </ul>
  );
}

function Step({
  node,
  depth,
  ancestors,
}: {
  node: TreeNode;
  depth: number;
  ancestors: readonly string[];
}) {
  switch (node.kind) {
    case "parallel":
      return (
        <Row glyph="∥" label="in parallel" cost={node.cost} site={null} toggle={null}>
          {node.lanes.map((lane, index) => (
            // oxlint-disable-next-line no-array-index-key
            <Lane key={index} label={`lane ${index + 1}`}>
              <Steps nodes={lane} depth={depth} ancestors={ancestors} />
            </Lane>
          ))}
        </Row>
      );
    case "branches": {
      const sometimes = node.optional && node.branches.length === 1;
      return (
        <Row
          glyph="?"
          label={sometimes ? "sometimes" : `one of${node.optional ? " (or nothing)" : ""}`}
          cost={node.cost}
          site={null}
          toggle={null}
        >
          {sometimes ? (
            <Steps nodes={node.branches[0]} depth={depth} ancestors={ancestors} />
          ) : (
            node.branches.map((branch, index) => (
              // oxlint-disable-next-line no-array-index-key
              <Lane key={index} label={`case ${index + 1}`}>
                <Steps nodes={branch} depth={depth} ancestors={ancestors} />
              </Lane>
            ))
          )}
        </Row>
      );
    }
    case "loop":
      return (
        <Row
          glyph="↻"
          label={`for each (${node.mode})`}
          cost={node.cost}
          site={node.site}
          toggle={null}
        >
          <Steps nodes={node.body} depth={depth} ancestors={ancestors} />
        </Row>
      );
    case "hop":
      return <Hop node={node} depth={depth} ancestors={ancestors} />;
    case "background":
      return <Background node={node} depth={depth} ancestors={ancestors} />;
    case "unit-of-work":
      return (
        <Row
          glyph="◆"
          label={
            <>
              unit of work <span className="text-[var(--bo-muted-2)]">in</span>{" "}
              <LocusName id={node.locus} />
            </>
          }
          cost={node.cost}
          site={node.site}
          toggle={null}
        >
          {node.reads.length > 0 ? <Accesses phase="retrieve" entries={node.reads} /> : null}
          {node.writes.length > 0 ? <Accesses phase="mutate" entries={node.writes} /> : null}
          {node.effects.length > 0 ? (
            <Steps nodes={node.effects} depth={depth} ancestors={ancestors} />
          ) : null}
        </Row>
      );
    case "access":
      return (
        <Row
          glyph="·"
          label={<AccessLabel entry={{ access: node.access, repeated: false }} />}
          cost={node.cost}
          site={node.site}
          toggle={null}
        >
          {null}
        </Row>
      );
    case "external":
      return (
        <Row
          glyph="↗"
          label={
            <>
              <span className="font-mono">{node.system}</span>{" "}
              <span className="font-semibold">{node.operation}</span>
            </>
          }
          cost={node.cost}
          site={node.site}
          toggle={null}
        >
          {null}
        </Row>
      );
    case "opaque":
      break;
  }
  return (
    <Row
      glyph="?"
      label={<span className="text-[var(--bo-muted)]">{node.reason}</span>}
      cost={node.cost}
      site={node.site}
      toggle={null}
    >
      {null}
    </Row>
  );
}

function Hop({
  node,
  depth,
  ancestors,
}: {
  node: Extract<TreeNode, { kind: "hop" }>;
  depth: number;
  ancestors: readonly string[];
}) {
  const options = use(TreeOptionsContext);
  const recursive = node.target !== null && ancestors.includes(node.target);
  const followable = node.target !== null && !recursive;
  // A call whose cost is the hop alone has nothing on the critical path to show when opened.
  const [open, setOpen] = useState(
    followable &&
      depth < options.followDepth &&
      (node.cost.hops > 1 || node.cost.phases > 0 || node.cost.unbounded),
  );
  const name = (
    <>
      <LocusName id={node.to} /> <span className="font-semibold">{node.endpoint ?? "?"}</span>
    </>
  );
  return (
    <Row
      glyph="→"
      label={
        <span className="gap-x-space-100 inline-flex flex-wrap items-center">
          {node.target ? (
            <Link to={endpointPath(node.target)} className="hover:underline">
              {name}
            </Link>
          ) : (
            name
          )}
          <Tag tone="muted" title="Channel">
            {node.channel}
          </Tag>
          {node.resolution === "resolved" ? null : (
            <Tag tone="waiting" title="The analysis could not follow this call.">
              {node.resolution}
            </Tag>
          )}
          {recursive ? (
            <Tag tone="muted" title="This endpoint is already open above.">
              recursive
            </Tag>
          ) : null}
        </span>
      }
      cost={node.cost}
      site={node.site}
      toggle={
        followable
          ? {
              open,
              onToggle: () => {
                setOpen(!open);
              },
            }
          : null
      }
    >
      {open && node.target ? (
        <Followed id={node.target} depth={depth + 1} ancestors={[...ancestors, node.target]} />
      ) : null}
    </Row>
  );
}

function Background({
  node,
  depth,
  ancestors,
}: {
  node: Extract<TreeNode, { kind: "background" }>;
  depth: number;
  ancestors: readonly string[];
}) {
  const options = use(TreeOptionsContext);
  const recursive = node.target !== null && ancestors.includes(node.target);
  const hasBody = node.target !== null ? !recursive : node.body.length > 0;
  const [open, setOpen] = useState(
    hasBody && options.background && (node.target === null || depth < options.followDepth),
  );
  const name = (
    <>
      <span className="font-semibold">{node.name}</span>
      {node.to === node.from ? null : (
        <>
          {" "}
          <span className="text-[var(--bo-muted-2)]">in</span> <LocusName id={node.to} />
        </>
      )}
    </>
  );
  return (
    <Row
      glyph="⇢"
      label={
        <span className="gap-x-space-100 inline-flex flex-wrap items-center">
          {node.target ? (
            <Link to={endpointPath(node.target)} className="hover:underline">
              {name}
            </Link>
          ) : (
            name
          )}
          <Tag tone="violet" title="Runs in the background: the caller does not wait for it.">
            {node.channel}
          </Tag>
        </span>
      }
      cost={null}
      site={node.site}
      toggle={
        hasBody
          ? {
              open,
              onToggle: () => {
                setOpen(!open);
              },
            }
          : null
      }
    >
      {open ? (
        node.target ? (
          <Followed id={node.target} depth={depth + 1} ancestors={[...ancestors, node.target]} />
        ) : (
          <Steps nodes={node.body} depth={depth} ancestors={ancestors} />
        )
      ) : null}
    </Row>
  );
}

function Followed({
  id,
  depth,
  ancestors,
}: {
  id: string;
  depth: number;
  ancestors: readonly string[];
}) {
  return (
    <Suspense fallback={<p className="py-space-050 text-xs text-[var(--bo-muted)]">Loading…</p>}>
      <FollowedSteps id={id} depth={depth} ancestors={ancestors} />
    </Suspense>
  );
}

function FollowedSteps({
  id,
  depth,
  ancestors,
}: {
  id: string;
  depth: number;
  ancestors: readonly string[];
}) {
  const report = useReport();
  const detail = use(endpointDetail(report.version, id));
  if (!detail || detail.tree.length === 0) {
    return (
      <p className="py-space-050 text-xs text-[var(--bo-muted)]">Nothing the analysis sees here.</p>
    );
  }
  return <Steps nodes={detail.tree} depth={depth} ancestors={ancestors} />;
}

function Lane({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="py-space-025">
      <p className="text-[10px] tracking-[0.16em] text-[var(--bo-muted-2)] uppercase">{label}</p>
      {children}
    </div>
  );
}

function Accesses({
  phase,
  entries,
}: {
  phase: "retrieve" | "mutate";
  entries: readonly AccessEntry[];
}) {
  return (
    <p className="gap-x-space-150 gap-y-space-025 py-space-050 flex flex-wrap items-baseline text-xs">
      <span className="w-14 shrink-0 text-[var(--bo-muted-2)]">{phase}</span>
      {entries.map((entry, index) => (
        // oxlint-disable-next-line no-array-index-key
        <AccessLabel key={index} entry={entry} />
      ))}
    </p>
  );
}

function AccessLabel({ entry }: { entry: AccessEntry }) {
  const { access, repeated } = entry;
  return (
    <span className="font-mono text-xs">
      <Link
        to={`/stores?store=${encodeURIComponent(access.store)}&entity=${encodeURIComponent(access.entity)}`}
        className="hover:underline"
      >
        {access.store}.<span className="font-semibold">{access.entity}</span>
      </Link>
      {access.operation === "read" && access.index ? (
        <span className="text-[var(--bo-muted-2)]"> via {access.index}</span>
      ) : null}
      {access.operation === "write" ? (
        <span className="text-[var(--bo-muted-2)]"> ({access.method})</span>
      ) : null}
      {repeated ? <span className="text-[var(--bo-waiting)]"> ×n</span> : null}
    </span>
  );
}

function Row({
  glyph,
  label,
  cost,
  site,
  toggle,
  children,
}: {
  glyph: string;
  label: ReactNode;
  cost: Metrics | null;
  site: Site | null;
  toggle: { open: boolean; onToggle: () => void } | null;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="group gap-space-100 py-space-050 flex items-start rounded-[4px] hover:bg-[var(--bo-panel-2)]">
        {toggle ? (
          <button
            type="button"
            onClick={toggle.onToggle}
            aria-expanded={toggle.open}
            aria-label={toggle.open ? "Close" : "Open"}
            className="flex size-5 shrink-0 items-center justify-center rounded-[3px] text-[var(--bo-muted)] hover:bg-[var(--bo-border)] hover:text-[var(--bo-fg)]"
          >
            <Icon
              name="chevron-right"
              className={`size-3.5 transition-transform ${toggle.open ? "rotate-90" : ""}`}
            />
          </button>
        ) : (
          <span className="size-5 shrink-0" />
        )}
        <span className="w-4 shrink-0 text-center font-mono text-sm text-[var(--bo-muted)]">
          {glyph}
        </span>
        <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{label}</span>
        {cost ? <Cost metrics={cost} quiet /> : null}
        {site ? <SiteLink site={site} /> : null}
      </div>
      {children ? (
        // The rule runs down from the middle of the toggle above it, which is 16px wide.
        <div className="ml-space-100 pl-space-150 border-l border-[color:var(--bo-border)]">
          {children}
        </div>
      ) : null}
    </div>
  );
}
