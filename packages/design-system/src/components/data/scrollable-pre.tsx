/**
 * Preformatted text, such as code or a raw result, that scrolls instead of growing the page. It
 * sits in an inset well, a step darker than the card around it, so it reads as text to read rather
 * than another raised panel.
 */
export function ScrollablePre({
  children,
  expanded = false,
}: {
  children: string;
  /** Gives the text most of the viewport, for when reading it is the point. */
  expanded?: boolean;
}) {
  return (
    <pre
      className={`${expanded ? "max-h-[70vh] min-h-64" : "max-h-72"} backoffice-scroll max-w-full overflow-auto rounded-[4px] border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-150 py-space-100 font-mono text-xs leading-5 whitespace-pre-wrap text-[var(--bo-fg)]`}
    >
      {children}
    </pre>
  );
}
