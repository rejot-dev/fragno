import type { BackofficeApp } from "@leyway/api/v0/apps";
import { MARKETPLACE_NO_MEDIA } from "@leyway/api/v0/marketplace";
import type { AppPackagePublishInput, AppPackagePublishResult } from "@leyway/api/v0/publishing";

import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import type { BackofficeObjectRegistry } from "@/backoffice-runtime/object-registry";

import { captureBundledMarketplaceRelease } from "./bundled-release";
import { marketplaceObject } from "./owner";

/**
 * Publishes a release into an app's own Marketplace, as its listing `app:<app slug>#<slug>`. Both
 * an administrator and the app's trusted publishers publish from System scope, which an app's
 * releases require. `workflowCreated` says whether this call started the publication, rather than
 * finding it running or done.
 */
export async function publishAppPackage({
  objects,
  execution,
  app,
  release: { files, ...identity },
}: {
  objects: Pick<BackofficeObjectRegistry, "marketplace">;
  execution: BackofficeExecutionContext;
  app: BackofficeApp;
  release: AppPackagePublishInput;
}): Promise<{ result: AppPackagePublishResult; workflowCreated: boolean }> {
  const release = await captureBundledMarketplaceRelease({
    ...identity,
    owner: {
      scope: { kind: "registered-app", appId: app.id, slug: app.slug },
      publisherName: app.trust.kind === "first-party" ? app.trust.branding.displayName : app.slug,
    },
    files,
    // An app publishes its packages as text files, so they bring no pictures.
    media: MARKETPLACE_NO_MEDIA,
    images: {},
  });
  const result = await marketplaceObject(objects, {
    kind: "app",
    appId: app.id,
  }).commands.publishRelease(
    { release, dryRun: false, skipAuthorCheck: false, skipVersionCheck: false },
    { execution, propagationContext: null },
  );
  if (result.state === "preview") {
    throw new Error("Publishing an app package previewed it instead.");
  }
  return {
    result: {
      listingId: release.listingId,
      version: release.version,
      state: result.state,
      workflowInstanceId: result.workflowInstanceId,
    },
    workflowCreated: result.state === "requested" && result.workflowCreated,
  };
}
