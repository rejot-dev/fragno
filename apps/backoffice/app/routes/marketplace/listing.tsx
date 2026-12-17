import "@leyway/design-system/components.css";

import { ButtonLink } from "@leyway/design-system/controls/button";
import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";
import { type Locale, useLocale, useLocalizedPath } from "@leyway/design-system/i18n/locale";
import { LandingHeader } from "@leyway/design-system/layout/landing-header";
import { Link } from "react-router";

import {
  MarketplaceListingIcon,
  MarketplaceListingScreenshots,
} from "@/components/marketplace/listing-media";
import {
  decodeMarketplacePublishedVersionCursor,
  MarketplaceListingCursorError,
} from "@/fragno/marketplace/pagination";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { resolveMarketplaceListingRoute } from "../backoffice/marketplace/listing-route.server";
import { marketplaceInstallEntryPath } from "../backoffice/marketplace/navigation";
import { LandingFooter } from "../landing/landing-footer";
import type { Route } from "./+types/listing";

const DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
};

const COPY: Record<
  Locale,
  {
    dateFormatter: Intl.DateTimeFormat;
    install: string;
    publishedBy: string;
    updated: (date: string) => string;
    about: string;
    releases: string;
    latest: string;
    olderReleases: string;
    screenshots: string;
  }
> = {
  en: {
    dateFormatter: new Intl.DateTimeFormat("en-US", DATE_FORMAT),
    install: "Install in Leyway",
    publishedBy: "Published by",
    updated: (date) => `Updated ${date}`,
    about: "About",
    releases: "Releases",
    latest: "Latest",
    olderReleases: "Older releases →",
    screenshots: "Screenshots",
  },
  nl: {
    dateFormatter: new Intl.DateTimeFormat("nl-NL", DATE_FORMAT),
    install: "Installeren in Leyway",
    publishedBy: "Gepubliceerd door",
    updated: (date) => `Bijgewerkt op ${date}`,
    about: "Over dit pakket",
    releases: "Versies",
    latest: "Nieuwste",
    olderReleases: "Oudere versies →",
    screenshots: "Schermafbeeldingen",
  },
};

// Public pages expose listing metadata only; package files stay behind Backoffice sign-in.
export async function loader({ params, context, url }: Route.LoaderArgs) {
  const objects = context.get(BackofficeWorkerContext).runtime.objects;
  const { listingId, listingRef } = await resolveMarketplaceListingRoute(objects, params);
  const versionCursor = url.searchParams.get("versionCursor")?.trim() || undefined;
  try {
    decodeMarketplacePublishedVersionCursor({
      encodedCursor: versionCursor,
      listingId,
    });
  } catch (error) {
    if (error instanceof MarketplaceListingCursorError) {
      throw new Response(error.message, { status: 400 });
    }
    throw error;
  }

  const detail = await objects.marketplace
    .singleton()
    .commands.getPublishedListing({ listingId, versionCursor });
  if (!detail) {
    throw new Response("Not Found", { status: 404 });
  }
  return { ...detail, listingRef };
}

export function meta({ loaderData }: Route.MetaArgs) {
  // Nothing here needs translating: the package's own name and summary, and "Marketplace", which
  // Dutch uses too.
  if (!loaderData) {
    return [{ title: "Marketplace · Leyway" }];
  }
  const title = `${loaderData.listing.name} · Marketplace`;
  return [
    { title },
    { name: "description", content: loaderData.listing.summary },
    { property: "og:title", content: title },
    { property: "og:description", content: loaderData.listing.summary },
  ];
}

export default function PublicMarketplaceListing({ loaderData }: Route.ComponentProps) {
  const { listing, versions, nextVersionCursor, hasNextVersionPage } = loaderData;
  const copy = COPY[useLocale()];
  const localize = useLocalizedPath();
  const formatDate = (value: string) => copy.dateFormatter.format(new Date(value));
  const listingPath = localize(`/marketplace/${loaderData.listingRef}`);

  return (
    <div
      data-backoffice-root
      className="flex min-h-svh flex-col bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)]"
    >
      <LandingHeader startsOverDark={false} nav="product" />
      <main className="mx-auto w-full max-w-landing flex-1 px-space-200 pt-space-400 pb-space-800 sm:px-space-300 lg:px-space-500 lg:pt-space-600">
        <Link
          to={localize("/marketplace")}
          className="inline-flex min-h-10 items-center text-[10px] font-semibold tracking-[0.14em] text-[var(--bo-muted)] uppercase no-underline hover:text-[var(--bo-fg)]"
        >
          ← Marketplace
        </Link>

        <header className="bo-panel-surface mt-space-150 bg-[var(--bo-panel)] p-space-200 md:p-space-300">
          <div className="flex flex-col gap-space-200 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <MarketplaceListingIcon listing={listing} listingPath={listingPath} size="page" />
              <div className="mt-space-150 flex flex-wrap items-center gap-space-100">
                <span className="bo-product-code">PKG</span>
                <p className="text-[10px] tracking-[0.16em] text-[var(--bo-muted-2)] uppercase">
                  {listing.category}
                </p>
              </div>
              <h1 className="mt-space-100 max-w-3xl text-3xl font-semibold tracking-[-0.03em] text-balance text-[var(--bo-fg)] md:text-4xl">
                {listing.name}
              </h1>
              <p className="mt-space-100 max-w-2xl text-[15px] leading-7 text-pretty text-[var(--bo-muted)]">
                {listing.summary}
              </p>
              {listing.tags.length ? (
                <div className="mt-space-150 flex flex-wrap gap-x-space-100 gap-y-space-050">
                  {listing.tags.map((tag) => (
                    <span key={tag} className="font-mono text-xs text-[var(--bo-muted-2)]">
                      #{tag}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <ButtonLink
              to={marketplaceInstallEntryPath(loaderData.listingRef)}
              variant="solid"
              className="shrink-0 self-start"
            >
              {copy.install}
            </ButtonLink>
          </div>

          <div className="mt-space-200 flex flex-wrap items-center gap-x-space-150 gap-y-space-100 text-xs text-[var(--bo-muted)]">
            <span>
              {copy.publishedBy}{" "}
              <span className="font-medium text-[var(--bo-fg)]">{listing.publisherName}</span>
            </span>
            <span>{copy.updated(formatDate(listing.updatedAt))}</span>
            <span className="font-mono text-[var(--bo-fg)]">v{listing.latestVersion}</span>
          </div>
        </header>

        <MarketplaceListingScreenshots
          listing={listing}
          listingPath={listingPath}
          label={copy.screenshots}
          className="mt-space-200"
        />

        <div className="mt-space-200 grid gap-space-200 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <section
            aria-labelledby="public-listing-about"
            className="bo-panel-surface min-w-0 bg-[var(--bo-panel)] p-space-200 md:p-space-300"
          >
            <h2
              id="public-listing-about"
              className="text-lg font-semibold tracking-tight text-[var(--bo-fg)]"
            >
              {copy.about}
            </h2>
            <p className="mt-space-100 text-sm leading-7 text-pretty whitespace-pre-line text-[var(--bo-muted)]">
              {listing.description}
            </p>
          </section>

          <section
            aria-labelledby="public-listing-releases"
            className="bo-panel-surface bg-[var(--bo-panel)] p-space-200"
          >
            <h2
              id="public-listing-releases"
              className="text-lg font-semibold tracking-tight text-[var(--bo-fg)]"
            >
              {copy.releases}
            </h2>
            <ul className="mt-space-100 divide-y divide-[color:var(--bo-border)]">
              {versions.map((version) => (
                <li
                  key={version.version}
                  className="flex min-h-12 items-center justify-between gap-space-150 py-space-100"
                >
                  <span className="min-w-0">
                    <span className="block font-mono text-xs font-semibold text-[var(--bo-fg)]">
                      v{version.version}
                    </span>
                    <span className="mt-space-050 block text-[10px] text-[var(--bo-muted-2)]">
                      {formatDate(version.publishedAt)}
                    </span>
                  </span>
                  {version.version === listing.latestVersion ? (
                    <BackofficeStatusLight tone="info">{copy.latest}</BackofficeStatusLight>
                  ) : null}
                </li>
              ))}
            </ul>
            {hasNextVersionPage && nextVersionCursor ? (
              <Link
                to={`?${new URLSearchParams({ versionCursor: nextVersionCursor })}`}
                preventScrollReset
                className="mt-space-100 flex min-h-10 items-center justify-center border-t border-[color:var(--bo-border)] pt-space-100 text-[9px] font-semibold tracking-[0.16em] text-[var(--bo-muted)] uppercase hover:text-[var(--bo-fg)]"
              >
                {copy.olderReleases}
              </Link>
            ) : null}
          </section>
        </div>
      </main>
      <LandingFooter />
    </div>
  );
}
