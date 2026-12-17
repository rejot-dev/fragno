import { Link } from "react-router";

import { type Locale, useLocale } from "../i18n/locale";
import { type MarketplaceListingMedia, MarketplaceListingIcon } from "./listing-media";

function publishedAtFormatter(locale: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

const EN_PUBLISHED_AT = publishedAtFormatter("en-US");
const NL_PUBLISHED_AT = publishedAtFormatter("nl-NL");

const COPY: Record<
  Locale,
  { featured: string; published: (publishedAt: string) => string; view: string }
> = {
  en: {
    featured: "Featured",
    published: (publishedAt) => `Published ${EN_PUBLISHED_AT.format(new Date(publishedAt))}`,
    view: "View package →",
  },
  nl: {
    featured: "Uitgelicht",
    published: (publishedAt) => `Gepubliceerd op ${NL_PUBLISHED_AT.format(new Date(publishedAt))}`,
    view: "Bekijk pakket →",
  },
};

/**
 * Featured views lead with the highest-priority listing and show curator notes; catalog views mark
 * featured listings with a badge instead.
 */
export type MarketplaceListingCardPresentation =
  | { kind: "featured"; lead: boolean; note: string | null }
  | { kind: "catalog" };

/** What a card shows of a published listing. */
export type MarketplaceListingCardListing = {
  name: string;
  summary: string;
  category: string;
  tags: readonly string[];
  latestVersion: string;
  publisherName: string;
  publishedAt: string;
  featured: boolean;
  media: MarketplaceListingMedia;
};

/** Renders one published listing as a link card; the lead card spans two grid columns. */
export function MarketplaceListingCard({
  listing,
  to,
  mediaPath,
  presentation,
}: {
  listing: MarketplaceListingCardListing;
  to: string;
  /** Where the listing's pictures are served, which is not always under its page. */
  mediaPath: string;
  presentation: MarketplaceListingCardPresentation;
}) {
  const copy = COPY[useLocale()];
  const featured = presentation.kind === "featured" && presentation.lead;
  const note = presentation.kind === "featured" ? presentation.note : null;
  return (
    <Link
      to={to}
      className={
        featured
          ? "group relative flex min-h-72 flex-col overflow-hidden bg-[var(--bo-panel)] p-space-200 shadow-[inset_0_0_0_1px_var(--bo-border)] transition-[scale,background-color,box-shadow] duration-150 ease-out hover:bg-[var(--bo-panel-2)] hover:shadow-[inset_0_0_0_1px_var(--bo-accent),0_16px_36px_rgba(var(--bo-accent-rgb),0.1)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none active:scale-[0.96] md:p-space-300 lg:col-span-2"
          : "group flex min-h-72 flex-col bg-[var(--bo-panel)] p-space-200 shadow-[inset_0_0_0_1px_var(--bo-border)] transition-[scale,background-color,box-shadow] duration-150 ease-out hover:bg-[var(--bo-panel-2)] hover:shadow-[inset_0_0_0_1px_var(--bo-accent)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none active:scale-[0.96]"
      }
    >
      {featured ? (
        <span
          className="absolute top-0 left-0 h-1 w-full bg-[var(--bo-accent)]"
          aria-hidden="true"
        />
      ) : null}

      <div className="flex items-start justify-between gap-space-150">
        <div className="flex flex-wrap items-center gap-space-100">
          {presentation.kind === "catalog" && listing.featured ? (
            <span className="bg-[var(--bo-accent-bg)] px-space-100 py-space-050 text-[9px] font-semibold tracking-[0.14em] text-[var(--bo-accent-fg)] uppercase shadow-[inset_0_0_0_1px_var(--bo-accent)]">
              {copy.featured}
            </span>
          ) : null}
          <span className="bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[9px] tracking-[0.14em] text-[var(--bo-muted-2)] uppercase shadow-[inset_0_0_0_1px_var(--bo-border)]">
            {listing.category}
          </span>
        </div>
        <span className="shrink-0 text-[10px] font-semibold text-[var(--bo-muted-2)]">
          v{listing.latestVersion}
        </span>
      </div>

      <div className="mt-space-300 flex-1">
        <MarketplaceListingIcon listing={listing} mediaPath={mediaPath} size="card" />
        <h3
          className={`mt-space-150 font-semibold tracking-[-0.025em] text-balance text-[var(--bo-fg)] transition-colors duration-150 ease-out group-hover:text-[var(--bo-accent-fg)] ${featured ? "max-w-2xl text-3xl" : "text-2xl"}`}
        >
          {listing.name}
        </h3>
        <p
          className={`mt-space-100 line-clamp-4 leading-6 text-pretty text-[var(--bo-muted)] ${featured ? "max-w-2xl text-[15px]" : "text-sm"}`}
        >
          {listing.summary}
        </p>
        {note ? (
          <p className="mt-space-150 border-l-2 border-[color:var(--bo-accent)] pl-space-100 text-xs leading-5 text-pretty text-[var(--bo-fg)]">
            {note}
          </p>
        ) : null}
        {listing.tags.length ? (
          <div className="mt-space-200 flex flex-wrap gap-space-050">
            {listing.tags.map((tag) => (
              <span key={tag} className="text-[10px] text-[var(--bo-muted-2)]">
                #{tag}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div className="mt-space-300 flex items-end justify-between gap-space-150 border-t border-[color:var(--bo-border)] pt-space-150">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-[var(--bo-fg)]">
            {listing.publisherName}
          </p>
          <p className="mt-space-050 text-[9px] text-[var(--bo-muted-2)]">
            {copy.published(listing.publishedAt)}
          </p>
        </div>
        <span className="shrink-0 text-[10px] font-semibold tracking-[0.14em] text-[var(--bo-accent-fg)] uppercase">
          {copy.view}
        </span>
      </div>
    </Link>
  );
}
