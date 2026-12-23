/**
 * attention marks something that needs a person, such as an integration that is not ready or an
 * agent that was stopped; active marks work happening now, such as an agent answering.
 */
export type CornerMarkKind = "attention" | "active";

/**
 * A filled mark centred on the top-right corner of the icon it sits on, which must be positioned.
 * It only draws; the caller names the state for screen readers, beside the name it marks.
 */
export function CornerMark({ kind }: { kind: CornerMarkKind }) {
  return kind === "attention" ? (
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
  ) : (
    // A filled circle with a typing indicator cut out of it, like the attention triangle with its
    // exclamation mark: the dots fade in turn while the agent answers. Grey, so work in
    // progress stays quiet beside the amber that asks for a person, and a little larger than the
    // triangle so its dots still read.
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="absolute -top-2.5 -right-2.5 size-5 text-[var(--bo-muted-2)]"
    >
      <circle cx="12" cy="12" r="11" fill="currentColor" />
      {TYPING_DOTS.map((dot) => (
        <circle
          key={dot.cx}
          cx={dot.cx}
          cy="12"
          r="2"
          fill="var(--bo-selected-bg)"
          className="motion-safe:animate-pulse"
          style={{ animationDelay: dot.delay }}
        />
      ))}
    </svg>
  );
}

const TYPING_DOTS = [
  { cx: 6.5, delay: "0ms" },
  { cx: 12, delay: "300ms" },
  { cx: 17.5, delay: "600ms" },
] as const;
