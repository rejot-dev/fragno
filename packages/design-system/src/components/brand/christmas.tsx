// Christmas decorations come off when Boxing Day ends in Amsterdam.
const CHRISTMAS_ENDS_AT = Date.parse("2026-12-27T00:00:00+01:00");

/** Whether `now` falls in the Christmas season, when the brand wears its decorations. */
export function isChristmas(now: number) {
  return now < CHRISTMAS_ENDS_AT;
}

/**
 * A Christmas hat with a folded tip: a low crown rising toward its tip, in a raspberry red that
 * leans toward the agent face's pink, on a white brim with a scalloped edge, its tip folding over
 * the brim on the right and hanging down in front, a white pompom at its end. The brim spans 100 of
 * the drawing's 106 units, so a wearer 100/106 of the hat's width has it edge to edge, and the tip
 * falls over the wearer's top right. Decorative: screen readers skip it and it never takes a click.
 * The wearer sizes and places it through `className`.
 */
export function FoldedHat({ className }: { className: string }) {
  // The brim spans 0 to 100; the tip and pompom hang past its right end, to 104, so the drawing is
  // 106 wide rather than clipping them or relying on overflow, which not every page lets through.
  return (
    <svg aria-hidden="true" viewBox="0 0 106 64" className={`pointer-events-none ${className}`}>
      <path d="M1 24 C3 14 28 5 62 2.5 C84 1 99 9 99 24 Z" fill="#e0245a" />
      {/* A fold in the felt, a soft crease sweeping toward the tip. */}
      <path d="M30 24 C33 16 42 9.5 54 5 C46 10 40 16.5 37 24 Z" fill="#b0163f" opacity="0.55" />
      <path
        d="M0 22 H100 V31 Q90 40 80 31 Q70 40 60 31 Q50 40 40 31 Q30 40 20 31 Q10 40 0 31 Z"
        fill="#f7f4ee"
      />
      {/* The tip, drawn after the brim so it hangs in front of it, shaded on its inner side. */}
      <g className="bo-hat-tip-straight">
        <path
          d="M60 2.6 C84 0.5 101 8 101 24 C101 32 99.5 38.5 97 44 C95.5 36 92 28.5 86.5 22 C80 14 71 8 60 2.6 Z"
          fill="#e0245a"
        />
        <path
          d="M97 44 C95.5 36 92 28.5 86.5 22 C80 14 71 8 60 2.6 C72 4.5 81 9.5 87.5 16.5 C93.5 23.5 96.5 33 97 44 Z"
          fill="#b0163f"
        />
        <circle cx="96" cy="45" r="8" fill="#f7f4ee" />
      </g>
      {/* On a round wearer (components.css) the tip droops along the wearer's side instead of
          straight down, and lower, so its pompom rests on the side clear of the eyes. */}
      <g className="bo-hat-tip-curved">
        <path
          d="M60 2.6 C84 0.5 97 10 99 24 C101 33 101.5 41 100 47 C98 39 93.5 31 87 24 C80 16 71 8.5 60 2.6 Z"
          fill="#e0245a"
        />
        <path
          d="M100 47 C98 39 93.5 31 87 24 C80 16 71 8.5 60 2.6 C72 4.5 81 10 88 17.5 C94 24.5 98 35 100 47 Z"
          fill="#b0163f"
        />
        <circle cx="98.5" cy="50" r="7.5" fill="#f7f4ee" />
      </g>
    </svg>
  );
}
