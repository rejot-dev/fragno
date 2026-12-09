import { SurfacePanel } from "@fragno-private/design-system/layout/surface-panel";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";

import { AiCostTable, type AiCostRow } from "@/components/backoffice/ai-cost-table";
import { ranksWorkflowRuns } from "@/fragno/billing/workflow-allocation";

import type { UsageExplorerView } from "./usage-explorer.server";

type ExplorerPlace = { owner: string; axis: string; path: readonly string[] } | null;

/** The usage page for `period` at `place` in the explorer, or at its roots. */
function explorerPath(period: string, place: ExplorerPlace): string {
  const search = new URLSearchParams({ period });
  if (place !== null) {
    search.set("owner", place.owner);
    search.set("axis", place.axis);
    for (const segment of place.path) {
      search.append("path", segment);
    }
  }
  // The explorer is the page's last panel, so a step through it keeps the reader there.
  return `?${search}#usage-explorer`;
}

/** An owner as people know it: Leyway itself, or an installed app by its ID. */
function ownerLabel(owner: string): string {
  return owner === "backoffice" ? "Leyway" : `App ${owner.slice("app:".length)}`;
}

/**
 * Walks the ledger's allocation trees for a month: every owner's axes, then each node's costliest
 * children, by kind of work. Segments are the identifiers their owner chose, shown as they are.
 */
export function UsageExplorer({ period, view }: { period: string; view: UsageExplorerView }) {
  return (
    <div id="usage-explorer">
      <SurfacePanel caption="Allocated usage" actions={<Trail period={period} view={view} />}>
        <ExplorerBody period={period} view={view} />
      </SurfacePanel>
    </div>
  );
}

function ExplorerBody({ period, view }: { period: string; view: UsageExplorerView }) {
  if (view.kind === "roots") {
    if (view.roots.length === 0) {
      return <Note>Nothing was allocated this month: no app or workflow labelled its usage.</Note>;
    }
    return (
      <AiCostTable
        nameLabel="Owner · axis"
        rows={view.roots.map(({ owner, axis, cost }) => ({
          key: `${owner}/${axis}`,
          name: (
            <ExplorerLink to={explorerPath(period, { owner, axis, path: [] })}>
              {ownerLabel(owner)} · {axis}
            </ExplorerLink>
          ),
          cost,
        }))}
        total={null}
      />
    );
  }
  const { owner, axis, path, node } = view;
  const [{ cost }] = node.periods;
  const [{ cost: own }] = node.own;
  if (cost.total === "0") {
    return <Note>Nothing was allocated here this month.</Note>;
  }
  const rows: AiCostRow[] = node.children.map(({ segment, periods: [child] }) => {
    const place = { owner, axis, path: [...path, segment] };
    return {
      // Children are named by their owner, so summary rows' keys stay apart from theirs.
      key: `child:${segment}`,
      name: ranksWorkflowRuns(place) ? (
        <span title="Its runs are on the Workflows tab of its scope.">{segment}</span>
      ) : (
        <ExplorerLink to={explorerPath(period, place)}>{segment}</ExplorerLink>
      ),
      cost: child.cost,
    };
  });
  if (node.otherChildren.count > 0) {
    rows.push({
      key: "summary:others",
      name: `${node.otherChildren.count} others`,
      cost: node.otherChildren.periods[0].cost,
    });
  }
  if (own.total !== "0") {
    rows.push({ key: "summary:own", name: "Here, in none of these", cost: own });
  }
  return <AiCostTable nameLabel="Child" rows={rows} total={cost} />;
}

/** Where the explorer is, each step back a link. */
function Trail({ period, view }: { period: string; view: UsageExplorerView }) {
  if (view.kind === "roots") {
    return null;
  }
  const { owner, axis, path } = view;
  const steps = [
    { label: "All", place: null },
    { label: `${ownerLabel(owner)} · ${axis}`, place: { owner, axis, path: [] } },
    ...path.map((segment, index) => ({
      label: segment,
      place: { owner, axis, path: path.slice(0, index + 1) },
    })),
  ];
  return (
    <nav
      aria-label="Where in the allocation trees"
      className="flex flex-wrap items-center gap-space-050 text-xs"
    >
      {steps.map((step, index) => {
        // Each step leads to a place of its own, so where it leads names it.
        const to = explorerPath(period, step.place);
        return (
          <Fragment key={to}>
            {index === 0 ? null : <span className="text-[var(--bo-muted-2)]">›</span>}
            {index === steps.length - 1 ? (
              <span className="text-[var(--bo-fg)]">{step.label}</span>
            ) : (
              <ExplorerLink to={to}>{step.label}</ExplorerLink>
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}

function ExplorerLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      preventScrollReset
      className="break-all text-[var(--bo-accent-fg)] hover:underline"
    >
      {children}
    </Link>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="border-t border-[color:var(--bo-border)] px-space-150 py-space-100 text-sm text-[var(--bo-muted)]">
      {children}
    </p>
  );
}
