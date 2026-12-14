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
  /** A short state, such as "Connected", marked by a dot before the label and named in its tooltip; or null. */
  status: string | null;
  /** Where choosing the item goes; for the expanded item, where closing it goes. */
  to: string;
};

/**
 * The item opened in place, what it shows under its card, and a control in its card's top-right
 * corner, such as its settings, or null.
 */
export type SourceCatalogExpansion = { id: string; content: ReactNode; action: ReactNode };

type SourceCatalogGroup = {
  id: string;
  label: string;
  items: SourceCatalogItem[];
};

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
 * Groups items by their primary category: the leading categories first, in their order, then the
 * rest alphabetically, with uncategorized items last.
 */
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
  function rank(group: SourceCatalogGroup): number {
    const leading = leadingCategoryIds.indexOf(group.id);
    if (leading !== -1) {
      return leading;
    }
    return group.id === OTHER_GROUP.id ? leadingCategoryIds.length + 1 : leadingCategoryIds.length;
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      items: [...group.items].sort((a, b) => a.label.localeCompare(b.label)),
    }))
    .sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
}

function SourceIcon({ icon }: { icon: SourceCatalogIcon }) {
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-[4px] border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)]">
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
      <SourceIcon icon={item.icon} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-space-100">
          {item.status === null ? null : (
            // A live dot, whose state the tooltip and screen readers spell out.
            <span title={item.status} className="flex shrink-0">
              <span aria-hidden="true" className="size-2 rounded-full bg-[var(--bo-live)]" />
              <span className="sr-only">{item.status}:</span>
            </span>
          )}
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
      className={`relative flex scroll-mt-[calc(var(--bo-shell-top,0px)+8rem)] scroll-mb-4 flex-col rounded-[4px] border ${SELECTED_SURFACE}`}
    >
      <Link
        to={item.to}
        preventScrollReset
        aria-expanded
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
 * Every source a reader can choose from, grouped under broad categories. A search narrows the list,
 * and choosing a category in the row below it shows only that group; choosing it again clears it.
 * The `expanded` item opens in place: its card holds its content below its summary.
 * The toolbar and each group's heading stay in view while the window scrolls, below whatever
 * chrome the page sets `--bo-shell-top` to the height of.
 */
export function SourceCatalog({
  label,
  items,
  leadingCategoryIds,
  expanded,
  scrollsToExpanded,
}: {
  /** Names the catalog for screen readers, e.g. "Sources to connect". */
  label: string;
  items: readonly SourceCatalogItem[];
  /** The categories listed before all others, in this order, such as Connected and Popular. */
  leadingCategoryIds: readonly string[];
  expanded: SourceCatalogExpansion | null;
  /**
   * Whether opening an item scrolls the page to it. A preview that opens one as it plays says no,
   * since it must not move the page under its reader.
   */
  scrollsToExpanded: boolean;
}) {
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const catalogRef = useRef<HTMLElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [toolbarHeight, setToolbarHeight] = useState(0);

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const groups = useMemo(
    () =>
      groupByPrimaryCategory(
        items.filter((item) => matchesQuery(item, normalizedQuery)),
        leadingCategoryIds,
      ),
    [items, normalizedQuery, leadingCategoryIds],
  );
  // A search that leaves the chosen category empty hides its chip, so the filter lapses with it.
  const selectedGroup = groups.find((group) => group.id === selectedGroupId) ?? null;
  const shownGroups = selectedGroup === null ? groups : [selectedGroup];
  const total = shownGroups.reduce((count, group) => count + group.items.length, 0);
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

  // Group headings stick just below the toolbar, whose height follows its wrapping content.
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      setToolbarHeight(toolbar.offsetHeight);
    });
    observer.observe(toolbar);
    return () => {
      observer.disconnect();
    };
  }, []);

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
      { rootMargin: "600px 0px" },
    );
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, [mountedCount, total]);

  function toggleGroup(groupId: string) {
    setSelectedGroupId(selectedGroup?.id === groupId ? null : groupId);
    setVisibleCount(PAGE_SIZE);
    // A shorter list would leave a reader scrolled far down at its end; start them at its top.
    const catalog = catalogRef.current;
    if (catalog && catalog.getBoundingClientRect().top < 0) {
      catalog.scrollIntoView({ block: "start" });
    }
  }

  let remaining = mountedCount;
  return (
    <section
      ref={catalogRef}
      aria-label={label}
      className="flex scroll-mt-[var(--bo-shell-top,0px)] flex-col"
    >
      <div
        ref={toolbarRef}
        className="sticky top-[var(--bo-shell-top,0px)] z-20 flex flex-col gap-space-100 border-b border-[color:var(--bo-border)] bg-[var(--bo-bg)] pt-space-050 pb-space-100"
      >
        {/* The placeholder counts the sources a search would look through: all of them, or the
            chosen category's. Screen readers hear the count as it changes. */}
        <Input
          type="search"
          aria-label="Search sources"
          placeholder={`Search ${sourceCount(total)}, like Gmail or Linear`}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setVisibleCount(PAGE_SIZE);
          }}
          className="w-full"
        />
        <p aria-live="polite" className="sr-only">
          {`${sourceCount(total)} shown`}
        </p>
        <nav aria-label="Categories" className="flex flex-wrap gap-space-050">
          {groups.map((group) => (
            <button
              key={group.id}
              type="button"
              aria-pressed={group.id === selectedGroup?.id}
              onClick={() => {
                toggleGroup(group.id);
              }}
              className={`shrink-0 rounded-[4px] border px-space-100 py-space-050 text-xs font-semibold whitespace-nowrap transition-[border-color,background-color,box-shadow,color] duration-150 ease-out ${CARD_LINK_FOCUS} ${
                group.id === selectedGroup?.id
                  ? `${SELECTED_SURFACE} text-[var(--bo-fg)]`
                  : `${RESTING_SURFACE} text-[var(--bo-muted)] hover:text-[var(--bo-fg)]`
              }`}
            >
              {group.label}
              <span className="ml-space-050 text-[var(--bo-muted-2)] tabular-nums">
                {group.items.length}
              </span>
            </button>
          ))}
        </nav>
      </div>

      {total === 0 ? (
        <p className="py-space-400 text-center text-sm text-[var(--bo-muted)]">
          No source matches “{query.trim()}”.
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
                style={{ top: `calc(var(--bo-shell-top, 0px) + ${toolbarHeight}px)` }}
                className="sticky z-10 bg-[var(--bo-bg)] px-space-150 pt-space-200 pb-space-100 text-xs font-semibold text-[var(--bo-muted-2)]"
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
      <div ref={sentinelRef} aria-hidden="true" className="h-px" />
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

function sourceCount(count: number): string {
  return count === 1 ? "1 source" : `${count} sources`;
}

function sourceGroupElementId(groupId: string): string {
  return `source-group-${groupId}`;
}
