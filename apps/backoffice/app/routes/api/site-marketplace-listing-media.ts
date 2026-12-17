import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { fetchMarketplaceListingMedia } from "../backoffice/marketplace/listing-media.server";
import type { Route } from "./+types/site-marketplace-listing-media";

/** A picture of a published listing, which Leyway's site shows on its Marketplace pages. */
export async function loader({ request, params, context }: Route.LoaderArgs) {
  const objects = context.get(BackofficeWorkerContext).runtime.objects;
  const response = await fetchMarketplaceListingMedia({
    marketplace: objects.marketplace.singleton().commands,
    objects,
    request,
    params,
  });
  if (response.ok) {
    // The address names the release, whose pictures only a System override replaces.
    response.headers.set("cache-control", "public, max-age=86400");
  }
  return response;
}
