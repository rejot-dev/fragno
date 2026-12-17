import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { Link } from "react-router";

import { Icon, type IconName } from "../icon";
import { Input } from "./input";

/** A logo the source publishes, or a symbol for a source that has none. */
export type SourceCatalogIcon = { kind: "image"; url: string } | { kind: "symbol"; name: IconName };

export type SourceCatalogItem = {
  id: string;
  label: string;
  description: string;
  icon: SourceCatalogIcon;
  /** Most specific first: the item is listed under its first category and found by all of them. */
  categories: readonly { id: string; label: string }[];
  /**
   * Why the source needs attention, such as "Not ready", marked by a warning border around the
   * card's icon and named in its tooltip; or null.
   */
  attention: string | null;
  /** Where choosing the item goes; for the expanded item, where closing it goes. */
  to: string;
};

/**
 * The item opened in place, what it shows under its card, and a control in its card's top-right
 * corner, such as its settings, or null.
 */
export type SourceCatalogExpansion = { id: string; content: ReactNode; action: ReactNode };

/** A category whose items are still on their way, and how many it is expected to hold. */
export type SourceCatalogPendingCategory = { id: string; label: string; count: number };

type SourceCatalogGroup = {
  id: string;
  label: string;
  items: SourceCatalogItem[];
};

/** A category in the row above the list, with the number of sources it holds. */
type CategoryChip = { id: string; label: string; count: number };

const OTHER_GROUP = { id: "other", label: "Other" };
// Items mounted per step. A catalog can list well over a thousand sources, so the list grows as the
// reader nears its end instead of mounting every card at once.
const PAGE_SIZE = 60;

function matchesQuery(item: SourceCatalogItem, query: string): boolean {
  if (query === "") {
    return true;
  }
  return [item.label, item.description, ...item.categories.map((category) => category.label)].some(
    (text) => text.toLocaleLowerCase().includes(query),
  );
}

/**
 * Orders categories: the leading ones first, in their order, then the rest alphabetically, with
 * uncategorized items last.
 */
function compareCategories(
  left: { id: string; label: string },
  right: { id: string; label: string },
  leadingCategoryIds: readonly string[],
): number {
  function rank(category: { id: string }): number {
    const leading = leadingCategoryIds.indexOf(category.id);
    if (leading !== -1) {
      return leading;
    }
    return category.id === OTHER_GROUP.id
      ? leadingCategoryIds.length + 1
      : leadingCategoryIds.length;
  }
  return rank(left) - rank(right) || left.label.localeCompare(right.label);
}

/** Groups items by their primary category, in `compareCategories` order; each keeps its items' order. */
function groupByPrimaryCategory(
  items: readonly SourceCatalogItem[],
  leadingCategoryIds: readonly string[],
): SourceCatalogGroup[] {
  const groups = new Map<string, SourceCatalogGroup>();
  for (const item of items) {
    const category = item.categories[0] ?? OTHER_GROUP;
    const group = groups.get(category.id) ?? { ...category, items: [] };
    group.items.push(item);
    groups.set(category.id, group);
  }
  return [...groups.values()].sort((a, b) => compareCategories(a, b, leadingCategoryIds));
}

/** A source's icon; one that needs attention has a warning border. */
function SourceIcon({ icon, marked }: { icon: SourceCatalogIcon; marked: boolean }) {
  return (
    <span
      className={`flex size-10 shrink-0 items-center justify-center rounded-[4px] border bg-[var(--bo-selected-bg)] ${
        marked ? "border-[color:var(--bo-waiting)]" : "border-[color:var(--bo-selected-border)]"
      }`}
    >
      {icon.kind === "image" ? (
        <img src={icon.url} alt="" loading="lazy" className="size-6 object-contain" />
      ) : (
        <Icon name={icon.name} className="size-5 text-[var(--bo-muted)]" />
      )}
    </span>
  );
}

const CARD_LINK_FOCUS =
  "focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none";

// Cards and categories look like the sidebar's destinations: flat at rest, raised to its selected
// surface on hover, and selected while open or chosen.
const SELECTED_SURFACE =
  "border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] shadow-[var(--bo-selected-shadow)]";
const RESTING_SURFACE =
  "border-transparent hover:border-[color:var(--bo-selected-border)] hover:bg-[var(--bo-selected-bg)]";

function SourceSummary({ item }: { item: SourceCatalogItem }) {
  return (
    <>
      <SourceIcon icon={item.icon} marked={item.attention !== null} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-space-100">
          {/* The icon's border shows it; screen readers hear it before the name. */}
          {item.attention === null ? null : <span className="sr-only">{item.attention}:</span>}
          <span className="truncate text-sm font-semibold text-[var(--bo-fg)]">{item.label}</span>
        </span>
        <span className="mt-space-050 line-clamp-2 text-xs leading-5 text-pretty text-[var(--bo-muted)]">
          {item.description}
        </span>
      </span>
    </>
  );
}

function SourceCard({ item }: { item: SourceCatalogItem }) {
  return (
    <Link
      to={item.to}
      preventScrollReset
      aria-expanded={false}
      title={item.attention ?? undefined}
      className={`flex min-h-20 items-start gap-space-100 rounded-[4px] border px-space-150 py-space-150 transition-[border-color,background-color,box-shadow] duration-150 ease-out ${RESTING_SURFACE} ${CARD_LINK_FOCUS}`}
    >
      <SourceSummary item={item} />
    </Link>
  );
}

/** The open item: its card keeps its place and size, and holds its content below the summary. */
function ExpandedSourceCard({
  item,
  content,
  action,
  ref,
}: {
  item: SourceCatalogItem;
  content: ReactNode;
  action: ReactNode;
  ref: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      // Clear of the group heading that sticks to the top of the list.
      className={`relative flex scroll-mt-space-600 scroll-mb-space-200 flex-col rounded-[4px] border ${SELECTED_SURFACE}`}
    >
      <Link
        to={item.to}
        preventScrollReset
        aria-expanded
        title={item.attention ?? undefined}
        className={`flex items-start gap-space-100 rounded-[4px] px-space-150 pt-space-150 pb-space-100 ${
          // Room for the action in the corner.
          action === null ? "" : "pr-space-500"
        } ${CARD_LINK_FOCUS}`}
      >
        <SourceSummary item={item} />
      </Link>
      {/* Beside the card's link rather than inside it, since controls cannot nest in a link. */}
      {action === null ? null : <div className="absolute top-2 right-2">{action}</div>}
      {/* Set in the summary's text column: past the link's inline padding, the size-10 icon, and
          its gap, so the content reads as part of the source and lines up with its name. */}
      <div className="pr-space-150 pb-space-150 pl-[calc(var(--spacing-space-150)+var(--spacing)*10+var(--spacing-space-100))]">
        {content}
      </div>
    </div>
  );
}

/**
 * Every source a reader can choose from, grouped under broad categories, each in the order the
 * items are given, so a caller whose labels change, such as once a slower catalog names its
 * sources, can keep them in place. A search narrows the list, and choosing a category in the row
 * below it shows only that group; choosing it again clears it. The `expanded` item opens in place:
 * its card holds its content below its summary.
 *
 * The catalog fills its parent's height, which the parent bounds: the search and the categories
 * stay on top, and the list scrolls below them, with its scrollbar always shown, so the list keeps
 * its width as sources arrive. Each group's heading sticks to the top of the list.
 */
export function SourceCatalog({
  label,
  itemNoun,
  searchExamples,
  items,
  leadingCategoryIds,
  pendingCategories,
  complete,
  expanded,
  scrollsToExpanded,
  footer,
  empty,
}: {
  /** Names the catalog for screen readers, e.g. "Sources to connect". */
  label: string;
  /** What the catalog lists, e.g. source and sources, for its search and counts. */
  itemNoun: CatalogNoun;
  /** Closes the search placeholder with familiar items, e.g. "like Gmail or Linear". */
  searchExamples: string;
  items: readonly SourceCatalogItem[];
  /** The categories listed before all others, in this order, such as Configured and Popular. */
  leadingCategoryIds: readonly string[];
  /**
   * Categories whose items are still on their way, shown in the category row with their expected
   * counts until items of theirs arrive, so the row holds every category from the start.
   */
  pendingCategories: readonly SourceCatalogPendingCategory[];
  /**
   * Whether `items` holds every source. Until it does, such as while they load or after they failed
   * to, a search that finds none says nothing, as the `footer` says why the list is incomplete.
   */
  complete: boolean;
  expanded: SourceCatalogExpansion | null;
  /**
   * Whether opening an item scrolls the list to it. A preview that opens one as it plays says no,
   * since it must not move the page under its reader.
   */
  scrollsToExpanded: boolean;
  /** Shown at the end of the list, such as that more sources are loading; or null. */
  footer: ReactNode;
  /**
   * Shown under the search and filters once the catalog is complete with nothing in it at all,
   * such as an EmptyState; null for nothing. A search that matches nothing says so itself.
   */
  empty: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const groups = useMemo(
    () =>
      groupByPrimaryCategory(
        items.filter((item) => matchesQuery(item, normalizedQuery)),
        leadingCategoryIds,
      ),
    [items, normalizedQuery, leadingCategoryIds],
  );
  // A search only finds sources that have arrived, so pending categories show without one.
  const chips = useMemo((): CategoryChip[] => {
    const arrived = groups.map(({ id, label, items }) => ({ id, label, count: items.length }));
    const pending =
      normalizedQuery === ""
        ? pendingCategories.filter((category) => !groups.some((group) => group.id === category.id))
        : [];
    return [...arrived, ...pending].sort((a, b) => compareCategories(a, b, leadingCategoryIds));
  }, [groups, pendingCategories, normalizedQuery, leadingCategoryIds]);
  // A search that leaves the chosen category without a chip lets the filter lapse with it.
  const selectedChip = chips.find((chip) => chip.id === selectedGroupId) ?? null;
  const shownGroups =
    selectedChip === null ? groups : groups.filter((group) => group.id === selectedChip.id);
  const total = shownGroups.reduce((count, group) => count + group.items.length, 0);
  // The placeholder counts what a search would look through, pending sources too.
  const searchable =
    selectedChip === null
      ? chips.reduce((count, chip) => count + chip.count, 0)
      : selectedChip.count;
  const expansionRef = useRef<HTMLDivElement>(null);
  const expandedId = expanded?.id ?? null;

  // An item opened from a link into the page, such as a provider's return, may sit past what is
  // mounted; the list grows to include it.
  const expandedIndex =
    expandedId === null
      ? -1
      : shownGroups.flatMap((group) => group.items).findIndex((item) => item.id === expandedId);
  const mountedCount = Math.max(visibleCount, expandedIndex + 1);

  useEffect(() => {
    if (scrollsToExpanded && expandedId !== null) {
      expansionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [scrollsToExpanded, expandedId]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || mountedCount >= total) {
      return undefined;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setVisibleCount(mountedCount + PAGE_SIZE);
        }
      },
      { root: listRef.current, rootMargin: "600px 0px" },
    );
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, [mountedCount, total]);

  function toggleGroup(groupId: string) {
    setSelectedGroupId(selectedChip?.id === groupId ? null : groupId);
    setVisibleCount(PAGE_SIZE);
    // A shorter list would leave a reader scrolled far down at its end; start them at its top.
    listRef.current?.scrollTo({ top: 0 });
  }

  let remaining = mountedCount;
  return (
    <section aria-label={label} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-space-100 border-b border-[color:var(--bo-border)] pt-space-050 pb-space-100">
        {/* The placeholder counts the sources a search would look through: all of them, or the
            chosen category's. Screen readers hear the count as it changes. */}
        <Input
          type="search"
          aria-label={`Search ${itemNoun.other}`}
          // An empty catalog has no count worth giving.
          placeholder={`Search ${items.length === 0 && complete ? itemNoun.other : itemCount(searchable, itemNoun)}, ${searchExamples}`}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setVisibleCount(PAGE_SIZE);
          }}
          className="w-full"
        />
        <p aria-live="polite" className="sr-only">
          {`${itemCount(total, itemNoun)} shown`}
        </p>
        {/* One line that scrolls sideways rather than wrapping, so the toolbar keeps its height. */}
        <nav
          aria-label="Categories"
          className="flex [scrollbar-width:none] gap-space-050 overflow-x-auto"
        >
          {chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={chip.id === selectedChip?.id}
              onClick={() => {
                toggleGroup(chip.id);
              }}
              className={`shrink-0 rounded-[4px] border px-space-100 py-space-050 text-xs font-semibold whitespace-nowrap transition-[border-color,background-color,box-shadow,color] duration-150 ease-out ${CARD_LINK_FOCUS} ${
                chip.id === selectedChip?.id
                  ? `${SELECTED_SURFACE} text-[var(--bo-fg)]`
                  : `${RESTING_SURFACE} text-[var(--bo-muted)] hover:text-[var(--bo-fg)]`
              }`}
            >
              {chip.label}
              <span className="ml-space-050 text-[var(--bo-muted-2)] tabular-nums">
                {chip.count}
              </span>
            </button>
          ))}
        </nav>
      </div>

      {/* Always scrollable, so its scrollbar shows before the list outgrows it. */}
      <div
        ref={listRef}
        className="backoffice-scroll min-h-0 flex-1 overflow-y-scroll pr-space-100"
      >
        {items.length === 0 && complete ? (
          empty
        ) : total === 0 && normalizedQuery !== "" && complete ? (
          <p className="py-space-400 text-center text-sm text-[var(--bo-muted)]">
            No {itemNoun.one} matches “{query.trim()}”.
          </p>
        ) : (
          shownGroups.map((group) => {
            if (remaining <= 0) {
              return null;
            }
            const shown = group.items.slice(0, remaining);
            remaining -= shown.length;
            return (
              <section
                key={group.id}
                id={sourceGroupElementId(group.id)}
                aria-labelledby={`${sourceGroupElementId(group.id)}-heading`}
              >
                <h3
                  id={`${sourceGroupElementId(group.id)}-heading`}
                  className="sticky top-0 z-10 bg-[var(--bo-bg)] px-space-150 pt-space-200 pb-space-100 text-xs font-semibold text-[var(--bo-muted-2)]"
                >
                  {group.label}
                </h3>
                <SourceGrid>
                  {shown.map((item) =>
                    expanded !== null && item.id === expanded.id ? (
                      <ExpandedSourceCard
                        key={item.id}
                        item={item}
                        content={expanded.content}
                        action={expanded.action}
                        ref={expansionRef}
                      />
                    ) : (
                      <SourceCard key={item.id} item={item} />
                    ),
                  )}
                </SourceGrid>
              </section>
            );
          })
        )}
        {footer}
        <div ref={sentinelRef} aria-hidden="true" className="h-px" />
      </div>
    </section>
  );
}

// How a card glides to its place when the grid's column count changes.
const GLIDE: KeyframeAnimationOptions = { duration: 280, easing: "cubic-bezier(0.2, 0, 0, 1)" };

type CardPlace = { left: number; top: number };

/**
 * A group's cards, in as many columns as the grid's own width fits, not the window's: an open agent
 * drawer narrows the page, and a preview draws it at a fixed size. A change in the column count would
 * make every card jump, so each glides from where it was instead.
 */
function SourceGrid({ children }: { children: ReactNode }) {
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
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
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
      className="relative grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-space-100"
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

type CatalogNoun = { one: string; other: string };

function itemCount(count: number, noun: CatalogNoun): string {
  return `${count} ${count === 1 ? noun.one : noun.other}`;
}

function sourceGroupElementId(groupId: string): string {
  return `source-group-${groupId}`;
}
