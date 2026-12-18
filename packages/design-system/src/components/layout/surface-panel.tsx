import type { ReactNode } from "react";

import {
  stackedTableBodyClassName,
  stackedTableCellClassName,
  stackedTableClassName,
  stackedTableRowClassName,
  stackedTableTitleCellClassName,
  stackedTableValueClassName,
} from "./stacked-table-class-names";
import { Surface } from "./surface";

/**
 * A raised panel of records, such as a scope's connections or an organization's members. Its
 * caption counts or names what the panel holds, with the panel's actions beside it. Content rules
 * itself off from the caption: a SurfaceTable, SurfaceFacts, a SurfacePanelBody, or a flush
 * BackofficeSystemState when there is nothing to list.
 */
export function SurfacePanel({
  caption,
  actions,
  children,
}: {
  caption: string;
  actions: ReactNode | null;
  children: ReactNode;
}) {
  return (
    // --bo-surface tells what sits on the panel, such as an empty state, what color it sits on.
    <Surface
      variant="panel"
      element="section"
      aria-label={caption}
      className="min-w-0 [--bo-surface:var(--bo-selected-bg)]"
    >
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-space-100 px-space-150 py-space-100">
        <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
          {caption}
        </p>
        {actions === null ? null : (
          <div className="flex flex-wrap items-center gap-space-100">{actions}</div>
        )}
      </div>
      {children}
    </Surface>
  );
}

/**
 * A raised panel headed by its title, for pages made of a few panels the reader came for, such as
 * a report or a record's lines. SurfacePanel's quiet caption suits lists among many; here the title
 * reads first, with a short note beside it and the panel's actions at the end.
 */
export function SurfaceSection({
  title,
  meta,
  actions,
  children,
}: {
  title: string;
  meta: string | null;
  actions: ReactNode | null;
  children: ReactNode;
}) {
  return (
    <Surface variant="panel" element="section" aria-label={title} className="min-w-0">
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-space-100 px-space-150 py-space-100">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-space-100 gap-y-space-025">
          <h2 className="text-[15px] font-semibold text-balance text-[var(--bo-fg)]">{title}</h2>
          {meta === null ? null : (
            <p className="text-sm text-[var(--bo-muted)] tabular-nums">{meta}</p>
          )}
        </div>
        {actions === null ? null : (
          <div className="flex flex-wrap items-center gap-space-100">{actions}</div>
        )}
      </div>
      {children}
    </Surface>
  );
}

/**
 * A raised panel without a caption, for a page's one table or form under the page's own heading.
 * Its first part is the panel's top edge, so that part's rule is dropped.
 */
export function SurfaceCard({ children }: { children: ReactNode }) {
  return (
    <Surface variant="panel" element="div" className="min-w-0 [&>:first-child]:border-t-0">
      {children}
    </Surface>
  );
}

/** Free-form panel content, such as a form. */
export function SurfacePanelBody({ children }: { children: ReactNode }) {
  return <div className="border-t border-[color:var(--bo-border)] p-space-150">{children}</div>;
}

/** The panel's records as a RowList, inset to line up with the caption. */
export function SurfacePanelRows({ children }: { children: ReactNode }) {
  return <div className="border-t border-[color:var(--bo-border)] px-space-150">{children}</div>;
}

/** The panel's last row, such as its pagination. */
export function SurfacePanelFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-space-100 border-t border-[color:var(--bo-border)] px-space-150 py-space-100">
      {children}
    </div>
  );
}

export type SurfaceFact = { key: string; label: string; value: ReactNode };

/** A row of labelled facts about what the panel shows, wrapping onto more rows when narrow. */
export function SurfaceFacts({ items }: { items: readonly SurfaceFact[] }) {
  return (
    // The gap shows the border colour between cells; cells grow to fill their row, so a wrapped
    // row never leaves a gap showing it.
    <dl className="flex min-w-0 flex-wrap gap-px border-t border-[color:var(--bo-border)] bg-[var(--bo-border)]">
      {items.map((item) => (
        <div
          key={item.key}
          className="min-w-44 flex-1 bg-[var(--bo-selected-bg)] px-space-150 py-space-100"
        >
          <dt className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
            {item.label}
          </dt>
          <dd className="mt-space-050 text-sm font-semibold break-words text-[var(--bo-fg)]">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export type SurfaceTableColumn = { label: string; align: "start" | "end" };

/**
 * The panel's records as rows of SurfaceTableRow, scrolling sideways instead of widening the page.
 * On phones rows stack into cards instead.
 */
export function SurfaceTable({
  columns,
  children,
}: {
  columns: readonly SurfaceTableColumn[];
  children: ReactNode;
}) {
  return (
    <div className="backoffice-scroll overflow-x-auto border-t border-[color:var(--bo-border)]">
      <table
        className={`min-w-full divide-y divide-[color:var(--bo-border)] text-sm ${stackedTableClassName}`}
      >
        <thead className="bg-[var(--bo-panel-2)] max-sm:hidden">
          <tr className="text-[11px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
            {columns.map((column) => (
              <th
                key={column.label}
                scope="col"
                className={`px-space-150 py-space-100 font-normal whitespace-nowrap ${column.align === "end" ? "text-right" : "text-left"}`}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={`divide-y divide-[color:var(--bo-border)] ${stackedTableBodyClassName}`}>
          {children}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One record of a SurfaceTable. Each cell fills the column at its position, aligned as the column
 * is; end-aligned columns hold figures, so they also get tabular numerals.
 */
export function SurfaceTableRow({
  columns,
  cells,
}: {
  columns: readonly SurfaceTableColumn[];
  cells: readonly ReactNode[];
}) {
  return (
    <tr
      className={`text-[var(--bo-muted)] hover:bg-[var(--bo-panel-2)] ${stackedTableRowClassName} max-sm:px-space-150 max-sm:py-space-100`}
    >
      {cells.map((cell, index) => (
        <SurfaceTableCell
          // Cells are positional, so their index is their identity.
          // oxlint-disable-next-line no-array-index-key
          key={index}
          column={columns[index]}
          first={index === 0}
          className="px-space-150 py-space-100"
        >
          {cell}
        </SurfaceTableCell>
      ))}
    </tr>
  );
}

/**
 * A row heading the rows after it, such as an entry above its lines or a group of accounts; it
 * spans every column of its SurfaceTable.
 */
export function SurfaceTableGroupRow({
  columns,
  children,
}: {
  columns: readonly SurfaceTableColumn[];
  children: ReactNode;
}) {
  return (
    <tr className="bg-[var(--bo-panel-2)] max-sm:block">
      <td
        colSpan={columns.length}
        className="px-space-150 py-space-100 text-[var(--bo-fg)] max-sm:block"
      >
        {children}
      </td>
    </tr>
  );
}

/** The SurfaceTable's closing row of totals, set off from the rows it adds up. */
export function SurfaceTableTotalRow({
  columns,
  cells,
}: {
  columns: readonly SurfaceTableColumn[];
  cells: readonly ReactNode[];
}) {
  return (
    <tr
      className={`border-t border-[color:color-mix(in_srgb,var(--bo-fg)_22%,transparent)] font-semibold text-[var(--bo-fg)] ${stackedTableRowClassName} max-sm:px-space-150 max-sm:py-space-100`}
    >
      {cells.map((cell, index) => (
        <SurfaceTableCell
          // Cells are positional, so their index is their identity.
          // oxlint-disable-next-line no-array-index-key
          key={index}
          column={columns[index]}
          first={index === 0}
          className="px-space-150 py-space-100"
        >
          {cell}
        </SurfaceTableCell>
      ))}
    </tr>
  );
}

// End-aligned columns hold figures, so they also get tabular numerals. Stacked on phones, the first
// cell titles the card and the others carry their column's label.
function SurfaceTableCell({
  column,
  first,
  className,
  children,
}: {
  column: SurfaceTableColumn | undefined;
  first: boolean;
  className: string;
  children: ReactNode;
}) {
  const align = column?.align ?? "start";
  return (
    <td
      data-label={first ? undefined : column?.label}
      className={`${className} ${align === "end" ? "text-right tabular-nums" : ""} ${first ? `${stackedTableTitleCellClassName} max-sm:text-[var(--bo-fg)]` : stackedTableCellClassName}`}
    >
      {first ? children : <div className={stackedTableValueClassName}>{children}</div>}
    </td>
  );
}
