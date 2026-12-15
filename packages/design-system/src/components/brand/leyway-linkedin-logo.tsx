import { LeywayMark } from "./leyway-mark";

/**
 * The two grounds the logo comes on. dark is the landing page hero's violet and grain, as the
 * LinkedIn cover's lower half has it, since LinkedIn sets the logo over the cover's bottom left: the
 * sky's gradient from its second color to its foot, so the two meet in the same violet. It leaves
 * out the glow of the coming sunrise, which in a small square reads as a gloss. Its colors are the
 * hero's registered properties, which hold the sky's first colors anywhere they are not animated.
 * light is a soft lavender, a pale echo of the same violet, brightest behind the mark, where the
 * mark's violet ground stands out most.
 */
const TONES = {
  dark: {
    ground:
      "bg-[linear-gradient(to_bottom,var(--landing-hero-dawn-upper),var(--landing-hero-dawn-lower)_50%,var(--landing-hero-dawn-foot))]",
    // The mark pressed into the sky: a faint light edge below and a soft shade around it.
    mark: "[filter:drop-shadow(0_1px_0_rgb(255_255_255/0.25))_drop-shadow(0_-1px_1.5px_rgb(10_5_40/0.35))_drop-shadow(0_8px_18px_rgb(10_5_40/0.35))]",
  },
  light: {
    ground: "bg-[radial-gradient(circle_at_50%_48%,#f7f3ff_0%,#f1eaff_38%,#e2d6ff_100%)]",
    // The mark pressed into the lavender: a light edge below and a soft shade above.
    mark: "[filter:drop-shadow(0_1.5px_0_rgb(255_255_255/0.95))_drop-shadow(0_-1px_1.5px_rgb(17_24_39/0.18))_drop-shadow(0_6px_14px_rgb(17_24_39/0.08))]",
  },
} as const;

/**
 * The LinkedIn company page's logo, at LinkedIn's 300 × 300: the mark in its own colors on a dark or
 * light violet, under the hero's grain. LinkedIn rounds the corners, so the mark fills about two
 * thirds of the square, with room left at the corners.
 */
export function LeywayLinkedInLogo({ tone }: { tone: keyof typeof TONES }) {
  const look = TONES[tone];
  return (
    <div className="relative flex size-[300px] shrink-0 items-center justify-center overflow-hidden bg-[var(--bo-charcoal)]">
      <div aria-hidden="true" className="landing-film-mono">
        <div className={`absolute inset-0 ${look.ground}`} />
      </div>
      <LeywayMark className={`relative w-[196px] ${look.mark}`} />
    </div>
  );
}
