import { useLayoutEffect, useRef, useState } from "react";

import { LeywayLockup } from "./leyway-lockup";
import { LeywayWordmark } from "./leyway-wordmark";

export default { title: "Brand/Leyway wordmark", tags: ["stable"] };

type GridArgs = {
  grid: boolean;
  step: number;
  guides: boolean;
  letters: boolean;
  mark: boolean;
  height: number;
};

// A measuring sheet for spacing the wordmark exactly. Every measure is in the wordmark's font units
// (920 from descender to ascender): the grid starts at the "l"'s left edge and the baseline, and
// its default step is the "l"'s stem, 110 units, which is also the mark's ground's thickness.
export const Grid = {
  args: {
    grid: true,
    step: 110,
    guides: true,
    letters: true,
    mark: true,
    height: 160,
  },
  argTypes: {
    step: { control: "select", options: [10, 20, 55, 110, 220] },
    height: { control: { type: "range", min: 36, max: 480, step: 4 } },
  },
  render: (args: GridArgs) => <WordmarkGrid {...args} />,
};

// The font's vertical metrics, in font units above the baseline.
const METRICS = [
  { name: "ascender", at: 720 },
  { name: "x-height", at: 480 },
  { name: "baseline", at: 0 },
  { name: "descender", at: -200 },
];

// The x-height is read in bands this many units tall, from the baseline up.
const BAND = 4;
const BANDS = 480 / BAND;
// A band's white between two letters counts up to this, so open shapes like the "y"'s fork weigh
// in without outweighing everything else.
const WHITE_CAP = 200;

type Letter = { from: number; to: number; bands: { left: number; right: number }[] };

type Sheet = {
  width: number;
  height: number;
  /** Pixels per font unit. */
  scale: number;
  /** Where font unit (x, y) lands in the sheet, in pixels, y up from the baseline. */
  originX: number;
  baselineY: number;
  /** Each letter's left and right edge, and its ink's left and right edge in every band of the
   * x-height, in font units. */
  letters: Letter[];
  /** The mark's right edge, in font units, when it is shown. */
  markRight: number | null;
};

function WordmarkGrid({ grid, step, guides, letters, mark, height }: GridArgs) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const artRef = useRef<HTMLDivElement>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);

  // Measured from the rendered SVGs rather than copied from the component, so the sheet stays
  // exact when the wordmark's outlines or its box change.
  useLayoutEffect(() => {
    const sheetElement = sheetRef.current!;
    // The wordmark is the last SVG, after the mark when the lockup is shown.
    const svgs = [...artRef.current!.querySelectorAll("svg")];
    const svg = svgs.at(-1)!;
    const markSvg = svgs.length > 1 ? svgs[0] : null;
    function measure() {
      const sheetBox = sheetElement.getBoundingClientRect();
      const box = svg.getBoundingClientRect();
      const viewBox = svg.viewBox.baseVal;
      const unit = box.width / viewBox.width;
      // The outlines are flipped (y up), so the viewBox's top is the ascender's negative.
      const originX = box.left - sheetBox.left - viewBox.x * unit;
      const baselineY = box.top - sheetBox.top + -viewBox.y * unit;
      setSheet({
        width: sheetBox.width,
        height: sheetBox.height,
        scale: unit,
        originX,
        baselineY,
        letters: [...svg.querySelectorAll("path")].map(readLetter),
        markRight: markSvg
          ? (markSvg.getBoundingClientRect().right - sheetBox.left - originX) / unit
          : null,
      });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(sheetElement);
    return () => {
      observer.disconnect();
    };
  }, [height, mark]);

  return (
    <div ref={sheetRef} className="relative inline-flex items-center p-space-800">
      <div ref={artRef} style={{ fontSize: height }}>
        {mark ? <LeywayLockup className="" /> : <LeywayWordmark className="h-[1em]" />}
      </div>
      {sheet ? (
        <Overlay sheet={sheet} grid={grid} step={step} guides={guides} letters={letters} />
      ) : null}
    </div>
  );
}

function Overlay({
  sheet,
  grid,
  step,
  guides,
  letters,
}: {
  sheet: Sheet;
  grid: boolean;
  step: number;
  guides: boolean;
  letters: boolean;
}) {
  const { width, height, scale, originX, baselineY } = sheet;
  const x = (units: number) => originX + units * scale;
  const y = (units: number) => baselineY - units * scale;
  // Grid lines run outwards both ways until they leave the sheet: columns from the "l"'s left edge,
  // rows from the baseline.
  const left = sheet.letters[0].from;
  const columnX = (index: number) => x(left + index * step);
  const columns = range(
    Math.ceil((0 - columnX(0)) / (step * scale)),
    Math.floor((width - columnX(0)) / (step * scale)),
  );
  const rows = range(
    Math.ceil((baselineY - height) / (step * scale)),
    Math.floor(baselineY / (step * scale)),
  );
  const label = "font-mono text-[10px]";

  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-visible"
      width={width}
      height={height}
    >
      {grid ? (
        <g>
          {columns.map((index) => (
            <line
              key={`c${index}`}
              x1={columnX(index)}
              x2={columnX(index)}
              y1={0}
              y2={height}
              stroke={index === 0 ? "rgb(0 160 255 / 0.8)" : "rgb(0 160 255 / 0.3)"}
            />
          ))}
          {rows.map((index) => (
            <line
              key={`r${index}`}
              x1={0}
              x2={width}
              y1={y(index * step)}
              y2={y(index * step)}
              stroke="rgb(0 160 255 / 0.3)"
            />
          ))}
        </g>
      ) : null}
      {letters ? (
        <g>
          {sheet.letters.map((letter, index) => (
            <rect
              key={index}
              x={x(letter.from)}
              y={y(720)}
              width={(letter.to - letter.from) * scale}
              height={920 * scale}
              fill="rgb(255 0 120 / 0.07)"
              stroke="rgb(255 0 120 / 0.35)"
            />
          ))}
          {sheet.letters.slice(1).map((letter, index) => {
            const previous = sheet.letters[index];
            const { closest, white } = spacing(previous, letter);
            return (
              <Gap
                key={index}
                from={x(previous.to)}
                to={x(letter.from)}
                y={y(-200) + 14}
                text={`${Math.round(closest)} · ${Math.round(white)}`}
                className={label}
              />
            );
          })}
          {sheet.markRight === null ? null : (
            <Gap
              from={x(sheet.markRight)}
              to={x(sheet.letters[0].from)}
              y={y(-200) + 14}
              text={String(Math.round(sheet.letters[0].from - sheet.markRight))}
              className={label}
            />
          )}
        </g>
      ) : null}
      {guides ? (
        <g>
          {METRICS.map((metric) => (
            <g key={metric.name}>
              <line
                x1={0}
                x2={width}
                y1={y(metric.at)}
                y2={y(metric.at)}
                stroke="rgb(255 120 0 / 0.9)"
                strokeDasharray="4 3"
              />
              <text x={4} y={y(metric.at) - 4} fill="rgb(255 120 0)" className={label}>
                {metric.name} {metric.at}
              </text>
            </g>
          ))}
        </g>
      ) : null}
    </svg>
  );
}

/** The space between two edges, labelled with its measure in font units. */
function Gap({
  from,
  to,
  y,
  text,
  className,
}: {
  from: number;
  to: number;
  y: number;
  text: string;
  className: string;
}) {
  return (
    <g>
      <line x1={from} x2={to} y1={y} y2={y} stroke="rgb(255 0 120)" />
      <text
        x={(from + to) / 2}
        y={y + 12}
        textAnchor="middle"
        fill="rgb(255 0 120)"
        className={className}
      >
        {text}
      </text>
    </g>
  );
}

function range(from: number, to: number) {
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);
}

/** A letter's box, and where its ink starts and ends in each band, sampled along its outline. */
function readLetter(path: SVGPathElement): Letter {
  const bounds = path.getBBox();
  const bands = Array.from({ length: BANDS }, () => ({ left: Infinity, right: -Infinity }));
  const length = path.getTotalLength();
  for (let along = 0; along <= length; along += 0.5) {
    // The outlines are drawn y up, so a point's y is its height above the baseline.
    const point = path.getPointAtLength(along);
    const band = bands[Math.floor(point.y / BAND)];
    if (band) {
      band.left = Math.min(band.left, point.x);
      band.right = Math.max(band.right, point.x);
    }
  }
  return { from: bounds.x, to: bounds.x + bounds.width, bands };
}

/**
 * How far apart two neighbouring letters are across the x-height: the closest their ink comes,
 * negative where it overlaps, and the white between them on average, which is what the eye evens
 * out. A band either letter leaves empty counts as fully white.
 */
function spacing(left: Letter, right: Letter) {
  const gaps = left.bands.map((band, index) => {
    const gap = right.bands[index].left - band.right;
    return Number.isFinite(gap) ? Math.min(gap, WHITE_CAP) : WHITE_CAP;
  });
  return {
    closest: Math.min(...gaps),
    white: gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length,
  };
}
