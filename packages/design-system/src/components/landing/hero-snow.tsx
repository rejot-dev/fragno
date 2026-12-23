import type { CSSProperties } from "react";

const FLAKE_COUNT = 32;

// Each flake's place, size, pace and starting height, spread by stepping through irrational
// fractions rather than drawn at random, so the server and the browser render the same snow. Each
// property steps by its own fraction, or the flakes would line up in a streak.
const FLAKES = Array.from({ length: FLAKE_COUNT }, (_, index) => {
  const spread = (index * 0.618_033_988_75) % 1;
  const jitter = (index * 0.414_213_562_37) % 1;
  const phase = (index * 0.754_877_666_25) % 1;
  const fall = 14 + jitter * 12;
  return {
    left: `${(spread * 100).toFixed(2)}%`,
    size: `${(1.5 + jitter * 2).toFixed(2)}px`,
    opacity: (0.2 + spread * 0.3).toFixed(2),
    drift: `${((jitter - 0.5) * 80).toFixed(0)}px`,
    fall: `${fall.toFixed(2)}s`,
    // Started partway through its fall, so the hero opens already snowing.
    delay: `${(-phase * fall).toFixed(2)}s`,
  };
});

/**
 * Snow falling softly over the landing hero's sky, behind its copy (components.css). Decorative:
 * hidden from screen readers, and gone with reduced motion.
 */
export function LandingHeroSnow() {
  return (
    <div aria-hidden="true" className="landing-hero-snow">
      {FLAKES.map((flake) => (
        <span
          key={flake.left}
          style={
            {
              left: flake.left,
              "--landing-snow-size": flake.size,
              "--landing-snow-opacity": flake.opacity,
              "--landing-snow-drift": flake.drift,
              animationDuration: flake.fall,
              animationDelay: flake.delay,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
