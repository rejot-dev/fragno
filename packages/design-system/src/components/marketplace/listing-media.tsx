import { marketplaceListingMediaSrc } from "./listing-media-src";

/** The pictures a listing's latest release shows it with, as paths within that release. */
export type MarketplaceListingMedia = {
  icon: string | null;
  screenshots: readonly { path: string; alt: string }[];
};

type ListingMedia = { name: string; latestVersion: string; media: MarketplaceListingMedia };

/** The listing's icon, or its initial when its latest release has none. */
export function MarketplaceListingIcon({
  listing,
  mediaPath,
  size,
}: {
  listing: ListingMedia;
  mediaPath: string;
  size: "card" | "page";
}) {
  const box = size === "card" ? "size-10" : "size-14";
  if (listing.media.icon) {
    return (
      <img
        src={marketplaceListingMediaSrc(mediaPath, listing, listing.media.icon)}
        alt=""
        className={`${box} shrink-0 object-contain`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`${box} flex shrink-0 items-center justify-center bg-[var(--bo-panel-2)] font-semibold text-[var(--bo-muted)] uppercase shadow-[inset_0_0_0_1px_var(--bo-border)] ${size === "card" ? "text-base" : "text-xl"}`}
    >
      {listing.name.charAt(0)}
    </span>
  );
}

/** The latest release's screenshots in a row that scrolls sideways; each opens at full size. */
export function MarketplaceListingScreenshots({
  listing,
  mediaPath,
  label,
  className,
}: {
  listing: ListingMedia;
  mediaPath: string;
  label: string;
  className: string;
}) {
  if (listing.media.screenshots.length === 0) {
    return null;
  }
  return (
    <section
      aria-label={label}
      className={`flex snap-x gap-space-150 overflow-x-auto ${className}`}
    >
      {listing.media.screenshots.map((screenshot) => {
        const src = marketplaceListingMediaSrc(mediaPath, listing, screenshot.path);
        return (
          <a
            key={screenshot.path}
            href={src}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 snap-start shadow-[inset_0_0_0_1px_var(--bo-border)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none"
          >
            <img
              src={src}
              alt={screenshot.alt}
              loading="lazy"
              className="h-56 w-auto max-w-[80vw] object-contain"
            />
          </a>
        );
      })}
    </section>
  );
}
