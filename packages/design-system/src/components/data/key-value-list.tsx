export type KeyValueItem = {
  key: string;
  label: string;
  value: string;
};

/**
 * Compact label-value facts, such as an environment and its region: each a row with its label
 * beside its value, ruled off from the next. It draws no box of its own, so it sits flat inside
 * whatever holds it, such as a section of an agent's reply.
 */
export function KeyValueList({
  columns,
  items,
}: {
  columns: 1 | 2;
  items: readonly KeyValueItem[];
}) {
  return (
    // Labels take up to 12rem, so a wide reply keeps each value near its label.
    // Each row's rule hangs 1px below it; the list clips the last rule of each column, so rules
    // only ever separate rows, however the columns fill.
    <dl
      className={`grid min-w-0 gap-x-space-400 overflow-hidden ${columns === 2 ? "sm:grid-cols-2" : "grid-cols-1"}`}
    >
      {items.map((item) => (
        <div
          key={item.key}
          className="-mb-px grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-space-200 border-b border-[color:var(--bo-border)] py-space-100 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]"
        >
          <dt className="text-xs leading-5 text-[var(--bo-muted)]">{item.label}</dt>
          <dd className="text-xs leading-5 break-words text-[var(--bo-fg)]">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
