import {
  createContext,
  use,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";

import { prefersReducedMotion } from "../controls/appearance-preferences";

/** A catalog card's focus ring, for the link the card is or holds. */
export const CATALOG_CARD_FOCUS =
  "focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none";

// Cards look like the sidebar's destinations: flat at rest, raised to its selected surface on
// hover, and selected while open or chosen. Both carry a border, so a card keeps its size.
export const CATALOG_CARD_SELECTED =
  "border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] shadow-[var(--bo-selected-shadow)]";
export const CATALOG_CARD_RESTING =
  "border-transparent hover:border-[color:var(--bo-selected-border)] hover:bg-[var(--bo-selected-bg)]";

/** The group whose heading is stuck over cards scrolled beneath it; null at the list's top. */
const StuckGroupContext = createContext<string | null>(null);

/**
 * A catalog's scrolling list of `CardCatalogGroup`s, filling its parent's height, which the parent
 * bounds. Its scrollbar always shows, so the list keeps its width as it grows.
 */
export function CardCatalogList({
  ref,
  children,
}: {
  ref: Ref<HTMLDivElement> | null;
  children: ReactNode;
}) {
  const [stuckGroupId, setStuckGroupId] = useState<string | null>(null);
  return (
    <div
      ref={ref}
      onScroll={(event) => {
        setStuckGroupId(groupScrolledUnder(event.currentTarget));
      }}
      className="backoffice-scroll min-h-0 flex-1 overflow-y-scroll pr-space-100"
    >
      <StuckGroupContext value={stuckGroupId}>{children}</StuckGroupContext>
    </div>
  );
}

/**
 * A group of cards in a `CardCatalogList`, under a heading that sticks to the top of the list. A
 * group set apart from the rest, such as what the reader already has, has a heading that reads as
 * strongly as the cards' names, and, when other groups follow it, a divider closing it.
 */
export function CardCatalogGroup({
  id,
  label,
  setApart,
  divided,
  children,
}: {
  id: string;
  label: string;
  setApart: boolean;
  divided: boolean;
  children: ReactNode;
}) {
  const stuck = use(StuckGroupContext) === id;
  // Generated rather than built from the group's id, which may hold spaces, as "Built in" does, and
  // `aria-labelledby` reads a space as a list of ids.
  const headingId = useId();
  return (
    <section
      data-group-id={id}
      aria-labelledby={headingId}
      // Midway between its last cards and the next group's heading, whose own top padding adds to
      // the margin.
      className={
        divided ? "mb-space-150 border-b border-[color:var(--bo-border)] pb-space-300" : undefined
      }
    >
      <h3
        id={headingId}
        // Cards scrolling under the stuck heading fade out beneath it rather than being cut off at
        // its edge. A heading with nothing under it has no fade, which would only wash out the top
        // of its own cards.
        className={`sticky top-0 z-10 bg-[var(--bo-bg)] px-space-150 pt-stack pb-space-150 text-xs font-semibold after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-6 after:bg-linear-to-b after:from-[var(--bo-bg)] after:to-transparent after:transition-opacity after:duration-150 ${
          stuck ? "after:opacity-100" : "after:opacity-0"
        } ${setApart ? "text-[var(--bo-fg)]" : "text-[var(--bo-muted-2)]"}`}
      >
        {label}
      </h3>
      <CardCatalogGrid>{children}</CardCatalogGrid>
    </section>
  );
}

/** The group whose cards are scrolled up beneath the list's top edge, if any. */
function groupScrolledUnder(list: HTMLElement): string | null {
  const top = list.getBoundingClientRect().top;
  for (const section of list.querySelectorAll<HTMLElement>("section[data-group-id]")) {
    const bounds = section.getBoundingClientRect();
    // Rounding: a list scrolled back to its top can stop a fraction of a pixel short of it.
    if (bounds.top < top - 1 && bounds.bottom > top) {
      return section.dataset.groupId ?? null;
    }
  }
  return null;
}

// How a card glides to its place when the grid's column count changes.
const GLIDE: KeyframeAnimationOptions = { duration: 280, easing: "cubic-bezier(0.2, 0, 0, 1)" };

type CardPlace = { left: number; top: number };

/**
 * A group's cards, in as many columns as the grid's own width fits, not the window's: an open agent
 * drawer narrows the page, and a preview draws it at a fixed size. A change in the column count would
 * make every card jump, so each glides from where it was instead.
 */
function CardCatalogGrid({ children }: { children: ReactNode }) {
  const gridRef = useRef<HTMLDivElement>(null);
  const placesRef = useRef(new Map<HTMLElement, CardPlace>());
  const columnsRef = useRef(0);

  // Where the cards are after every render, such as a card opening, so a later change in the column
  // count knows where each one came from.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (grid) {
      columnsRef.current = columnCount(grid);
      placesRef.current = cardPlaces(grid);
    }
  });

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) {
      return undefined;
    }
    // A resize is observed after layout and before paint, so each card starts where it was.
    const observer = new ResizeObserver(() => {
      const previous = placesRef.current;
      const places = cardPlaces(grid);
      placesRef.current = places;
      const columns = columnCount(grid);
      if (columns === columnsRef.current) {
        return;
      }
      columnsRef.current = columns;
      if (prefersReducedMotion()) {
        return;
      }
      for (const [card, place] of places) {
        const from = previous.get(card);
        if (from === undefined || (from.left === place.left && from.top === place.top)) {
          continue;
        }
        card.animate(
          [
            { transform: `translate(${from.left - place.left}px, ${from.top - place.top}px)` },
            { transform: "none" },
          ],
          GLIDE,
        );
      }
    });
    observer.observe(grid);
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div
      ref={gridRef}
      className="relative grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-cards"
    >
      {children}
    </div>
  );
}

function columnCount(grid: HTMLElement): number {
  return getComputedStyle(grid).gridTemplateColumns.split(" ").length;
}

/**
 * Each card's place in the grid, in the grid's own pixels (the grid is the cards' offset parent).
 * Unlike the screen's, they ignore transforms: a preview scales the whole page, and a gliding card
 * is still moving.
 */
function cardPlaces(grid: HTMLElement): Map<HTMLElement, CardPlace> {
  const places = new Map<HTMLElement, CardPlace>();
  for (const card of grid.children) {
    if (card instanceof HTMLElement) {
      places.set(card, { left: card.offsetLeft, top: card.offsetTop });
    }
  }
  return places;
}
