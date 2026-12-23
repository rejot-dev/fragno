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

import { cn } from "../../cn";
import { CornerMark } from "../feedback/corner-mark";
import { Icon, type IconName } from "../icon";
import { Input } from "./input";

/** A logo the integration publishes, or a symbol for an integration that has none. */
export type IntegrationCatalogIcon =
  | { kind: "image"; url: string }
  | { kind: "symbol"; name: IconName };

export type IntegrationCatalogItem = {
  id: string;
  label: string;
  description: string;
  icon: IntegrationCatalogIcon;
  /** Most specific first: the item is listed under its first category and found by all of them. */
  categories: readonly { id: string; label: string }[];
  /**
   * Why the integration needs attention, such as "Not ready", marked by a warning border and
   * triangle on the card's icon and named in its tooltip; or null.
   */
  attention: string | null;
  /** Where choosing the item goes; for the expanded item, where closing it goes. */
  to: string;
};

/**
 * The item opened in place, what it shows under its card, and a control in its card's top-right
 * corner, such as its settings, or null.
 */
export type IntegrationCatalogExpansion = { id: string; content: ReactNode; action: ReactNode };

type IntegrationCatalogGroup = {
  id: string;
  label: string;
  items: IntegrationCatalogItem[];
};

/** A category in the row above the list, with the number of integrations it holds. */
type CategoryChip = { id: string; label: string; count: number };

const OTHER_GROUP = { id: "other", label: "Other" };
// Items mounted per step. A catalog can list well over a thousand integrations, so the list grows as the
// reader nears its end instead of mounting every card at once.
const PAGE_SIZE = 60;

function matchesQuery(item: IntegrationCatalogItem, query: string): boolean {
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
  items: readonly IntegrationCatalogItem[],
  leadingCategoryIds: readonly string[],
): IntegrationCatalogGroup[] {
  const groups = new Map<string, IntegrationCatalogGroup>();
  for (const item of items) {
    const category = item.categories[0] ?? OTHER_GROUP;
    const group = groups.get(category.id) ?? { ...category, items: [] };
    group.items.push(item);
    groups.set(category.id, group);
  }
  return [...groups.values()].sort((a, b) => compareCategories(a, b, leadingCategoryIds));
}

/** An integration's icon; one that needs attention has a warning border and triangle. */
function IntegrationIcon({ icon, marked }: { icon: IntegrationCatalogIcon; marked: boolean }) {
  return (
    <span
      className={`relative flex size-10 shrink-0 items-center justify-center rounded-[4px] border bg-[var(--bo-selected-bg)] ${
        marked ? "border-amber-500" : "border-[color:var(--bo-selected-border)]"
      }`}
    >
      {icon.kind === "image" ? (
        <img src={icon.url} alt="" loading="lazy" className="size-6 object-contain" />
      ) : (
        <Icon name={icon.name} className="size-5 text-[var(--bo-muted)]" />
      )}
      {marked ? <CornerMark kind="attention" /> : null}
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

function IntegrationSummary({ item }: { item: IntegrationCatalogItem }) {
  return (
    <>
      <IntegrationIcon icon={item.icon} marked={item.attention !== null} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-space-100">
          {/* The icon's warning triangle shows it; screen readers hear it before the name. */}
          {item.attention === null ? null : <span className="sr-only">{item.attention}:</span>}
          {/* truncate clips to the line box, and the brand font's tall ascent sets its glyphs low in
              it, so text-sm's 20px line would cut off descenders such as Telegram's g. */}
          <span className="truncate text-sm leading-6 font-semibold text-[var(--bo-fg)]">
            {item.label}
          </span>
        </span>
        <span className="mt-space-050 line-clamp-2 text-xs leading-5 text-pretty text-[var(--bo-muted)]">
          {item.description}
        </span>
      </span>
    </>
  );
}

function IntegrationCard({ item }: { item: IntegrationCatalogItem }) {
  return (
    <Link
      to={item.to}
      preventScrollReset
      aria-expanded={false}
      title={item.attention ?? undefined}
      className={`flex min-h-20 items-start gap-space-100 rounded-[4px] border px-space-150 py-space-150 transition-[border-color,background-color,box-shadow] duration-150 ease-out ${RESTING_SURFACE} ${CARD_LINK_FOCUS}`}
    >
      <IntegrationSummary item={item} />
    </Link>
  );
}

/** The open item: its card keeps its place and size, and holds its content below the summary. */
function ExpandedIntegrationCard({
  item,
  content,
  action,
  ref,
}: {
  item: IntegrationCatalogItem;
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
          // Room for the action in the corner: its inset, an IconButton's size-9, and a gutter
          // between it and the text.
          action === null
            ? ""
            : "pr-[calc(var(--spacing-space-150)+var(--spacing)*9+var(--spacing-gutter))]"
        } ${CARD_LINK_FOCUS}`}
      >
        <IntegrationSummary item={item} />
      </Link>
      {/* Beside the card's link rather than inside it, since controls cannot nest in a link. */}
      {/* Inset by the card's padding, level with the top of the icon. */}
      {action === null ? null : (
        <div className="absolute top-[var(--spacing-space-150)] right-[var(--spacing-space-150)]">
          {action}
        </div>
      )}
      {/* Set in the summary's text column: past the link's inline padding, the icon (size-10,
          which is space-400), and its gap, so the content reads as part of the integration and
          lines up with its name. */}
      <div className="pr-space-150 pb-space-150 pl-[calc(var(--spacing-space-150)+var(--spacing-space-400)+var(--spacing-space-100))]">
        {content}
      </div>
    </div>
  );
}

/**
 * Every integration a reader can choose from, grouped under broad categories, each in the order the
 * items are given, so a caller whose labels change, such as once a slower catalog names its
 * integrations, can keep them in place. A search narrows the list, and choosing a category in the row
 * below it shows only that group; choosing it again clears it. The `expanded` item opens in place:
 * its card holds its content below its summary.
 *
 * The catalog fills its parent's height, which the parent bounds: the search and the categories
 * stay on top, and the list scrolls below them, with its scrollbar always shown, so the list keeps
 * its width as it grows. Each group's heading sticks to the top of the list.
 */
export function IntegrationCatalog({
  label,
  itemNoun,
  searchExamples,
  items,
  leadingCategoryIds,
  setApartCategoryId,
  toolbarBleed,
  complete,
  expanded,
  scrollsToExpanded,
  footer,
  empty,
}: {
  /** Names the catalog for screen readers, e.g. "Integrations to connect". */
  label: string;
  /** What the catalog lists, e.g. integration and integrations, for its search and counts. */
  itemNoun: CatalogNoun;
  /** Closes the search placeholder with familiar items, e.g. "like Gmail or Linear". */
  searchExamples: string;
  items: readonly IntegrationCatalogItem[];
  /** The categories listed before all others, in this order, such as Configured and Popular. */
  leadingCategoryIds: readonly string[];
  /**
   * The category set apart from the rest, such as what the reader already has: Configured or
   * Installed. Its heading reads as strongly as the cards' names, and a divider closes it. Or null.
   */
  setApartCategoryId: string | null;
  /**
   * Classes that pull the search and categories out to the page's edges, so the line under them
   * runs the page's full width, such as a page body's padding as negative margins; or null to keep
   * the line to the catalog's own width.
   */
  toolbarBleed: string | null;
  /**
   * Whether `items` holds every integration. When it does not, such as after the rest failed to
   * load, a search that finds none says nothing, as the `footer` says why the list is incomplete.
   */
  complete: boolean;
  expanded: IntegrationCatalogExpansion | null;
  /**
   * Whether opening an item scrolls the list to it. A preview that opens one as it plays says no,
   * since it must not move the page under its reader.
   */
  scrollsToExpanded: boolean;
  /** Shown at the end of the list, such as that more integrations are loading; or null. */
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
  const chipRowRef = useRef<HTMLElement>(null);
  const [chipRowEdges, setChipRowEdges] = useState<HiddenEdges>({ start: false, end: false });

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const groups = useMemo(
    () =>
      groupByPrimaryCategory(
        items.filter((item) => matchesQuery(item, normalizedQuery)),
        leadingCategoryIds,
      ),
    [items, normalizedQuery, leadingCategoryIds],
  );
  const chips = useMemo(
    (): CategoryChip[] =>
      groups.map(({ id, label, items }) => ({ id, label, count: items.length })),
    [groups],
  );
  function updateChipRowEdges() {
    const row = chipRowRef.current;
    if (row) {
      setChipRowEdges(hiddenEdges(row));
    }
  }

  // The row's width and its chips change with the page and the search, not only as it scrolls.
  useLayoutEffect(() => {
    const row = chipRowRef.current;
    if (!row) {
      return undefined;
    }
    setChipRowEdges(hiddenEdges(row));
    const observer = new ResizeObserver(() => {
      setChipRowEdges(hiddenEdges(row));
    });
    observer.observe(row);
    return () => {
      observer.disconnect();
    };
  }, [chips]);

  // A search that leaves the chosen category without a chip lets the filter lapse with it.
  const selectedChip = chips.find((chip) => chip.id === selectedGroupId) ?? null;
  const shownGroups =
    selectedChip === null ? groups : groups.filter((group) => group.id === selectedChip.id);
  const total = shownGroups.reduce((count, group) => count + group.items.length, 0);
  // The placeholder counts what a search would look through.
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
      <div
        className={cn(
          "flex shrink-0 flex-col gap-gutter border-b border-[color:var(--bo-border)] pt-space-050 pb-gutter",
          toolbarBleed,
        )}
      >
        {/* The placeholder counts the integrations a search would look through: all of them, or the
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
        {/* One line that scrolls sideways rather than wrapping, so the toolbar keeps its height.
            Its scrollbar is hidden, so an edge with chips past it fades out to say there are more. */}
        <nav
          ref={chipRowRef}
          aria-label="Categories"
          onScroll={updateChipRowEdges}
          style={{ maskImage: edgeFadeMask(chipRowEdges) }}
          className="flex [scrollbar-width:none] gap-space-100 overflow-x-auto"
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
            const setApart = group.id === setApartCategoryId;
            return (
              <section
                key={group.id}
                id={integrationGroupElementId(group.id)}
                aria-labelledby={`${integrationGroupElementId(group.id)}-heading`}
                // Closed by a divider only when other groups follow it, midway between its last
                // cards and the next group's heading, whose own top padding adds to the margin.
                className={
                  setApart && shownGroups.length > 1
                    ? "mb-space-150 border-b border-[color:var(--bo-border)] pb-space-300"
                    : undefined
                }
              >
                <h3
                  id={`${integrationGroupElementId(group.id)}-heading`}
                  // Cards scrolling under the stuck heading fade out beneath it rather than being
                  // cut off at its edge.
                  className={`sticky top-0 z-10 bg-[var(--bo-bg)] px-space-150 pt-stack pb-space-150 text-xs font-semibold after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-6 after:bg-linear-to-b after:from-[var(--bo-bg)] after:to-transparent ${
                    setApart ? "text-[var(--bo-fg)]" : "text-[var(--bo-muted-2)]"
                  }`}
                >
                  {group.label}
                </h3>
                <IntegrationGrid>
                  {shown.map((item) =>
                    expanded !== null && item.id === expanded.id ? (
                      <ExpandedIntegrationCard
                        key={item.id}
                        item={item}
                        content={expanded.content}
                        action={expanded.action}
                        ref={expansionRef}
                      />
                    ) : (
                      <IntegrationCard key={item.id} item={item} />
                    ),
                  )}
                </IntegrationGrid>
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

/** Whether a sideways-scrolling row has content past its start and past its end. */
type HiddenEdges = { start: boolean; end: boolean };

function hiddenEdges(row: HTMLElement): HiddenEdges {
  // Rounding: a row scrolled to its end can stop a fraction of a pixel short of it.
  return {
    start: row.scrollLeft > 1,
    end: row.scrollLeft + row.clientWidth < row.scrollWidth - 1,
  };
}

const EDGE_FADE = "var(--spacing-space-400)";

/** Fades the row out at each edge with content past it; none when everything fits. */
function edgeFadeMask({ start, end }: HiddenEdges): string | undefined {
  if (!start && !end) {
    return undefined;
  }
  return `linear-gradient(to right, ${start ? `transparent, black ${EDGE_FADE}` : "black"}, ${
    end ? `black calc(100% - ${EDGE_FADE}), transparent` : "black"
  })`;
}

// How a card glides to its place when the grid's column count changes.
const GLIDE: KeyframeAnimationOptions = { duration: 280, easing: "cubic-bezier(0.2, 0, 0, 1)" };

type CardPlace = { left: number; top: number };

/**
 * A group's cards, in as many columns as the grid's own width fits, not the window's: an open agent
 * drawer narrows the page, and a preview draws it at a fixed size. A change in the column count would
 * make every card jump, so each glides from where it was instead.
 */
function IntegrationGrid({ children }: { children: ReactNode }) {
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

type CatalogNoun = { one: string; other: string };

function itemCount(count: number, noun: CatalogNoun): string {
  return `${count} ${count === 1 ? noun.one : noun.other}`;
}

function integrationGroupElementId(groupId: string): string {
  return `integration-group-${groupId}`;
}
