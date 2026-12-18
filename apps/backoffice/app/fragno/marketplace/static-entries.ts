import {
  MARKETPLACE_NO_MEDIA,
  marketplaceListingMediaSchema,
  marketplaceListingMetadataSchema,
  marketplaceOwnerSchema,
  marketplaceSlugSchema,
  marketplaceVersionSchema,
} from "@leyway/api/v0/marketplace";
import { z } from "zod";

import type {
  MarketplaceStaticPackageEntry,
  MarketplaceStaticPackageListing,
} from "./package-files";

export const marketplaceManifestSchema = z
  .object({
    owner: marketplaceOwnerSchema,
    slug: marketplaceSlugSchema,
    metadata: marketplaceListingMetadataSchema,
    versions: z
      .array(marketplaceVersionSchema)
      .min(1)
      .refine(
        (versions) => new Set(versions).size === versions.length,
        "Marketplace manifest versions must be unique.",
      ),
    // By version, because a published version's files, and so its pictures, never change.
    media: z.record(marketplaceVersionSchema, marketplaceListingMediaSchema).default({}),
  })
  .refine(
    ({ versions, media }) => Object.keys(media).every((version) => versions.includes(version)),
    "Marketplace manifest media must name a version of the manifest.",
  );

const manifests = import.meta.glob<string>("../../../content/marketplace/*/manifest.json", {
  eager: true,
  query: "?raw",
  import: "default",
});
const packageEntries = Object.entries(
  import.meta.glob<string>(
    [
      "../../../content/marketplace/**/*",
      "!../../../content/marketplace/*/manifest.json",
      "!../../../content/marketplace/**/*.{png,jpg,jpeg,webp}",
    ],
    {
      eager: true,
      // Install workflows live under .marketplace and must survive production glob expansion.
      exhaustive: true,
      query: "?raw",
      import: "default",
    },
  ),
);

// Reading a picture as text would mangle its bytes, so pictures load as base64 data URLs.
const packageImages = Object.entries(
  import.meta.glob<string>("../../../content/marketplace/**/*.{png,jpg,jpeg,webp}", {
    eager: true,
    // Pictures live under .marketplace.
    exhaustive: true,
    query: "?inline",
    import: "default",
  }),
).map(([path, dataUrl]) => [path, dataUrl.slice(dataUrl.indexOf(",") + 1)] as const);

export const STATIC_MARKETPLACE_ENTRIES = Object.entries(manifests).map(
  ([manifestPath, source]): MarketplaceStaticPackageListing => {
    const manifest = marketplaceManifestSchema.parse(JSON.parse(source));
    const listingDirectory = manifestPath.slice(0, -"manifest.json".length);
    const listingFiles = packageEntries.reduce<Array<readonly [string, string]>>(
      (files, [path, content]) => {
        if (path.startsWith(listingDirectory)) {
          files.push([path.slice(listingDirectory.length), content]);
        }
        return files;
      },
      [],
    );

    return {
      owner: manifest.owner,
      slug: manifest.slug,
      metadata: manifest.metadata,
      rootFiles: Object.fromEntries(listingFiles.filter(([path]) => !path.startsWith("versions/"))),
      versions: manifest.versions.map((version) => {
        const versionDirectory = `versions/${version}/`;
        const versionRoot = `${listingDirectory}${versionDirectory}`;
        return {
          version,
          media: manifest.media[version] ?? MARKETPLACE_NO_MEDIA,
          images: Object.fromEntries(
            packageImages.flatMap(([path, content]) =>
              path.startsWith(versionRoot) ? [[path.slice(versionRoot.length), content]] : [],
            ),
          ),
          files: Object.fromEntries(
            listingFiles.reduce<Array<readonly [string, string]>>((files, [path, content]) => {
              if (path.startsWith(versionDirectory)) {
                files.push([path.slice(versionDirectory.length), content]);
              }
              return files;
            }, []),
          ),
        };
      }),
    };
  },
);

const staticMarketplaceVersions: MarketplaceStaticPackageEntry[] =
  STATIC_MARKETPLACE_ENTRIES.flatMap((listing) =>
    listing.versions.map((version) => ({
      owner: listing.owner,
      slug: listing.slug,
      metadata: listing.metadata,
      rootFiles: listing.rootFiles,
      version: version.version,
      media: version.media,
      images: version.images,
      files: version.files,
    })),
  );

export const listStaticMarketplaceEntries = (): MarketplaceStaticPackageEntry[] => [
  ...staticMarketplaceVersions,
];

export const getStaticMarketplaceEntry = (input: {
  slug: string;
  version: string;
}): MarketplaceStaticPackageEntry | null =>
  staticMarketplaceVersions.find(
    (entry) => entry.slug === input.slug && entry.version === input.version,
  ) ?? null;
