import type { BillingAiCost } from "@leyway/api/v0/billing";
import {
  SurfacePanelBody,
  SurfaceSection,
  SurfaceTable,
  SurfaceTableRow,
  SurfaceTableTotalRow,
  type SurfaceTableColumn,
} from "@leyway/design-system/layout/surface-panel";
import type { ReactNode } from "react";
import { Form, Link } from "react-router";

import { formatAiCost, formatTranscriptionCost } from "./cost";
import type { UsageView } from "./work.server";

/**
 * A cost column: one kind of work, what was charged before kinds, or the total, in dollars; and
 * after them transcription, which Reson8 prices in euros, so it is no part of the total.
 */
type CostColumn = keyof BillingAiCost;

const COST_COLUMN_LABELS: Record<CostColumn, string> = {
  agents: "Agents' turns",
  models: "Model calls",
  workersAi: "Workers AI",
  webSearch: "Web search",
  uncategorized: "Not categorized",
  total: "Total",
  transcription: "Transcription",
};

const COST_COLUMNS = Object.keys(COST_COLUMN_LABELS) as CostColumn[];

function costOf(cost: BillingAiCost, column: CostColumn): string {
  return column === "transcription"
    ? formatTranscriptionCost(cost.transcription.nanoEur)
    : formatAiCost(cost[column]);
}

/** The columns that cost anything here, in order, and the total always. */
function costColumns(costs: readonly BillingAiCost[]): CostColumn[] {
  return COST_COLUMNS.filter(
    (column) =>
      column === "total" ||
      costs.some((cost) =>
        column === "transcription" ? cost.transcription.nanoEur !== "0" : cost[column] !== "0",
      ),
  );
}

function costCells(costs: BillingAiCost, columns: readonly CostColumn[]): ReactNode[] {
  return columns.map((column) => (
    <span key={column} className="tabular-nums">
      {costOf(costs, column)}
    </span>
  ));
}

/**
 * One level of a ledger's usage in a month: a row per client, administration, or piece of work,
 * with what each kind of work cost; and the level's cost month by month, each month opening it.
 */
export function UsageLevelView({
  view,
  rowsTitle,
  nameLabel,
  month,
  monthPath,
}: {
  view: UsageView;
  rowsTitle: string;
  nameLabel: string;
  month: string;
  monthPath: (month: string) => string;
}) {
  if (view.status === "unavailable") {
    return (
      <SurfaceSection title={rowsTitle} meta={null} actions={null}>
        <SurfacePanelBody>
          <p className="text-sm text-[var(--bo-muted)]">
            Leyway could not say what this cost. Try again in a moment.
          </p>
        </SurfacePanelBody>
      </SurfaceSection>
    );
  }
  const monthTotal = view.months.find((row) => row.month === month)!;
  const costs = [...view.rows, ...(view.rest ? [view.rest] : []), ...view.months];
  const columns = costColumns(costs);
  const showKind = [...view.rows, ...(view.rest ? [view.rest] : [])].some(
    ({ kind }) => kind !== null,
  );
  const rowColumns: SurfaceTableColumn[] = [
    ...(showKind ? [{ label: "Work", align: "start" as const }] : []),
    { label: nameLabel, align: "start" },
    ...columns.map((column) => ({ label: COST_COLUMN_LABELS[column], align: "end" as const })),
  ];
  const lead = (kind: ReactNode, name: ReactNode) => (showKind ? [kind, name] : [name]);
  const monthColumns: SurfaceTableColumn[] = [
    { label: "Month", align: "start" },
    ...columns.map((column) => ({ label: COST_COLUMN_LABELS[column], align: "end" as const })),
  ];
  return (
    <>
      <SurfaceSection title={rowsTitle} meta={`${month} (UTC)`} actions={null}>
        {view.rows.length === 0 ? (
          <SurfacePanelBody>
            <p className="text-sm text-[var(--bo-muted)]">Nothing yet.</p>
          </SurfacePanelBody>
        ) : (
          <SurfaceTable columns={rowColumns}>
            {view.rows.map((row) => (
              <SurfaceTableRow
                key={row.key}
                columns={rowColumns}
                cells={[
                  ...lead(
                    <span key="kind" className="text-[var(--bo-muted)]">
                      {row.kind}
                    </span>,
                    row.path === null ? (
                      <span key="name">{row.label}</span>
                    ) : (
                      <Link
                        key="name"
                        to={row.path}
                        className="text-[var(--bo-fg)] hover:underline"
                      >
                        {row.label}
                      </Link>
                    ),
                  ),
                  ...costCells(row, columns),
                ]}
              />
            ))}
            {view.rest === null ? null : (
              <SurfaceTableRow
                columns={rowColumns}
                cells={[
                  ...lead(
                    <span key="kind" className="text-[var(--bo-muted)]">
                      {view.rest.kind}
                    </span>,
                    <span key="name" className="text-[var(--bo-muted)]">
                      {view.rest.label}
                    </span>,
                  ),
                  ...costCells(view.rest, columns),
                ]}
              />
            )}
            <SurfaceTableTotalRow
              columns={rowColumns}
              cells={[...lead("", "Total"), ...costCells(monthTotal, columns)]}
            />
          </SurfaceTable>
        )}
      </SurfaceSection>
      <SurfaceSection title="By month" meta={null} actions={null}>
        <SurfaceTable columns={monthColumns}>
          {[...view.months].reverse().map((row) => (
            <SurfaceTableRow
              key={row.month}
              columns={monthColumns}
              cells={[
                <Link
                  key="month"
                  to={monthPath(row.month)}
                  className="text-[var(--bo-fg)] tabular-nums hover:underline"
                >
                  {row.month}
                </Link>,
                ...costCells(row, columns),
              ]}
            />
          ))}
        </SurfaceTable>
      </SurfaceSection>
    </>
  );
}

/** Picks the UTC month a usage page shows. */
export function MonthPicker({ month }: { month: string }) {
  return (
    <Form method="get" className="flex items-center gap-space-100">
      <label className="text-sm text-[var(--bo-muted)]" htmlFor="month">
        Month
      </label>
      {/* Keyed by the month shown, so following a month's link resets what was typed. */}
      <input
        key={month}
        id="month"
        name="month"
        type="month"
        defaultValue={month}
        className="rounded border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-050 text-sm"
      />
      <button type="submit" className="text-sm text-[var(--bo-accent-fg)] hover:underline">
        Show
      </button>
    </Form>
  );
}
