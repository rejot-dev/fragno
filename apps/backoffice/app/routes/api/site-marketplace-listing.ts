import type { MarketplaceSiteListing } from "@leyway/api/v0/marketplace";

import {
  decodeMarketplacePublishedVersionCursor,
  MarketplaceListingCursorError,
} from "@/fragno/marketplace/pagination";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { resolveMarketplaceListingRoute } from "../backoffice/marketplace/listing-route.server";
import type { Route } from "./+types/site-marketplace-listing";

/**
 * One published listing as Leyway's site shows it, with a page of its releases. Only listing
 * metadata is public; package files stay behind Backoffice sign-in.
 */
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
  return Response.json({ ...detail, listingRef } satisfies MarketplaceSiteListing);
}
