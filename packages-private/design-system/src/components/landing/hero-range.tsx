import { type RefObject, useEffect, useRef } from "react";

// Three ridgelines, far to near, in a tile 4320 wide and 480 high, its floor at the bottom. Each
// starts and ends at the same height, and so does the summit line, so tiles laid side by side join
// into one endless range. The tile falls away into low foothills at its ends, around steep peaks in
// its middle.
const HERO_RIDGES = [
  "0,310 125,279 255,313 364,304 475,333 617,273 754,323 861,275 993,336 1102,285 1212,345 1344,273 1440,300 1560,260 1660,290 1780,235 1880,265 1990,190 2080,240 2180,205 2290,175 2380,90 2440,160 2540,30 2610,140 2700,60 2790,175 2880,170 2992,284 3137,350 3279,273 3420,347 3550,273 3669,312 3809,278 3932,336 4046,304 4158,346 4320,310",
  "0,360 140,356 288,365 399,348 540,380 657,341 768,377 918,332 1059,361 1203,336 1339,381 1440,360 1590,310 1700,345 1840,285 1920,320 2060,235 2140,290 2250,250 2350,295 2460,165 2530,240 2620,180 2700,120 2780,235 2880,240 3012,354 3137,374 3279,359 3413,371 3537,337 3692,365 3841,354 3961,362 4102,339 4240,375 4320,360",
  "0,415 151,404 274,434 383,393 520,428 635,414 761,419 897,403 1004,436 1113,414 1253,433 1440,420 1620,375 1770,410 1930,345 2050,410 2200,325 2300,390 2400,290 2470,355 2560,310 2680,240 2760,335 2880,310 3005,400 3154,426 3297,405 3439,440 3573,392 3683,423 3818,412 3965,417 4073,413 4222,424 4320,415",
];

// The far ridge's summits the line is meant to run through: a few foothills on either side, and the
// high peaks between them. The line also runs over any other top in its way (overTheTops).
const HERO_SUMMITS = [
  { x: 617, y: 273 },
  { x: 1344, y: 273 },
  { x: 1780, y: 235 },
  { x: 1990, y: 190 },
  { x: 2380, y: 90 },
  { x: 2540, y: 30 },
  { x: 2700, y: 60 },
  { x: 3279, y: 273 },
  { x: 3809, y: 278 },
];

const TILE_WIDTH = 4320;

/**
 * The range drawn twice, side by side: the drift moves it one tile to the left and starts over, and
 * the second tile then stands exactly where the first began, so the loop never shows.
 */
const TILES = [0, TILE_WIDTH];

function shift(points: string, by: number) {
  return points
    .split(" ")
    .map((point) => {
      const [x, y] = point.split(",");
      return `${Number(x) + by},${y}`;
    })
    .join(" ");
}

const RIDGES = HERO_RIDGES.map(
  (ridge) => `${TILES.map((by) => shift(ridge, by)).join(" ")} ${TILE_WIDTH * 2},480 0,480`,
);

type Point = { x: number; y: number };

// Every corner of every ridge, across both tiles: the tops the summit line must not cut through.
const RIDGE_CORNERS: Point[] = TILES.flatMap((by) =>
  HERO_RIDGES.flatMap((ridge) =>
    ridge.split(" ").map((corner) => {
      const [x, y] = corner.split(",").map(Number);
      return { x: x + by, y };
    }),
  ),
);

/**
 * The line from `from` to `to`, without `from`, drawn taut over the ridges between them like a
 * string: where a top rises above the straight line, it runs over the highest such top instead, and
 * so on until nothing rises above it. The ridges are straight between their corners, so clearing every
 * corner clears every ridge.
 */
function overTheTops(from: Point, to: Point): Point[] {
  const highest = RIDGE_CORNERS.filter((corner) => corner.x > from.x && corner.x < to.x).reduce<{
    corner: Point | null;
    rise: number;
  }>(
    (best, corner) => {
      const lineY = from.y + ((to.y - from.y) * (corner.x - from.x)) / (to.x - from.x);
      // y grows downward, so a top above the line has the smaller y. Half a pixel of slack lets the
      // line graze a top it already runs through.
      const rise = lineY - corner.y;
      return rise > best.rise ? { corner, rise } : best;
    },
    { corner: null, rise: 0.5 },
  ).corner;
  return highest === null ? [to] : [...overTheTops(from, highest), ...overTheTops(highest, to)];
}

// The line through the chosen summits of both tiles, run on to the range's ends, lifted over any top
// that would rise above it. Every corner it turns on is a summit, with a marker.
const LINE_POINTS = [
  { x: 0, y: 300 },
  ...TILES.flatMap((by) => HERO_SUMMITS.map((summit) => ({ x: summit.x + by, y: summit.y }))),
  { x: TILE_WIDTH * 2, y: 300 },
].reduce<Point[]>(
  (line, point, index) =>
    index === 0 ? [point] : [...line, ...overTheTops(line[line.length - 1], point)],
  [],
);

const SUMMITS = LINE_POINTS.slice(1, -1);

const LINE = LINE_POINTS.map((point) => `${point.x},${point.y}`).join(" ");

// How far along the line each summit lies, as a share of its length: the line's pathLength is 1, so
// these are the dash offsets that bring the flash to a summit.
const SUMMIT_STOPS = (() => {
  const reached = LINE_POINTS.slice(1).reduce(
    (lengths, point, index) => {
      const previous = LINE_POINTS[index];
      return [...lengths, lengths[index] + Math.hypot(point.x - previous.x, point.y - previous.y)];
    },
    [0],
  );
  const total = reached[reached.length - 1];
  return reached.slice(1, -1).map((length) => length / total);
})();

// The flash's length, as a share of the line.
const FLASH = 0.025;

/** A dot `size` screen pixels across at `point`, as a zero-length stroke with a round cap. */
function Dot({
  point,
  size,
  color,
}: {
  point: { x: number; y: number };
  size: number;
  color: string;
}) {
  return (
    <path
      d={`M${point.x} ${point.y}h0`}
      stroke={color}
      strokeWidth={size}
      strokeLinecap="round"
      vectorEffect="non-scaling-stroke"
    />
  );
}

/** A random item of `items`, which is never empty where it is called. */
function pick<T>(items: T[]) {
  return items[Math.floor(Math.random() * items.length)];
}

/**
 * Keeps a flash moving left to right along the summit line at a steady speed, 14 to 26s to cross both
 * tiles of the range, each run a little unlike the last. Now and then it stops on a summit and fades
 * there, and after a pause a new stretch of light fades in on a summit further along and carries on.
 * Otherwise it runs off the line's end and the next run starts at its beginning. Off for reduced
 * motion, where the flash stays hidden (components.css).
 */
function useRandomFlashes(flashRef: RefObject<SVGPolylineElement | null>) {
  useEffect(() => {
    const flash = flashRef.current;
    if (!flash || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout>;
    let run: Animation | null = null;
    // A dash offset of -at puts the flash's tail `at` along the line; it rests at FLASH, just before
    // the line starts, out of sight.
    function scheduleRun(target: SVGPolylineElement, from: number, delay: number) {
      timer = setTimeout(() => {
        const crossing = 14000 + Math.random() * 12000;
        const fadesIn = from > 0;
        // Stops only on a summit far enough along to make the stretch worth seeing.
        const stops = SUMMIT_STOPS.filter((stop) => stop > from + FLASH + 0.05);
        const stop = stops.length > 0 && Math.random() < 0.4 ? pick(stops) : null;
        const to = stop === null ? 1 : stop - FLASH;
        const duration = (to - from) * crossing;
        run = target.animate(
          [
            { strokeDashoffset: -from, opacity: fadesIn ? 0 : 0.5 },
            { opacity: 0.5, offset: Math.min(600 / duration, 1) },
            { strokeDashoffset: -to, opacity: 0.5 },
          ],
          { duration, easing: "linear" },
        );
        run.onfinish = () => {
          if (stop === null) {
            scheduleRun(target, -FLASH, 0);
            return;
          }
          // Rests on the summit, fades there, and the light picks up again further along.
          run = target.animate(
            [
              { strokeDashoffset: -to, opacity: 0.5 },
              { strokeDashoffset: -to, opacity: 0.5, offset: 0.4 },
              { strokeDashoffset: -to, opacity: 0 },
            ],
            { duration: 1600 },
          );
          run.onfinish = () => {
            const later = SUMMIT_STOPS.filter(
              (next) => next > stop + 0.03 && next < 1 - FLASH - 0.05,
            );
            scheduleRun(
              target,
              later.length > 0 ? pick(later) : -FLASH,
              800 + Math.random() * 2400,
            );
          };
        };
      }, delay);
    }
    scheduleRun(flash, -FLASH, 600);
    return () => {
      clearTimeout(timer);
      run?.cancel();
    };
  }, [flashRef]);
}

/**
 * Faint mountains behind the hero's copy: each ridge a thin white outline over a barely lighter fill,
 * nearer ridges a little stronger, so the range reads as depth rather than a picture. A fainter line
 * runs from summit to summit across the far ridge, a survey marker on each, with a flash of light
 * travelling along it. The range drifts slowly left without end (components.css). It is drawn at its
 * own size, one unit a pixel, in a band 480px high at the hero's foot, so on an ultrawide screen it
 * stays along the foot rather than growing to fill the hero. Its positioned parent clips it.
 */
export function LandingHeroRange() {
  const flashRef = useRef<SVGPolylineElement>(null);
  useRandomFlashes(flashRef);
  return (
    <svg
      viewBox={`0 0 ${TILE_WIDTH * 2} 480`}
      width={TILE_WIDTH * 2}
      height="480"
      className="landing-hero-ridges"
    >
      <defs>
        {/* Cuts the line around each summit, so it meets the marker's ring with a small gap. */}
        <mask
          id="landing-hero-summit-gaps"
          maskUnits="userSpaceOnUse"
          x="0"
          y="0"
          width={TILE_WIDTH * 2}
          height="480"
        >
          <rect width={TILE_WIDTH * 2} height="480" fill="#ffffff" />
          {SUMMITS.map((summit) => (
            <Dot key={summit.x} point={summit} size={13} color="#000000" />
          ))}
        </mask>
        {/* Hollows each marker's disc into a 1px ring. */}
        <mask
          id="landing-hero-summit-rings"
          maskUnits="userSpaceOnUse"
          x="0"
          y="0"
          width={TILE_WIDTH * 2}
          height="480"
        >
          <rect width={TILE_WIDTH * 2} height="480" fill="#ffffff" />
          {SUMMITS.map((summit) => (
            <Dot key={summit.x} point={summit} size={7} color="#000000" />
          ))}
        </mask>
      </defs>
      {RIDGES.map((ridge, depth) => (
        <polygon
          key={ridge}
          points={ridge}
          fill="#ffffff"
          fillOpacity={0.03 + depth * 0.015}
          stroke="#ffffff"
          strokeOpacity={0.12 + depth * 0.06}
          strokeWidth="1"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <g mask="url(#landing-hero-summit-gaps)" fill="none" stroke="#ffffff">
        <polyline
          points={LINE}
          className="landing-ley-line"
          strokeWidth="1"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        {/* A dash 0.025 of the line long, measured with pathLength, so the flash needs no length
          of its own. */}
        <polyline
          points={LINE}
          pathLength={1}
          ref={flashRef}
          className="landing-ley-flash"
          strokeWidth="1"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="0.025 1"
          strokeDashoffset="0.025"
          vectorEffect="non-scaling-stroke"
        />
      </g>
      <g className="landing-ley-summit">
        <g mask="url(#landing-hero-summit-rings)" opacity="0.6">
          {SUMMITS.map((summit) => (
            <Dot key={summit.x} point={summit} size={9} color="#ffffff" />
          ))}
        </g>
        {SUMMITS.map((summit) => (
          <Dot key={summit.x} point={summit} size={3.2} color="#ffffff" />
        ))}
      </g>
    </svg>
  );
}

/**
 * The homepage's and the marketplace's hero sky: the first light before dawn, deep enough for white
 * copy to read, darker at the top and easing lighter to the hero's foot, with a faint glow on the
 * right, where the sun is about to rise. It drifts slowly and slightly within the mark's violet,
 * toward a warmer purple and back (components.css). It fills its positioned parent.
 */
export function LandingHeroDawn() {
  return <div className="landing-hero-dawn absolute inset-0" />;
}
