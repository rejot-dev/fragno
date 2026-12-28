import { useId } from "react";

/**
 * An article's mark: a disc in the text color with an article's lines cut out of it, drawn like Y
 * Combinator's disc with its Y. The landing page's pill for the newest post and the blog's cards
 * share it, so the two read as the same thing.
 */
export function BlogArticleMark({ className }: { className: string }) {
  // A page may show several, and each needs a cutout of its own to point at.
  const cutout = useId();
  return (
    <svg aria-hidden="true" viewBox="0 0 14 14" className={className}>
      <mask id={cutout}>
        <rect width="14" height="14" fill="#ffffff" />
        <path
          d="M4.25 4.75h5.5M4.25 7h5.5M4.25 9.25h3.25"
          fill="none"
          stroke="#000000"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </mask>
      <circle cx="7" cy="7" r="7" fill="currentColor" mask={`url(#${cutout})`} />
    </svg>
  );
}
