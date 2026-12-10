import { Fragment, type RefObject, useEffect, useRef } from "react";

// Three ridgelines, far to near, in a tile 4320 wide and 480 high, its floor at the bottom. The
// nearer the ridge, the broader and fewer its hills, as distance shrinks them. Each
// starts and ends at the same height, and so does the summit line, so tiles laid side by side join
// into one endless range. The tile falls away into low foothills at its ends, around steep peaks in
// its middle.
const HERO_RIDGES = [
  "0,230 125,211 255,232 364,226 475,244 617,208 754,238 861,209 993,246 1102,215 1212,251 1344,208 1440,224 1560,200 1660,218 1780,185 1880,203 1990,158 2080,188 2180,167 2290,149 2380,98 2440,140 2540,62 2610,128 2700,80 2790,149 2880,146 2992,214 3137,254 3279,208 3420,252 3550,208 3669,231 3809,211 3932,246 4046,226 4158,252 4320,230",
  "0,335 140,333 288,338 399,328 540,347 657,324 768,345 918,318 1059,336 1203,321 1339,348 1440,335 1590,305 1700,326 1840,290 1920,311 2060,260 2140,293 2250,269 2350,296 2460,218 2530,263 2620,227 2700,191 2780,260 2880,263 3012,331 3137,343 3279,334 3413,342 3537,321 3692,338 3841,331 3961,336 4102,322 4240,344 4320,335",
  "0,430 383,408 700,436 1050,404 1350,440 1700,350 2000,424 2350,322 2650,404 2950,332 3250,436 3550,418 3818,410 4100,436 4320,430",
];

// The summits the line is meant to run through, with the ridge each stands on, far (0) to near (2):
// in from a near foothill, back over the middle ridge to the high peaks of the far one, and forward
// again to a near foothill, so the line travels through the range's depth rather than along one
// ridge. Between two summits it lies at the nearer one's depth, and runs over any top of that ridge
// in its way (overTheTops).
const HERO_SUMMITS = [
  { x: 383, y: 408, depth: 2 },
  { x: 657, y: 324, depth: 1 },
  { x: 1344, y: 208, depth: 0 },
  { x: 1840, y: 290, depth: 1 },
  { x: 1990, y: 158, depth: 0 },
  { x: 2380, y: 98, depth: 0 },
  { x: 2540, y: 62, depth: 0 },
  { x: 2700, y: 80, depth: 0 },
  { x: 3279, y: 208, depth: 0 },
  { x: 3537, y: 321, depth: 1 },
  { x: 3818, y: 410, depth: 2 },
];

const TILE_WIDTH = 4320;

/**
 * The range drawn twice, side by side: the drift moves it one tile to the left and starts over, and
 * the second tile then stands exactly where the first began, so the loop never shows.
 */
const TILES = [0, TILE_WIDTH];

type Point = { x: number; y: number };

function corners(ridge: string): Point[] {
  return ridge.split(" ").map((corner) => {
    const [x, y] = corner.split(",").map(Number);
    return { x, y };
  });
}

/** How high `line` stands at `x`, on the straight between the corners either side. */
function heightAt(line: Point[], x: number) {
  const after = line.findIndex((corner) => corner.x >= x);
  const right = line[after];
  if (after === 0 || right.x === x) {
    return right.y;
  }
  const left = line[after - 1];
  return left.y + ((right.y - left.y) * (x - left.x)) / (right.x - left.x);
}

// How far below the ridge behind it a nearer ridge stays, at the least.
const LAYER_GAP = 16;

/**
 * `line` kept LAYER_GAP below `behind` everywhere: where it would rise higher, it runs along
 * `behind` instead, that much lower. Both are straight between their corners, so it takes the lower
 * of the two at every corner of either and where they cross, and is straight again in between.
 */
function inFrontOf(line: Point[], behind: Point[]): Point[] {
  // y grows downward: a positive clearance is a line standing below the lowered ridge behind.
  const clearance = (x: number) => heightAt(line, x) - heightAt(behind, x) - LAYER_GAP;
  const xs = [...new Set([...line, ...behind].map((corner) => corner.x))].sort((a, b) => a - b);
  const crossings = xs.slice(1).flatMap((x, index) => {
    const from = xs[index];
    const before = clearance(from);
    const after = clearance(x);
    return before * after < 0 ? [from + ((x - from) * before) / (before - after)] : [];
  });
  return [...xs, ...crossings]
    .sort((a, b) => a - b)
    .map((x) => ({ x, y: Math.max(heightAt(line, x), heightAt(behind, x) + LAYER_GAP) }));
}

// The ridges as drawn, far to near, each kept below the one behind it, so a nearer ridge never rises
// above a farther one.
const RANGE = HERO_RIDGES.map(corners).reduce<Point[][]>(
  (range, line) =>
    range.length === 0 ? [line] : [...range, inFrontOf(line, range[range.length - 1])],
  [],
);

const RIDGES = RANGE.map(
  (line) =>
    `${TILES.flatMap((by) => line.map((corner) => `${corner.x + by},${corner.y}`)).join(" ")} ${TILE_WIDTH * 2},480 0,480`,
);

// Every corner of each ridge, far to near, across both tiles: the tops the line must not cut through
// where it lies at that ridge's depth.
const RIDGE_CORNERS: Point[][] = RANGE.map((line) =>
  TILES.flatMap((by) => line.map((corner) => ({ x: corner.x + by, y: corner.y }))),
);

/**
 * The line from `from` to `to`, without `from`, drawn taut over `corners` between them like a string:
 * where a top rises above the straight line, it runs over the highest such top instead, and so on until
 * nothing rises above it. The ridges are straight between their corners, so clearing every corner
 * clears the ridge.
 */
function overTheTops(from: Point, to: Point, corners: Point[]): Point[] {
  const highest = corners
    .filter((corner) => corner.x > from.x && corner.x < to.x)
    .reduce<{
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
  return highest === null
    ? [to]
    : [...overTheTops(from, highest, corners), ...overTheTops(highest, to, corners)];
}

const FIRST_SUMMIT = HERO_SUMMITS[0];
const LAST_SUMMIT = HERO_SUMMITS[HERO_SUMMITS.length - 1];

// Where the line crosses a tile's edge, on its way from one tile's last summit to the next tile's
// first, so the line's two ends join into one when the tiles are laid side by side.
const EDGE = {
  y:
    LAST_SUMMIT.y +
    ((FIRST_SUMMIT.y - LAST_SUMMIT.y) * (TILE_WIDTH - LAST_SUMMIT.x)) /
      (FIRST_SUMMIT.x + TILE_WIDTH - LAST_SUMMIT.x),
  depth: Math.max(FIRST_SUMMIT.depth, LAST_SUMMIT.depth),
};

const STOPS = [
  { x: 0, ...EDGE },
  ...TILES.flatMap((by) => HERO_SUMMITS.map((summit) => ({ ...summit, x: summit.x + by }))),
  { x: TILE_WIDTH * 2, ...EDGE },
];

// The line between each two stops, at the nearer one's depth, lifted over any top of that ridge that
// would rise above it. Every corner it turns on is a summit, with a marker.
const LEGS = STOPS.slice(1).map((to, index) => {
  const from = STOPS[index];
  const depth = Math.max(from.depth, to.depth);
  // Each corner it turns on stands at the leg's depth, but for the stop it ends on, which has its own.
  const points = overTheTops(from, to, RIDGE_CORNERS[depth]).map((point) => ({
    x: point.x,
    y: point.y,
    depth: point === to ? to.depth : depth,
  }));
  return { from: from.x, to: to.x, depth, points };
});

const LINE_POINTS = [STOPS[0], ...LEGS.flatMap((leg) => leg.points)];

const SUMMITS = LINE_POINTS.slice(1, -1);

const LINE = LINE_POINTS.map((point) => `${point.x},${point.y}`).join(" ");

const DEPTHS = RANGE.map((_, depth) => depth);

/** How large a summit's marker is drawn, and how strong, by its depth: smaller and fainter far off. */
function nearness(depth: number) {
  return 0.7 + depth * 0.2;
}

// Where each ridge's haze runs, from its highest top to where the next ridge's foothills hide it,
// or the floor for the nearest.
const HAZE = RANGE.map((line, depth) => ({
  top: Math.min(...line.map((corner) => corner.y)),
  foot: depth + 1 < RANGE.length ? RANGE[depth + 1][0].y : 480,
}));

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
function useRandomFlashes(flashesRef: RefObject<SVGPolylineElement[]>) {
  useEffect(() => {
    const flashes = flashesRef.current;
    if (flashes.length === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout>;
    // The flash is drawn once for each depth the line lies at, each copy shown only where the line
    // lies at that depth, so all copies run together as one.
    let runs: Animation[] = [];
    function animate(keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      runs = flashes.map((flash) => flash.animate(keyframes, options));
      return runs[0];
    }
    // A dash offset of -at puts the flash's tail `at` along the line; it rests at FLASH, just before
    // the line starts, out of sight.
    function scheduleRun(from: number, delay: number) {
      timer = setTimeout(() => {
        const crossing = 14000 + Math.random() * 12000;
        const fadesIn = from > 0;
        // Stops only on a summit far enough along to make the stretch worth seeing.
        const stops = SUMMIT_STOPS.filter((stop) => stop > from + FLASH + 0.05);
        const stop = stops.length > 0 && Math.random() < 0.4 ? pick(stops) : null;
        const to = stop === null ? 1 : stop - FLASH;
        const duration = (to - from) * crossing;
        const run = animate(
          [
            { strokeDashoffset: -from, opacity: fadesIn ? 0 : 0.5 },
            { opacity: 0.5, offset: Math.min(600 / duration, 1) },
            { strokeDashoffset: -to, opacity: 0.5 },
          ],
          { duration, easing: "linear" },
        );
        run.onfinish = () => {
          if (stop === null) {
            scheduleRun(-FLASH, 0);
            return;
          }
          // Rests on the summit, fades there, and the light picks up again further along.
          const rest = animate(
            [
              { strokeDashoffset: -to, opacity: 0.5 },
              { strokeDashoffset: -to, opacity: 0.5, offset: 0.4 },
              { strokeDashoffset: -to, opacity: 0 },
            ],
            { duration: 1600 },
          );
          rest.onfinish = () => {
            const later = SUMMIT_STOPS.filter(
              (next) => next > stop + 0.03 && next < 1 - FLASH - 0.05,
            );
            scheduleRun(later.length > 0 ? pick(later) : -FLASH, 800 + Math.random() * 2400);
          };
        };
      }, delay);
    }
    scheduleRun(-FLASH, 600);
    return () => {
      clearTimeout(timer);
      runs.forEach((run) => run.cancel());
    };
  }, [flashesRef]);
}

/**
 * Faint mountains behind the hero's copy: each ridge a thin white outline over a barely lighter fill,
 * nearer ridges a little stronger, so the range reads as depth rather than a picture. A fainter line
 * runs from summit to summit, from ridge to ridge through the range's depth and hidden where a
 * nearer ridge stands in front of it, a survey marker on each summit, with a flash of light
 * travelling along it. The range drifts slowly left without end (components.css). It is drawn at its
 * own size, one unit a pixel, in a band 480px high at the hero's foot, so on an ultrawide screen it
 * stays along the foot rather than growing to fill the hero. Its positioned parent clips it.
 */
export function LandingHeroRange() {
  const flashesRef = useRef<SVGPolylineElement[]>([]);
  useRandomFlashes(flashesRef);
  return (
    <svg
      viewBox={`0 0 ${TILE_WIDTH * 2} 480`}
      width={TILE_WIDTH * 2}
      height="480"
      className="landing-hero-ridges"
    >
      <defs>
        {DEPTHS.map((depth) => (
          <Fragment key={depth}>
            {/* Haze settling at the ridge's foot, so the next ridge's crest stands out against it. */}
            <linearGradient
              id={`landing-hero-haze-${depth}`}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={HAZE[depth].top}
              x2="0"
              y2={HAZE[depth].foot}
            >
              <stop offset="0" stopColor="#ffffff" stopOpacity={0.01 + depth * 0.01} />
              <stop offset="1" stopColor="#ffffff" stopOpacity={0.13 + depth * 0.03} />
            </linearGradient>
            {/* Where the line lies at this depth. */}
            <clipPath id={`landing-hero-legs-${depth}`}>
              {LEGS.filter((leg) => leg.depth === depth).map((leg) => (
                <rect key={leg.from} x={leg.from} y="0" width={leg.to - leg.from} height="480" />
              ))}
            </clipPath>
            {/* Hides what a nearer ridge stands in front of: the ridge itself, and the line where it
              lies at this depth. */}
            <mask
              id={`landing-hero-behind-${depth}`}
              maskUnits="userSpaceOnUse"
              x="0"
              y="0"
              width={TILE_WIDTH * 2}
              height="480"
            >
              <rect width={TILE_WIDTH * 2} height="480" fill="#ffffff" />
              {RIDGES.slice(depth + 1).map((ridge) => (
                <polygon key={ridge} points={ridge} fill="#000000" />
              ))}
            </mask>
          </Fragment>
        ))}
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
            <Dot key={summit.x} point={summit} size={13 * nearness(summit.depth)} color="#000000" />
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
            <Dot key={summit.x} point={summit} size={7 * nearness(summit.depth)} color="#000000" />
          ))}
        </mask>
      </defs>
      {RIDGES.map((ridge, depth) => (
        <polygon
          key={ridge}
          points={ridge}
          mask={`url(#landing-hero-behind-${depth})`}
          fill={`url(#landing-hero-haze-${depth})`}
          stroke="#ffffff"
          strokeOpacity={0.12 + depth * 0.06}
          strokeWidth="1"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <g mask="url(#landing-hero-summit-gaps)" fill="none" stroke="#ffffff">
        {DEPTHS.map((depth) => (
          // Farther stretches a little fainter, like the ridges they lie on.
          <g
            key={depth}
            clipPath={`url(#landing-hero-legs-${depth})`}
            mask={`url(#landing-hero-behind-${depth})`}
            strokeOpacity={nearness(depth) - 0.1}
          >
            <polyline
              points={LINE}
              className="landing-ley-line"
              strokeWidth="1"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {/* A dash 0.025 of the line long, measured with pathLength, so the flash needs no
              length of its own. */}
            <polyline
              points={LINE}
              pathLength={1}
              ref={(flash) => {
                if (flash) {
                  flashesRef.current[depth] = flash;
                }
              }}
              className="landing-ley-flash"
              strokeWidth="1"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="0.025 1"
              strokeDashoffset="0.025"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}
      </g>
      <g className="landing-ley-summit">
        <g mask="url(#landing-hero-summit-rings)" opacity="0.6">
          {SUMMITS.map((summit) => (
            <g key={summit.x} opacity={nearness(summit.depth) - 0.1}>
              <Dot point={summit} size={9 * nearness(summit.depth)} color="#ffffff" />
            </g>
          ))}
        </g>
        {SUMMITS.map((summit) => (
          <g key={summit.x} opacity={nearness(summit.depth) - 0.1}>
            <Dot point={summit} size={3.2 * nearness(summit.depth)} color="#ffffff" />
          </g>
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
