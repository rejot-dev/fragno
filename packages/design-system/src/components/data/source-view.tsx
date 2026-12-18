/**
 * A whole read-only source file with line numbers. Its container scrolls; long lines wrap under
 * their own number instead of scrolling sideways. A hairline sets the numbers apart from the code,
 * and the line under the pointer is tinted, so a number is easy to match to its line.
 */
export function SourceView({ source, label }: { source: string; label: string }) {
  // A final newline ends the last line rather than starting an empty one.
  const lines = source.replace(/\r?\n$/u, "").split(/\r?\n/u);
  const gutterWidth = `${String(lines.length).length}ch`;

  return (
    <pre aria-label={label} className="font-mono text-[12px] leading-6 text-[var(--bo-fg)]">
      <code>
        {lines.map((line, index) => (
          <span
            key={index}
            className="grid gap-space-150 hover:bg-[var(--bo-panel-2)]"
            // The gutter holds the numbers and the padding before its rule.
            style={{
              gridTemplateColumns: `calc(${gutterWidth} + var(--spacing-space-150)) minmax(0,1fr)`,
            }}
          >
            {/* Unselectable, so copying the source never copies line numbers. */}
            <span
              aria-hidden
              className="border-r border-[color:var(--bo-border)] pr-space-150 text-right text-[color-mix(in_srgb,var(--bo-muted-2)_70%,transparent)] tabular-nums select-none"
            >
              {index + 1}
            </span>
            <span className="[overflow-wrap:anywhere] whitespace-pre-wrap">{line}</span>
          </span>
        ))}
      </code>
    </pre>
  );
}
