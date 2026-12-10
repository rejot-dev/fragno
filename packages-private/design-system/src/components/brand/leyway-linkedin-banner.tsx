import { Icon } from "../icon";
import { LandingHeroDawn, LandingHeroRange } from "../landing/hero-range";
import { AgentFace } from "./agent-face";
import { LeywayLockup } from "./leyway-lockup";

/**
 * The two LinkedIn covers, laid out at LinkedIn's display sizes and exported at twice them (a device
 * scale factor of 2): 2256 × 382 for the company page, above LinkedIn's 1512 × 256 minimum, and
 * 3168 × 792 for the profile. The chat input stands level, centered in the space
 * right of what LinkedIn lays over the cover's bottom left, and the logo sits in the bottom right
 * corner.
 * - company: 1128 × 191. The page's logo covers about 34 to 214 across, so the input centers on
 *   671, the middle of the rest.
 * - profile: 1584 × 396. The profile picture covers about the left quarter; the input centers on 880,
 *   a little left of the middle of the rest, so it sits nearer the picture than the far edge, and
 *   the input and logo are drawn larger to suit the taller cover.
 * The range centers on its box as on the hero; each box overhangs the cover's left edge by what
 * brings the highest peak in behind the input.
 */
const PAGES = {
  company: {
    cover: "h-[191px] w-[1128px]",
    // At half size, sunk below the edge so the highest summit stays clear of the top.
    range: "bottom-[-56px] left-[-166px] w-[2588px] scale-50",
    input: "left-[671px]",
    logo: "right-space-300 bottom-space-200 text-[24px]",
  },
  profile: {
    cover: "h-[396px] w-[1584px]",
    range: "bottom-[-48px] left-[-394px] w-[2638px] scale-75",
    input: "left-[880px] scale-[1.35]",
    logo: "right-space-500 bottom-space-400 text-[36px]",
  },
} as const;

/**
 * A LinkedIn cover: the landing page's hero in a band. The hero's dawn sky and grain, its mountains
 * along the foot with the line over their summits, the agent's new year's invitation in a chat input,
 * and the logo in the bottom right corner in white. It is a still image, so the sky, the drift, the flash on the
 * line and the face hold still.
 */
export function LeywayLinkedInBanner({ page }: { page: keyof typeof PAGES }) {
  const layout = PAGES[page];
  return (
    <div
      data-landing-dark
      data-landing-still
      className={`relative shrink-0 overflow-hidden bg-[var(--bo-charcoal)] font-sans text-white ${layout.cover}`}
    >
      <div aria-hidden="true" className="landing-film-mono">
        <LandingHeroDawn />
        <div className={`absolute h-[480px] origin-bottom-left overflow-hidden ${layout.range}`}>
          <LandingHeroRange />
        </div>
      </div>
      {/* A chat input mid-thought: the face, a caret before the agent's line, and the send button.
          It is as wide as its line, with room before the button, as an input is wider than what
          is typed in it. */}
      <div
        className={`absolute top-1/2 flex w-max -translate-1/2 items-center gap-space-200 rounded-[20px] bg-white py-space-150 pr-space-150 pl-space-150 text-[var(--bo-ink)] shadow-[0_18px_40px_-12px_rgb(20_10_60/0.55)] ${layout.input}`}
      >
        <AgentFace size="banner" motion="lively" />
        <p className="flex min-w-0 flex-1 items-center gap-space-050 pr-space-500 font-heading text-[26px] leading-none font-medium tracking-[-0.02em]">
          <span aria-hidden="true" className="h-[28px] w-[2px] rounded-full bg-[#9ca3af]" />
          <span className="text-[var(--bo-muted)]">
            Let&apos;s start the year a little less manually
          </span>
        </p>
        {/* The send button, as a picture rather than a control: a key in soft grays, outlined and
            lifted by a hard shadow offset down and right, so it reads as something to press
            without pulling the eye from the question. */}
        <span
          aria-hidden="true"
          className="flex size-[40px] shrink-0 items-center justify-center rounded-[9px] border-2 border-[#d1d5db] bg-white text-[#6b7280] shadow-[2px_2px_0_0_#d1d5db]"
        >
          <Icon name="arrow-up" className="size-5" strokeWidth={2.75} />
        </span>
      </div>
      <LeywayLockup className={`absolute ${layout.logo}`} />
    </div>
  );
}
