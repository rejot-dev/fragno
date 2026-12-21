export type FlagRegion = "eu" | "us";

/** A five-pointed star centered on (cx, cy), pointing up, as one closed path. */
function starPath(cx: number, cy: number, radius: number): string {
  const points = Array.from({ length: 10 }, (_, index) => {
    // The inner points sit where a regular star's edges cross.
    const r = index % 2 === 0 ? radius : radius * 0.382;
    const angle = (Math.PI / 5) * index - Math.PI / 2;
    return `${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`;
  });
  return `M${points.join(" L")} Z`;
}

// The EU's twelve stars, in a ring like the flag's, starting at twelve o'clock.
const EU_STARS = Array.from({ length: 12 }, (_, index) => {
  const angle = (Math.PI / 6) * index - Math.PI / 2;
  return starPath(10 + 6 * Math.cos(angle), 10 + 6 * Math.sin(angle), 1.15);
}).join(" ");

// Thirteen stripes, red first; the white ones are the background.
const US_RED_STRIPES = Array.from({ length: 7 }, (_, index) => index * 2);
const US_STRIPE = 20 / 13;

// Stars blur into noise at this size, so the canton keeps a few as dots.
const US_CANTON_DOTS = [
  [2.2, 2.2],
  [4.6, 2.2],
  [7, 2.2],
  [3.4, 4.1],
  [5.8, 4.1],
  [2.2, 6],
  [4.6, 6],
  [7, 6],
] as const;

/**
 * A region's flag as a flat, round icon, like LocaleFlag's: the European Union's or the United
 * States'. Icons rather than replicas, so the US canton shows dots for its stars. It fills its
 * container, which sizes it.
 */
export function RegionFlag({ region }: { region: FlagRegion }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="size-full rounded-full">
      {region === "eu" ? (
        <>
          <rect width="20" height="20" fill="#003399" />
          <path d={EU_STARS} fill="#FFCC00" />
        </>
      ) : (
        <>
          <rect width="20" height="20" fill="#fff" />
          {US_RED_STRIPES.map((stripe) => (
            <rect
              key={stripe}
              y={stripe * US_STRIPE}
              width="20"
              height={US_STRIPE}
              fill="#B22234"
            />
          ))}
          <rect width="9.2" height={7 * US_STRIPE} fill="#3C3B6E" />
          {US_CANTON_DOTS.map(([cx, cy]) => (
            <circle key={`${cx}:${cy}`} cx={cx} cy={cy} r="0.55" fill="#fff" />
          ))}
        </>
      )}
      {/* A hairline edge, so the flag keeps its circle on a white card. */}
      <circle
        cx="10"
        cy="10"
        r="9.75"
        fill="none"
        stroke="rgb(0 0 0 / 0.12)"
        strokeWidth="0.5"
        shapeRendering="geometricPrecision"
      />
    </svg>
  );
}
