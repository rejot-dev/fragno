import { useEffect, useState } from "react";

export default { title: "Foundations/Spacing" };

// The token names; their values live in theme.css alone and are read back from the page, so this
// page shows what the stylesheet says at the current screen width.
const SCALE = [
  "space-025",
  "space-050",
  "space-100",
  "space-150",
  "space-200",
  "space-300",
  "space-400",
  "space-500",
  "space-600",
  "space-800",
  "space-1200",
  "space-1600",
] as const;

const LAYOUT = [
  { name: "page", use: "The content column's inline padding: header, sections, footer." },
  { name: "section", use: "Between a page's sections, and a band's padding above and below." },
  { name: "heading", use: "Between a section's heading and the content it introduces." },
  { name: "stack", use: "Between a heading and the text under it." },
  { name: "cards", use: "Between the cards or columns of a section's grid." },
  { name: "card", use: "Inside a card, from its edge to its content." },
  { name: "pane", use: "An app page's padding, which its tab header's row shares." },
] as const;

export function Scale() {
  return (
    <TokenTable
      caption="Fixed steps on an 8px base, named for their multiple of it. Use as p-space-200, gap-space-300, mt-space-1200."
      rows={SCALE.map((name) => ({ name, use: null }))}
    />
  );
}

export function LayoutTokens() {
  return (
    <TokenTable
      caption="What a space is for. Each is a step of the scale that grows at sm and lg; resize the window to see it change. Use as px-page, pt-section, mt-heading, gap-cards, p-card."
      rows={LAYOUT}
    />
  );
}

function TokenTable({
  caption,
  rows,
}: {
  caption: string;
  rows: readonly { name: string; use: string | null }[];
}) {
  const values = useComputedSpacing(rows.map((row) => row.name));
  return (
    <div className="flex max-w-3xl flex-col gap-space-300 p-space-300">
      <p className="text-sm text-[var(--bo-muted)]">{caption}</p>
      <ul className="flex flex-col gap-space-200">
        {rows.map((row) => (
          <li key={row.name} className="grid grid-cols-[8rem_4rem_1fr] items-center gap-space-200">
            <code className="font-mono text-xs">{row.name}</code>
            <span className="font-mono text-xs text-[var(--bo-muted)] tabular-nums">
              {values[row.name] ?? ""}
            </span>
            <div className="flex flex-col gap-space-050">
              <div
                className="h-space-200 bg-[var(--bo-accent)]"
                style={{ width: `var(--spacing-${row.name})` }}
              />
              {row.use === null ? null : (
                <span className="text-xs text-[var(--bo-muted)]">{row.use}</span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Each token's resolved width in px, measured again whenever the window resizes. */
function useComputedSpacing(names: readonly string[]) {
  // A fresh array every render, so the effect keys on the names themselves.
  const key = names.join(" ");
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    function measure() {
      const probe = document.createElement("div");
      document.body.append(probe);
      const next: Record<string, string> = {};
      for (const name of key.split(" ")) {
        probe.style.width = `var(--spacing-${name})`;
        next[name] = `${probe.getBoundingClientRect().width}px`;
      }
      probe.remove();
      setValues(next);
    }
    measure();
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
    };
  }, [key]);
  return values;
}
