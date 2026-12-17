import { requireRouteScope } from "@/layouts/backoffice-shell-request.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/listing-media";
import { fetchMarketplaceListingMedia } from "./listing-media.server";
import { marketplaceForCatalog } from "./scope";

export function loader({ request, params, context }: Route.LoaderArgs) {
  const { marketplace } = marketplaceForCatalog(
    requireRouteScope(context).execution.scope,
    params.catalog,
  );
  const objects = context.get(BackofficeWorkerContext).runtime.objects;
  return fetchMarketplaceListingMedia({
    marketplace: objects.marketplace.for(marketplace).commands,
    objects,
    request,
    params,
  });
}
