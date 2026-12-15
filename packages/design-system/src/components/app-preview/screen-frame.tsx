import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { LandingFrame } from "../landing/landing-frame";

// The screen's content renders at this small desktop size and is scaled to the screen, so it looks
// like the app on a desktop whatever the visitor's viewport is, with text large enough to read.
const SCREEN_WIDTH = 1000;
const SCREEN_HEIGHT = 625;

/**
 * A screen that shows `children` as a picture: the content cannot be focused or clicked, and
 * assistive technology reads `label` instead. `bar` runs along the screen's bottom edge and stays
 * interactive. With `gloss`, a sheen lies over the content at z-30, so content layered above that,
 * such as a shade dimming what is out of focus, covers the gloss too.
 */
export function ScreenFrame({
  label,
  gloss,
  bar,
  children,
}: {
  label: string;
  gloss: boolean;
  bar: ReactNode;
  children: ReactNode;
}) {
  const screenRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number | null>(null);
  useEffect(() => {
    const screen = screenRef.current;
    if (!screen) {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      setScale(screen.clientWidth / SCREEN_WIDTH);
    });
    observer.observe(screen);
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    // As wide as its container, so whoever places the screen decides where its edges land.
    <LandingFrame className="overflow-hidden">
      {/* The bar sits outside the figure: inside an image, its controls would be hidden from
          assistive technology. */}
      <figure
        ref={screenRef}
        role="img"
        aria-label={label}
        className="relative aspect-[16/10] overflow-hidden bg-[var(--bo-bg)]"
      >
        {/* Marked, so a highlight in the content can blur the screen around it (components.css). */}
        <div
          inert
          data-screen-content
          className="relative"
          style={{
            width: SCREEN_WIDTH,
            height: SCREEN_HEIGHT,
            transform: `scale(${scale ?? 1})`,
            transformOrigin: "top left",
            // Unscaled, the content would flash at full size until the screen is measured.
            visibility: scale === null ? "hidden" : "visible",
          }}
        >
          {children}
          {/* The gloss: a sheen across the left with a hard glare edge, slanted like the logo's
              mark (12.34 degrees off vertical, so the gradient runs that far past horizontal).
              The dashboard is nearly white, so the glass past the sheen is faintly tinted;
              otherwise the sheen would not show against it. It sits inside the content's layers
              rather than over the screen, so a shade dims the sheen with what is under it and
              the part in focus stays the brightest. It also draws the line between the screen and
              the bar, so a shade dims that line too: drawn on the bar, it stayed light above a
              dimmed screen and read as a gap. Its width undoes the scale, so it stays 1px.
              Without gloss, the layer stays to draw that line. */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 z-30 border-b border-(--bo-border) ${gloss ? "bg-[linear-gradient(102.34deg,rgba(255,255,255,0.3)_0%,rgba(255,255,255,0.1)_20%,color-mix(in_srgb,var(--bo-ink)_3%,transparent)_20.3%,color-mix(in_srgb,var(--bo-ink)_5%,transparent)_100%)]" : ""}`}
            style={{ borderBottomWidth: 1 / (scale ?? 1) }}
          />
        </div>
      </figure>
      {/* In the app's sidebar color, so the bar reads as part of the screen rather than a strip
          under it. It is not scaled, but gets the screen's scale as --screen-scale, so a control
          can line up with the content above it. */}
      <div
        className="bg-(--bo-sidebar-bg)"
        style={{ "--screen-scale": scale ?? 1 } as CSSProperties}
      >
        {bar}
      </div>
    </LandingFrame>
  );
}
