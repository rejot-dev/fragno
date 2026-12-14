import { LeywayMark } from "./leyway-mark";
import { LeywayWordmark } from "./leyway-wordmark";

/**
 * The mark before the wordmark, the one way the two are set together, measured in the wordmark's
 * units (920 from descender to ascender) and laid on a grid one "l" stem (110) square:
 * - The mark's ground is as thick as the stem, so the mark, five grounds tall, is five stems: 550.
 * - It stands on the baseline, so its top is on the grid's fifth line up.
 * - Between it and the "l", 220: two stems. The mark's right side slopes away from the "l" above
 *   its ground, so the white between them averages about 400, nearly three times the white
 *   between the wordmark's letters.
 * Its font size is the wordmark's height, set through `className` along with its color.
 * Decorative: the links around it carry the name.
 */
export function LeywayLockup({ className }: { className: string }) {
  return (
    <span className={`flex items-center gap-[calc(1em*220/920)] ${className}`}>
      {/* Centered in the row, the mark's middle sits where the wordmark centers its "l", 360 above
          the baseline; moved down the 85 that puts its 550 on the baseline instead. */}
      <LeywayMark className="h-[calc(1em*550/920)] w-auto translate-y-[calc(100%*85/550)]" />
      <LeywayWordmark className="h-[1em]" />
    </span>
  );
}
