import { type Locale, useLocale } from "@leyway/design-system/i18n/locale";
import type { CustomRenderer, CustomRendererProps } from "streamdown";

import { BlogAssistantIcons } from "./blog-assistant-icons";
import { BlogLineChart, type LineChart } from "./blog-line-chart";
import { BlogOptionsCompared } from "./blog-options-compared";
import { BlogThreeProblems } from "./blog-three-problems";

type FigureCopy = {
  months: readonly string[];
  year: (year: number) => string;
  trackerLabel: string;
  curves: { title: string; subtitle: string; generativeAi: string; note: string };
  business: { title: string; subtitle: string; anyAi: string; note: string };
};

// What the figures say in each language. Names that are the same in both, such as a company's,
// stay with the figure.
const COPY: Record<Locale, FigureCopy> = {
  en: {
    months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    year: (year) => `Year ${year}`,
    trackerLabel: "GenAI Adoption Tracker (Bick, Blandin and Deming)",
    curves: {
      title: "Faster than the PC and the internet",
      subtitle:
        "Share of US adults using each, by years since its first mass-market product (PC 1981, internet 1995, ChatGPT 2022)",
      generativeAi: "Generative AI",
      note: "Generative AI and the PC: adults aged 18 to 64, from US surveys. Internet: all ages, from the International Telecommunication Union.",
    },
    business: {
      title: "Most businesses now pay for AI, many for more than one provider",
      subtitle: "Share of US businesses on Ramp paying for AI tools, by month",
      anyAi: "Any AI",
      note: "Ramp counts what businesses pay for through Ramp, so free tools and personal accounts are not included.",
    },
  },
  nl: {
    months: ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"],
    year: (year) => `Jaar ${year}`,
    trackerLabel: "GenAI Adoption Tracker (Bick, Blandin en Deming)",
    curves: {
      title: "Sneller dan de pc en het internet",
      subtitle:
        "Aandeel Amerikaanse volwassenen dat elk gebruikt, in jaren sinds het eerste product voor het grote publiek (pc 1981, internet 1995, ChatGPT 2022)",
      generativeAi: "Generatieve AI",
      note: "Generatieve AI en de pc: volwassenen van 18 tot 64 jaar, uit Amerikaanse enquêtes. Internet: alle leeftijden, van de Internationale Telecommunicatie-unie.",
    },
    business: {
      title: "De meeste bedrijven betalen nu voor AI, veel voor meer dan één aanbieder",
      subtitle: "Aandeel Amerikaanse bedrijven op Ramp dat voor AI-tools betaalt, per maand",
      anyAi: "Alle AI",
      note: "Ramp telt wat bedrijven via Ramp betalen, dus gratis tools en persoonlijke accounts tellen niet mee.",
    },
  },
};

/**
 * A series measured every `step` months from `first`, placed on the x axis as months since
 * January 2023, so series from different sources share one axis.
 */
function datedPoints(
  months: readonly string[],
  first: { year: number; month: number },
  step: number,
  values: readonly number[],
) {
  return values.map((y, index) => {
    const month = (first.year - 2023) * 12 + (first.month - 1) + index * step;
    const label = `${months[month % 12]} ${2023 + Math.floor(month / 12)}`;
    return { x: month, y, label };
  });
}

/** A series measured in years since the technology's first mass-market product. */
function yearPoints(
  label: (year: number) => string,
  values: readonly (readonly [year: number, percent: number])[],
) {
  return values.map(([year, y]) => ({ x: year, y, label: label(year) }));
}

// The months since January 2023 the dated axes mark, as `datedPoints` places them.
const DATED_TICKS = [
  { value: 12, label: "2024" },
  { value: 24, label: "2025" },
  { value: 36, label: "2026" },
];

/**
 * The charts posts place with a `figure` code block naming one, written in `locale`. The numbers
 * are copied, rounded to one decimal, from each chart's source: the GenAI Adoption Tracker's
 * All_Results.xlsx, and Ramp's AI Index as FRED publishes it (series RAMPAIALL, RAMPAIOPENAI and
 * RAMPAIANTHROPIC).
 */
function lineCharts(locale: Locale) {
  const copy = COPY[locale];
  const adoptionTracker = {
    label: copy.trackerLabel,
    href: "https://www.genaiadoptiontracker.com/",
  };
  return {
    "ai-adoption-curves": {
      title: copy.curves.title,
      subtitle: copy.curves.subtitle,
      x: {
        min: 0,
        max: 12,
        ticks: [0, 2, 4, 6, 8, 10, 12].map((year) => ({ value: year, label: copy.year(year) })),
      },
      y: { max: 100, ticks: [0, 25, 50, 75, 100] },
      series: [
        {
          name: copy.curves.generativeAi,
          color: "accent",
          dashed: false,
          points: yearPoints(copy.year, [
            [2, 45.5],
            [3, 52.6],
            [4, 60.3],
          ]),
        },
        {
          name: "Internet",
          color: "context",
          dashed: false,
          points: yearPoints(copy.year, [
            [0, 9.2],
            [1, 16.4],
            [2, 21.6],
            [3, 30.1],
            [4, 35.8],
            [5, 43.1],
            [6, 49.1],
            [7, 58.8],
            [8, 61.7],
            [9, 64.8],
            [10, 68.0],
            [11, 68.9],
            [12, 75.0],
          ]),
        },
        {
          name: "PC",
          color: "context",
          dashed: true,
          points: yearPoints(copy.year, [
            [3, 19.7],
            [8, 31.1],
            [12, 39.9],
          ]),
        },
      ],
      notes: [copy.curves.note],
      source: adoptionTracker,
    },
    "business-ai-adoption": {
      title: copy.business.title,
      subtitle: copy.business.subtitle,
      x: { min: 6, max: 46, ticks: DATED_TICKS },
      y: { max: 100, ticks: [0, 25, 50, 75, 100] },
      series: [
        {
          name: copy.business.anyAi,
          color: "accent",
          dashed: false,
          points: datedPoints(
            copy.months,
            { year: 2023, month: 7 },
            1,
            [
              24.5, 25.3, 26.4, 27.1, 28.0, 29.3, 30.2, 30.5, 31.0, 30.6, 31.0, 31.2, 31.7, 31.9,
              32.8, 33.4, 34.0, 34.4, 35.4, 36.5, 37.4, 38.9, 40.2, 41.1, 42.4, 43.4, 43.7, 43.5,
              44.3, 44.4, 45.4, 47.6, 50.0, 51.9, 53.1, 53.9, 54.7, 55.1, 55.8, 56.7, 57.8,
            ],
          ),
        },
        {
          name: "Anthropic",
          color: "orange",
          dashed: false,
          points: datedPoints(
            copy.months,
            { year: 2023, month: 7 },
            1,
            [
              0.1, 0.2, 0.6, 0.7, 0.9, 1.0, 1.0, 1.1, 4.3, 4.8, 4.7, 5.4, 6.8, 7.6, 8.4, 9.0, 9.8,
              10.1, 10.5, 10.9, 11.9, 11.8, 12.3, 13.5, 14.8, 15.5, 15.9, 16.5, 17.1, 17.7, 21.0,
              26.8, 33.6, 38.0, 40.5, 41.9, 43.0, 43.4, 43.6, 44.7, 45.6,
            ],
          ),
        },
        {
          name: "OpenAI",
          color: "aqua",
          dashed: false,
          points: datedPoints(
            copy.months,
            { year: 2023, month: 7 },
            1,
            [
              24.4, 25.3, 26.3, 27.0, 27.9, 29.1, 30.1, 30.3, 30.6, 30.0, 30.4, 30.5, 30.7, 30.6,
              31.5, 31.9, 32.3, 32.7, 33.7, 34.7, 35.3, 37.1, 38.4, 39.1, 39.9, 40.7, 40.9, 40.6,
              41.0, 40.9, 40.7, 40.8, 40.0, 39.3, 39.2, 39.1, 39.4, 39.4, 40.6, 40.5, 40.6,
            ],
          ),
        },
      ],
      notes: [copy.business.note],
      source: {
        label: "Ramp AI Index, via FRED",
        href: "https://fred.stlouisfed.org/series/RAMPAIALL",
      },
    },
  } satisfies Record<string, LineChart>;
}

const LINE_CHARTS = { en: lineCharts("en"), nl: lineCharts("nl") };

/** Draws the figure a post's ```figure block names, such as `ai-adoption-curves`. */
export const BLOG_FIGURE_RENDERER: CustomRenderer = {
  language: "figure",
  component: BlogFigure,
};

function BlogFigure({ code }: CustomRendererProps) {
  const charts = LINE_CHARTS[useLocale()];
  const name = code.trim();
  // The figures that are not charts.
  if (name === "ai-assistants") {
    return <BlogAssistantIcons />;
  }
  if (name === "options-compared") {
    return <BlogOptionsCompared />;
  }
  if (name === "three-problems") {
    return <BlogThreeProblems />;
  }
  if (!Object.hasOwn(charts, name)) {
    // The posts are ours: a figure they name and we lack is a mistake to see while writing.
    throw new Error(`The post names a figure that does not exist: ${name}`);
  }
  return <BlogLineChart chart={charts[name as keyof typeof charts]} />;
}
