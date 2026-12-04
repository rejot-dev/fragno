import type { BillingAiCost } from "@fragno-dev/backoffice-api/v0/billing";
import {
  SurfaceTable,
  SurfaceTableRow,
  SurfaceTableTotalRow,
  type SurfaceTableColumn,
} from "@fragno-private/design-system/layout/surface-panel";
import type { ReactNode } from "react";

import { formatNanoUsd } from "@/fragno/billing/nano-usd";

/** A row of what AI cost something, such as a workflow step or a node of an allocation tree. */
export type AiCostRow = { key: string; name: ReactNode; cost: BillingAiCost };

const KIND_COLUMNS = [
  ["agents", "Agents"],
  ["models", "Models"],
  ["workersAi", "Workers AI"],
  ["webSearch", "Web search"],
  ["uncategorized", "Uncategorized"],
] as const satisfies readonly (readonly [keyof BillingAiCost, string])[];

/**
 * What each row cost in AI, in total and by kind of work, with `total` closing the table. Only the
 * kinds some row or the total cost anything in get a column.
 */
export function AiCostTable({
  nameLabel,
  rows,
  total,
}: {
  nameLabel: string;
  rows: readonly AiCostRow[];
  total: BillingAiCost | null;
}) {
  const costs = [...rows.map(({ cost }) => cost), ...(total === null ? [] : [total])];
  const kinds = KIND_COLUMNS.filter(([field]) => costs.some((cost) => cost[field] !== "0"));
  const columns: SurfaceTableColumn[] = [
    { label: nameLabel, align: "start" },
    { label: "Total", align: "end" },
    ...kinds.map(([, label]) => ({ label, align: "end" as const })),
  ];
  const cells = (cost: BillingAiCost) => [
    formatNanoUsd(cost.total),
    ...kinds.map(([field]) => formatNanoUsd(cost[field])),
  ];
  return (
    <SurfaceTable columns={columns}>
      {rows.map((row) => (
        <SurfaceTableRow key={row.key} columns={columns} cells={[row.name, ...cells(row.cost)]} />
      ))}
      {total === null ? null : (
        <SurfaceTableTotalRow columns={columns} cells={["Total", ...cells(total)]} />
      )}
    </SurfaceTable>
  );
}
