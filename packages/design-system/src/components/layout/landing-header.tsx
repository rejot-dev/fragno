import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router";

import { cn } from "../../cn";
import { LeywayLockup } from "../brand/leyway-lockup";
import { PillLabel, pillClassName } from "../controls/pill-button";
import { useLanguageOptions } from "../i18n/language-options";
import { type Locale, useLocale, useLocalizedPath } from "../i18n/locale";
import { LocaleFlag } from "../i18n/locale-flag";
import { Icon } from "../icon";
import { useScrolled } from "./use-scrolled";

// Mirrors the cells of the app's top bar, aligned to the page's content column. Every cell hugs
// its item with the same padding. Once the page scrolls under the header, lines frame the cells and
// the hero continues them downward; from md up, the hero's lines follow the cells' measured widths.
const containerClassName = "mx-auto w-full max-w-landing px-page";
// The hero draws its lines in its own ink, faintly, so they recede behind whatever it shows.
const heroLineClassName = "border-current/8";
// From md up, the cells reach this far past the content column on either side, so their outer
// lines frame the hero's copy with the same room the logo and the last link get inside them: the
// gutter every cell keeps around its item.
const outsetClassName = "md:-mx-gutter";
// The header publishes its columns here, on the document, for the hero's lines to follow.
const COLUMNS_PROPERTY = "--landing-header-columns";

// Once the page scrolls, faint lines in the header's ink frame its cells, over dark surfaces only;
// over light ones the header shows just its items.
const cellSeparatorClassName =
  "border-transparent transition-[color,border-color,background-color] duration-400 ease-out group-data-[scrolled]/header:group-data-[over-dark]/header:border-[color-mix(in_srgb,var(--landing-header-ink)_12%,transparent)]";
const navCellBaseClassName = `group/link flex items-center gap-space-100 whitespace-nowrap ${cellSeparatorClassName} text-sm no-underline outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:ring-inset`;
// Links rest a shade lighter than the ink and darken to it on hover. The page's own link stays in
// the full ink, bold.
const navCellClassName = `${navCellBaseClassName} font-light text-[color-mix(in_srgb,var(--landing-header-ink)_68%,transparent)] hover:text-[var(--landing-header-ink)] aria-[current=page]:font-semibold aria-[current=page]:text-[var(--landing-header-ink)]`;

/**
 * Whether the header lies wholly over one of the page's dark surfaces, the elements marked
 * `data-landing-dark`. It asks about both its edges, and only when both are over a dark surface
 * does it go clear with white ink; while it straddles a light and a dark surface it stays white
 * with black ink, which reads over either. So it turns white as soon as a light surface reaches
 * it, and clear only once the dark one has passed behind all of it. At each edge it asks for the
 * topmost element rather than which surface spans it, so the dashboard rising over the hero counts
 * as light. Until it can look, which is not before hydration, it takes the page's word for what
 * the top of the page is, so the header renders legibly from the first paint.
 *
 * Over a dark surface the document takes the surface's color too. iOS paints the strip it keeps
 * beside or above a home-screen web app, where the iPhone Duo shows the time, in the document's
 * color, so the strip then reads as part of the hero rather than a light bar beside it.
 */
function useOverDarkSurface(headerRef: RefObject<HTMLElement | null>, startsOverDark: boolean) {
  const [overDarkSurface, setOverDarkSurface] = useState(startsOverDark);
  useEffect(() => {
    const header = headerRef.current;
    if (!header) {
      return undefined;
    }
    const darkSurfaceAt = (x: number, y: number) =>
      document
        .elementsFromPoint(x, y)
        .find((element) => !header.contains(element))
        ?.closest("[data-landing-dark]") ?? null;
    const updateOverDarkSurface = () => {
      const { top, bottom, left, right } = header.getBoundingClientRect();
      const middle = (left + right) / 2;
      // Just inside each edge, so the header's own border is not what is asked about.
      const surface = darkSurfaceAt(middle, top + 1);
      const over = surface !== null && darkSurfaceAt(middle, bottom - 2) !== null;
      setOverDarkSurface(over);
      paintDocument(over ? getComputedStyle(surface).backgroundColor : "");
    };
    updateOverDarkSurface();
    window.addEventListener("scroll", updateOverDarkSurface, { passive: true });
    window.addEventListener("resize", updateOverDarkSurface);
    return () => {
      window.removeEventListener("scroll", updateOverDarkSurface);
      window.removeEventListener("resize", updateOverDarkSurface);
      paintDocument("");
    };
  }, [headerRef]);
  return overDarkSurface;
}

/** Sets the document's background color, or with "" returns it to the theme's. */
function paintDocument(color: string) {
  // iOS takes the body's color, or the root's where the body has none; the page covers both.
  document.documentElement.style.backgroundColor = color;
  document.body.style.backgroundColor = color;
}

/**
 * Publishes the widths of the header's cells, for the hero to line up with: those at its start
 * (`data-header-cell="start"`, the logo and Docs), the free middle, then those at its end.
 */
function usePublishedColumns() {
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) {
      return undefined;
    }
    const cells = [...grid.querySelectorAll<HTMLElement>("[data-header-cell]")];
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      // Only the cells in the grid's flow make columns.
      const widths = (side: "start" | "end") =>
        cells
          .filter((cell) => {
            const style = getComputedStyle(cell);
            return (
              cell.dataset.headerCell === side &&
              style.display !== "none" &&
              style.position !== "absolute"
            );
          })
          .map((cell) => `${cell.getBoundingClientRect().width}px`)
          .join(" ");
      root.style.setProperty(COLUMNS_PROPERTY, `${widths("start")} minmax(0,1fr) ${widths("end")}`);
    });
    cells.forEach((cell) => {
      observer.observe(cell);
    });
    return () => {
      observer.disconnect();
      root.style.removeProperty(COLUMNS_PROPERTY);
    };
  }, []);
  return gridRef;
}

const COPY: Record<
  Locale,
  {
    home: string;
    product: string;
    back: string;
    language: string;
    docs: string;
    openApp: string;
    backToHome: string;
  }
> = {
  en: {
    home: "Leyway home",
    product: "Product",
    back: "Back",
    language: "Language",
    docs: "Docs",
    openApp: "Open app",
    backToHome: "Back to home",
  },
  nl: {
    home: "Leyway home",
    product: "Product",
    back: "Terug",
    language: "Taal",
    docs: "Documentatie",
    openApp: "Open de app",
    backToHome: "Terug naar home",
  },
};

/** The header's items that unfold a panel under it. */
type HeaderMenu = "language";

/**
 * Which of the header's panels is open. It closes on Escape, which returns the focus to its item,
 * on a press outside the header, and whenever the page navigates.
 */
function useHeaderMenu(headerRef: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState<HeaderMenu | null>(null);
  const { key } = useLocation();
  useEffect(() => {
    setOpen(null);
  }, [key]);
  useEffect(() => {
    if (open === null) {
      return undefined;
    }
    const closeOutside = (event: PointerEvent) => {
      if (!headerRef.current?.contains(event.target as Node)) {
        setOpen(null);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(null);
        headerRef.current?.querySelector<HTMLElement>(`[data-header-menu="${open}"]`)?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open, headerRef]);
  return {
    open,
    toggle: (menu: HeaderMenu) => {
      setOpen((current) => (current === menu ? null : menu));
    },
    close: () => {
      setOpen(null);
    },
  };
}

/**
 * The languages the page can be read in, as the cell before the header's last: the current language's flag,
 * which unfolds the languages under the header. Phones leave it out for the room; the footer offers
 * the languages there.
 */
function LanguageCell({
  label,
  panelId,
  open,
  onToggle,
}: {
  label: string;
  panelId: string;
  open: boolean;
  onToggle: () => void;
}) {
  const current = useLanguageOptions().find((option) => option.current);
  return (
    <div
      data-header-cell="end"
      className={`flex h-full items-stretch border-l max-sm:hidden ${cellSeparatorClassName}`}
    >
      <button
        type="button"
        data-header-menu="language"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={current ? `${label}: ${current.name}` : label}
        title={label}
        onClick={onToggle}
        className="flex items-center px-gutter text-[color-mix(in_srgb,var(--landing-header-ink)_68%,transparent)] outline-none hover:text-[var(--landing-header-ink)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:ring-inset aria-expanded:text-[var(--landing-header-ink)]"
      >
        {current ? <LocaleFlag locale={current.locale} /> : null}
      </button>
    </div>
  );
}

/**
 * The languages, unfolded under the header while its language item is open. It lies over the page
 * rather than pushing it down, and stays mounted while closed, inert, so it can fold away.
 */
function LanguagePanel({
  id,
  label,
  open,
  onChoose,
}: {
  id: string;
  label: string;
  open: boolean;
  onChoose: () => void;
}) {
  const options = useLanguageOptions();
  return (
    <div
      id={id}
      inert={!open}
      // Rows from nothing to the panel's height, so it unfolds by exactly what it holds.
      // The white stops inside the border: folded, the panel is its border alone, which would
      // otherwise show the white as a line under the header.
      className={`absolute inset-x-0 top-full grid border-b bg-white bg-clip-padding transition-[grid-template-rows,border-color] duration-300 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr] border-[color:var(--bo-border)]" : "grid-rows-[0fr] border-transparent"}`}
    >
      <div className="min-h-0 overflow-hidden">
        <div className={containerClassName}>
          <ul
            aria-label={label}
            className={`flex justify-end gap-gutter py-space-200 transition-opacity duration-300 ease-out ${open ? "opacity-100" : "opacity-0"} ${outsetClassName}`}
          >
            {options.map((option) => (
              <li key={option.locale}>
                <Link
                  to={option.to}
                  lang={option.locale}
                  aria-current={option.current ? "true" : undefined}
                  onClick={() => {
                    option.choose();
                    onChoose();
                  }}
                  className="flex min-h-10 items-center gap-space-100 px-gutter text-sm font-light text-[color-mix(in_srgb,var(--bo-ink)_68%,transparent)] no-underline outline-none hover:text-[var(--bo-ink)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 aria-[current]:font-semibold aria-[current]:text-[var(--bo-ink)]"
                >
                  <LocaleFlag locale={option.locale} />
                  {option.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

/**
 * A header link's label, as wide as its bold self whether or not it is bold: an invisible bold copy
 * holds the width, so the cell, and the hero's lines that follow it, stay put when the link becomes
 * the current page's.
 */
function NavLabel({ label }: { label: string }) {
  return (
    <span className="grid">
      <span className="col-start-1 row-start-1">{label}</span>
      <span aria-hidden="true" className="invisible col-start-1 row-start-1 font-semibold">
        {label}
      </span>
    </span>
  );
}

/**
 * Provides the public Leyway product header and app entry point.
 * `startsOverDark` says whether the page opens on a dark surface marked `data-landing-dark`.
 * `nav` is the product's links and entry point; on pages that are already the way into the app,
 * only the way back home; or, on pages inside the app's flows such as approving a sign-in, what the
 * page puts at the header's end, such as who is signed in.
 */
export function LandingHeader({
  startsOverDark,
  nav,
}: {
  startsOverDark: boolean;
  nav: "product" | "back-home" | { end: ReactNode };
}) {
  const scrolled = useScrolled();
  const gridRef = usePublishedColumns();
  const copy = COPY[useLocale()];
  const localized = useLocalizedPath();
  const headerRef = useRef<HTMLElement>(null);
  const overDarkSurface = useOverDarkSurface(headerRef, startsOverDark);
  const menu = useHeaderMenu(headerRef);
  const languagePanelId = useId();
  const languageCell = (
    <LanguageCell
      label={copy.language}
      panelId={languagePanelId}
      open={menu.open === "language"}
      onToggle={() => {
        menu.toggle("language");
      }}
    />
  );

  return (
    // Clear with white ink over the page's dark surfaces, blurring what lies behind it so its
    // items stay legible over the hero's photo and copy. White with black ink over light surfaces,
    // in both themes. Its bottom border stays transparent, with no line under it, but keeps its
    // pixel: the hero runs up behind the header by its height and that border. While a panel
    // unfolds under it, it turns white whatever lies behind, so header and panel read as one.
    <header
      ref={headerRef}
      data-scrolled={scrolled || undefined}
      data-over-dark={(overDarkSurface && menu.open === null) || undefined}
      className="group/header sticky top-0 z-30 border-b border-transparent bg-white transition-[background-color] duration-400 ease-out [--landing-header-ink:var(--bo-ink)] data-[over-dark]:bg-transparent data-[over-dark]:backdrop-blur-md data-[over-dark]:[--landing-header-ink:#ffffff]"
    >
      <div className={containerClassName}>
        <div
          ref={gridRef}
          // The logo and Docs at the start, a free middle, then the languages and the way in.
          className={`relative grid h-16 grid-cols-[minmax(0,auto)_auto_minmax(0,1fr)_auto_auto] ${outsetClassName}`}
        >
          <Link
            to={localized("/")}
            data-header-cell="start"
            // The first cell, at the start. From md up it is framed on both sides, so its lines run on
            // into the hero's column lines.
            className={`flex min-w-0 items-center gap-space-100 border-r pr-gutter no-underline outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:ring-inset max-[379px]:pr-space-100 md:border-l md:pl-gutter ${cellSeparatorClassName}`}
            aria-label={copy.home}
          >
            {/* The lockup centers the wordmark's "l", ascender to baseline, so its ink, mostly the
                mark and the x-height letters between the baseline and 550 units up, sits 85 units of
                its 920 below the cell's middle and reads low beside the header's text. Raised by
                that, the mark is centered in the cell. */}
            <LeywayLockup className="-translate-y-[calc(1em*85/920)] text-[length:calc(var(--spacing)*8)] text-[var(--landing-header-ink)] transition-[color] duration-400 ease-out max-[439px]:text-[length:calc(var(--spacing)*6)]" />
          </Link>
          {/* Phones fit the logo and both links only with a smaller logo, and the narrowest only
              with tighter cells and no arrow too. */}
          {nav === "product" ? (
            // Docs beside the logo; past the free middle, the languages, then Open app in the last
            // column, like Back's.
            <nav
              aria-label={copy.product}
              className="col-span-4 col-start-2 grid grid-cols-subgrid"
            >
              {/* Current on every docs page, which all lie under it. */}
              <NavLink
                to={localized("/docs")}
                data-header-cell="start"
                className={`${navCellClassName} col-start-1 h-full border-r px-gutter max-[379px]:px-space-100`}
              >
                <NavLabel label={copy.docs} />
              </NavLink>
              <div className="col-start-3 flex">{languageCell}</div>
              <Link
                to="/backoffice"
                data-header-cell="end"
                // The header's one call to action: a cell like the others, framed on both sides from md
                // up like the logo's, holding an outlined round button in the header's ink, like the
                // hero's buttons. On hover, a ring in the logo's colors runs around it;
                // over the hero it also lightens, while on the white header it stays white.
                className={`${navCellBaseClassName} col-start-4 h-full border-l px-gutter max-[379px]:px-space-100 md:border-r`}
              >
                <span
                  className={cn(
                    pillClassName({ variant: "outlined", size: "default", ring: true }),
                    "[--bo-fg:var(--landing-header-ink)] group-data-[over-dark]/header:group-hover/link:bg-[color-mix(in_srgb,var(--landing-header-ink)_10%,transparent)] max-[379px]:px-space-100",
                  )}
                >
                  <PillLabel>{copy.openApp}</PillLabel>
                  <Icon
                    name="arrow-right"
                    className="size-3.5 transition-transform duration-150 group-hover/link:translate-x-0.5 max-[379px]:hidden"
                  />
                </span>
              </Link>
            </nav>
          ) : typeof nav === "object" ? (
            // Framed like the back link's cell, but reaching back over the free middle, so a long
            // email can shrink into it. It is no column of its own, so it publishes none.
            <div
              className={`col-span-4 col-start-2 flex min-w-0 items-center justify-self-end border-l pl-gutter max-[379px]:pl-space-100 md:border-r md:pr-gutter ${cellSeparatorClassName}`}
            >
              {nav.end}
            </div>
          ) : (
            // The languages, then the way back in the last column, framed on both sides from md up
            // like the logo's.
            <nav aria-label={copy.back} className="col-span-2 col-start-4 grid grid-cols-subgrid">
              {languageCell}
              <Link
                to={localized("/")}
                data-header-cell="end"
                className={`${navCellClassName} h-full border-l px-gutter max-[379px]:px-space-100 md:border-r`}
              >
                <Icon
                  name="arrow-left"
                  className="size-3.5 transition-transform duration-150 group-hover/link:-translate-x-0.5"
                />
                {copy.backToHome}
              </Link>
            </nav>
          )}
        </div>
      </div>
      {typeof nav === "object" ? null : (
        <LanguagePanel
          id={languagePanelId}
          label={copy.language}
          open={menu.open === "language"}
          onChoose={menu.close}
        />
      )}
    </header>
  );
}

/**
 * Lays its children out on the header's columns from md up: the logo's, the free middle, and one
 * per link. Place it across the page's content column. `className` adds to the grid, such as how it
 * lays out below md.
 */
function LandingColumns({ className, children }: { className: string; children: ReactNode }) {
  return (
    <div
      className={`md:grid md:grid-cols-[var(--landing-header-columns)] ${outsetClassName} ${className}`}
    >
      {children}
    </div>
  );
}

/**
 * The header's column lines, continued down the section this fills. Place it under the section's
 * copy and over its artwork, in a `group/hero` that carries `data-scrolled` once the page scrolls.
 */
export function LandingColumnLines() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 hidden opacity-0 transition-opacity duration-300 ease-out group-data-[scrolled]/hero:opacity-100 md:block"
    >
      <div className={`${containerClassName} h-full`}>
        <LandingColumns className="h-full">
          {/* One span per published column: the logo's, Docs, the free middle, the languages, and
              Open app. A span more than the header publishes would wrap onto a row of its own and
              draw nothing. Phones hide the languages' cell, but phones draw no lines either. */}
          <span className={`border-x ${heroLineClassName}`} />
          <span className={`border-r ${heroLineClassName}`} />
          <span />
          <span className={`border-l ${heroLineClassName}`} />
          <span className={`border-x ${heroLineClassName}`} />
        </LandingColumns>
      </div>
    </div>
  );
}
