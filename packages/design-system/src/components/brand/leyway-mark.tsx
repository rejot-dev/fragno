import { useId } from "react";

// The mark's planes. Only the peaks and the ground's bottom corners are rounded: the corners where
// the mountains meet the ground stay sharp, so their flanks run straight into it. The back mountain
// is drawn whole; the front one covers its left flank.
const BACK = "M236 94.2Q250 70 264 94.2L360 260L140 260Z";
const FRONT = "M117.5 25Q130 0 144 24.3L280 260L0 260Z";
// The ground is 61.92 thick, so the mark is exactly five grounds tall from the top of the front
// peak's rounding (12.32, where its curve tops out) to the ground's bottom (321.92); the viewBox
// spans just that. Its ends carry on the outer flanks, the front one's left and the back one's
// right, so the mountains run down into it.
const GROUND =
  "M0 260L360 260L381.75 297.67Q395.75 321.92 367.75 321.92L-2.96 321.92Q-30.96 321.92 -18.44 296.88Z";

/**
 * The Leyway mark: a broad pink mountain in front of a smaller yellow one, each a single flat
 * plane, standing on a line of ground. The pink one covers the yellow one's left flank and casts
 * a soft shadow on it, so the two stand one behind the other. Its colors are its own, the same on
 * light and dark surfaces: the ground is violet, opposite the yellow and beside the pink.
 * Set before the wordmark by LeywayLockup. `className` sets its height.
 * A watermark can recolor it by setting --leyway-mark-back, --leyway-mark-front, and
 * --leyway-mark-ground; a gray filter would not do, since the pink and the violet gray alike.
 * The shadow is translucent black, so it darkens whatever color the back mountain takes.
 * Decorative: the links around it carry the name.
 */
export function LeywayMark({ className }: { className: string }) {
  // Several marks share a page, so each needs its own clip and filter ids.
  const id = useId();
  return (
    <svg
      viewBox="-30.96 12.32 426.71 309.6"
      aria-hidden="true"
      className={`block shrink-0 ${className}`}
    >
      <defs>
        <clipPath id={`${id}back`}>
          <path d={BACK} />
        </clipPath>
        <filter id={`${id}blur`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="10" />
        </filter>
      </defs>
      <path d={BACK} fill="var(--leyway-mark-back,#ffd60a)" />
      {/* The front mountain's shadow, cast down and to the right, kept to the back one. */}
      <g clipPath={`url(#${id}back)`}>
        <path
          d={FRONT}
          transform="translate(8 6)"
          fill="#000"
          fillOpacity={0.28}
          filter={`url(#${id}blur)`}
        />
      </g>
      <path d={GROUND} fill="var(--leyway-mark-ground,#7a3cff)" />
      <path d={FRONT} fill="var(--leyway-mark-front,#ff2d87)" />
    </svg>
  );
}
