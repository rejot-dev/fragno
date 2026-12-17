import { Link } from "react-router";

import { cn } from "../../cn";

export type SegmentedNavOption = { id: string; label: string; to: string; current: boolean };

/**
 * Switches between views of one place, each at its own URL, such as a Marketplace's public and
 * organization catalogs. It sits in the page rather than in the tab row, so a section keeps a
 * single tab, and a page below it a single path back.
 */
export function SegmentedNav({
  label,
  options,
}: {
  /** Names what the options switch, e.g. "Catalog". */
  label: string;
  options: readonly SegmentedNavOption[];
}) {
  return (
    <nav aria-label={label} className="flex">
      <div className="inline-flex rounded-[4px] border border-[color:var(--bo-border)] p-space-025">
        {options.map((option) => (
          <Link
            key={option.id}
            to={option.to}
            aria-current={option.current ? "page" : undefined}
            className={cn(
              "rounded-[3px] border px-space-150 py-space-050 text-xs font-semibold whitespace-nowrap transition-[border-color,background-color,color] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none",
              option.current
                ? "border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]"
                : "border-transparent text-[var(--bo-muted)] hover:text-[var(--bo-fg)]",
            )}
          >
            {option.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
