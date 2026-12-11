import "@fragno-private/design-system/components.css";

import { ButtonLink } from "@fragno-private/design-system/controls/button";
import {
  PillArrow,
  PillButton,
  PillLabel,
} from "@fragno-private/design-system/controls/pill-button";
import {
  isLocale,
  type Locale,
  useLocale,
  useLocalizedPath,
} from "@fragno-private/design-system/i18n/locale";
import { Icon } from "@fragno-private/design-system/icon";
import { LandingHeroDawn } from "@fragno-private/design-system/landing/hero-range";
import {
  LANDING_SECTION_INTRO_CLASS_NAME,
  LANDING_SECTION_TITLE_CLASS_NAME,
} from "@fragno-private/design-system/landing/landing-section";
import {
  LandingColumnLines,
  LandingHeader,
} from "@fragno-private/design-system/layout/landing-header";
import { useScrolled } from "@fragno-private/design-system/layout/use-scrolled";
import {
  MARKETPLACE_MAX_PAGE_SIZE,
  marketplaceSearchInputSchema,
  type MarketplaceListing,
} from "@leyway/api/v0/marketplace";
import { Form, Link } from "react-router";

import { MarketplaceListingCard } from "@/components/marketplace/listing-card";
import type { MarketplaceFeaturedListing } from "@/fragno/marketplace/contracts";
import {
  decodeMarketplaceListingCursor,
  MarketplaceListingCursorError,
} from "@/fragno/marketplace/pagination";
import { searchPublishedListings } from "@/fragno/marketplace/search";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { loadMarketplaceListingRefs } from "../backoffice/marketplace/listing-route.server";
import { LandingFooter } from "../landing/landing-footer";
import type { Route } from "./+types/index";

const COPY: Record<
  Locale,
  {
    description: string;
    intro: string;
    searchLabel: string;
    searchPlaceholder: string;
    search: string;
    featuredTitle: string;
    featuredIntro: string;
    nothingFeatured: string;
    nothingFeaturedHint: string;
    results: (query: string) => string;
    clearSearch: string;
    noMatchesOnPage: string;
    noMatches: (query: string) => string;
    noMatchesOnPageHint: string;
    noMatchesHint: string;
    searchOlder: string;
  }
> = {
  en: {
    description: "Browse workflows, skills, and supporting files published for Leyway.",
    intro:
      "Workflows, skills, and supporting files shared by Leyway publishers. Install any package into your workspace and adapt it to your business.",
    searchLabel: "Search packages",
    searchPlaceholder: "Search by name, publisher, or tag",
    search: "Search",
    featuredTitle: "Featured packages",
    featuredIntro: "Picked by the Leyway team. Search above to reach every published package.",
    nothingFeatured: "Nothing is featured right now.",
    nothingFeaturedHint: "Search above to find every published package.",
    results: (query) => `Results for “${query}”`,
    clearSearch: "Clear search",
    noMatchesOnPage: "No matches among these packages.",
    noMatches: (query) => `No packages match “${query}”.`,
    noMatchesOnPageHint: "Older packages may still match. Continue searching below.",
    noMatchesHint: "Try fewer or different words.",
    searchOlder: "Search older packages →",
  },
  nl: {
    description:
      "Bekijk workflows, skills en bijbehorende bestanden die voor Leyway zijn gepubliceerd.",
    intro:
      "Workflows, skills en bijbehorende bestanden, gedeeld door makers op Leyway. Installeer een pakket in je workspace en pas het aan op jouw bedrijf.",
    searchLabel: "Pakketten zoeken",
    searchPlaceholder: "Zoek op naam, maker of tag",
    search: "Zoeken",
    featuredTitle: "Uitgelichte pakketten",
    featuredIntro:
      "Gekozen door het Leyway-team. Zoek hierboven om alle gepubliceerde pakketten te vinden.",
    nothingFeatured: "Er is nu niets uitgelicht.",
    nothingFeaturedHint: "Zoek hierboven om alle gepubliceerde pakketten te vinden.",
    results: (query) => `Resultaten voor “${query}”`,
    clearSearch: "Zoekopdracht wissen",
    noMatchesOnPage: "Geen resultaten tussen deze pakketten.",
    noMatches: (query) => `Geen pakketten gevonden voor “${query}”.`,
    noMatchesOnPageHint: "Oudere pakketten kunnen nog wel passen. Zoek hieronder verder.",
    noMatchesHint: "Probeer minder of andere woorden.",
    searchOlder: "Oudere pakketten doorzoeken →",
  },
};

function publicMarketplaceSearchPath(query: string, cursor: string): string {
  return `/marketplace?${new URLSearchParams({ q: query, cursor })}`;
}

// Anonymous visitors read only the public Marketplace; organization Marketplaces are separate objects.
export async function loader({ context, url }: Route.LoaderArgs) {
  const query = url.searchParams.get("q")?.trim() ?? "";
  if (query && !marketplaceSearchInputSchema._zod.innerType.shape.query.safeParse(query).success) {
    throw new Response("Search query is too long.", { status: 400 });
  }
  const cursor = url.searchParams.get("cursor")?.trim() || undefined;
  try {
    decodeMarketplaceListingCursor({ encodedCursor: cursor });
  } catch (error) {
    if (error instanceof MarketplaceListingCursorError) {
      throw new Response(error.message, { status: 400 });
    }
    throw error;
  }

  const objects = context.get(BackofficeWorkerContext).runtime.objects;
  const marketplace = objects.marketplace.singleton().commands;
  if (!query) {
    // Browsing shows only the curated set; search reaches every public listing.
    const { listings } = await marketplace.listFeaturedListings();
    const listingRefs = await loadMarketplaceListingRefs(
      objects,
      listings.map(({ listing }) => listing.listingId),
    );
    return { kind: "featured" as const, listings, listingRefs };
  }
  const page = await searchPublishedListings(marketplace, {
    query,
    category: undefined,
    // Search filters one candidate page, so examine as many listings per request as allowed.
    pageSize: MARKETPLACE_MAX_PAGE_SIZE,
    cursor,
  });
  const listingRefs = await loadMarketplaceListingRefs(
    objects,
    page.listings.map((listing) => listing.listingId),
  );
  return { kind: "search" as const, query, ...page, listingRefs };
}

export function meta({ params }: Route.MetaArgs) {
  const title = "Marketplace · Leyway";
  // An unknown language is the layout's 404, which reads English.
  const description = COPY[isLocale(params.lang) ? params.lang : "en"].description;
  return [
    { title },
    { name: "description", content: description },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
  ];
}

export default function PublicMarketplace({ loaderData }: Route.ComponentProps) {
  const query = loaderData.kind === "search" ? loaderData.query : "";
  const scrolled = useScrolled();
  const copy = COPY[useLocale()];

  return (
    <div
      data-backoffice-root
      className="bo-grid-backdrop flex min-h-svh flex-col overflow-x-clip bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)]"
    >
      <LandingHeader startsOverDark={true} nav="product" />
      {/* Only the page's own content is main, so the header and footer keep their banner and
          contentinfo landmarks. */}
      <main className="flex flex-1 flex-col">
        {/* The homepage's hero, shorter: its dawn colors without the mountains, under the same
          grainy film, running up behind the header and padded back down by its height and border,
          with the copy in white. */}
        <section
          data-scrolled={scrolled || undefined}
          data-landing-dark
          className="group/hero relative -mt-[calc(var(--spacing)*16+1px)] overflow-hidden bg-[var(--bo-charcoal)] pt-[calc(var(--spacing)*16+1px)] text-white"
        >
          <div aria-hidden="true" className="landing-film-mono">
            <LandingHeroDawn />
          </div>
          <div className="relative z-10 mx-auto w-full max-w-landing px-space-300 pt-space-800 pb-space-800 sm:px-space-300 sm:pt-space-1200 sm:pb-space-1200 lg:px-space-500 lg:pt-space-1600 lg:pb-space-1200">
            <h1 className="font-heading text-[clamp(2.5rem,5.75vw,5rem)] leading-[1.05] font-normal tracking-[-0.02em] text-balance">
              Marketplace
            </h1>
            <p className="mt-space-300 max-w-2xl text-xl leading-8 text-pretty text-white">
              {copy.intro}
            </p>

            {/* A frosted pill on the film, ending in its call to action: the button fills the
              field's right end, so the two read as one control. Both stay in the hero's violets,
              the field a deep indigo and the button a pale lavender. */}
            <Form
              method="get"
              role="search"
              // Frosted deep indigo rather than light, so white text and its lavender placeholder
              // stay readable over the film's lightest part.
              className="mt-space-400 flex max-w-2xl items-stretch overflow-hidden rounded-full border border-[#b9adff]/35 bg-[#2a2470]/55 pl-space-200 backdrop-blur-md transition-colors duration-150 focus-within:border-[#d4ccff]/70"
            >
              <Icon name="search" className="size-4 shrink-0 self-center text-[#d4ccff]" />
              <label htmlFor="marketplace-search" className="sr-only">
                {copy.searchLabel}
              </label>
              <input
                // Remount on navigation so the field reflects the active query.
                key={query}
                id="marketplace-search"
                name="q"
                type="search"
                defaultValue={query}
                placeholder={copy.searchPlaceholder}
                maxLength={240}
                autoComplete="off"
                className="min-w-0 flex-1 bg-transparent px-space-100 py-space-150 text-base text-white outline-none placeholder:text-[#d4ccff]/85"
              />
              {/* Lavender with indigo text, in its own ink rather than the page's. Square where it meets
                the text and as tall as the field, its right end rounded by the field's own clip.
                It neither shrinks when pressed nor rings outside, which the clip would cut; its
                focus ring runs inside it, in its indigo text color. */}
              <PillButton
                type="submit"
                variant="filled"
                size="compact"
                ring={false}
                className="shrink-0 rounded-none px-space-300 [--bo-bg:#2a2470] [--bo-fg:#e2dbff] focus-visible:-outline-offset-4 focus-visible:outline-[#2a2470] active:scale-100"
              >
                <PillLabel>{copy.search}</PillLabel>
                <PillArrow />
              </PillButton>
            </Form>
          </div>
          <LandingColumnLines />
        </section>

        <div className="mx-auto w-full max-w-landing flex-1 px-space-300 pt-space-600 pb-space-800 sm:px-space-300 sm:pt-space-800 sm:pb-space-1200 lg:px-space-500">
          {loaderData.kind === "featured" ? (
            <FeaturedListings listings={loaderData.listings} listingRefs={loaderData.listingRefs} />
          ) : (
            <SearchResults
              query={loaderData.query}
              listingRefs={loaderData.listingRefs}
              listings={loaderData.listings}
              nextCursor={loaderData.nextCursor}
              hasNextPage={loaderData.hasNextPage}
            />
          )}
        </div>
      </main>
      <LandingFooter />
    </div>
  );
}

/** An empty result, in a flat card: it holds no visual, so it is not lifted off the page. */
function EmptyListings({ title, children }: { title: string; children: string }) {
  return (
    <div className="rounded-[14px] border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-200 py-space-600 text-center">
      <p className="font-heading text-2xl font-normal tracking-[-0.02em] text-balance">{title}</p>
      <p className="mx-auto mt-space-100 max-w-xl text-sm leading-6 text-pretty text-[var(--bo-muted)]">
        {children}
      </p>
    </div>
  );
}

function FeaturedListings({
  listings,
  listingRefs,
}: {
  listings: readonly MarketplaceFeaturedListing[];
  listingRefs: Record<string, string>;
}) {
  const copy = COPY[useLocale()];
  const localize = useLocalizedPath();
  return (
    <section aria-labelledby="public-marketplace-featured">
      <h2 id="public-marketplace-featured" className={LANDING_SECTION_TITLE_CLASS_NAME}>
        {copy.featuredTitle}
      </h2>
      <p className={LANDING_SECTION_INTRO_CLASS_NAME}>{copy.featuredIntro}</p>
      {listings.length === 0 ? (
        <div className="mt-space-400">
          <EmptyListings title={copy.nothingFeatured}>{copy.nothingFeaturedHint}</EmptyListings>
        </div>
      ) : (
        <div className="mt-space-400 grid gap-space-100 lg:grid-cols-2 xl:grid-cols-3">
          {listings.map(({ listing, note }, index) => (
            <MarketplaceListingCard
              key={listing.listingId}
              listing={listing}
              to={localize(`/marketplace/${listingRefs[listing.listingId]}`)}
              presentation={{ kind: "featured", lead: index === 0, note }}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function SearchResults({
  listingRefs,
  query,
  listings,
  nextCursor,
  hasNextPage,
}: {
  query: string;
  listingRefs: Record<string, string>;
  listings: readonly MarketplaceListing[];
  nextCursor: string | undefined;
  hasNextPage: boolean;
}) {
  const copy = COPY[useLocale()];
  const localize = useLocalizedPath();
  return (
    <section aria-labelledby="public-marketplace-results">
      <div className="flex flex-wrap items-end justify-between gap-x-space-200 gap-y-space-100">
        {/* The query can be one long unbroken term, which must wrap on phones. */}
        <h2
          id="public-marketplace-results"
          className={`${LANDING_SECTION_TITLE_CLASS_NAME} wrap-anywhere`}
        >
          {copy.results(query)}
        </h2>
        <Link
          to={localize("/marketplace")}
          className="pb-space-050 text-sm font-medium text-[var(--bo-muted)] underline-offset-4 hover:text-[var(--bo-fg)] hover:underline"
        >
          {copy.clearSearch}
        </Link>
      </div>

      {listings.length === 0 ? (
        <div className="mt-space-400">
          <EmptyListings title={hasNextPage ? copy.noMatchesOnPage : copy.noMatches(query)}>
            {hasNextPage ? copy.noMatchesOnPageHint : copy.noMatchesHint}
          </EmptyListings>
        </div>
      ) : (
        <div className="mt-space-400 grid gap-space-100 lg:grid-cols-2 xl:grid-cols-3">
          {listings.map((listing) => (
            <MarketplaceListingCard
              key={listing.listingId}
              listing={listing}
              to={localize(`/marketplace/${listingRefs[listing.listingId]}`)}
              presentation={{ kind: "catalog" }}
            />
          ))}
        </div>
      )}

      {hasNextPage && nextCursor ? (
        <div className="mt-space-200 flex justify-center">
          <ButtonLink
            to={localize(publicMarketplaceSearchPath(query, nextCursor))}
            variant="secondary"
          >
            {copy.searchOlder}
          </ButtonLink>
        </div>
      ) : null}
    </section>
  );
}
