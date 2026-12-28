import { type Locale, useLocale } from "@leyway/design-system/i18n/locale";
import { Surface } from "@leyway/design-system/layout/surface";
import { type PointerEvent, useState } from "react";

/**
 * A line's color. The accent is what the figure is about; aqua and orange tell the other series
 * apart; context is a comparison drawn in gray. Checked with the dataviz palette validator on the
 * white card: every pair is told apart with any color vision. Aqua and orange are a little under
 * 3:1 against the card, so every line is also named at its end and its values show on hover.
 */
type LineColor = "accent" | "aqua" | "orange" | "context";

const LINE_COLORS: Record<LineColor, string> = {
  accent: "#7a3cff",
  aqua: "#00b894",
  orange: "#f47230",
  context: "#8c8780",
};

type LinePoint = { x: number; y: number; label: string };

type LineSeries = {
  name: string;
  color: LineColor;
  /** A second line in the same color is dashed, so the two differ by more than their label. */
  dashed: boolean;
  points: readonly LinePoint[];
};

export type LineChart = {
  title: string;
  subtitle: string;
  x: { min: number; max: number; ticks: readonly { value: number; label: string }[] };
  y: { max: number; ticks: readonly number[] };
  series: readonly LineSeries[];
  /** What a reader needs to read the figure right, such as a sample that differs between lines. */
  notes: readonly string[];
  source: { label: string; href: string };
};

const SOURCE_LABEL: Record<Locale, string> = { en: "Source", nl: "Bron" };

/** A share with one decimal, as `locale` writes it: 60.3% in English, 60,3% in Dutch. */
function formatPercent(locale: Locale, percent: number): string {
  const number = percent.toLocaleString(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return `${number}%`;
}

// The plot's height in pixels. The lines are drawn in a box stretched to the plot's width, and the
// labels and dots are laid over it in HTML, so text keeps its size at every width.
const PLOT_HEIGHT = 240;
// The nearest two end labels may sit, in pixels, before one is moved off its line's end.
const END_LABEL_GAP = 16;

/**
 * Lines over time on one axis, each named at its end. Hovering the plot picks the nearest moment
 * any line has a value for, draws a rule there, and lists every line's value at it.
 */
export function BlogLineChart({ chart }: { chart: LineChart }) {
  const locale = useLocale();
  const [hoverX, setHoverX] = useState<number | null>(null);
  const xs = [...new Set(chart.series.flatMap((series) => series.points.map((point) => point.x)))];
  const left = (x: number) => ((x - chart.x.min) / (chart.x.max - chart.x.min)) * 100;
  const top = (y: number) => (1 - y / chart.y.max) * 100;

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = chart.x.min + ((event.clientX - box.left) / box.width) * (chart.x.max - chart.x.min);
    setHoverX(
      xs.reduce((nearest, candidate) =>
        Math.abs(candidate - x) < Math.abs(nearest - x) ? candidate : nearest,
      ),
    );
  }

  const hovered =
    hoverX === null
      ? []
      : chart.series.flatMap((series) => {
          const point = series.points.find((point) => point.x === hoverX);
          return point ? [{ series, point }] : [];
        });

  return (
    <Surface variant="screen" element="figure" className="my-space-600 p-card">
      <figcaption>
        <span className="block font-heading text-base font-semibold tracking-[-0.01em] text-[var(--bo-fg)]">
          {chart.title}
        </span>
        <span className="mt-space-050 block text-sm leading-snug text-[var(--bo-muted)]">
          {chart.subtitle}
        </span>
      </figcaption>

      <div aria-hidden="true" className="mt-space-400 flex">
        {/* The y axis's labels, right-aligned against the plot. */}
        <div className="relative w-9 shrink-0" style={{ height: PLOT_HEIGHT }}>
          {chart.y.ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-space-100 -translate-y-1/2 text-xs text-[var(--bo-muted)] tabular-nums"
              style={{ top: `${top(tick)}%` }}
            >
              {tick}%
            </span>
          ))}
        </div>

        {/* Room on the right for the lines' names at their ends. */}
        <div className="relative mr-space-1200 flex-1 sm:mr-space-1600">
          <div
            className="relative touch-none"
            style={{ height: PLOT_HEIGHT }}
            onPointerMove={onPointerMove}
            onPointerLeave={() => {
              setHoverX(null);
            }}
          >
            {chart.y.ticks.map((tick) => (
              <span
                key={tick}
                className={`absolute inset-x-0 border-t ${tick === 0 ? "border-[var(--bo-border-strong)]" : "border-[var(--bo-border)]"}`}
                style={{ top: `${top(tick)}%` }}
              />
            ))}

            <svg
              className="absolute inset-0 size-full overflow-visible"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              {chart.series.map((series) => (
                <polyline
                  key={series.name}
                  points={series.points
                    .map((point) => `${left(point.x)},${top(point.y)}`)
                    .join(" ")}
                  fill="none"
                  stroke={LINE_COLORS[series.color]}
                  strokeWidth={2}
                  strokeDasharray={series.dashed ? "5 4" : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>

            {hoverX === null ? null : (
              <span
                className="pointer-events-none absolute inset-y-0 border-l border-[var(--bo-muted-2)]"
                style={{ left: `${left(hoverX)}%` }}
              />
            )}

            {/* Each line's last value, and on hover its value at the hovered moment. */}
            {chart.series.map((series) => {
              const last = series.points[series.points.length - 1];
              return (
                <Dot key={series.name} color={series.color} left={left(last.x)} top={top(last.y)} />
              );
            })}
            {hovered.map(({ series, point }) => (
              <Dot key={series.name} color={series.color} left={left(point.x)} top={top(point.y)} />
            ))}

            <EndLabels chart={chart} locale={locale} left={left} />

            {hoverX === null ? null : (
              <div
                className="pointer-events-none absolute top-0 z-10 min-w-40 rounded-md border border-[var(--bo-border)] bg-[var(--bo-panel)] px-space-150 py-space-100 text-xs shadow-md"
                style={
                  left(hoverX) > 55
                    ? { right: `calc(${100 - left(hoverX)}% + 0.75rem)` }
                    : { left: `calc(${left(hoverX)}% + 0.75rem)` }
                }
              >
                <div className="font-semibold text-[var(--bo-fg)]">{hovered[0]?.point.label}</div>
                {hovered.map(({ series, point }) => (
                  <div key={series.name} className="mt-space-050 flex items-center gap-space-100">
                    <span
                      className="h-0.5 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: LINE_COLORS[series.color] }}
                    />
                    <span className="text-[var(--bo-muted)]">{series.name}</span>
                    <span className="ml-auto pl-space-200 font-semibold text-[var(--bo-fg)] tabular-nums">
                      {formatPercent(locale, point.y)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* The x axis's labels, centered under their moment. */}
          <div className="relative mt-space-100 h-4">
            {chart.x.ticks.map((tick) => (
              <span
                key={tick.value}
                className="absolute -translate-x-1/2 text-xs whitespace-nowrap text-[var(--bo-muted)]"
                style={{ left: `${left(tick.value)}%` }}
              >
                {tick.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* The figure's numbers as text, for screen readers; the plot above is hidden from them. */}
      <div className="sr-only">
        {chart.series.map((series) => (
          <p key={series.name}>
            {series.name}:{" "}
            {series.points
              .map((point) => `${point.label} ${formatPercent(locale, point.y)}`)
              .join(", ")}
            .
          </p>
        ))}
      </div>

      <div className="mt-space-300 space-y-space-050 text-xs leading-relaxed text-[var(--bo-muted)]">
        {chart.notes.map((note) => (
          <div key={note}>{note}</div>
        ))}
        <div>
          {SOURCE_LABEL[locale]}: {/* Styled by the post's own link styles. */}
          <a href={chart.source.href}>{chart.source.label}</a>
        </div>
      </div>
    </Surface>
  );
}

function Dot({ color, left, top }: { color: LineColor; left: number; top: number }) {
  return (
    <span
      className="pointer-events-none absolute size-2.5 -translate-1/2 rounded-full ring-2 ring-[var(--bo-panel)]"
      style={{ left: `${left}%`, top: `${top}%`, backgroundColor: LINE_COLORS[color] }}
    />
  );
}

/**
 * Names each line just right of its last point, with that point's value. Ends close together are
 * spread apart from the top down, so no two names overlap.
 */
function EndLabels({
  chart,
  locale,
  left,
}: {
  chart: LineChart;
  locale: Locale;
  left: (x: number) => number;
}) {
  const labels = chart.series
    .map((series) => {
      const last = series.points[series.points.length - 1];
      return { series, last, px: (1 - last.y / chart.y.max) * PLOT_HEIGHT };
    })
    .sort((a, b) => a.px - b.px);
  for (let index = 1; index < labels.length; index++) {
    labels[index].px = Math.max(labels[index].px, labels[index - 1].px + END_LABEL_GAP);
  }
  return labels.map(({ series, last, px }) => (
    <span
      key={series.name}
      className="pointer-events-none absolute ml-space-150 -translate-y-1/2 text-xs leading-none whitespace-nowrap"
      style={{ left: `${left(last.x)}%`, top: px }}
    >
      <span className="font-semibold text-[var(--bo-fg)]">{series.name}</span>{" "}
      <span className="text-[var(--bo-muted)] tabular-nums">{formatPercent(locale, last.y)}</span>
    </span>
  ));
}
