import { Surface } from "../layout/surface";

export type DataTableColumn = {
  key: string;
  label: string;
  /** End-aligned columns hold figures, so they also get tabular numerals. */
  align: "start" | "end";
};

/**
 * Text-only rows on a raised panel, scrolling sideways instead of widening the page. The caption
 * and headings are sentence case, like the code block's, and quieter than the values below them.
 */
export function DataTable({
  caption,
  columns,
  rows,
  totalRowCount = rows.length,
}: {
  caption: string;
  columns: readonly DataTableColumn[];
  /** Cells by column key; a missing key renders an empty cell. */
  rows: readonly Readonly<Record<string, string>>[];
  /** When the rows are the first of a larger set, the size of that set. */
  totalRowCount?: number;
}) {
  return (
    <Surface variant="panel" element="div" className="min-w-0 overflow-hidden">
      <div className="backoffice-scroll max-w-full overflow-x-auto">
        <table className="min-w-full border-collapse text-left text-xs">
          <caption className="border-b border-[color:var(--bo-border)] px-space-150 py-space-100 text-left text-xs font-semibold text-[var(--bo-fg)]">
            {caption}
          </caption>
          <thead className="bg-[var(--bo-panel-2)]">
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={`border-b border-[color:var(--bo-border)] px-space-150 py-space-100 font-medium whitespace-nowrap text-[var(--bo-muted-2)] ${column.align === "end" ? "text-right" : "text-left"}`}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[color:var(--bo-border)]">
            {rows.map((row, rowIndex) => (
              // Rows have no identity of their own; their position is it.
              // oxlint-disable-next-line no-array-index-key
              <tr key={rowIndex} className="hover:bg-[var(--bo-panel-2)]">
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={`max-w-80 px-space-150 py-space-100 align-top break-words text-[var(--bo-fg)] ${column.align === "end" ? "text-right tabular-nums" : "text-left"}`}
                  >
                    {row[column.key] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {totalRowCount > rows.length ? (
        <p
          role="status"
          className="border-t border-[color:var(--bo-border)] px-space-150 py-space-100 text-xs text-[var(--bo-muted-2)]"
        >
          Showing the first {rows.length} of {totalRowCount} rows.
        </p>
      ) : null}
    </Surface>
  );
}
