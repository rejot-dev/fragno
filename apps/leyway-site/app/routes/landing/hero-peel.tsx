import { AssistantFace } from "@leyway/design-system/brand/assistant-face";
import { DEFAULT_ASSISTANT_TINT } from "@leyway/design-system/brand/assistant-tint";
import { type Locale, useLocale } from "@leyway/design-system/i18n/locale";
import { useAppOrigins } from "@leyway/design-system/layout/app-origins";
import { Link } from "react-router";

/**
 * The hero's bottom-right corner, folded in like a sticker's. Hovering peels it further and turns
 * its back into a way into the app.
 *
 * The fold runs along the box's diagonal: the corner's bottom-right half shows the page under the
 * hero, and the top-left half is the folded-over flap, the corner mirrored across the fold. The
 * box grows on hover, so the fold moves in and the flap gets room for its label.
 */
const COPY: Record<Locale, { getStarted: string }> = {
  en: { getStarted: "Get started" },
  nl: { getStarted: "Aan de slag" },
};

export function HeroPeel() {
  const copy = COPY[useLocale()];
  const origins = useAppOrigins();
  return (
    <Link
      to={`${origins.app}/backoffice`}
      reloadDocument
      aria-label={copy.getStarted}
      // Below lg the dashboard preview runs to the page's gutters and would cover the corner. From
      // lg it lies over the preview's wrapper (z-20), which spans the page, and under the sticky
      // header (z-30), which scrolls over it.
      className="group/peel absolute right-0 bottom-0 z-25 hidden size-16 transition-[width,height] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] hover:size-44 focus-visible:size-44 focus-visible:outline-none motion-reduce:transition-none lg:block"
    >
      {/* The page under the hero, in the colour of the band that starts at the hero's edge; that
          band's dots have faded out by the page's side, so the corner has none. It fills the whole corner, flap's half too, in the flap's rounded
          shape: clipped to its own half, its edge and the flap's would both be antialiased along
          the fold, and the hero would show through the seam between them. */}
      <span aria-hidden="true" className="absolute inset-0 rounded-tl-[40%] bg-[var(--bo-panel)]" />
      {/* The shade the lifted flap casts along the fold: deepest at the fold's middle, where the flap
          stands furthest off the page, and gone toward its ends, where it still touches the page.
          It stops at the fold, under the flap, so it never shows on the hero. */}
      <span
        aria-hidden="true"
        className="absolute inset-0 bg-[linear-gradient(to_top_left,transparent_30%,color-mix(in_srgb,var(--bo-panel),#000_6%)_50%,transparent_50%)] [mask-image:radial-gradient(closest-side,#000_25%,transparent)]"
      />
      {/* The reader's assistant, waiting under the corner all along: it stays put while the fold moves in and
          uncovers it. Clipped to the corner in the flap's rounded shape, so nothing of it shows past
          the flap's tip; the flap, drawn above it, covers the rest until the fold moves past it. */}
      <span className="absolute inset-0 overflow-hidden rounded-tl-[40%]">
        <span className="absolute right-[2.4375rem] bottom-[2.4375rem]">
          <AssistantFace tint={DEFAULT_ASSISTANT_TINT} size="peel" motion="lively" />
        </span>
      </span>
      {/* A faint edge where the flap lifts off the hero, drawn by a filter so it follows the flap's
          rounded shape. */}
      <span
        aria-hidden="true"
        className="absolute inset-0 drop-shadow-[-1px_-1px_2px_rgba(0,0,0,0.08)]"
      >
        {/* The sticker's back: brightest along the fold, where it catches the light, darker toward
            its rounded tip. The gradient stops at the diagonal, so the box's top-left half is the
            flap and its rounded corner rounds the tip, which a clip-path triangle cannot. */}
        <span className="absolute inset-0 rounded-tl-[40%] bg-[linear-gradient(135deg,#e9e7e3_0%,#f4f3f1_28%,#ffffff_49.5%,transparent_50%)]">
          {/* Printed on the sticker's back, so it rides with the flap: placed from the flap's tip,
              the box's top-left corner, and clipped to the flap. At rest it lies past the fold,
              out of sight; as the corner peels, the fold sweeps over it and the label folds into
              view. The 3.625rem is a third of the peeled box, the flap's middle. */}
          <span className="absolute inset-0 [clip-path:polygon(0_0,100%_0,0_100%)]">
            <span className="absolute top-[3.625rem] left-[3.625rem] flex -translate-x-1/2 -translate-y-1/2 -rotate-45 items-center gap-space-050 text-sm font-extrabold whitespace-nowrap text-[#0b0b0a]">
              {copy.getStarted}
              <span className="transition-transform duration-200 group-hover/peel:translate-x-0.5">
                →
              </span>
            </span>
          </span>
        </span>
      </span>
    </Link>
  );
}
