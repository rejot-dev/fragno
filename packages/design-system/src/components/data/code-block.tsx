import { Surface } from "../layout/surface";

/** Read-only source or diagnostic text that scrolls in place, with an optional caption. */
export function CodeBlock({
  code,
  label,
  language,
}: {
  code: string;
  label?: string;
  language?: string;
}) {
  return (
    <Surface variant="panel" element="figure" className="min-w-0">
      {label || language ? (
        // Sentence-case semibold like the buttons and navigation items; the language is a token,
        // so it stays in the code's own face.
        <figcaption className="flex items-center justify-between gap-space-100 border-b border-[color:var(--bo-border)] px-space-100 py-space-100 text-xs">
          <span className="font-semibold text-[var(--bo-fg)]">{label ?? "Code"}</span>
          {language ? (
            <span className="font-mono text-[11px] text-[var(--bo-muted-2)]">{language}</span>
          ) : null}
        </figcaption>
      ) : null}
      <pre
        aria-label={label ?? "Code"}
        className="backoffice-scroll max-h-96 overflow-auto p-space-100 font-mono text-[11px] leading-5 whitespace-pre text-[var(--bo-fg)]"
      >
        <code>{code}</code>
      </pre>
    </Surface>
  );
}
