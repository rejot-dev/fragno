import { Icon } from "@fragno-private/design-system/icon";

import type { SourceRange } from "@fragno-dev/workflow-visualizer-tokens";

export function SourceLocationButton({
  source,
  onSelect,
}: {
  source: SourceRange;
  onSelect?: (source: SourceRange) => void;
}) {
  if (!onSelect) {
    return null;
  }

  const label = sourceLocationLabel(source);
  return (
    <button
      type="button"
      title={`Show ${source.path}:${source.start.line}:${source.start.column + 1}`}
      onClick={() => {
        onSelect(source);
      }}
      className="flex items-center gap-space-050 border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-050 py-space-050 font-mono text-[9px] text-[var(--bo-muted-2)] tabular-nums transition-colors hover:border-[color:var(--bo-border-strong)] hover:text-[var(--bo-fg)]"
    >
      <Icon name="crosshair" className="h-3 w-3" />
      {label}
    </button>
  );
}

function sourceLocationLabel(source: SourceRange): string {
  return source.start.line === source.end.line
    ? `L${source.start.line}:${source.start.column + 1}`
    : `L${source.start.line}–${source.end.line}`;
}
