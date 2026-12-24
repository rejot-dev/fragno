/**
 * An amber warning triangle centred on the top-right corner of the icon it sits on, which must be
 * positioned: it marks something that needs a person, such as an integration that is not ready or
 * an agent that was stopped. It only draws; the caller names the state for screen readers, beside
 * the name it marks.
 */
export function CornerMark() {
  return (
    // Feather's triangle is outline only, and filling it would hide its exclamation mark, so it is
    // drawn here; the mark is cut out in the card's surface colour.
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="absolute -top-2 -right-2 size-4 text-amber-500"
    >
      <path
        d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      <path
        d="M12 9v4M12 17h.01"
        stroke="var(--bo-selected-bg)"
        strokeWidth={2.25}
        strokeLinecap="round"
      />
    </svg>
  );
}
