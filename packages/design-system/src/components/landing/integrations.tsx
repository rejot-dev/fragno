import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import { prefersReducedMotion } from "../controls/appearance-preferences";
import { PillArrow, PillButtonLink, PillLabel } from "../controls/pill-button";
import { type Locale, useLocale, useLocalizedPath } from "../i18n/locale";
import { LandingColumn } from "./landing-section";

/**
 * An integration the site lists: a Connector catalog provider Leyway connects. The site supplies the
 * list, a snapshot of the catalog; the logos are the providers' own, served by the catalog.
 */
export type LandingIntegration = {
  id: string;
  name: string;
  iconUrl: string;
  categories: readonly string[];
};

// Four rows of five per category; every catalog category holds at least this many, so the grid
// keeps its height as it changes. The first are the best-known, as the site orders them.
const SHOWN_COUNT = 20;
// How long each category stays before the next, and how long the grid takes to fade out of one.
const CATEGORY_MS = 4000;
const LEAVE_MS = 200;

const COPY: Record<
  Locale,
  {
    title: string;
    /** The intro, with the catalog's size rounded down to hundreds, such as "1,600". */
    intro: (rounded: string) => string;
    categories: string;
    count: (count: string) => string;
    seeAll: (count: string) => string;
  }
> = {
  en: {
    title: "Connect the tools you already use.",
    intro: (rounded) =>
      `Leyway connects to more than ${rounded} services, and to anything else with an API.`,
    categories: "Categories",
    count: (count) => `${count} integrations`,
    seeAll: (count) => `See all ${count} integrations`,
  },
  nl: {
    title: "Koppel de tools die je al gebruikt.",
    intro: (rounded) =>
      `Leyway koppelt met meer dan ${rounded} diensten, en met alles wat een API heeft.`,
    categories: "Categorieën",
    count: (count) => `${count} integraties`,
    seeAll: (count) => `Bekijk alle ${count} integraties`,
  },
};

/**
 * Every integration Leyway supports, a category at a time: the catalog's categories as filters over
 * a grid of their providers. On its own it steps through the categories, fading each one's logos
 * out and the next one's in, and holds while the pointer is over it or keyboard focus is in it; once someone picks a category,
 * it stops. With reduced motion it does not step at all. A link under the grid leads to the docs page
 * that lists them all.
 */
export function LandingIntegrations({
  integrations,
}: {
  /** The catalog's providers Leyway connects, best-known first. */
  integrations: readonly LandingIntegration[];
}) {
  const locale = useLocale();
  const copy = COPY[locale];
  const localized = useLocalizedPath();
  const number = new Intl.NumberFormat(locale);
  // The catalog's categories, largest first, so the tour and the filters lead with the broadest.
  const categories = categoriesBySize(integrations);
  const [active, setActive] = useState(categories[0]);
  const [leaving, setLeaving] = useState(false);
  const [touring, setTouring] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const leaveTimeout = useRef<number | null>(null);

  function show(category: string) {
    if (leaveTimeout.current !== null) {
      window.clearTimeout(leaveTimeout.current);
      leaveTimeout.current = null;
    }
    // With reduced motion there is no fade to wait out, and waiting would leave the grid blank.
    if (prefersReducedMotion()) {
      setActive(category);
      setLeaving(false);
      return;
    }
    setLeaving(true);
    leaveTimeout.current = window.setTimeout(() => {
      leaveTimeout.current = null;
      setActive(category);
      setLeaving(false);
    }, LEAVE_MS);
  }

  // Steps to the next category after each render that leaves the tour running.
  useEffect(() => {
    const timeout =
      touring && !hovered && !focused && !prefersReducedMotion()
        ? window.setTimeout(() => {
            show(categories[(categories.indexOf(active) + 1) % categories.length]);
          }, CATEGORY_MS)
        : null;
    return () => {
      if (timeout !== null) {
        window.clearTimeout(timeout);
      }
    };
  });

  useEffect(
    () => () => {
      if (leaveTimeout.current !== null) {
        window.clearTimeout(leaveTimeout.current);
      }
    },
    [],
  );

  const matches = integrations.filter((integration) => integration.categories.includes(active));

  return (
    // No background of its own: on the landing page it sits in the white band under the hero.
    <section aria-labelledby="landing-integrations" className="py-section text-(--bo-fg)">
      <LandingColumn>
        <div className="mx-auto max-w-3xl text-center">
          <h2
            id="landing-integrations"
            className="font-heading text-[clamp(2rem,3.6vw,3.25rem)] leading-[1.05] font-semibold tracking-[-0.03em] text-balance text-[var(--bo-ink)]"
          >
            {copy.title}
          </h2>
          <p className="mt-stack text-base leading-relaxed text-pretty text-(--bo-muted) sm:text-lg">
            {copy.intro(number.format(Math.floor(integrations.length / 100) * 100))}
          </p>
        </div>

        <div
          onPointerEnter={() => {
            setHovered(true);
          }}
          onPointerLeave={() => {
            setHovered(false);
          }}
          // The tour holds while keyboard focus is on a filter or a tile too: stepping on would
          // replace the grid and drop the focus of whoever is reading it. A step already fading
          // out when focus arrives is called off, so the tile being focused stays.
          onFocus={(event) => {
            setFocused(true);
            if (
              !event.currentTarget.contains(event.relatedTarget) &&
              leaveTimeout.current !== null
            ) {
              window.clearTimeout(leaveTimeout.current);
              leaveTimeout.current = null;
              setLeaving(false);
            }
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setFocused(false);
            }
          }}
        >
          {/* Wrapped and centered at every width. A row that scrolls sideways cut the filters off at
              the screen's edge on phones, and the one the tour is on could be out of sight. */}
          <div
            role="group"
            aria-label={copy.categories}
            className="mt-heading flex flex-wrap justify-center gap-space-100"
          >
            {categories.map((category) => (
              <button
                key={category}
                type="button"
                aria-pressed={category === active}
                onClick={() => {
                  setTouring(false);
                  if (category !== active) {
                    show(category);
                  }
                }}
                className="shrink-0 rounded-full border border-(--bo-border) bg-(--bo-panel) px-space-150 py-space-050 text-xs whitespace-nowrap text-(--bo-muted) transition-colors hover:text-(--bo-fg) aria-pressed:border-(--bo-fg) aria-pressed:bg-(--bo-fg) aria-pressed:text-(--bo-panel)"
              >
                {category}
              </button>
            ))}
          </div>

          <p aria-live="polite" className="mt-space-400 text-center text-xs text-(--bo-muted)">
            {copy.count(number.format(matches.length))}
          </p>
          {/* A new list for each category, so its tiles play their entrance, one after another. */}
          <ul
            key={active}
            className={`mt-space-200 grid grid-cols-[repeat(2,minmax(0,1fr))] gap-space-100 transition-opacity duration-200 sm:grid-cols-[repeat(3,minmax(0,1fr))] md:grid-cols-[repeat(4,minmax(0,1fr))] lg:grid-cols-[repeat(5,minmax(0,1fr))] ${leaving ? "opacity-0" : "opacity-100"}`}
          >
            {matches.slice(0, SHOWN_COUNT).map((integration, index) => (
              <li
                key={integration.id}
                style={{ animationDelay: `${index * 25}ms` }}
                className="landing-integration-enter min-w-0"
              >
                {/* Each leads to the integration's own page. */}
                <Link
                  to={localized(`/integrations/${integration.id}`)}
                  // On hover the tile lifts off the grid and its logo grows a little.
                  className="group/tile flex min-w-0 items-center gap-space-150 rounded-lg border border-(--bo-border) bg-(--bo-panel) px-space-150 py-space-150 text-(--bo-fg) no-underline transition-[border-color,box-shadow,translate] duration-150 ease-out hover:-translate-y-0.5 hover:border-(--bo-border-strong) hover:shadow-[0_0.5rem_1.25rem_rgb(17_24_39/0.08)] motion-reduce:hover:translate-y-0"
                >
                  <span className="grid size-7 shrink-0 place-items-center transition-transform duration-150 ease-out group-hover/tile:scale-110 motion-reduce:group-hover/tile:scale-100">
                    <img
                      src={integration.iconUrl}
                      alt=""
                      decoding="async"
                      width={16}
                      height={16}
                      className="size-4 object-contain"
                    />
                  </span>
                  <span className="truncate text-sm font-medium">{integration.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
        {/* The whole catalog, A to Z, is a docs page. */}
        <div className="mt-space-500 flex justify-center">
          <PillButtonLink
            to={localized("/docs/supported-integrations")}
            variant="outlined"
            size="default"
            ring={false}
          >
            <PillLabel>{copy.seeAll(number.format(integrations.length))}</PillLabel>
            <PillArrow />
          </PillButtonLink>
        </div>
      </LandingColumn>
    </section>
  );
}

function categoriesBySize(integrations: readonly LandingIntegration[]): readonly string[] {
  const sizes = new Map<string, number>();
  for (const integration of integrations) {
    for (const category of integration.categories) {
      sizes.set(category, (sizes.get(category) ?? 0) + 1);
    }
  }
  return [...sizes.keys()].sort((a, b) => (sizes.get(b) ?? 0) - (sizes.get(a) ?? 0));
}
